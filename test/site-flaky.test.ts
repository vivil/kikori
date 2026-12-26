import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { type SiteResult, auditSite } from "../packages/core/src/web/checks/site.js";

const fixtures = new URL("../../test/fixtures/", import.meta.url);
let server: Server;
let origin: string;
/** md3-site-flaky.html を返した回数。2 回目からはエラーで答える。 */
let flakyServed = 0;

before(async () => {
  server = createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    if (path === "/md3-site-flaky.html" && ++flakyServed > 1) {
      res.writeHead(500, { "content-type": "text/plain" }).end("broken");
      return;
    }
    try {
      const body = await readFile(new URL(`.${path}`, fixtures));
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => server.close());

/** 検査できなかったページの印と、URL が変わった検査の一覧を含む、audit_site のページごとの結果。 */
type SitePage = SiteResult["pages"][number] & { audited?: boolean; error?: string; urlChanges?: { check: string; from: string; to: string }[] };
const pagesOf = (result: SiteResult): SitePage[] => result.pages as SitePage[];

const at = (name: string): string => `${origin}/${name}`;

test("audit_site: 1 ページの検査が失敗しても、ほかのページの結果を失わない", async () => {
  flakyServed = 0;
  const result = await auditSite({ url: at("md3-site-start.html"), level: "A", motion: false });
  const flaky = pagesOf(result).find((page) => page.url.endsWith("/md3-site-flaky.html"));
  const ok = pagesOf(result).find((page) => page.url.endsWith("/md3-site-ok.html"));
  assert.ok(flaky, "検査できなかったページも pages に残る");
  assert.equal(flaky.audited, false);
  // 数字だけでは、URL のポートの番号にも当たるので、文言ごと確かめる。
  assert.match(flaky.error ?? "", /HTTP 500/);
  assert.deepEqual(flaky.findings, []);
  assert.ok(ok?.audited);
  assert.ok(ok.findings.some((f) => f.sc.id === "1.1.1" && f.severity === "fail" && f.selector === "#no-alt"));
  assert.match((result.notes ?? []).join("\n"), /md3-site-flaky\.html.*検査できませんでした/);
  // 検査していないページがあるので、不適合が見つからなかったとは言わない。
  assert.notEqual(result.conformance.verdict, "no_failure_found");
  assert.match(result.target, /3 ページ中 2 ページを検査/);
});

test("audit_site: 検査できなかったページだけなら、判定は未確定のまま", async () => {
  flakyServed = 0;
  const result = await auditSite({ url: at("md3-site-start.html"), urls: [at("md3-site-flaky.html")], level: "A", motion: false });
  assert.equal(pagesOf(result).find((page) => page.url.endsWith("/md3-site-flaky.html"))?.audited, false);
  assert.notEqual(result.conformance.verdict, "no_failure_found");
});
