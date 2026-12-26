import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, describe, test } from "node:test";
import { criterion, inVersion } from "../packages/core/src/criteria.js";
import { summarizeCriteria } from "../packages/core/src/summary.js";
import type { CheckResult, Finding } from "../packages/core/src/types.js";
import * as audit from "../packages/core/src/web/checks/audit.js";
import { type AuditResult, auditPage } from "../packages/core/src/web/checks/audit.js";
import { auditSite } from "../packages/core/src/web/checks/site.js";
import { auditUrls } from "../packages/core/src/web/checks/urls.js";
import { getPlatform, setPlatform } from "../packages/core/src/web/page.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { serveFixtures } from "./helpers/fixture-server.js";
import { HANG, TEST_TIMEOUT, fixture, fixtures, hangingAtKeyboardFocus, result, serving } from "./helpers/support.js";

const served = serveFixtures();

// 閃光とメディアの検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();

const at = (name: string): string => `${served.origin}/${name}`;

const finding = (id: string, level: "A" | "AA" | "AAA", severity: "fail" | "review"): Finding => ({ sc: { id, name: id, level }, severity, selector: "html", message: "m" }) as Finding;

// 基盤の Low の指摘の修正: 結果に残す axe-core の版、iframe の self、知らせの関数の偽装、ツールの入力と注記、時間の上限、起点を開けない理由、--file-root。

const require = createRequire(import.meta.url);

function notesOf(result: AuditResult, check: string): string {
  return (result.results.find((each) => each.check === check)?.notes ?? []).join("\n");
}

const count = (findings: Finding[]): { fail: number; review: number } => ({
  fail: findings.filter((f) => f.severity === "fail").length,
  review: findings.filter((f) => f.severity === "review").length,
});

test("M-20: reflow と keyboard_focus を使えない基盤では、ほかの検査が一部だけ見た達成基準に、見ていない範囲を書く", async () => {
  const original = getPlatform();
  setPlatform({ ...original, unsupported: new Map([...original.unsupported, ["check_reflow", () => "test"], ["check_keyboard_focus", () => "test"]]) });
  try {
    const result = await auditPage({ url: fixture("a6-plain-page.html"), motion: false });
    // 1.4.4 は presentation と text_spacing も一部を見る。4.1.2 は axe も一部を見る。飛ばした検査の範囲は見ていないと書く。
    for (const [id, tool] of [["1.4.4", "check_reflow"], ["4.1.2", "check_keyboard_focus"], ["2.4.7", "check_keyboard_focus"]] as const) {
      const row = result.criteria.find((c) => c.id === id);
      assert.ok(row?.note?.includes(tool), JSON.stringify(row));
    }
  } finally {
    setPlatform(original);
  }
});

test("M-35: ブラウザの XML の表示を調べて、達成基準を no_issue_found にしない", async () => {
  await serving("application/xml", '<?xml version="1.0" encoding="utf-8"?><note><to>Ann</to><body>Opening hours change next week.</body></note>', async (url) => {
    const result = await auditPage({ url, level: "AA", motion: false });
    // ブラウザが描いた XML の表示は、文書の作者が作ったページではない。そこで見つからなかったことを、問題がないことにしない。
    const passed = result.criteria.filter((c) => c.status === "no_issue_found" && c.checkedBy.some((by) => by !== "wcag21_errata")).map((c) => [c.id, c.checkedBy]);
    assert.deepEqual(passed, []);
    assert.ok(result.results.flatMap((r) => r.notes ?? []).some((note) => note.includes("application/xml")), "調べなかった検査が、理由を伝える");
  });
});

// H2
test("まとめ: あるページで該当しなくても、ほかのページが判断を求めていれば、該当しないとはしない", () => {
  const noForm = result("presentation", { url: "https://e.test/a", checked: ["1.4.8"], inapplicable: ["1.2.2", "1.2.3", "1.2.5", "3.3.2", "3.3.5"] });
  const withForm = result("presentation", { url: "https://e.test/b", checked: ["1.4.8"], needsJudgment: ["1.2.2", "1.2.3", "1.2.5", "3.3.2", "3.3.5"] });
  for (const order of [[noForm, withForm], [withForm, noForm]]) {
    const summary = summarizeCriteria(order, "AAA");
    for (const id of ["1.2.2", "1.2.3", "1.2.5", "3.3.2", "3.3.5"]) assert.equal(summary.criteria.find((c) => c.id === id)?.status, "needs_judgment", id);
  }
  // どのページにも対象がなければ、これまでどおり該当しない。
  const both = summarizeCriteria([noForm, { ...noForm, url: "https://e.test/c" }], "AAA");
  assert.equal(both.criteria.find((c) => c.id === "3.3.2")?.status, "inapplicable");
});

