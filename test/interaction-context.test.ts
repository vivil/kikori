import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { CheckResult, Finding } from "../packages/core/src/types.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { serveFixtures } from "./helpers/fixture-server.js";
import { FORM_CRITERIA, fixture, fixtures, linesOf, notes, of, result, severityAndSelector } from "./helpers/support.js";

const served = serveFixtures();

// 閃光とメディアの検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();

const of322 = (result: CheckResult, selector: string): Finding[] => result.findings.filter((f) => f.sc.id === "3.2.2" && f.selector === selector);

/** 3.2.2 の指摘と、移動を始めたイベント。原因が分からなければ undefined */
const causes = (result: CheckResult) => result.findings.filter((f) => f.sc.id === "3.2.2").map((f) => [f.selector, (f.details?.["movedTo"] as { trigger?: string } | undefined)?.trigger]);

// 値を変えるとページが移る欄で、欄に結び付いた説明がないとき。
// どれも要確認にする。知らせになりうる文章があれば添え、1 つもなければ noticeCandidates: 0 で伝える (達成方法 G13)。

test("3.2.2: 欄の前にリンク、ナビ、ボタン、欄のラベル、隠した文章しかなければ、候補がないと伝える", async () => {
  const result = await checkInteraction({ url: fixture("a8-l7-322-no-notice.html") });
  const found = of322(result, "#lang");
  assert.deepEqual(found.map((f) => f.severity), ["review"]);
  assert.match(found[0]?.message ?? "", /見つかりませんでした/);
  assert.equal(found[0]?.details?.noticeCandidates, 0);
  assert.equal(found[0]?.details?.nearbyText, undefined);
});

test("3.2.2: 欄に結び付いていない文章が欄の前にあれば、要確認にして、その文章を添える", async () => {
  const result = await checkInteraction({ url: fixture("a8-l7-322-text-before.html") });
  const found = of322(result, "#lang");
  assert.deepEqual(found.map((f) => f.severity), ["review"]);
  // 欄自身のラベルと、リンク、ナビの文字は、添える文章に入れない。
  assert.equal(found[0]?.details?.nearbyText, "次の一覧で言語を選ぶと、すぐにその言語のページへ移ります。");
});

test("3.2.2: 開いた shadow root の中の文章も、知らせの候補に数える", async () => {
  const result = await checkInteraction({ url: fixture("a8-l7-322-shadow-text.html") });
  const found = of322(result, "#lang");
  assert.deepEqual(found.map((f) => f.severity), ["review"]);
  assert.match(String(found[0]?.details?.nearbyText), /ページが移ります/);
});

test("3.2.2: SVG の text の文章も、知らせの候補に数える", async () => {
  const result = await checkInteraction({ url: fixture("a8-l7-322-svg-text.html") });
  const found = of322(result, "#lang");
  assert.deepEqual(found.map((f) => f.severity), ["review"]);
  assert.match(String(found[0]?.details?.nearbyText), /ページが移ります/);
});

test("3.2.2: 欄より後でも、同じ form の中の文章は、知らせの候補に数える", async () => {
  const result = await checkInteraction({ url: fixture("a8-l7-322-form-after.html") });
  const found = of322(result, "#lang");
  assert.deepEqual(found.map((f) => f.severity), ["review"]);
  assert.match(String(found[0]?.details?.nearbyText), /ページが移ります/);
});

test("3.2.2: form の外でも、同じ区画の欄より後の文章は、知らせの候補に数える", async () => {
  const result = await checkInteraction({ url: fixture("a8-l7-322-after-outside.html") });
  const found = of322(result, "#lang");
  assert.deepEqual(found.map((f) => f.severity), ["review"]);
  assert.match(String(found[0]?.details?.nearbyText), /ページが移ります/);
});

test("3.2.2: 欄自身のラベルが、名前より長い文の形で知らせを書いていれば、要確認にする", async () => {
  const result = await checkInteraction({ url: fixture("a8-l7-322-label-notice.html") });
  const found = of322(result, "#lang");
  assert.deepEqual(found.map((f) => f.severity), ["review"]);
  assert.match(String(found[0]?.details?.nearbyText), /選ぶと、すぐにそのページへ移ります/);
});

test("3.2.2: 閉じたパネルの中にあって、位置を確かめられない欄では、候補がないとは言わない", async () => {
  const result = await checkInteraction({ url: fixture("a8-l7-322-hidden-panel.html") });
  const found = of322(result, "#lang");
  assert.ok(found.every((f) => f.severity === "review" && f.details?.noticeCandidates === undefined), JSON.stringify(found));
});

