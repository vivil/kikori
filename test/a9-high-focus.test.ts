import assert from "node:assert/strict";
import { test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { summarizeCriteria } from "../packages/core/src/summary.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

test("2.4.12: 折り返したリンクや段をまたいだリンクの隣にある文字を、隠している要素とは数えない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a9-focus-wrapped-links.html") });
  const obscured = result.findings.filter((f) => f.sc.id === "2.4.12" || f.sc.id === "2.4.11");
  // 本当に隠れている所は、これまでどおり不適合にする。
  assert.deepEqual(obscured.map((f) => [f.sc.id, f.severity, f.selector, f.details?.["obscuredBy"]]), [["2.4.12", "fail", "#hidden-part", "#cover"]]);
  assert.ok(result.checked.includes("2.4.12"));
});

test("フォーカス: ラジオボタンの組と、Tab を留めない aria-modal の囲みがあっても、巡り終えた走査の結果を捨てない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a9-focus-radio-banner.html") });
  const sequence = (result.data?.["sequence"] as { selector: string }[]).map((s) => s.selector);
  assert.deepEqual(sequence, ["#r1", "#terms", "#accept"]);
  assert.equal(result.data?.["completedCycle"], true);
  for (const id of ["2.1.2", "2.4.3", "2.4.7", "2.4.11", "2.4.12", "2.4.13", "3.2.1"]) assert.ok(result.checked.includes(id), id);
  assert.equal(result.unexamined, undefined);
  assert.ok(!(result.notes ?? []).some((note) => note.includes("開いているモーダルダイアログ")), result.notes?.join("\n"));
});

test("2.4.11 と 2.4.12: 戻る向きの走査を途中で終えたら、指摘がなくても、どちらも確かめたことにしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a9-focus-many-links-header.html") });
  assert.deepEqual(result.findings.filter((f) => ["2.4.11", "2.4.12"].includes(f.sc.id)), []);
  for (const id of ["2.4.11", "2.4.12"]) {
    assert.ok(!result.checked?.includes(id), id);
    assert.ok(result.unexamined?.some((each) => each.id === id && /Shift\+Tab/.test(each.what)), id);
    const row = summarizeCriteria([result], "AAA").criteria.find((each) => each.id === id);
    assert.equal(row?.status, "not_checked", id);
    assert.match(row?.note ?? "", /Shift\+Tab/, id);
  }
});

test("2.4.13: 段をまたいで分かれたブロックのリンクに必要な面積を、両方の段を囲む大きさから求めない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a9-focus-split-block.html") });
  assert.deepEqual(result.findings.filter((f) => f.sc.id === "2.4.13").map((f) => f.selector), ["#thin"]);
});
