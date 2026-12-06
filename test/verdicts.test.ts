import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { auditPage, type AuditResult } from "../packages/core/src/web/checks/audit.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { configure, getSettings } from "../src/config.js";

// ポップアップやページの移動は、http で配信したページで試す。file: のページとは、要求の流れ方が違うため。
const fixtures = new URL("../../test/fixtures/", import.meta.url);
const original = getSettings();
let server: Server;
let base: string;

before(async () => {
  server = createServer((req, res) => {
    const name = (req.url ?? "/").split("?")[0]!.replace(/^\//, "");
    readFile(new URL(name, fixtures))
      .then((body) => {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(body);
      })
      .catch(() => {
        res.writeHead(404);
        res.end();
      });
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  base = `http://127.0.0.1:${port}/`;
  configure({ ...original, lang: "ja", allowedHosts: [`127.0.0.1:${port}`] });
});

after(() => {
  configure(original);
  server.close();
});

const status = (result: AuditResult, id: string): string | undefined => result.criteria.find((c) => c.id === id)?.status;

test("読み込みと同時に新しいウィンドウが開いても、検査は落ちずに最後まで終わる", async () => {
  const result = await auditPage({ url: `${base}popup-on-load.html`, level: "AAA" });
  assert.ok(result.criteria.length > 0);
  assert.equal(status(result, "3.2.5"), "fail");
});

test("利用者の操作なしに開いたウィンドウを、3.2.5 の不適合として報告する", async () => {
  const result = await checkInteraction({ url: `${base}popup-on-load.html` });
  const found = result.findings.filter((f) => f.sc.id === "3.2.5" && f.severity === "fail");
  assert.equal(found.length, 1);
  assert.match(String(found[0]!.details?.["opened"]), /popup-target\.html/);
  // 読み込んですぐにウィンドウを開くことは、3.2.1 の失敗例 F52 にもあたる。
  assert.ok(result.findings.some((f) => f.sc.id === "3.2.1" && f.severity === "fail"));
  assert.ok(result.findings.some((f) => f.sc.id === "2.2.4" && f.severity === "review"));
});

test("history.pushState で URL だけが変わる操作は、ページの移動として扱わず、要確認にとどめる", async () => {
  const result = await checkInteraction({ url: `${base}select-pushstate.html` });
  const onInput = result.findings.filter((f) => f.sc.id === "3.2.2").map((f) => `${f.severity}:${f.selector}`);
  assert.deepEqual(onInput, ["review:#sort"]);
  assert.equal(result.findings.filter((f) => f.sc.id === "3.2.1").length, 0);
  assert.ok(result.checked.includes("3.2.2"));
});

test("新しいウィンドウで開くと示していない target=_blank のリンクだけを、3.2.5 の要確認にする", async () => {
  const result = await checkInteraction({ url: `${base}new-window-links.html` });
  const flagged = result.findings.filter((f) => f.sc.id === "3.2.5").map((f) => `${f.severity}:${f.selector}`);
  assert.deepEqual(flagged, ["review:#unwarned"]);
});

test("新しいウィンドウを開かないページでは、3.2.5 の指摘を出さない", async () => {
  const result = await checkInteraction({ url: `${base}same-window-links.html` });
  assert.equal(result.findings.filter((f) => f.sc.id === "3.2.5").length, 0);
});

test("フォーカスでページが移動しても、操作の検査は続き、3.2.1 の不適合として報告する", async () => {
  const result = await checkInteraction({ url: `${base}focus-navigates.html` });
  assert.ok(result.findings.some((f) => f.sc.id === "3.2.1" && f.severity === "fail" && f.selector === "#q"));
  // 移動したあとも、残りの入力欄 (select) を試している。
  assert.ok(result.checked.includes("3.2.2"));
  assert.ok(result.checked.includes("1.4.13"));
});

test("フォーカスでページが移動するページでも、audit_page は全基準の結果を返す", async () => {
  const result = await auditPage({ url: `${base}focus-navigates.html`, level: "AA" });
  assert.equal(status(result, "3.2.1"), "fail");
  assert.equal(status(result, "1.4.3"), "no_issue_found");
});

test("フォーカスで移動しないページでは、3.2.1 の不適合を出さない", async () => {
  const result = await checkInteraction({ url: `${base}focus-stays.html` });
  assert.equal(result.findings.filter((f) => f.sc.id === "3.2.1").length, 0);
});

test("file: のページでフォーカスによる移動が起きても、元のページを開き直して続ける", async () => {
  const file = new URL("focus-navigates.html", fixtures).href;
  const result = await checkInteraction({ url: file });
  assert.ok(result.findings.some((f) => f.sc.id === "3.2.1" && f.severity === "fail" && f.selector === "#q"));
  assert.ok(result.checked.includes("3.2.2"));
});

test("axe のルールが対象外なだけでは、達成基準を「該当なし」にしない", async () => {
  const result = await auditPage({ url: `${base}axe-out-of-scope.html`, level: "AAA" });
  for (const id of ["1.4.1", "2.1.3", "2.2.1", "2.2.4", "3.2.5", "3.3.2", "1.4.2", "2.4.4", "2.5.8"]) {
    assert.notEqual(status(result, id), "inapplicable", id);
  }
});

test("ルールの対象と達成基準の対象が同じ場合だけ、axe の対象外を達成基準の対象外として使う", async () => {
  const { checkAxe } = await import("../packages/core/src/web/checks/axe.js");
  const result = await checkAxe({ url: `${base}contrast-high.html`, level: "AAA" });
  assert.deepEqual(
    result.inapplicable?.filter((id) => !["2.4.2", "3.1.1"].includes(id)),
    [],
  );
});
