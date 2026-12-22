import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { checkReflow } from "../packages/core/src/web/checks/reflow.js";
import { checkStates } from "../packages/core/src/web/checks/states.js";
import { measureFlashes, type FlashMeasure } from "../packages/core/src/web/flashes.js";
import { withPage } from "../packages/core/src/web/page.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const VIEWPORT = { width: 1280, height: 720 };
const original = getWebSettings();
before(() => setWebSettings({ ...original, experimental: ["states"] }));
after(() => setWebSettings(original));

test("2.5.5 と 2.5.8: 画面の外の content-visibility: auto の区分も、着いたときの配置で測る", async () => {
  const result = await checkPresentation({ url: fixture("a9-content-visibility-below.html"), motion: false });
  const at = (sc: string) => result.findings.filter((f) => f.sc.id === sc).map((f) => f.selector).sort();
  // 仮の高さ (100px) の外にある小さなボタンも見落とさない。大きなボタンは、重なっているとは数えない。
  assert.deepEqual(at("2.5.5"), ["#small-1", "#small-2"]);
  assert.deepEqual(at("2.5.8").filter((selector) => selector.startsWith("#big")), []);
});

test("2.5.5: 測るために変えた指定は、元に戻す", async () => {
  const style = await withPage({ url: fixture("a9-content-visibility-below.html"), viewport: VIEWPORT }, async (page) => {
    const read = () => page.evaluate(() => [...document.querySelectorAll(".lazy")].map((el) => [el.getAttribute("style"), getComputedStyle(el).contentVisibility]));
    const first = await read();
    const { renderSkippedContent, restoreSkippedContent } = await import("../packages/core/src/web/checks/presentation.js");
    await page.evaluate(renderSkippedContent);
    const during = await read();
    await page.evaluate(restoreSkippedContent);
    return { first, during, last: await read() };
  });
  assert.deepEqual(style.first, [["color: black", "auto"], [null, "auto"], [null, "auto"]]);
  assert.ok(style.during.every(([, value]) => value === "visible"));
  assert.deepEqual(style.last.map(([attribute, value]) => [attribute?.replace(/;$/, "") ?? null, value]), style.first);
});

test("1.3.5: 読み込んだときに見えない欄があれば、確かめたことにせず、そのことを伝える", async () => {
  const result = await checkPresentation({ url: fixture("a9-purpose-hidden.html"), motion: false });
  assert.deepEqual(result.findings.filter((f) => f.sc.id === "1.3.5"), []);
  assert.ok(!result.checked.includes("1.3.5"));
  const gap = result.unexamined?.find((each) => each.id === "1.3.5");
  assert.match(gap?.what ?? "", /ほかに 2 個/);
});

test("1.3.5: 語のつなぎ方が違っても、欄の目的を取り違えない", async () => {
  const result = await checkPresentation({ url: fixture("a9-purpose-names.html"), motion: false });
  const hints = Object.fromEntries(result.findings.filter((f) => f.sc.id === "1.3.5").map((f) => [f.selector, f.details?.["hint"]]));
  assert.deepEqual(hints, { "#a1": "username", "#a2": "username", "#a3": "username", "#a4": "username", "#b1": "email", "#b2": "email", "#c1": "cc-number", "#d1": "name" });
});

test("1.4.10: 右から左に書くページで、狭い幅でだけ右端の外へ切れる文章を、要確認にする", async () => {
  const result = await checkReflow({ url: fixture("a8-l2-rtl-right.html") });
  const found = result.findings.filter((f) => f.sc.id === "1.4.10");
  assert.deepEqual(found.map((f) => [f.selector, f.severity, f.details?.["side"]]), [["#off", "review", "right"]]);
  // 右端の外へは、スクロールで届かない。スクロールが起きているとは書かない。
  assert.match(found[0]!.message, /画面の外に出た部分が見えません/);
  assert.doesNotMatch(found[0]!.message, /スクロールが発生/);
});

test("4.1.2: 開いたときにだけ aria-expanded を付けるメニューボタンは、状態を伝えているとみなす", async () => {
  const result = await checkStates({ url: fixture("a9-menu-button-expanded.html") });
  const states = (result.data as { states: { selector: string; outcome: string; stateChanged: boolean | null }[] }).states;
  assert.deepEqual(states.map((state) => [state.selector, state.outcome, state.stateChanged]), [
    ["#apg", "opened", true],
    ["#silent", "opened", null],
    ["#wrong", "opened", false],
  ]);
  const reviews = result.findings.filter((f) => f.sc.id === "4.1.2" && f.severity === "review");
  assert.deepEqual(reviews.map((f) => f.selector), ["#silent", "#wrong"]);
  assert.match(reviews[0]!.message, /aria-expanded がありません/);
  assert.match(reviews[1]!.message, /aria-expanded は変わりませんでした/);
});

const flashesOf = (name: string): Promise<FlashMeasure[]> => withPage({ url: fixture(name), viewport: VIEWPORT }, (page) => measureFlashes(page));

test("2.3.1: ゆるやかなアニメーションの中でスクリプトが中身を書き換えても、その分を明滅の回数に足して不適合にしない", async () => {
  // 書き換えは 1 秒に 2 回足らずの明滅で、閾値を下回る。刻んで撮る間は時間がゆっくり進むので、1 周期の中の回数が多く見える。
  for (const name of ["a9-flash-pulse-script.html", "a9-flash-fade-in-script.html"]) {
    const verdicts = (await flashesOf(name)).map((each) => each.verdict);
    assert.ok(!verdicts.includes("fail"), `${name}: ${verdicts.join(",")}`);
  }
  // 広い面積が速く明滅するものは、同じ囲みの隅で小さな数字が変わっていても、不適合のまま。
  assert.deepEqual((await flashesOf("a9-flash-real-with-clock.html")).map((each) => each.verdict), ["fail"]);
});
