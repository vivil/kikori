import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { checkReflow } from "../packages/core/src/web/checks/reflow.js";
import { analyseFrames } from "../packages/core/src/web/flashes.js";
import type { Bitmap } from "../packages/core/src/web/pixels.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import type { CheckResult, Severity } from "../packages/core/src/types.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const of = (result: CheckResult, sc: string, selector: string): { severity: Severity; details: Record<string, unknown> | undefined }[] =>
  result.findings.filter((f) => f.sc.id === sc && f.selector === selector).map((f) => ({ severity: f.severity, details: f.details }));
const severities = (result: CheckResult, sc: string, selector: string): Severity[] => of(result, sc, selector).map((f) => f.severity);

// 閃光の検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();
before(() => setWebSettings({ ...original, experimental: ["flashes"] }));
after(() => setWebSettings(original));

// --- 2.5.8: 見えない入力欄とラベル (A1) ---

test("2.5.8: 見えない入力欄や見えないラベルの位置を、押せる範囲に含めない", async () => {
  const result = await checkPresentation({ url: fixture("rv-pres-hidden-input.html"), motion: false });
  // hidden の入力欄、画面の外に出した入力欄、表示しないラベル。どれも、離れた小さいリンクを混み合わせない。
  for (const selector of ["#far-a", "#far-b", "#far-c"]) assert.deepEqual(severities(result, "2.5.8", selector), [], `${selector} の 2.5.8`);
});

// --- 2.5.5 と 2.5.8: 文章の中のリンク (A2) ---

test("2.5.5: 文章の中で、em などの中に置いたリンクは、Inline の例外にあたる", async () => {
  const result = await checkPresentation({ url: fixture("rv-pres-inline.html"), motion: false });
  assert.deepEqual(severities(result, "2.5.5", "#nested"), []);
  assert.deepEqual(severities(result, "2.5.5", "#deep"), []);
  // 文章のないところに置いたリンクは、これまでどおり不適合。
  assert.deepEqual(severities(result, "2.5.5", "#lonely"), ["fail"]);
});

// --- 1.4.8: 文章の塊 (A3) ---

test("1.4.8: 行の数は、padding を除いた内容の高さで数える", async () => {
  const result = await checkPresentation({ url: fixture("rv-pres-text.html"), motion: false });
  // 1 行の段落は、padding で高くなっていても、行の高さも両端揃えも問わない。
  assert.deepEqual(severities(result, "1.4.8", "#padded"), []);
  // 1 行しかない両端揃えは、行が伸びないので問わない。
  assert.deepEqual(severities(result, "1.4.8", "#one-line"), []);
});

test("1.4.8: 1 文だけの段落は文章の塊ではないので、問わない。2 文以上なら、これまでどおり不適合", async () => {
  const result = await checkPresentation({ url: fixture("rv-pres-text.html"), motion: false });
  assert.deepEqual(severities(result, "1.4.8", "#one-sentence"), []);
  assert.deepEqual(severities(result, "1.4.8", "#block"), ["fail", "fail"]);
});

test("1.4.8: 1 行の長さは、padding を除いた内容の幅で見積もる", async () => {
  const result = await checkPresentation({ url: fixture("rv-pres-text.html"), motion: false });
  assert.deepEqual(severities(result, "1.4.8", "#narrow-content"), []);
});

test("1.4.8: 文の区切りが分からない言語の段落は、不適合にせず要確認にする", async () => {
  const result = await checkPresentation({ url: fixture("rv-pres-text.html"), motion: false });
  const thai = of(result, "1.4.8", "#thai");
  assert.deepEqual(thai.map((f) => f.severity), ["review"]);
  assert.equal(thai[0]?.details?.doubt, "sentences");
});

// --- 2.5.8: 文章の中のリンクとの間隔 (B3) ---

