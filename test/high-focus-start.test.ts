import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { configure, getSettings } from "../src/config.js";
import type { CheckResult, Finding } from "../packages/core/src/types.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const original = getSettings();
const of = (result: CheckResult, sc: string, selector?: string): Finding[] => result.findings.filter((f) => f.sc.id === sc && (selector === undefined || f.selector === selector));
const sequenceOf = (result: CheckResult): string[] => (result.data?.sequence as { selector: string }[]).map((s) => s.selector);
const unexaminedIds = (result: CheckResult): string[] => [...new Set((result.unexamined ?? []).map((u) => u.id))].sort();

before(() => configure({ ...original, lang: "ja" }));
after(() => configure(original));

// 読み込んだときにフォーカスがある要素から走査を始めると、文書の終わりのあとで先頭へ戻らないと、その要素より前の要素に届かない。
test("2.4.7: autofocus の欄より前にある要素も、先頭へ戻って調べる", async () => {
  const result = await checkKeyboardFocus({ url: fixture("hi-focus-autofocus-after-header.html") });
  // Tab キーは #q の次から進み、最後の要素のあとで先頭へ戻る。#q には、先頭から Tab キーで着いたときに調べる。
  assert.deepEqual(sequenceOf(result), ["#go", "#h1", "#h2", "#q"]);
  assert.equal(of(result, "2.4.7", "#h1")[0]?.severity, "fail");
  assert.equal(of(result, "2.4.7", "#h2")[0]?.severity, "fail");
  assert.deepEqual(of(result, "2.4.7", "#q"), []);
  assert.deepEqual(of(result, "2.1.2"), []);
  // 先頭へ戻ったことを、見た目の上で前の要素より上に戻ったとは言わない。
  assert.deepEqual(of(result, "2.4.3"), []);
  assert.equal(result.data?.completedCycle, true);
  assert.equal(result.data?.initialFocus, "#q");
  assert.ok(result.notes?.some((note) => note.includes("#q") && note.includes("先頭へ戻って")), JSON.stringify(result.notes));
  assert.equal(result.unexamined, undefined);
});

test("2.4.7: autofocus でフォーカスを受けた要素そのものも、フォーカス表示を調べる", async () => {
  const result = await checkKeyboardFocus({ url: fixture("hi-focus-autofocus-bad.html") });
  assert.deepEqual(sequenceOf(result), ["#g1", "#g2", "#bad"]);
  assert.equal(of(result, "2.4.7", "#bad")[0]?.severity, "fail");
  assert.deepEqual(of(result, "2.1.2"), []);
  assert.deepEqual(of(result, "2.4.3"), []);
  assert.deepEqual(of(result, "2.4.7", "#g1"), []);
  assert.equal(result.data?.completedCycle, true);
});

test("2.4.7: showModal() がフォーカスを移した要素も、モーダルの中で調べる", async () => {
  const result = await checkKeyboardFocus({ url: fixture("hi-focus-modal-at-load.html") });
  const sequence = sequenceOf(result);
  assert.ok(sequence.includes("#accept") && sequence.includes("#close"), JSON.stringify(sequence));
  assert.equal(of(result, "2.4.7", "#accept")[0]?.severity, "fail");
  assert.deepEqual(of(result, "2.1.2"), []);
  // 裏のページには届いていない。調べていないことを補足し、表示がないとは言わない。
  assert.ok(!sequence.includes("#behind1"));
  assert.deepEqual(of(result, "2.4.7", "#behind1"), []);
  assert.deepEqual(unexaminedIds(result), ["2.1.1", "2.1.2", "2.4.11", "2.4.12", "2.4.13", "2.4.3", "2.4.7", "3.2.1"]);
  assert.deepEqual(result.checked, []);
});

test("読み込んだときにフォーカスがなければ、これまでどおり先頭から一巡する", async () => {
  const result = await checkKeyboardFocus({ url: fixture("hi-focus-no-initial.html") });
  assert.deepEqual(sequenceOf(result), ["#h1", "#q", "#go"]);
  assert.equal(of(result, "2.4.7", "#h1")[0]?.severity, "fail");
  assert.equal(result.data?.completedCycle, true);
  assert.equal(result.data?.initialFocus, undefined);
});

