import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { lang, setLang } from "../packages/core/src/i18n.js";
import { pointerSearchCoverage } from "../packages/core/src/web/checks/focus.js";
import { checkInteraction, probeCharacterKeys } from "../packages/core/src/web/checks/interaction.js";
import { withPage } from "../packages/core/src/web/page.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { serveFixtures } from "./helpers/fixture-server.js";
import { FORM_CRITERIA, fixture, fixtures, flashFindings, linesOf, notes, of, result, severities, severityAndSelector, sizesOf } from "./helpers/support.js";

const served = serveFixtures();

// 閃光とメディアの検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();

/** 英語の文面で確かめるあいだだけ、言語を切り替える。 */
async function inEnglish<T>(run: () => Promise<T>): Promise<T> {
  const was = lang();
  setLang("en");
  try {
    return await run();
  } finally {
    setLang(was);
  }
}

test("M-50: playbackRate で遅くした点滅を、宣言の周期で数えて不適合にしない", async () => {
  const result = await checkInteraction({ url: fixture("a6-slow-playback.html") });
  const flashes = result.findings.filter((f) => f.sc.id === "2.3.1" && f.severity === "fail");
  assert.deepEqual(flashes.map((f) => [f.selector, f.details?.flashesPerSecond]), [], JSON.stringify(result.findings.filter((f) => f.sc.id === "2.3.1")));
});

test("M-16: scroll-behavior: smooth のページでも、画面の外の明滅を測る", async () => {
  const result = await checkInteraction({ url: fixture("a6-smooth-flash.html") });
  const flashes = result.findings.filter((f) => f.sc.id === "2.3.1" && f.selector === "#neon");
  assert.ok(flashes.some((f) => f.severity === "fail"), JSON.stringify(flashes.map((f) => [f.severity, f.message])));
});

test("M-17: border-color と background-image の明滅を、宣言された点滅として測る", async () => {
  const result = await checkInteraction({ url: fixture("a6-flash-longhand.html") });
  const flashes = result.findings.filter((f) => f.sc.id === "2.3.1");
  const shown = JSON.stringify(flashes.map((f) => [f.severity, f.selector]));
  // getKeyframes は border-color を borderTopColor などの長い形に開く。名前の完全一致では候補から落ちていた。
  assert.ok(flashes.some((f) => f.selector === "#ring"), shown);
  assert.ok(flashes.some((f) => f.selector === "#paint"), shown);
});

test("M-22: Shift と英字で打つ大文字だけで動くショートカットも、2.1.4 で見つける", async () => {
  const result = await checkInteraction({ url: fixture("a6-uppercase-shortcut.html") });
  const shortcuts = result.findings.filter((f) => f.sc.id === "2.1.4");
  assert.deepEqual(
    shortcuts.map((f) => f.details?.keys),
    [["G"]],
    JSON.stringify(result.findings.map((f) => [f.sc.id, f.message])),
  );
});

test("M-33: 画面の外から始まるスクロール連動のアニメーションを、画面に入って動いたときに 2.3.3 の要確認にする", async () => {
  // #panel は上から約 2800px にある。スクロールの段に入った時点では画面の外にあり、4 回めのスクロール (2304px) で画面に入る。
  const original = getWebSettings();
  setWebSettings({ ...original, experimental: ["interaction-motion"] });
  try {
    const result = await checkInteraction({ url: fixture("a6-scroll-timeline.html") });
    const motions = result.findings.filter((f) => f.sc.id === "2.3.3").map((f) => [f.severity, f.selector, f.details?.kind]);
    assert.ok(motions.some(([severity, selector, kind]) => severity === "review" && selector === "#panel" && kind === "scroll-timeline"), JSON.stringify(motions));
  } finally {
    setWebSettings(original);
  }
});

test("R5-01: React の根の処理を、2.5.x の要確認にしない", async () => {
  const result = await checkInteraction({ url: fixture("frameworks/react.html"), waitForSelector: "#ready" });
  assert.deepEqual(result.findings.filter((f) => f.selector === "#app").map((f) => f.sc.id), []);
});