test("3.2.2: shadow root の直下の文字も、知らせの候補に数える", async () => {
  const result = await checkInteraction({ url: fixture("a8-l7-322-shadow-root-text.html") });
  const found = of322(result, "#lang");
  assert.deepEqual(found.map((f) => f.severity), ["review"]);
  assert.match(String(found[0]?.details?.nearbyText), /ページが移ります/);
});

test("3.2.2: 欄の placeholder も、知らせの候補に数える", async () => {
  const result = await checkInteraction({ url: fixture("a8-l7-322-placeholder.html") });
  const found = of322(result, "#q");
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
    const found = of322(result, "#lang");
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
    const found = of322(result, "#lang");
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
    const found = of322(result, "#lang");
    assert.deepEqual(found.map((f) => f.severity), ["review"]);
    // 見つけた文章がないので、nearbyText は添えず、確かめていないことを書く。
    assert.equal(found[0]?.details?.nearbyText, undefined);
    assert.equal(found[0]?.details?.noticeCandidates, undefined);
    assert.match(found[0]?.message ?? "", /確かめていません/);
  });
}

test("3.2.2: 遅れて始まった移動を、次に試した欄のせいにしない", async () => {
  for (const wait of [0, 400, 800]) {
    const result = await checkInteraction({ url: `${fixture("a9-move-delayed-select.html")}?wait=${wait}` });
    assert.deepEqual(linesOf(result, "3.2.2"), ["3.2.2 review #country"], `${wait} ms`);
    const found = result.findings.find((f) => f.sc.id === "3.2.2")!;
    assert.match(String(found.details?.["nearbyText"]), /takes you to the store/);
    // 検査が付けた印は、結果に出さない。
    assert.deepEqual(Object.keys(found.details?.["movedTo"] as object), ["url", "method", "trigger", "target", "held"]);
  }
});

test("3.2.1 と 3.2.5: フォーカスの出入りから遅れて始まった移動を、次の欄のせいにしない", async () => {
  const blur = await checkInteraction({ url: `${fixture("a9-move-delayed-blur-focus.html")}?on=blur` });
  assert.deepEqual(linesOf(blur, "3.2.1", "3.2.2", "3.2.5").sort(), ["3.2.1 review #one", "3.2.5 fail #one"]);
  const focus = await checkInteraction({ url: `${fixture("a9-move-delayed-blur-focus.html")}?on=focus` });
  assert.deepEqual(linesOf(focus, "3.2.1", "3.2.2", "3.2.5"), ["3.2.1 fail #one"]);
});

test("3.2.2: 800 ミリ秒遅れる移動も見落とさず、続く欄の本当の違反も調べる", async () => {
  const result = await checkInteraction({ url: fixture("a9-move-two-fields.html") });
  assert.deepEqual(linesOf(result, "3.2.2").map((each) => each.split(" ")[2]).sort(), ["#one", "#two"]);
});

test("3.2.2: 打った文字が次の欄に入って移動が始まったら、文字の入った欄を 1 回だけ挙げる", async () => {
  const result = await checkInteraction({ url: fixture("a9-move-split-code.html") });
  assert.deepEqual(linesOf(result, "3.2.2").map((each) => each.split(" ")[2]), ["#part-2"]);
});

test("2.1.4: 遅れて移動するショートカットを、そのキーの名前で挙げ、3.2.2 には数えない", async () => {
  const result = await checkInteraction({ url: fixture("a9-move-key-delayed.html") });
  const keys = result.findings.filter((f) => f.sc.id === "2.1.4");
  assert.deepEqual(keys.map((f) => f.details?.["keys"]), [["Z"]]);
  assert.deepEqual(linesOf(result, "3.2.2"), []);
});

test("3.2.2: 取り消した送信のあとに始まった読み込み直しを、欄のせいにしない", async () => {
  const result = await checkInteraction({ url: fixture("a9-move-cancelled-submit.html") });
  // 読み込み直しは欄を変えた直後に起きるので、原因の分からない移動としては伝える。
  assert.deepEqual(result.findings.filter((f) => f.sc.id === "3.2.2").map((f) => [f.severity, f.details?.["trigger"]]), [["review", "unknown"]]);
});

