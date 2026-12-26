import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { type EvidenceResult, collectEvidence } from "../packages/core/src/web/evidence.js";

// 判断材料 (evidence.ts) とフォームの試行 (forms.ts) の、2 回目の監査で見つかった誤りを直したことを確かめる。

const fixtures = new URL("../../test/fixtures/", import.meta.url);

let server: Server;
let origin: string;
/** サーバーが受けた要求のパスと問い合わせ。リンク先を開いたかどうかを確かめる。 */
const requests: string[] = [];
before(async () => {
  server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    requests.push(url.pathname + url.search);
    try {
      const body = await readFile(new URL(`.${url.pathname}`, fixtures));
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
    } catch {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html><html lang="en"><title>${url.pathname}</title><main><h1>${url.pathname}</h1></main></html>`);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());
beforeEach(() => {
  requests.length = 0;
});

const evidenceOf = (result: EvidenceResult, id: string): Record<string, unknown> => result.items.find((item) => item.id === id)!.evidence;

test("A2-1: 配信停止、解約、ログオフ、cancel、cart のようなリンクは、2.4.4 と 2.4.9 でも 2.4.2 でも開かない", async () => {
  const result = await collectEvidence({ url: `${origin}/a2-ev-risky-links.html`, criteria: ["2.4.2", "2.4.4", "2.4.9"], screenshot: false });
  const opened = requests.filter((path) => path !== "/a2-ev-risky-links.html" && path !== "/favicon.ico");
  // 危なくないリンク (About us) だけを、タイトルを比べるために開く。
  assert.deepEqual(opened, ["/about"]);
  for (const id of ["2.4.4", "2.4.9"]) {
    const evidence = evidenceOf(result, id);
    assert.deepEqual([...(evidence.destinationsNotOpened as string[])].sort(), [`${origin}/mail/stop?u=1`, `${origin}/mail/stop?u=2`], id);
    assert.equal("openedDestinations" in evidence, false, id);
  }
  assert.deepEqual(
    (evidenceOf(result, "2.4.2").otherPagesOnSite as { url: string }[]).map((page) => page.url),
    [`${origin}/about`],
  );
});