test("スクリプトが Tab で止まらない見出しにフォーカスを移していても、先頭へ戻って一巡し、見出しは調べない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("hi-focus-script-heading.html") });
  const sequence = sequenceOf(result);
  assert.deepEqual([...sequence].sort(), ["#g1", "#g2", "#h1"], JSON.stringify(sequence));
  assert.equal(of(result, "2.4.7", "#h1")[0]?.severity, "fail");
  assert.deepEqual(of(result, "2.4.7", "#title"), []);
  assert.deepEqual(of(result, "2.1.2"), []);
  assert.equal(result.data?.completedCycle, true);
  assert.equal(result.data?.initialFocus, "#title");
});

test("2.4.7: :focus-visible で表示を出すページでは、autofocus の欄を不適合にしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("hi-focus-autofocus-visible.html") });
  assert.ok(sequenceOf(result).includes("#q"));
  assert.ok(sequenceOf(result).includes("#h1"));
  assert.deepEqual(of(result, "2.4.7").filter((f) => f.severity === "fail"), []);
});

test("2.4.7: autofocus のボタンも、showModal() が移した先のボタンも、:focus-visible で表示を出すなら不適合にしない", async () => {
  const button = await checkKeyboardFocus({ url: fixture("hi-focus-autofocus-visible-button.html") });
  assert.deepEqual(sequenceOf(button), ["#later", "#h1", "#start"]);
  assert.deepEqual(of(button, "2.4.7"), []);
  const modal = await checkKeyboardFocus({ url: fixture("hi-focus-modal-visible.html") });
  assert.ok(sequenceOf(modal).includes("#accept"), JSON.stringify(sequenceOf(modal)));
  assert.deepEqual(of(modal, "2.4.7"), []);
  assert.deepEqual(of(modal, "2.1.2"), []);
});

test("2.1.2: autofocus の欄がページで唯一の部品でも、閉じ込めとはしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("hi-focus-autofocus-only.html") });
  assert.deepEqual(sequenceOf(result), ["#q"]);
  assert.deepEqual(of(result, "2.1.2"), []);
  assert.equal(result.data?.completedCycle, true);
});

test("2.4.11: 先頭へ戻って一巡したあとも、Shift+Tab で戻る向きの隠れを、autofocus の要素より後ろまで調べる", async () => {
  const result = await checkKeyboardFocus({ url: fixture("hi-focus-fixed-header-autofocus.html") });
  assert.equal(result.data?.completedCycle, true);
  const backward = of(result, "2.4.11").filter((f) => f.details?.direction === "backward");
  // 固定ヘッダーのない場合と同じ要素が隠れる。#pe は、autofocus の #pc より後ろにある。
  assert.deepEqual(backward.map((f) => f.selector), ["#pe", "#pb"]);
  assert.ok(backward.every((f) => f.severity === "fail"));
});

test("2.4.7: 読み込んだ少しあとにタイマーがフォーカスを移しても、その欄より前の要素を調べる", async () => {
  const result = await checkKeyboardFocus({ url: fixture("hi-focus-timer.html") });
  assert.deepEqual(sequenceOf(result), ["#go", "#h1", "#q"]);
  assert.equal(of(result, "2.4.7", "#h1")[0]?.severity, "fail");
  assert.equal(result.data?.initialFocus, "#q");
  assert.equal(result.data?.completedCycle, true);
});

test("maxSteps: 先頭へ戻る前に上限に達したら、一巡したとは言わず、調べていない要素があると補足する", async () => {
  const result = await checkKeyboardFocus({ url: fixture("hi-focus-autofocus-after-header.html"), maxSteps: 2 });
  assert.equal(result.data?.completedCycle, false);
  assert.ok(!sequenceOf(result).includes("#h1"));
  assert.ok(unexaminedIds(result).includes("2.4.7"));
  assert.ok(result.notes?.some((note) => note.includes("maxSteps")), JSON.stringify(result.notes));
  // 走査を始めた #q より前の要素にも届いていないと述べる。
  assert.ok(result.unexamined?.every((gap) => gap.what.includes("#q")), JSON.stringify(result.unexamined));
});