test("R5-06: Shift キーだけに反応するページで、大文字の英字をショートカットとして並べない", async () => {
  const result = await checkInteraction({ url: fixture("a7-shift-hints.html") });
  const keys = (result.findings.find((f) => f.sc.id === "2.1.4")?.details?.keys ?? []) as string[];
  assert.deepEqual(keys.filter((key) => /^[A-Z]$/.test(key)), [], JSON.stringify(keys));
  // 大文字のショートカットは試していないので、2.1.4 は確かめたことにしない。
  assert.ok(!result.checked.includes("2.1.4") && result.needsJudgment?.includes("2.1.4"), JSON.stringify({ checked: result.checked, notes: result.notes }));
});

test("R5-07: playbackRate の違うアニメーションを、それぞれの周期で刻んで明滅を数える", async () => {
  const result = await checkInteraction({ url: fixture("a7-flash-two-rates.html") });
  const flashes = result.findings.filter((f) => f.sc.id === "2.3.1" && f.selector === "#box");
  assert.ok(flashes.some((f) => f.severity === "fail"), JSON.stringify(result.findings.filter((f) => f.sc.id === "2.3.1")));
});

test("R5-10: 背景の位置を動かして作った明滅 (スプライト) も測る", async () => {
  const result = await checkInteraction({ url: fixture("a7-flash-sprite.html") });
  const flashes = result.findings.filter((f) => f.sc.id === "2.3.1" && f.selector === "#sprite");
  assert.ok(flashes.some((f) => f.severity === "fail"), JSON.stringify({ flashes: result.findings.filter((f) => f.sc.id === "2.3.1"), checked: result.checked }));
});

// L2-6
test("2.1.4: 文字キーを試し終えたら、DOM の変化を数える仕掛けを外す", { timeout: 60_000 }, async () => {
  const live = await withPage({ url: `${served.origin}/lo2-keys-observer.html`, viewport: { width: 800, height: 600 } }, async (page) => {
    const before = await page.evaluate(() => (window as unknown as { liveObservers: Set<unknown> }).liveObservers.size);
    await probeCharacterKeys(page, [], ["a"]);
    const afterProbe = await page.evaluate(() => (window as unknown as { liveObservers: Set<unknown> }).liveObservers.size);
    return { before, afterProbe };
  });
  assert.equal(live.afterProbe, live.before);
});

// L6-1
test("2.3.1: 縮めたコマで測った明滅は、縮めた倍率を details に入れ、不適合とせず、その理由を伝える", { timeout: 120_000 }, async () => {
  // 1600 × 900 の画面いっぱいの要素は、画素の上限を超えるので、縦横とも 2 画素を 1 画素にまとめて測る。
  const result = await checkInteraction({ url: fixture("lo6-flash-reduced.html"), width: 1600, height: 900 });
  const flash = of(result, "2.3.1", "#strobe");
  assert.equal(flash.length, 1, JSON.stringify(result.findings.filter((f) => f.sc.id === "2.3.1")));
  assert.equal(flash[0]!.severity, "review");
  assert.equal(flash[0]!.details?.reducedBy, 2);
  assert.match(flash[0]!.message, /縦横とも 2 倍に縮めて測りました/);
  assert.doesNotMatch(flash[0]!.message, /閾値のあたり/);
});

test("1.4.11: 要確認の欄が先に多くあっても、後ろの確かな不適合を落とさず、上限で切ったことを補足に書く", async () => {
  const result = await checkInteraction({ url: fixture("rv-int-boundary-cap.html") });
  assert.deepEqual(of(result, "1.4.11", "#late").map((f) => f.severity), ["fail"]);
  const reviews = of(result, "1.4.11").filter((f) => f.severity === "review");
  assert.equal(reviews.length, 15);
  assert.match((result.notes ?? []).join("\n"), /1\.4\.11.*16 件/);
});

test("3.3.8: 貼り付けを取り消すだけの欄は、不適合ではなく要確認にし、取り消したことを詳細に書く", async () => {
  const result = await checkInteraction({ url: fixture("rv-int-paste.html") });
  const found = of(result, "3.3.8", "#pw");
  assert.deepEqual(found.map((f) => f.severity), ["review"]);
  assert.equal(found[0]?.details?.pasteIntercepted, true);
  assert.ok(result.checked.includes("3.3.8"));
});

