import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { checkAxe } from "../packages/core/src/web/checks/axe.js";
import { checkReflow } from "../packages/core/src/web/checks/reflow.js";
import { failedOnMissingElement, NotHtmlPageError, PageMovedError } from "../packages/core/src/web/page.js";

// HTML ではない文書 (XML、SVG) を開いたときに、ブラウザの表示用の部品を指摘したり、原因の分からない失敗で終わったりしない。
const DOCUMENTS: Record<string, [type: string, body: string]> = {
  // ACT の b5c3f8 (適用外の例 2) と同じ形。スタイルシートがないので、ブラウザは自前の表示に置き換える。
  "/plain.xml": ["application/xml", '<math lang="en">The quick brown fox jumps over the lazy dog.</math>'],
  "/image.svg": ["image/svg+xml", '<svg xmlns="http://www.w3.org/2000/svg" lang="en"><text y="20">The quick brown fox.</text></svg>'],
  // XHTML は HTML のページなので、これまでどおり調べる。title も lang もない。
  "/page.xhtml": ["application/xhtml+xml", '<html xmlns="http://www.w3.org/1999/xhtml"><head></head><body><p>The quick brown fox.</p></body></html>'],
};
let server: Server;
let base: string;

before(async () => {
  server = createServer((req, res) => {
    const found = DOCUMENTS[(req.url ?? "/").split("?")[0]!];
    if (!found) return void res.writeHead(404).end();
    res.writeHead(200, { "content-type": found[0] }).end(found[1]);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise((resolve) => server.close(resolve));
});

test("HTML ではない文書: XML 文書では、ブラウザの表示用の HTML を axe で指摘しない", async () => {
  const result = await checkAxe({ url: `${base}/plain.xml` });
  assert.deepEqual(result.findings, []);
  assert.deepEqual(result.checked, []);
  assert.ok(result.notes?.some((note) => note.includes("XML")));
});

test("HTML ではない文書: XHTML のページは、これまでどおり axe で調べる", async () => {
  const result = await checkAxe({ url: `${base}/page.xhtml` });
  const failed = result.findings.filter((f) => f.severity === "fail").map((f) => f.sc.id);
  assert.ok(failed.includes("2.4.2"), "title のない XHTML は不適合のまま");
  assert.ok(failed.includes("3.1.1"), "lang のない XHTML は不適合のまま");
});

test("HTML ではない文書: SVG 文書の検証は、不適合を出さずに最後まで終わる", async () => {
  const result = await auditPage({ url: `${base}/image.svg`, level: "AA" });
  assert.equal(result.summary.fail, 0);
  const notes = result.results.flatMap((r) => r.notes ?? []);
  assert.ok(notes.some((note) => note.includes("image/svg+xml")), "調べられなかった検査が、理由を伝える");
});

test("HTML ではない文書: XML 文書の検証は、不適合を出さずに最後まで終わる", async () => {
  const result = await auditPage({ url: `${base}/plain.xml`, level: "AA" });
  assert.equal(result.summary.fail, 0);
});

test("HTML ではない文書: body を前提にした検査を単独で呼ぶと、HTML ではないことを伝えて失敗する", async () => {
  await assert.rejects(checkReflow({ url: `${base}/image.svg` }), (error: unknown) => error instanceof NotHtmlPageError && error.contentType === "image/svg+xml");
});

test("HTML ではない文書: ない要素を読もうとした失敗だけを、HTML ではないことによる失敗として扱う", () => {
  // body のない文書で、HTML を前提にした検査が失敗したときの形。
  assert.equal(failedOnMissingElement(new Error("page.evaluate: TypeError: Cannot read properties of null (reading 'querySelectorAll')")), true);
  assert.equal(failedOnMissingElement(new Error("page.evaluate: TypeError: Cannot read properties of undefined (reading 'length')")), true);
  // 時間切れ、移動、ほかの原因の失敗は、置き換えない。原因を隠さないためである。
  const timeout = new Error("page.goto: Timeout 30000ms exceeded.");
  timeout.name = "TimeoutError";
  assert.equal(failedOnMissingElement(timeout), false);
  assert.equal(failedOnMissingElement(new Error("page.evaluate: ReferenceError: helper is not defined")), false);
  assert.equal(failedOnMissingElement(new Error("page.evaluate: TypeError: window.__kikori.collectText is not a function")), false);
  assert.equal(failedOnMissingElement(new PageMovedError("http://a.example/", "http://b.example/")), false);
  assert.equal(failedOnMissingElement("not an error"), false);
});