// 3: 新しいウィンドウは、フォーカスの処理の中で開いたときだけ、3.2.1 の不適合にする。
test("3.2.1: フォーカスの処理が開いたウィンドウは不適合、関係のないタイマーで開いたウィンドウは要確認", async () => {
  const result = await checkInteraction({ url: `${served.origin}/md4-window-focus.html` });
  assert.deepEqual(of(result, "3.2.1", "#direct").map((f) => f.severity), ["fail"]);
  // フォーカスの処理がタイマーで遅らせて開いたウィンドウも、フォーカスを移しただけで開いている。
  assert.deepEqual(of(result, "3.2.1", "#later").map((f) => f.severity), ["fail"]);
  const chance = of(result, "3.2.1", "#chance");
  assert.deepEqual(chance.map((f) => f.severity), ["review"]);
  assert.equal(chance[0]!.details?.trigger, "unknown");
  // 値を変えた処理が開いたとも言わない。
  for (const selector of ["#later", "#chance"]) assert.deepEqual(of(result, "3.2.2", selector), []);
});

// 4: 入力欄を試したあとは、値を元に戻す。次の欄は、元の状態のページで試す。
test("3.2.2: 前の欄に入れた値を残さず、次の欄の変化をその欄のせいにしない (文字の欄)", async () => {
  const result = await checkInteraction({ url: `${served.origin}/md4-restore-text.html` });
  // このページの移動は、キーワード欄に値が入っているときにだけ起きる。
  // 欄を 1 つずつ試す方法では、その状態を作らないので、このテストでは 3.2.2 を確かめたとは言わない。
  // ここで固定するのは「前の欄の値が残っていたら起きるはずの移動が、起きていない」ことだけ。
  assert.deepEqual(of(result, "3.2.2"), []);
});

test("3.2.2: チェックボックスとラジオボタンを元に戻してから、次の欄を試す", async () => {
  const result = await checkInteraction({ url: `${served.origin}/md4-restore-toggle.html` });
  assert.deepEqual(of(result, "3.2.2", "#coupon"), []);
  assert.deepEqual(of(result, "3.2.2", "#note"), []);
});

// 2: 上限で切ったときは、補足に書く。入力欄を試しきれなかったときは、3.2.2 を確かめたことにしない。
test("上限: 要確認を上限で切ったときは補足に書き、試していない入力欄が残れば 3.2.2 を確かめたことにしない", async () => {
  const result = await checkInteraction({ url: `${served.origin}/md4-caps.html` });
  const text = notes(result);
  assert.equal(of(result, "4.1.3").length, 15);
  assert.match(text, /4\.1\.3: .*15 件を超えた/);
  assert.equal(of(result, "3.2.5").filter((f) => f.selector.includes("out-")).length, 15);
  assert.match(text, /3\.2\.5: .*15 件を超えた/);
  assert.equal(of(result, "3.3.8").length, 15);
  assert.match(text, /3\.3\.8 と 3\.3\.9: .*15 件を超えた/);
  assert.equal(of(result, "2.5.1").length, 15);
  assert.match(text, /2\.5\.1: .*15 件を超えた/);
  assert.match(text, /入力欄は、種類ごとに先頭の 10 個だけを試しました。残りの 2 個/);
  assert.ok(!result.checked?.includes("3.2.2"));
});

test("3.2.2: 欄に結び付いた説明がなくても、値を変えると移る欄は、不適合ではなく要確認にする", async () => {
  const result = await checkInteraction({ url: fixture("rv-int-onchange.html") });
  const found = of(result, "3.2.2", "#lang");
  assert.deepEqual(found.map((f) => f.severity), ["review"]);
  assert.equal(found[0]?.details?.description, undefined);
  assert.match(found[0]!.message, /近く/);
});