test("2.5.8: 文章の中のリンクのすぐ隣にある小さいボタンは、要確認にする", async () => {
  const result = await checkPresentation({ url: fixture("rv-pres-inline-neighbour.html"), motion: false });
  const near = of(result, "2.5.8", "#tiny-near");
  assert.deepEqual(near.map((f) => [f.severity, f.details?.doubt]), [["review", "inline-neighbour"]]);
  assert.equal(near[0]?.details?.neighbour, "#inline-a");
  // 折り返したリンクは、行ごとの範囲で測る。全体を囲む箱の中でも、どの行からも離れていれば混み合わない。
  assert.deepEqual(severities(result, "2.5.8", "#tiny-gap"), []);
});

// --- 上限で切ったときの注記 (B2) ---

test("presentation: 上限で切った指摘には、注記を添える", async () => {
  const result = await checkPresentation({ url: fixture("rv-pres-many.html"), motion: false });
  const notes = (result.notes ?? []).join("\n");
  assert.equal(result.findings.filter((f) => f.sc.id === "1.3.5" && f.selector.startsWith("#mail-")).length, 15);
  assert.match(notes, /autocomplete 属性がない欄は 16 件/);
  assert.match(notes, /autocomplete の値が type と合わない欄は 16 件/);
  assert.match(notes, /プレースホルダーだけの欄は 32 件/);
  assert.match(notes, /自動で動くアニメーションは 16 件/);
});

// --- 1.4.10: 横のはみ出しを隠すページ (A4) ---

test("1.4.10: html と body が横のはみ出しを隠すページでは、はみ出した要素を要確認にする", async () => {
  const result = await checkReflow({ url: fixture("rv-reflow-clipped.html") });
  // はみ出しの指摘。切れた文字の指摘 (要確認) は、これとは別に出る。
  const wide = of(result, "1.4.10", "#wide").filter((f) => f.details?.side !== undefined);
  assert.deepEqual(wide.map((f) => [f.severity, f.details?.clippedBy]), [["review", "html"]]);
  assert.ok(!result.findings.some((f) => f.sc.id === "1.4.10" && f.severity === "fail"));
});

test("1.4.10: body だけが横のはみ出しを隠すページでも、要確認にする", async () => {
  const result = await checkReflow({ url: fixture("rv-reflow-body-clipped.html") });
  const wide = of(result, "1.4.10", "#wide-body").filter((f) => f.details?.side !== undefined);
  assert.deepEqual(wide.map((f) => [f.severity, f.details?.clippedBy]), [["review", "body"]]);
  assert.ok(!result.findings.some((f) => f.sc.id === "1.4.10" && f.severity === "fail"));
});

// --- 1.4.10: 縦書きと右から左のページ (A5) ---

test("1.4.10: 縦書きのページの、横に進む読み方は不適合にしない", async () => {
  const result = await checkReflow({ url: fixture("rv-reflow-vertical.html") });
  assert.deepEqual(
    result.findings.filter((f) => f.sc.id === "1.4.10").map((f) => [f.severity, f.selector]),
    [],
  );
});

test("1.4.10: 縦書きのページで、高さ 256px を超えて下にはみ出す要素は不適合にする", async () => {
  const result = await checkReflow({ url: fixture("rv-reflow-vertical-bad.html") });
  const tall = of(result, "1.4.10", "#tall");
  assert.deepEqual(tall.map((f) => f.severity), ["fail"]);
  assert.equal(tall[0]?.details?.side, "bottom");
  assert.ok(!result.findings.some((f) => f.sc.id === "1.4.10" && f.selector === "html"));
});

test("1.4.10: 右から左に書くページで左にはみ出した要素を、原因として示す", async () => {
  const result = await checkReflow({ url: fixture("rv-reflow-rtl.html") });
  const wide = of(result, "1.4.10", "#wide-rtl");
  assert.deepEqual(wide.map((f) => f.severity), ["fail"]);
  assert.equal(wide[0]?.details?.side, "left");
});

// --- 1.4.10: 上限 (B1、B2) ---