// M1, M2
test("まとめ: 該当しないという判断は、自動検査の要確認を黙って消さない", () => {
  const summary = summarizeCriteria([result("x", { checked: ["1.1.1"], findings: [finding("1.1.1", "A", "review")] })], "A", [{ id: "1.1.1", verdict: "inapplicable", reason: "r" }]);
  const row = summary.criteria.find((c) => c.id === "1.1.1");
  assert.equal(row?.status, "review");
  assert.match(row?.note ?? "", /要確認/);
});

test("まとめ: 根拠のない不適合の判断でも、自動検査の不適合があれば「要確認として扱う」とは書かない", () => {
  const summary = summarizeCriteria([result("x", { checked: ["2.4.4"], findings: [finding("2.4.4", "A", "fail")] })], "A", [{ id: "2.4.4", verdict: "fail", reason: "r" }]);
  const row = summary.criteria.find((c) => c.id === "2.4.4");
  assert.equal(row?.status, "fail");
  assert.ok(row?.note);
  assert.doesNotMatch(row?.note ?? "", /要確認として扱/);
  // 自動検査の不適合がなければ、これまでどおり要確認として扱う。
  const alone = summarizeCriteria([result("x", { checked: ["2.4.4"] })], "A", [{ id: "2.4.4", verdict: "fail", reason: "r" }]).criteria.find((c) => c.id === "2.4.4");
  assert.equal(alone?.status, "review");
  assert.match(alone?.note ?? "", /要確認として扱/);
});

test("2: audit_page と audit_urls の結果に、使った axe-core の版が入る", async () => {
  const axeVersion = (require("axe-core/package.json") as { version: string }).version;
  const page = await auditPage({ url: fixture("lo4-plain.html"), motion: false });
  assert.equal((page as unknown as { axeVersion?: string }).axeVersion, axeVersion);
  const urls = await auditUrls({ urls: [fixture("lo4-plain.html")], motion: false });
  assert.equal((urls as unknown as { axeVersion?: string }).axeVersion, axeVersion);
});

test("audit_page: 時間の上限で打ち切った検査は、終わらなかった検査として残し、ほかの検査の指摘は失わない", TEST_TIMEOUT, async () => {
  const result = await hangingAtKeyboardFocus(() => auditPage({ url: HANG, motion: false }));

  // 打ち切る前に終わった axe の指摘 (代替テキストのない画像) は残る。
  const axe = result.results.find((each) => each.check === "axe");
  assert.ok(axe?.findings.some((finding) => finding.sc.id === "1.1.1" && finding.severity === "fail"), JSON.stringify(axe?.findings.map((f) => f.sc.id)));
  assert.equal(result.criteria.find((row) => row.id === "1.1.1")?.status, "fail");
  for (const check of ["reflow", "text_spacing"]) assert.ok(result.results.some((each) => each.check === check && each.checked.length > 0), check);

  // keyboard_focus は、上限で打ち切った。調べた達成基準として挙げず、検査の名前と上限を書く。
  const focus = result.results.find((each) => each.check === "keyboard_focus");
  assert.ok(focus);
  assert.deepEqual(focus.checked, []);
  assert.match(notesOf(result, "keyboard_focus"), /keyboard_focus.*時間の上限.*打ち切りました/);

  // そのあとの検査は、時間がないので実行していない。
  for (const check of ["interaction", "link_purpose"]) {
    assert.deepEqual(result.results.find((each) => each.check === check)?.checked, [], check);
    assert.match(notesOf(result, check), /この呼び出しに許した時間 \(10 分\) を使い切ったため.*実行していません/, check);
  }
  assert.deepEqual(result.incomplete, [
    { check: "keyboard_focus", reason: "out_of_time" },
    { check: "interaction", reason: "not_run" },
    { check: "link_purpose", reason: "not_run" },
  ]);
  const notes = (result.notes ?? []).join("\n");
  assert.match(notes, /keyboard_focus/);
  assert.match(notes, /時間の上限 \(10 分\) を使い切ったため、2 個の検査 \(interaction、link_purpose\) は実行していません/);

  // keyboard_focus だけが調べる 2.4.7 は、確かめていない。補足に、終わらなかった検査の名前が入る。
  const visible = result.criteria.find((row) => row.id === "2.4.7");
  assert.equal(visible?.status, "not_checked");
  assert.match(visible?.note ?? "", /keyboard_focus/);
});