describe("実験的な機能を有効にしたとき: flashes, media", () => {
  before(() => setWebSettings({ ...original, experimental: ["flashes", "media"] }));
  after(() => setWebSettings(original));

test("H-11: 開いた shadow root の中のフォームを数え、貼り付けを取り消すパスワードの欄を指摘する。中の欄は試していないので 3.2.2 は確かめたことにしない", async () => {
  const result = await checkInteraction({ url: fixture("a5h-shadow-form.html") });
  assert.deepEqual((result.inapplicable ?? []).filter((id) => FORM_CRITERIA.includes(id)), []);
  // パスワードの欄は、ホストからつないだセレクタで名指し、取り消せる paste イベントを送って確かめる。
  assert.deepEqual(severityAndSelector(of(result, "3.3.8")), ["review #login >> #pw"]);
  assert.equal(of(result, "3.3.8")[0]?.details?.pasteIntercepted, true);
  // 認知機能のテストは shadow root の中を探していないので、3.3.8 と 3.3.9 も確かめたことにしない。
  assert.ok(!result.checked.includes("3.3.8") && !result.checked.includes("3.3.9"));
  assert.ok(!result.checked.includes("3.2.2"));
  assert.match(notes(result), /shadow root の中にある入力欄 3 個/);
});

test("H-11: 閉じた shadow root があれば、中に欄があるかもしれないので、フォームの達成基準を該当なしにしない", async () => {
  const result = await checkInteraction({ url: fixture("a5h-closed-form.html") });
  assert.deepEqual((result.inapplicable ?? []).filter((id) => FORM_CRITERIA.includes(id)), []);
  assert.ok(!result.checked.includes("3.2.2"));
  assert.match(notes(result), /閉じた shadow root/);
});

// --- H-20: 試していない種類の入力欄が残るときは、3.2.2 を確かめたことにしない ---

test("H-20: 日付、時刻、範囲、色、パスワードの欄も値を変えて試し、値を変えると移動する欄を 3.2.2 で指摘する", async () => {
  const result = await checkInteraction({ url: fixture("a5h-native-kinds.html") });
  assert.deepEqual(severityAndSelector(of(result, "3.2.2")), ["review #colour", "review #day", "review #pin", "review #time", "review #volume"]);
  assert.ok(result.checked.includes("3.2.2"));
});

test("H-20: contenteditable と role で作った部品は値を変えていないので、3.2.2 を確かめたことにせず、補足に書く", async () => {
  const result = await checkInteraction({ url: fixture("a5h-editable.html") });
  assert.ok(!result.checked.includes("3.2.2"));
  assert.ok(!(result.inapplicable ?? []).includes("3.2.2"));
  assert.match(notes(result), /contenteditable の領域と role で作った部品 2 個は、値を変えて試していない/);
});
});

describe("実験的な機能を有効にしたとき: states, extra-reviews, ja-reading, time-limits", () => {
  before(() => setWebSettings({ ...original, experimental: ["states", "extra-reviews", "ja-reading", "time-limits"] }));
  after(() => setWebSettings(original));

test("L-3.2.2: フォーカスだけでページが移った欄は値を変えていないので、3.2.2 を確かめたことにしない", async () => {
  const result = await checkInteraction({ url: fixture("a8-l2-focus-moves.html") });
  assert.ok(result.findings.some((f) => f.sc.id === "3.2.1" && f.severity === "fail" && f.selector === "#q"), JSON.stringify(result.findings.map((f) => [f.sc.id, f.selector])));
  assert.ok(!result.checked.includes("3.2.2"), JSON.stringify(result.checked));
  assert.ok(result.notes?.some((note) => note.includes("3.2.2") && note.includes("フォーカス")), JSON.stringify(result.notes));
});
});

