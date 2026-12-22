import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { checkPresentation, renderSkippedContent, restoreSkippedContent } from "../packages/core/src/web/checks/presentation.js";
import { checkReflow } from "../packages/core/src/web/checks/reflow.js";
import { comparePages, takeSnapshot } from "../packages/core/src/web/checks/site.js";
import { checkStates } from "../packages/core/src/web/checks/states.js";
import { collectEvidence } from "../packages/core/src/web/evidence.js";
import { withPage } from "../packages/core/src/web/page.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import type { CheckResult } from "../packages/core/src/types.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const of = (result: CheckResult, ...ids: string[]) => result.findings.filter((f) => ids.includes(f.sc.id)).map((f) => `${f.sc.id} ${f.severity} ${f.selector}`);
/** 3.2.2 の指摘と、移動を始めたイベント。原因が分からなければ undefined */
const causes = (result: CheckResult) => result.findings.filter((f) => f.sc.id === "3.2.2").map((f) => [f.selector, (f.details?.["movedTo"] as { trigger?: string } | undefined)?.trigger]);
const original = getWebSettings();
before(() => setWebSettings({ ...original, experimental: ["states"] }));
after(() => setWebSettings(original));

test("フォーカス: 外へ出たフォーカスを中へ戻すダイアログがあれば、裏にある部品まで調べたことにしない", async () => {
  for (const name of ["a9-focus-pulled-back.html", "a9-focus-pulled-back-later.html"]) {
    const result = await checkKeyboardFocus({ url: fixture(name) });
    // 裏のリンクはフォーカスが見えない。調べていないので、2.4.7 を確かめたとは言わない。
    assert.ok(!result.checked.includes("2.4.7"), name);
    assert.ok(result.unexamined?.some((each) => each.id === "2.4.7"), name);
    assert.ok(result.notes?.some((note) => note.includes("モーダルダイアログ")), `${name}: ${result.notes?.join("\n")}`);
  }
});

test("2.4.12: 行の高さが小さく、隣の行の文字の範囲と少し重なるだけのリンクを、隠れているとは数えない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a9-focus-tight-lines.html") });
  assert.deepEqual(of(result, "2.4.11", "2.4.12"), []);
  assert.ok(result.checked.includes("2.4.12"));
});

test("2.4.13: 文字だけが部品に見えるリンクは、段で分かれていても、分かれていなくても、同じ結果にする", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a9-focus-split-text.html") });
  assert.ok(!of(result, "2.4.13").some((each) => each.includes("fail")), of(result, "2.4.13").join(", "));
  const severity = (selector: string) => result.findings.find((f) => f.sc.id === "2.4.13" && f.selector === selector)?.severity;
  assert.equal(severity("#split"), severity("#whole"));
});

test("2.4.13: 段で分かれたリンクの細すぎる表示を、分かれる前の箱なら足りるという理由で、指摘なしにしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a9-focus-split-thin.html") });
  const found = result.findings.filter((f) => f.sc.id === "2.4.13").map((f) => [f.selector, f.severity, f.details?.["doubt"]]);
  assert.deepEqual(found, [["#split", "review", "extent"]]);
});

test("3.2.1: 走査の終わりに近い所で、フォーカスから遅れて始まった移動も見落とさない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a9-focus-late-move.html") });
  assert.deepEqual(of(result, "3.2.1"), ["3.2.1 fail #second"]);
});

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
  assert.deepEqual(of(result, "3.2.2"), []);
  assert.ok(!result.checked.includes("3.2.2"));
  assert.ok(result.notes?.some((note) => note.startsWith("3 個の入力欄は、ほかの欄を試したあとか")), result.notes?.join("\n"));
});

test("フォーカス: フォーカスを中へ渡す tablist と、編集できる領域の中のリンクがあっても、巡り終えた走査の結果を捨てない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a9-focus-banner-handed-on.html") });
  for (const id of ["2.1.2", "2.4.3", "2.4.7", "2.4.11"]) assert.ok(result.checked.includes(id), `${id}: ${JSON.stringify(result.unexamined)}`);
});

test("3.2.2: フォーカスを受けて変わった題名を、値を変えた結果とは数えない", async () => {
  const result = await checkInteraction({ url: fixture("a9-move-title-on-focus.html") });
  assert.deepEqual(of(result, "3.2.2"), []);
});

test("2.5.8: 描いていない区分を測る間も、style 属性の文字を変えない", async () => {
  const url = fixture("a9-content-visibility-attribute.html");
  const result = await checkPresentation({ url, motion: false });
  assert.deepEqual(of(result, "2.5.5", "2.5.8").filter((each) => each.includes("#list")), []);
  await withPage({ url, viewport: { width: 1280, height: 720 } }, async (page) => {
    const read = () =>
      page.evaluate(() =>
        ["list", "strong", "form", "last"].map((id) => {
          const el = document.getElementById(id)!;
          return [Element.prototype.getAttribute.call(el, "style"), getComputedStyle(el).contentVisibility, getComputedStyle(el).contain, [...el.attributes].length];
        }),
      );
    const before = await read();
    await page.evaluate(renderSkippedContent);
    const during = await read();
    await page.evaluate(restoreSkippedContent);
    assert.deepEqual(during.map((each) => each[1]), ["visible", "visible", "visible", "visible"]);
    assert.equal(during[0]![0], "column-count:2");
    assert.deepEqual(await read(), before);
    assert.equal(await page.evaluate(() => document.adoptedStyleSheets.length), 0);
  });
});

