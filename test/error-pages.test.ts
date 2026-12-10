import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { checkAxe } from "../packages/core/src/web/checks/axe.js";
import {
  allowingErrorPages,
  ErrorPageError,
} from "../packages/core/src/web/page.js";

// エラーの応答で返ってきたページは、求められたときだけ検査する。
const page = (title: string): string =>
  `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${title}</title></head><body><main><h1>${title}</h1></main></body></html>`;
let server: Server;
let base: string;

before(async () => {
  server = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0]!;
    const status = /^\/(\d{3})$/.exec(path)?.[1];
    if (path === "/moved")
      return void res.writeHead(302, { location: "/404" }).end();
    if (path === "/empty") return void res.writeHead(500).end();
    res
      .writeHead(status ? Number(status) : 200, {
        "content-type": "text/html; charset=utf-8",
      })
      .end(page(status ? `エラー ${status}` : "ページ"));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

for (const status of [403, 404, 410, 500, 503]) {
  test(`エラーのページ: HTTP ${status} のページは、求められなければ検査しない`, async () => {
    await assert.rejects(
      () => checkAxe({ url: `${base}/${status}` }),
      (error: unknown) =>
        error instanceof ErrorPageError &&
        error.status === status &&
        new RegExp(`HTTP ${status} で返されました`).test(error.message) &&
        /allowErrorPage/.test(error.message),
    );
  });
}

test("エラーのページ: 転送の先がエラーの応答でも、検査しない", async () => {
  await assert.rejects(
    () => checkAxe({ url: `${base}/moved` }),
    (error: unknown) => error instanceof ErrorPageError && error.status === 404,
  );
});

test("エラーのページ: 本文のないエラーの応答も、検査しない", async () => {
  await assert.rejects(
    () => checkAxe({ url: `${base}/empty` }),
    ErrorPageError,
  );
});

test("エラーのページ: 求められたときは検査し、エラーのページだと分かるようにする", async () => {
  const result = await allowingErrorPages(true, () =>
    checkAxe({ url: `${base}/404` }),
  );
  assert.match(
    (result.notes ?? []).join("\n"),
    /HTTP 404 で返されました。検査したのは、エラーのページです/,
  );
});

test("エラーのページ: audit_page も、求められたときだけ検査する", async () => {
  await assert.rejects(
    () => auditPage({ url: `${base}/403`, motion: false }),
    ErrorPageError,
  );
  const audit = await allowingErrorPages(true, () =>
    auditPage({ url: `${base}/403`, motion: false }),
  );
  assert.match((audit.notes ?? []).join("\n"), /HTTP 403 で返されました/);
});

test("エラーのページ: 成功の応答で返ってきたページには、注記を付けない", async () => {
  const result = await checkAxe({ url: `${base}/` });
  assert.doesNotMatch(
    (result.notes ?? []).join("\n"),
    /HTTP \d+ で返されました/,
  );
  // 許可は、その呼び出しの中だけで働く。
  await allowingErrorPages(true, () => checkAxe({ url: `${base}/` }));
  await assert.rejects(() => checkAxe({ url: `${base}/404` }), ErrorPageError);
});