describe("実験的な機能を有効にしたとき: states", () => {
  before(() => setWebSettings({ ...original, experimental: ["states"] }));
  after(() => setWebSettings(original));

test("3.2.2: 送信を取り消してから submit() で送り直す移動を見落とさない", async () => {
  const result = await checkInteraction({ url: fixture("a9-move-validated-submit.html") });
  assert.deepEqual(causes(result), [["#region", "change"]]);
});

test("3.2.2: 透明な別の欄に入った文字で始まる移動も見落とさない", async () => {
  const result = await checkInteraction({ url: fixture("a9-move-hidden-input.html") });
  assert.deepEqual(causes(result), [["#shown", "input"]]);
});

test("3.2.2: フォーカスを受けて描き直された欄も、値を変えて試す", async () => {
  const result = await checkInteraction({ url: fixture("a9-move-redrawn-select.html") });
  assert.deepEqual(causes(result), [["#region", "change"]]);
});

test("3.2.2: ほかの欄を試したときになくなった欄は、確かめたことにしない", async () => {
  const result = await checkInteraction({ url: fixture("a9-move-removed-field.html") });
  assert.ok(!result.checked.includes("3.2.2"));
  assert.ok(result.notes?.some((note) => note.startsWith("1 個の入力欄は、ほかの欄を試したあとか")), result.notes?.join("\n"));
});

test("3.2.2: フォーカスを受けてなくなる欄は、確かめたことにせず、残りの欄は試す", async () => {
  const result = await checkInteraction({ url: `${fixture("a9-move-removed-field.html")}?on=focus` });
  assert.deepEqual(causes(result), [["#day", "change"]]);
  assert.ok(!result.checked.includes("3.2.2"));
  assert.ok(result.notes?.some((note) => note.startsWith("1 個の入力欄は、ほかの欄を試したあとか")), result.notes?.join("\n"));
});

test("3.2.2: 入力のたびに自動保存を予約するフォームでは、待つ時間に上限を置き、試さなかった欄があると伝える", { timeout: 120_000 }, async () => {
  const began = Date.now();
  const result = await checkInteraction({ url: fixture("a9-move-autosave.html") });
  assert.deepEqual(causes(result), [["#f23", "change"]]);
  assert.ok(!result.checked.includes("3.2.2"));
  assert.ok(result.notes?.some((note) => /残りの \d+ 個の入力欄は、値を変えて試していません/.test(note)), result.notes?.join("\n"));
  // 欄ごとに最後まで待つと、24 個の欄で 50 秒を超える。
  assert.ok(Date.now() - began < 45_000, `${Date.now() - began} ms`);
});

test("3.2.2: ページのタイマーがボタンを押して始めた移動を、試している欄のせいにしない", async () => {
  const result = await checkInteraction({ url: fixture("a9-move-by-timer.html") });
  assert.deepEqual(result.findings.filter((f) => f.sc.id === "3.2.2").map((f) => [f.severity, f.selector, f.details?.["trigger"]]), [["review", "#note", "unknown"]]);
});

test("3.2.2: 描き直されて別の欄が同じ場所に来ても、その欄と取り違えない", async () => {
  const result = await checkInteraction({ url: fixture("a9-move-shifted-rows.html") });
  // 描き直したあとの 2 行目は Postcode で、State ではない。Postcode が始める移動を、State の指摘にしない。
  assert.deepEqual(linesOf(result, "3.2.2"), []);
  assert.ok(!result.checked.includes("3.2.2"));
  assert.ok(result.notes?.some((note) => note.startsWith("3 個の入力欄は、ほかの欄を試したあとか")), result.notes?.join("\n"));
});

test("3.2.2: フォーカスを受けて変わった題名を、値を変えた結果とは数えない", async () => {
  const result = await checkInteraction({ url: fixture("a9-move-title-on-focus.html") });
  assert.deepEqual(linesOf(result, "3.2.2"), []);
});

test("3.2.1: 入力の検証に止められて始まらなかった送信を、あとの移動の原因にしない", async () => {
  const result = await checkInteraction({ url: fixture("a9-submit-invalid.html") });
  assert.deepEqual(result.findings.filter((f) => f.sc.id === "3.2.1").map((f) => [f.severity, f.selector, f.details?.["trigger"]]), [["review", "#opt", "unknown"]]);
});

test("3.2.2: shadow root の中のフォームの送信と、submit の処理の中で送り直した送信も、始めた欄の指摘にする", async () => {
  for (const name of ["a9-submit-shadow.html", "a9-submit-nested.html"]) {
    assert.deepEqual(causes(await checkInteraction({ url: fixture(name) })), [["#pick", "change"]], name);
  }
});

test("3.2.2: フォーカスを受けて別の id の欄に入れ替わる作りでは、もとの欄の指摘にする", async () => {
  const result = await checkInteraction({ url: fixture("a9-move-stand-in.html") });
  assert.deepEqual(causes(result), [["#first", "change"]]);
  assert.ok(result.checked.includes("3.2.2"));
});

test("3.2.2: id も name もない欄が描き直されて並びが変わっても、同じ場所の別の欄と取り違えない", async () => {
  for (const name of ["a9-move-shifted-placeholder.html", "a9-move-shifted-labelledby.html", "a9-move-shifted-bare.html"]) {
    const result = await checkInteraction({ url: fixture(name) });
    assert.deepEqual(linesOf(result, "3.2.2"), [], name);
    assert.ok(!result.checked.includes("3.2.2"), name);
  }
});

test("3.2.2: 名前の参照が互いを指す画像があっても止まらず、画像の名前にある知らせは引用する", async () => {
  const result = await checkInteraction({ url: fixture("a9-notice-image-cycle.html") });
  assert.deepEqual(causes(result), [["#q", "change"]]);
  assert.match(String(result.findings.find((f) => f.sc.id === "3.2.2")?.details?.["nearbyText"]), /Choosing an order opens a new page/);
});
});