test("1.4.10: 要確認が上限を埋めても、不適合は報告から落ちない", async () => {
  const result = await checkReflow({ url: fixture("rv-reflow-many.html") });
  assert.deepEqual(severities(result, "1.4.10", "#small-wide"), ["fail"]);
  assert.equal(result.findings.filter((f) => f.sc.id === "1.4.10" && f.severity === "review" && f.selector.startsWith("#cell-")).length, 20);
  assert.ok(!result.findings.some((f) => f.sc.id === "1.4.10" && f.selector === "html"));
  assert.match((result.notes ?? []).join("\n"), /要確認は 21 件/);
});

test("1.4.10: 横にスクロールする領域は、表などを除いてから上限で切り、注記を添える", async () => {
  const result = await checkReflow({ url: fixture("rv-reflow-regions.html") });
  const regions = result.findings.filter((f) => f.sc.id === "1.4.10" && f.selector.startsWith("#text-scroll-"));
  assert.equal(regions.length, 20);
  assert.match((result.notes ?? []).join("\n"), /横にスクロールする領域は 21 件/);
});

// --- 2.3.1: 面積と回数 (A6、A7) ---

/** 1 色で塗った画像 */
const plain = (width: number, height: number, [r, g, b]: [number, number, number]): Bitmap => {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([r, g, b, 255], i * 4);
  return { width, height, data };
};
/** 前半と後半で色の違う、12 コマの 1 周期 */
const cycle = (first: Bitmap, second: Bitmap): Bitmap[] => Array.from({ length: 12 }, (_, step) => (step < 6 ? first : second));

test("2.3.1: 明滅の面積は、要素全体ではなく、視野 10 度にあたる 341 × 256 px の範囲ごとに数える", () => {
  // 1000 × 700 の黒地に、50 px ごとに 20 × 20 の白い四角。全体の 16% が明滅するが、どの範囲でも 25% に届かない。
  const dark = plain(1000, 700, [0, 0, 0]);
  const dotted = plain(1000, 700, [0, 0, 0]);
  for (let y = 0; y < 700; y++) for (let x = 0; x < 1000; x++) if (x % 50 < 20 && y % 50 < 20) dotted.data.set([255, 255, 255, 255], (y * 1000 + x) * 4);
  const scattered = analyseFrames(cycle(dotted, dark), 100);
  assert.equal(scattered.verdict, "below");
  assert.ok(scattered.areaPx <= 341 * 256 * 0.25, `areaPx ${scattered.areaPx}`);
  // 一面が明滅するなら、範囲いっぱいの面積になり、これまでどおり不適合。
  const whole = analyseFrames(cycle(plain(1000, 700, [255, 255, 255]), dark), 100);
  assert.deepEqual([whole.areaPx, whole.verdict], [341 * 256, "fail"]);
});

test("2.3.1: 繰り返しの回数が決まっているアニメーションは、全体の明滅の回数で決める", () => {
  const dark = plain(300, 200, [0, 0, 0]);
  const light = plain(300, 200, [255, 255, 255]);
  // 200 ミリ秒の周期で 3 回だけ。全体で 3 回なので、1 秒に 3 回を超えない。
  assert.equal(analyseFrames(cycle(dark, light), 200, 1, 3).verdict, "below");
  // 4 回なら、0.8 秒の間に 4 回で、1 秒に 3 回を超える。
  const four = analyseFrames(cycle(dark, light), 200, 1, 4);
  assert.deepEqual([four.flashesPerSecond, four.verdict], [4, "fail"]);
  // 終わりのない繰り返しは、これまでどおり 1 秒に 5 回と数える。
  assert.equal(analyseFrames(cycle(dark, light), 200).flashesPerSecond, 5);
});

test("2.3.1: ページの宣言したアニメーションで、面積と回数を確かめる", async () => {
  const scatter = await checkInteraction({ url: fixture("rv-flash-scatter.html") });
  assert.deepEqual(severities(scatter, "2.3.1", "#dots"), []);
  const iterations = await checkInteraction({ url: fixture("rv-flash-iterations.html") });
  // まだ始まっていない (遅れて始まる) アニメーションも、始まったあとの 1 周期を測る。
  assert.deepEqual(severities(iterations, "2.3.1", "#four"), ["fail"]);
  assert.deepEqual(severities(iterations, "2.3.1", "#three"), []);
});