describe("実験的な機能を有効にしたとき: flashes, media", () => {
  before(() => setWebSettings({ ...original, experimental: ["flashes", "media"] }));
  after(() => setWebSettings(original));

test("H-11: iframe と frameset の中のフォームは調べていないので、フォームの達成基準を該当なしにも確かめたことにもしない", async () => {
  for (const name of ["a5h-iframe-form.html", "a5h-frameset.html"]) {
    const result = await checkInteraction({ url: fixture(name) });
    assert.deepEqual((result.inapplicable ?? []).filter((id) => FORM_CRITERIA.includes(id)), [], name);
    assert.deepEqual(result.checked.filter((id) => FORM_CRITERIA.includes(id)), [], name);
    assert.match(notes(result), /iframe や frame の中の文書は調べていない/, name);
  }
});

// --- H-21: DOM の変化を見張れなかったときは、2.1.4 を確かめたことにしない ---

test("H-21: ひとりでに書き換わり続けるページでは、2.1.4 を判断待ちにし、補足に書く", async () => {
  const result = await checkInteraction({ url: fixture("a5h-keys.html") });
  assert.ok(!result.checked.includes("2.1.4"));
  assert.ok((result.needsJudgment ?? []).includes("2.1.4"));
  assert.match(notes(result), /2\.1\.4: ページがひとりでに書き換わり続けている/);
});

test("F54 の探索が失敗したか、処理を読めなかったときは、2.1.1 を確かめたことにせず、補足に書く", () => {
  const failed = pointerSearchCoverage(null, null);
  assert.equal(failed.keyboardChecked, false);
  assert.equal(failed.notes.length, 2);
  assert.equal(pointerSearchCoverage({}, { complete: false }).keyboardChecked, false);
  assert.deepEqual(pointerSearchCoverage({}, { complete: true }), { keyboardChecked: true, notes: [] });
});

// --- 呼び出し側の変更 2: 上限で測らなかった閃光と、測れなかった閃光 ---

test("2.3.1: 上限で測らなかった明滅を要確認にし、2.3.1 を確かめたことにしない", async () => {
  const result = await checkInteraction({ url: fixture("a5h-flash-many.html") });
  const skipped = of(result, "2.3.1").filter((f) => f.details?.measured === false);
  assert.deepEqual(severityAndSelector(skipped), ["review #d8", "review #d9"]);
  assert.equal(skipped[0]?.details?.cycleMs, 1000);
  assert.ok(!result.checked.includes("2.3.1"));
  assert.match(notes(result), /2\.3\.1: 測る数の上限 \(8 個\) を超えた 2 個の明滅は、測っていません/);
});

test("2.3.1: 宣言されたアニメーションを測れなかったときは、2.3.1 を確かめたことにせず、補足に書く", async () => {
  const result = await checkInteraction({ url: fixture("a5h-flash-broken.html") });
  assert.ok(!result.checked.includes("2.3.1"));
  assert.match(notes(result), /宣言されたアニメーションの明滅を測る途中で失敗した/);
});

test("2.3.1: 表示領域の全体を撮って測った明滅は、そのことを伝える要確認にする", async () => {
  const result = await checkInteraction({ url: fixture("a5h-flash-glow.html") });
  const glow = of(result, "2.3.1").filter((f) => f.selector === "#dot");
  assert.deepEqual(severityAndSelector(glow), ["review #dot"]);
  assert.match(glow[0]!.message, /表示領域の全体を撮って測りました/);
  assert.equal(glow[0]?.details?.wholeViewport, true);
});

test("2.3.1: shadow root の中の canvas も、明滅しうるものとして判断待ちにする", async () => {
  const result = await checkInteraction({ url: fixture("a5h-flash-shadow-canvas.html") });
  assert.ok((result.needsJudgment ?? []).includes("2.3.1"));
  assert.ok(!result.checked.includes("2.3.1"));
});

test("2.3.1 (H-17): 小さく揺れる脈動のページを、不適合にしない", async () => {
  const result = await checkInteraction({ url: fixture("a5d-flash-wobble.html") });
  assert.deepEqual(flashFindings(result).filter((f) => f.severity === "fail"), []);
});

test("2.3.1 (H-18): 小さな脈動 8 個の後ろにある大きな閃光を、不適合として報告する", async () => {
  const result = await checkInteraction({ url: fixture("a5d-flash-cap.html") });
  assert.ok(flashFindings(result).some((f) => f.severity === "fail" && f.selector === "#big"), JSON.stringify(flashFindings(result)));
});

// --- H-19: 要素の枠の外に描く明滅 ---

for (const [name, what] of [
  ["a5d-flash-box-shadow.html", "box-shadow"],
  ["a5d-flash-pseudo.html", "擬似要素"],
] as const) {
  test(`2.3.1 (H-19): ${what}で枠の外に描く広い明滅を見逃さない`, async () => {
    const result = await checkInteraction({ url: fixture(name) });
    const found = flashFindings(result).filter((f) => f.severity === "fail" || f.severity === "review");
    assert.ok(found.length > 0, JSON.stringify(result.findings.filter((f) => f.sc.id === "2.3.1")));
  });
}
});