test("audit_page: 終わらなかった検査があるうちは、判定を no_failure_found にしない", () => {
  const held = audit.holdVerdict({ verdict: "no_failure_found", explanation: "x" }, [{ check: "keyboard_focus", reason: "out_of_time" }]);
  assert.equal(held.verdict, "undetermined");
  assert.match(held.explanation, /keyboard_focus/);
  // 不適合があれば、不適合のまま。終わらなかった検査がなければ、変えない。
  assert.equal(audit.holdVerdict({ verdict: "nonconformant", explanation: "x" }, [{ check: "axe", reason: "not_run" }]).verdict, "nonconformant");
  assert.equal(audit.holdVerdict({ verdict: "no_failure_found", explanation: "x" }, []).verdict, "no_failure_found");
});

test("audit_page は、検査の間に URL が変わっても、不適合を下げない (検査が自分で起こした移動は、検査の中で扱う)", async () => {
  const result = await auditPage({ url: at("md3-moving.html"), level: "A", motion: false });
  const noAlt = result.results.flatMap((r) => r.findings).filter((f) => f.sc.id === "1.1.1" && f.selector === "#no-alt");
  assert.ok(noAlt.length > 0);
  for (const finding of noAlt) assert.equal(finding.severity, "fail");
  assert.ok(!result.results.some((r) => r.urlChanged));
});

test("wcag 2.1: 不適合と要確認の数に、2.2 だけの達成基準の指摘を入れない", async () => {
  const v21 = await auditPage({ url: at("md3-target-21.html"), wcag: "2.1", motion: false });
  assert.equal(v21.beyondTarget.find((c) => c.id === "2.5.8")?.status, "fail");
  const inTarget = v21.results.flatMap((r) => r.findings).filter((f) => inVersion(f.sc, "2.1"));
  assert.deepEqual(v21.summary, count(inTarget));
  assert.ok(v21.results.flatMap((r) => r.findings).some((f) => f.sc.id === "2.5.8" && f.severity === "fail"), "参考の指摘は残す");

  const site = await auditSite({ url: at("md3-target-21.html"), urls: [at("md3-target-21.html")], wcag: "2.1", motion: false });
  const sitePage = site.pages[0]!;
  assert.deepEqual(sitePage.summary, count(sitePage.findings.filter((f) => inVersion(f.sc, "2.1"))));
  assert.equal(site.summary.fail, sitePage.summary.fail + site.crossPage.findings.filter((f) => inVersion(f.sc, "2.1") && f.severity === "fail").length);
  assert.ok(!sitePage.findings.every((f) => inVersion(f.sc, "2.1")), "参考の指摘は残す");

  const urls = await auditUrls({ urls: [at("md3-target-21.html")], wcag: "2.1", motion: false });
  const findings = urls.pages[0]!.findings ?? [];
  assert.equal(urls.summary.counts.fail, findings.filter((f) => inVersion(f.sc, "2.1") && f.severity === "fail").length + urls.crossPage.summary.fail);
  assert.ok(findings.some((f) => f.sc.id === "2.5.8"));
});

describe("実験的な機能を有効にしたとき: states, extra-reviews, ja-reading, time-limits", () => {
  before(() => setWebSettings({ ...original, experimental: ["states", "extra-reviews", "ja-reading", "time-limits"] }));
  after(() => setWebSettings(original));

test("L-judged_pass: 判断の pass が自動の要確認を上書きしたときは、その旨を補足に書く", () => {
  const result: CheckResult = {
    check: "presentation",
    url: "https://e.test/",
    viewport: { width: 1280, height: 720 },
    summary: { fail: 0, review: 1 },
    findings: [{ sc: criterion("1.3.3"), severity: "review", selector: "p", message: "m" }],
    checked: [],
  };
  const summary = summarizeCriteria([result], "AA", [{ id: "1.3.3", verdict: "pass", reason: "ok" }]);
  const row = summary.criteria.find((each) => each.id === "1.3.3");
  assert.equal(row?.status, "judged_pass");
  assert.match(row?.note ?? "", /要確認 1 件/);
});
});
