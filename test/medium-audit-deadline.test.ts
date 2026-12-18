import assert from "node:assert/strict";
import { test } from "node:test";
import { auditPage, type AuditResult } from "../packages/core/src/web/checks/audit.js";
import * as audit from "../packages/core/src/web/checks/audit.js";
import { auditSite } from "../packages/core/src/web/checks/site.js";
import { auditUrls } from "../packages/core/src/web/checks/urls.js";
import { currentDeadline, withDeadline } from "../packages/core/src/web/page.js";
import { withProgress } from "../packages/core/src/web/progress.js";

// 監査のツール (audit_page、audit_site、audit_urls) の時間の上限は、呼び出しの全体で 1 つ。
// 止まった検査は、終わらなかった検査として結果に残し、それまでに集めた指摘は失わない。
//
// md5-tab-hang.html は、Tab を押すとメインスレッドを止め続ける。Tab を押す keyboard_focus が止まる。
// テストの上限は 60 分で、ツールが自分で設ける上限 (audit_page は 10 分、audit_site と audit_urls は 25 分) より長い。
// keyboard_focus を始めるところで、ツールの上限を 3 秒後に早める。
// その前の検査 (axe、reflow、text_spacing) は上限に関係なく終わり、keyboard_focus は上限で打ち切られ、
// そのあとの検査 (interaction、link_purpose) は時間がないので実行しない。読み込みの速さによらず、同じところで切れる。

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const HANG = fixture("md5-tab-hang.html");
const PLAIN = fixture("md5-plain.html");
/** 修正の前は、上限で打ち切られた検査が呼び出し全体を失敗させる。テストが何分も待たないよう、テストにも上限を設ける。 */
const TEST_TIMEOUT = { timeout: 120_000 };

/** keyboard_focus を始めるところで、呼び出しの上限を 3 秒後に早めて run を実行する。 */
function hangingAtKeyboardFocus<T>(run: () => Promise<T>): Promise<T> {
  let shortened = false;
  return withDeadline(60 * 60_000, () =>
    withProgress((_, message) => {
      if (shortened || !message.includes("keyboard_focus")) return;
      shortened = true;
      currentDeadline()?.endIn(3000);
    }, run),
  );
}

function notesOf(result: AuditResult, check: string): string {
  return (result.results.find((each) => each.check === check)?.notes ?? []).join("\n");
}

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

test("audit_urls: 時間の上限は呼び出しの全体で 1 つ。上限で検査しなかった URL は not_audited で、開けなかったとはしない", TEST_TIMEOUT, async () => {
  const result = await hangingAtKeyboardFocus(() => auditUrls({ urls: [HANG, PLAIN], motion: false }));
  assert.deepEqual(
    result.pages.map((page) => page.outcome),
    ["audited", "not_audited"],
  );
  const [first, second] = result.pages;
  // 1 つ目の URL は、打ち切った検査を除いて結果が残る。
  assert.ok(first?.findings?.some((finding) => finding.sc.id === "1.1.1" && finding.severity === "fail"));
  assert.deepEqual(first?.incomplete?.map((each) => each.check), ["keyboard_focus", "interaction", "link_purpose"]);
  assert.match((first?.notes ?? []).join("\n"), /keyboard_focus.*時間の上限/);
  assert.equal(second?.reason, "deadline");
  assert.equal(result.summary.pages.could_not_open, 0);
  // 上限は、予算の既定の 15 分に、1 ページ分の 10 分を足した 25 分。
  assert.match(result.notes.join("\n"), /呼び出しの時間の上限 \(25 分\) に達したので、1 件の URL は検査していません/);
});

test("audit_site: 時間の上限は呼び出しの全体で 1 つ。上限で検査しなかったページは、検査していないページとして残す", TEST_TIMEOUT, async () => {
  const result = await hangingAtKeyboardFocus(() => auditSite({ url: HANG, urls: [PLAIN], motion: false }));
  assert.equal(result.pages.length, 2);
  const [first, second] = result.pages;
  // 起点のページは検査した。打ち切った検査を除いて、指摘が残る。
  assert.equal(first?.audited, true);
  assert.ok(first?.findings.some((finding) => finding.sc.id === "1.1.1" && finding.severity === "fail"));
  assert.deepEqual(first?.incomplete?.map((each) => each.check), ["keyboard_focus", "interaction", "link_purpose"]);
  // 2 ページ目は、時間がないので検査していない。失敗したとはしない。
  assert.equal(second?.audited, false);
  assert.equal(second?.outOfTime, true);
  const notes = (result.notes ?? []).join("\n");
  assert.match(notes, /呼び出しの時間の上限 \(25 分\) を使い切ったため、1 ページは検査していません/);
  assert.doesNotMatch(notes, /検査の途中で失敗した/);
  assert.notEqual(result.conformance.verdict, "no_failure_found");
});