describe("実験的な機能を有効にしたとき: states, extra-reviews, ja-reading, time-limits", () => {
  before(() => setWebSettings({ ...original, experimental: ["states", "extra-reviews", "ja-reading", "time-limits"] }));
  after(() => setWebSettings(original));

test("L-1.4.11: 英語の文に二重の空白を入れない", async () => {
  const result = await inEnglish(() => checkInteraction({ url: fixture("a8-l2-boundary.html") }));
  const boundary = result.findings.find((f) => f.sc.id === "1.4.11" && f.selector === "#city");
  assert.ok(boundary, JSON.stringify(result.findings.map((f) => [f.sc.id, f.selector])));
  assert.ok(((boundary.details?.doubts as string[] | undefined)?.length ?? 0) >= 2, JSON.stringify(boundary.details));
  assert.ok(!boundary.message.includes("  "), boundary.message);
});
});

describe("実験的な機能を有効にしたとき: states", () => {
  before(() => setWebSettings({ ...original, experimental: ["states"] }));
  after(() => setWebSettings(original));

test("2.3.1: 映像の上で明滅する広い面を、周りも動くという理由で要確認にとどめない", { timeout: 120_000 }, async () => {
  const result = await checkInteraction({ url: fixture("a9-flash-over-film.html") });
  const found = linesOf(result, "2.3.1", "2.3.2");
  assert.ok(found.some((each) => each.startsWith("2.3.1 fail")), found.join(", "));
  // 同じ明滅を 2 回は挙げない。
  assert.equal(found.filter((each) => each.startsWith("2.3.1")).length, 1, found.join(", "));
});
});

describe("実験的な機能を有効にしたとき: flashes", () => {
  before(() => setWebSettings({ ...original, experimental: ["flashes"] }));
  after(() => setWebSettings(original));

test("2.3.1: ページの宣言したアニメーションでも、速く明滅する部分だけの面積で決める", async () => {
  const result = await checkInteraction({ url: fixture("au-flash-strip.html") });
  assert.deepEqual(severities(result, "2.3.1", "#mix"), []);
  assert.deepEqual(severities(result, "2.3.1", "#whole"), ["fail"]);
});

test("2.3.1: ページの宣言したアニメーションで、面積と回数を確かめる", async () => {
  const scatter = await checkInteraction({ url: fixture("rv-flash-scatter.html") });
  assert.deepEqual(severities(scatter, "2.3.1", "#dots"), []);
  const iterations = await checkInteraction({ url: fixture("rv-flash-iterations.html") });
  // まだ始まっていない (遅れて始まる) アニメーションも、始まったあとの 1 周期を測る。
  assert.deepEqual(severities(iterations, "2.3.1", "#four"), ["fail"]);
  assert.deepEqual(severities(iterations, "2.3.1", "#three"), []);
});
});
