import assert from "node:assert/strict";
import { test } from "node:test";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { checkAxe } from "../packages/core/src/web/checks/axe.js";
import { checkLinkPurpose } from "../packages/core/src/web/checks/links.js";
import { collectEvidence } from "../packages/core/src/web/evidence.js";
import { getPlatform, setPlatform, withPage } from "../packages/core/src/web/page.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

test("M-70: body のない文書でも、監査の全体を失わず、リンクを見ないまま 2.4.4 を確かめたことにしない", async () => {
  const links = await checkLinkPurpose({ url: fixture("a6-no-body.html") });
  // body がなくても、html の直下のリンクを調べる。
  assert.ok(links.findings.some((f) => f.sc.id === "2.4.4" && f.selector === "p > a"), JSON.stringify(links.findings.map((f) => [f.sc.id, f.severity, f.selector])));
  const result = await auditPage({ url: fixture("a6-no-body.html"), motion: false });
  assert.notEqual(result.conformance.verdict, "no_failure_found");
  assert.ok(result.results.some((r) => r.check === "axe"), JSON.stringify(result.results.map((r) => r.check)));
  // ページの中の処理で失敗した検査がない。
  assert.deepEqual((result.incomplete ?? []).filter((item) => item.reason === "failed"), [], JSON.stringify(result.incomplete));
  // 判断の材料も最後まで集める。既定の基準と、見出しの候補を集める処理を通る 1.3.1 と 2.4.10 の両方で試す。
  const defaults = await collectEvidence({ url: fixture("a6-no-body.html"), screenshot: false });
  assert.ok(defaults.items.some((item) => item.id === "2.4.4"), JSON.stringify(defaults.items.map((item) => item.id)));
  const evidence = await collectEvidence({ url: fixture("a6-no-body.html"), criteria: ["1.3.1", "2.4.10", "2.4.4"], screenshot: false });
  assert.deepEqual(evidence.items.map((item) => item.id).sort(), ["1.3.1", "2.4.10", "2.4.4"]);
  assert.ok(JSON.stringify(evidence.items.find((item) => item.id === "2.4.4")?.evidence ?? {}).includes("こちら"));
});

test("M-71: ブラウザを閉じるときの失敗で、終わった検査の結果を失わない", async () => {
  const original = getPlatform();
  setPlatform({
    ...original,
    open: async (request) => {
      const opened = await original.open(request);
      return {
        ...opened,
        close: async () => {
          await opened.close();
          throw new Error("close failed for the test");
        },
      };
    },
  });
  try {
    const result = await checkAxe({ url: fixture("a6-plain-page.html") });
    assert.ok(result.checked.length > 0);
    assert.ok(result.notes?.some((note) => note.includes("close failed for the test")), JSON.stringify(result.notes));
  } finally {
    setPlatform(original);
  }
});

test("M-72: 待ち時間と URL を空白で区切った meta refresh も、移った先のページを調べる", async () => {
  const title = await withPage({ url: fixture("a6-refresh-space.html"), viewport: { width: 800, height: 600 } }, (page) => page.title());
  assert.equal(title, "Plain page");
});
