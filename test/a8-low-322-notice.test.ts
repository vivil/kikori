import assert from "node:assert/strict";
import { test } from "node:test";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import type { CheckResult, Finding } from "../packages/core/src/types.js";

const fixtures = new URL("../../test/fixtures/", import.meta.url);
const fixture = (name: string): string => new URL(name, fixtures).href;
const of = (result: CheckResult, selector: string): Finding[] => result.findings.filter((f) => f.sc.id === "3.2.2" && f.selector === selector);

// 値を変えるとページが移る欄で、欄に結び付いた説明がないとき。
// どれも要確認にする。知らせになりうる文章があれば添え、1 つもなければ noticeCandidates: 0 で伝える (達成方法 G13)。

test("3.2.2: 欄の前にリンク、ナビ、ボタン、欄のラベル、隠した文章しかなければ、候補がないと伝える", async () => {
  const result = await checkInteraction({ url: fixture("a8-l7-322-no-notice.html") });
  const found = of(result, "#lang");
  assert.deepEqual(found.map((f) => f.severity), ["review"]);
  assert.match(found[0]?.message ?? "", /見つかりませんでした/);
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

test("3.2.2: form の外でも、同じ区画の欄より後の文章は、知らせの候補に数える", async () => {
  const result = await checkInteraction({ url: fixture("a8-l7-322-after-outside.html") });
  const found = of(result, "#lang");
  assert.deepEqual(found.map((f) => f.severity), ["review"]);
  assert.match(String(found[0]?.details?.nearbyText), /ページが移ります/);
});

test("3.2.2: 欄自身のラベルが、名前より長い文の形で知らせを書いていれば、要確認にする", async () => {
  const result = await checkInteraction({ url: fixture("a8-l7-322-label-notice.html") });
  const found = of(result, "#lang");
  assert.deepEqual(found.map((f) => f.severity), ["review"]);
  assert.match(String(found[0]?.details?.nearbyText), /選ぶと、すぐにそのページへ移ります/);
});

test("3.2.2: 閉じたパネルの中にあって、位置を確かめられない欄では、候補がないとは言わない", async () => {
  const result = await checkInteraction({ url: fixture("a8-l7-322-hidden-panel.html") });
  const found = of(result, "#lang");
  assert.ok(found.every((f) => f.severity === "review" && f.details?.noticeCandidates === undefined), JSON.stringify(found));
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

// 確かめる人が見落とさないよう、ほかの形の知らせも候補に数える。
for (const [name, file, text] of [
  ["aria-labelledby の 2 つめ以降が指す文章", "a8-l8-322-labelledby.html", /選ぶと移ります/],
  ["値が空の最初の選択肢", "a8-l8-322-first-option.html", /選ぶとすぐに移ります/],
  ["画像の代替テキスト", "a8-l8-322-image-alt.html", /選ぶとすぐに移ります/],
  ["::before で足した文字", "a8-l8-322-pseudo.html", /選ぶとすぐに移ります/],
  ["3 語以上の短いラベル", "a8-l8-322-short-label-en.html", /Country reloads page/],
  ["body 直下の親の中にある、欄より後の文章", "a8-l9-322-box-body-child.html", /選ぶとすぐに移ります/],
  ["3 段上までの祖先の中にある、欄より後の文章", "a8-l9-322-box-three-levels.html", /選ぶとすぐに移ります/],
  ["日本語 5 文字の短い予告ラベル", "a8-l9-322-short-ja-notice.html", /選ぶと移動/],
  ["value 属性がない <option disabled selected>", "a8-l9-322-disabled-selected-option.html", /選ぶとすぐに移ります/],
  ["img の aria-label", "a8-l9-322-img-aria-label.html", /選ぶとすぐに移ります/],
  ["svg の子の title", "a8-l9-322-svg-title.html", /選ぶとすぐに移ります/],
  ['role="img" の aria-labelledby', "a8-l9-322-role-img-labelledby.html", /選ぶとすぐに移ります/],
  ["見える iframe があるページの近くの文章", "a8-l9-322-iframe-with-text.html", /すぐにその言語のページへ移ります/],
  ["ほかの入力欄を含む祖先の中にある後ろの文章", "a8-l9-322-box-other-field.html", /選ぶとすぐに移ります/],
  ['aria-hidden="true" の中の擬似要素', "a8-l9-322-pseudo-ignore.html", /選ぶとすぐに移ります/],
  ["閉じた shadow root があるページの近くの文章", "a8-l9-322-closed-shadow-with-text.html", /すぐにその言語のページへ移ります/],
] as const) {
  test(`3.2.2: ${name}も、知らせの候補に数えて、要確認にする`, async () => {
    const result = await checkInteraction({ url: fixture(file) });
    const found = of(result, "#lang");
    assert.deepEqual(found.map((f) => f.severity), ["review"]);
    assert.match(String(found[0]?.details?.nearbyText), text);
  });
}

for (const [name, file] of [
  ["英語 2 語の欄名と短い alt・短い最初の選択肢", "a8-l9-322-short-names-none.html"],
  ["日本語 4 文字の欄名と短い alt・aria-labelledby・最初の選択肢", "a8-l9-322-short-ja-none.html"],
  ["欄を包む <label> の中の選択肢の文字", "a8-l9-322-wrapping-label.html"],
  ["ラベルと同じ文字の aria-label と重複する aria-labelledby", "a8-l9-322-duplicate-aria-label.html"],
  ["欄自身や欄を含む要素を指す aria-labelledby", "a8-l9-322-labelledby-self-ancestor.html"],
  ["文字も数字も含まない記号だけの文字ノード", "a8-l9-322-symbol-only.html"],
  ["見えない iframe しかないページ", "a8-l9-322-hidden-iframe.html"],
] as const) {
  test(`3.2.2: ${name}は候補に数えず、候補がないと伝える`, async () => {
    const result = await checkInteraction({ url: fixture(file) });
    const found = of(result, "#lang");
    assert.deepEqual(found.map((f) => f.severity), ["review"], JSON.stringify(found));
    assert.equal(found[0]?.details?.noticeCandidates, 0);
  });
}

for (const [name, file] of [
  ["閉じた shadow root", "a8-l8-322-closed-shadow.html"],
  ["見えている iframe", "a8-l8-322-iframe.html"],
] as const) {
  test(`3.2.2: ${name}があって中の文章を読めず、近くの候補もないページでは、読んでいないと伝える`, async () => {
    const result = await checkInteraction({ url: fixture(file) });
    const found = of(result, "#lang");
    assert.deepEqual(found.map((f) => f.severity), ["review"]);
    // 見つけた文章がないので、nearbyText は添えず、確かめていないことを書く。
    assert.equal(found[0]?.details?.nearbyText, undefined);
    assert.equal(found[0]?.details?.noticeCandidates, undefined);
    assert.match(found[0]?.message ?? "", /確かめていません/);
  });
}