test("1.4.10: RTL のページで、中の要素が届かない側へわずかに出ていても、段落の本当のはみ出しを隠さない", async () => {
  const result = await checkReflow({ url: fixture("a9-reflow-rtl-highlight.html") });
  assert.ok(of(result, "1.4.10").includes("1.4.10 fail #card"), of(result, "1.4.10").join(", "));
});

test("4.1.2: 選んだタブに aria-expanded だけを付け、aria-selected を付けないタブを、状態が伝わるとは数えない", async () => {
  const result = await checkStates({ url: fixture("a9-tabs-without-selected.html") });
  const states = (result.data as { states: { selector: string; stateChanged: boolean | null }[] }).states;
  assert.deepEqual(states.filter((state) => state.selector === "#care-tab").map((state) => state.stateChanged), [false]);
});

test("2.3.1: 映像の上で明滅する広い面を、周りも動くという理由で要確認にとどめない", { timeout: 120_000 }, async () => {
  const result = await checkInteraction({ url: fixture("a9-flash-over-film.html") });
  const found = of(result, "2.3.1", "2.3.2");
  assert.ok(found.some((each) => each.startsWith("2.3.1 fail")), found.join(", "));
  // 同じ明滅を 2 回は挙げない。
  assert.equal(found.filter((each) => each.startsWith("2.3.1")).length, 1, found.join(", "));
});

test("2.5.5 と 2.5.8: ページの層の !important で描けない区分は、style 属性を書き換えず、切り取られたターゲットを不適合にしない", async () => {
  const url = fixture("a9-content-visibility-layer.html");
  const result = await checkPresentation({ url, motion: false });
  const found = of(result, "2.5.5", "2.5.8");
  assert.deepEqual(found.filter((each) => each.includes("#list") || each.includes("fail")), []);
  assert.ok(found.some((each) => each.includes("review #tall")), found.join(", "));
  await withPage({ url, viewport: { width: 1280, height: 720 } }, async (page) => {
    await page.evaluate(renderSkippedContent);
    assert.equal(await page.evaluate(() => document.getElementById("list")!.getAttribute("style")), "column-count:2");
    await page.evaluate(restoreSkippedContent);
  });
});

test("3.2.6: 同じヘッダーのヘルプは、ページの初めの文章が違っても、動いたとしない", async () => {
  const pages = [await takeSnapshot({ url: fixture("a9-site-inner-header-1.html") }), await takeSnapshot({ url: fixture("a9-site-inner-header-2.html") })];
  for (const page of pages) assert.equal(page.repeatedLinks.find((link) => link.name === "Help")?.region, "header");
  const result = comparePages(pages);
  assert.deepEqual(of(result, "3.2.6"), []);
  assert.ok(result.checked.includes("3.2.6"));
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

test("証拠: 部品や見出しの中の複数行の入力欄の中身を、名前として引用しない", async () => {
  const before = getWebSettings();
  setWebSettings({ ...before, experimental: ["media", "form-errors"] });
  try {
    const { items } = await collectEvidence({ url: fixture("a9-secrets-in-controls.html"), screenshot: false });
    const evidence = (id: string) => JSON.stringify(items.find((item) => item.id === id)?.evidence ?? null);
    // 名前の、秘密ではない部分は残る。
    assert.ok(evidence("1.4.2").includes("Mute"), evidence("1.4.2"));
    for (const name of ["Payment", "Submit", "Review order"]) assert.ok(evidence("3.3.4").includes(name), `${name}: ${evidence("3.3.4")}`);
    for (const secret of ["saved-mute-code", "saved-heading-code", "saved-review-code", "saved-submit-code"]) assert.ok(!JSON.stringify(items.map((item) => item.evidence)).includes(secret), secret);
  } finally {
    setWebSettings(before);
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
    assert.deepEqual(of(result, "3.2.2"), [], name);
    assert.ok(!result.checked.includes("3.2.2"), name);
  }
});

test("1.3.5: 目的の手がかりを、属性をまたいでつなげて読まない", async () => {
  const result = await checkPresentation({ url: fixture("a9-purpose-next-attribute.html"), motion: false });
  assert.deepEqual(of(result, "1.3.5"), ["1.3.5 review #type", "1.3.5 review #file", "1.3.5 review #key"]);
});

test("3.2.2: 名前の参照が互いを指す画像があっても止まらず、画像の名前にある知らせは引用する", async () => {
  const result = await checkInteraction({ url: fixture("a9-notice-image-cycle.html") });
  assert.deepEqual(causes(result), [["#q", "change"]]);
  assert.match(String(result.findings.find((f) => f.sc.id === "3.2.2")?.details?.["nearbyText"]), /Choosing an order opens a new page/);
});
