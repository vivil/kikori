import assert from "node:assert/strict";
import { test } from "node:test";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import type { CheckResult, Finding } from "../packages/core/src/types.js";

const fixtures = new URL("../../test/fixtures/", import.meta.url);
const fixture = (name: string): string => new URL(name, fixtures).href;
const of = (result: CheckResult, selector: string): Finding[] => result.findings.filter((f) => f.sc.id === "3.2.2" && f.selector === selector);

// 値を変えるとページが移る欄で、欄に結び付いた説明がないとき。
// 知らせになりうる文章が 1 つもなければ不適合、あれば要確認にして、その文章を添える (達成方法 G13)。

test("3.2.2: 欄の前にリンク、ナビ、ボタン、欄のラベル、隠した文章しかなければ、不適合にする", async () => {
  const result = await checkInteraction({ url: fixture("a8-l7-322-no-notice.html") });
  const found = of(result, "#lang");
  assert.deepEqual(found.map((f) => f.severity), ["fail"]);
  assert.equal(found[0]?.details?.noticeCandidates, 0);
  assert.equal(found[0]?.details?.nearbyText, undefined);
});

test("3.2.2: 欄に結び付いていない文章が欄の前にあれば、要確認にして、その文章を添える", async () => {
  const result = await checkInteraction({ url: fixture("a8-l7-322-text-before.html") });
  const found = of(result, "#lang");
  assert.deepEqual(found.map((f) => f.severity), ["review"]);
  // 欄自身のラベルと、リンク、ナビの文字は、添える文章に入れない。
  assert.equal(found[0]?.details?.nearbyText, "次の一覧で言語を選ぶと、すぐにその言語のページへ移ります。");
});

test("3.2.2: 開いた shadow root の中の文章も、知らせの候補に数える", async () => {
  const result = await checkInteraction({ url: fixture("a8-l7-322-shadow-text.html") });
  const found = of(result, "#lang");
  assert.deepEqual(found.map((f) => f.severity), ["review"]);
  assert.match(String(found[0]?.details?.nearbyText), /ページが移ります/);
});

test("3.2.2: SVG の text の文章も、知らせの候補に数える", async () => {
  const result = await checkInteraction({ url: fixture("a8-l7-322-svg-text.html") });
  const found = of(result, "#lang");
  assert.deepEqual(found.map((f) => f.severity), ["review"]);
  assert.match(String(found[0]?.details?.nearbyText), /ページが移ります/);
});

test("3.2.2: 欄より後でも、同じ form の中の文章は、知らせの候補に数える", async () => {
  const result = await checkInteraction({ url: fixture("a8-l7-322-form-after.html") });
  const found = of(result, "#lang");
  assert.deepEqual(found.map((f) => f.severity), ["review"]);
  assert.match(String(found[0]?.details?.nearbyText), /ページが移ります/);
});

test("3.2.2: form の外にある、欄より後の文章は、知らせの候補に数えない", async () => {
  const result = await checkInteraction({ url: fixture("a8-l7-322-after-outside.html") });
  const found = of(result, "#lang");
  assert.deepEqual(found.map((f) => f.severity), ["fail"]);
});

test("3.2.2: 欄自身のラベルが、名前より長い文の形で知らせを書いていれば、要確認にする", async () => {
  const result = await checkInteraction({ url: fixture("a8-l7-322-label-notice.html") });
  const found = of(result, "#lang");
  assert.deepEqual(found.map((f) => f.severity), ["review"]);
  assert.match(String(found[0]?.details?.nearbyText), /選ぶと、すぐにそのページへ移ります/);
});

test("3.2.2: 閉じたパネルの中にあって、位置を確かめられない欄は、不適合にしない", async () => {
  const result = await checkInteraction({ url: fixture("a8-l7-322-hidden-panel.html") });
  const found = of(result, "#lang");
  assert.ok(found.every((f) => f.severity !== "fail"), JSON.stringify(found.map((f) => f.severity)));
});

test("3.2.2: shadow root の直下の文字も、知らせの候補に数える", async () => {
  const result = await checkInteraction({ url: fixture("a8-l7-322-shadow-root-text.html") });
  const found = of(result, "#lang");
  assert.deepEqual(found.map((f) => f.severity), ["review"]);
  assert.match(String(found[0]?.details?.nearbyText), /ページが移ります/);
});

test("3.2.2: 欄の placeholder も、知らせの候補に数える", async () => {
  const result = await checkInteraction({ url: fixture("a8-l7-322-placeholder.html") });
  const found = of(result, "#q");
  assert.ok(found.length > 0, JSON.stringify(result.findings.map((f) => f.sc.id)));
  assert.ok(found.every((f) => f.severity === "review"), JSON.stringify(found.map((f) => f.severity)));
});
