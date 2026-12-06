import assert from "node:assert/strict";
import { test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { measureChange, type Bitmap } from "../packages/core/src/web/pixels.js";
import type { CheckResult } from "../packages/core/src/types.js";

// コンパイル後は dist/test に置かれるので、リポジトリ直下の test/fixtures を指す。
const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

const severities = (result: CheckResult, sc: string, selector: string): string[] =>
  result.findings.filter((f) => f.sc.id === sc && f.selector === selector).map((f) => f.severity);

/** 単色の画像を作り、指定した範囲だけ別の色で塗る。 */
function bitmap(width: number, height: number, base: [number, number, number], patches: { x: number; y: number; w: number; h: number; color: [number, number, number] }[] = []): Bitmap {
  const data = new Uint8Array(width * height * 4);
  const paint = (x: number, y: number, color: [number, number, number]): void => {
    data.set([...color, 255], (y * width + x) * 4);
  };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) paint(x, y, base);
  for (const p of patches) for (let y = p.y; y < p.y + p.h; y++) for (let x = p.x; x < p.x + p.w; x++) paint(x, y, p.color);
  return { width, height, data };
}

test("画素の比較: 3:1 以上変わった画素と、その隣の変化の小さい画素を数え分ける", () => {
  const white: [number, number, number] = [255, 255, 255];
  const before = bitmap(20, 10, white);
  // 黒 (21:1) が 2 列、その隣に灰色 (#ccc は 1.6:1) が 1 列、離れた場所に淡い灰色 (#eee は 1.2:1) が 1 列。
  const after = bitmap(20, 10, white, [
    { x: 2, y: 0, w: 2, h: 10, color: [0, 0, 0] },
    { x: 4, y: 0, w: 1, h: 10, color: [204, 204, 204] },
    { x: 10, y: 0, w: 1, h: 10, color: [238, 238, 238] },
  ]);
  const measure = measureChange(after, before);
  assert.ok(measure);
  assert.equal(measure.changed, 40);
  assert.equal(measure.strong, 20);
  assert.equal(measure.fringe, 10);
  assert.equal(Math.round(measure.maxContrast), 21);
  assert.equal(measure.inked, 0);
  // 表示の色が黒だと分かっていれば、白地で隣り合う淡い画素は、輪郭をなめらかにする画素に数える。
  assert.equal(measureChange(after, before, 3, [0, 0, 0])?.inked, 10);
  // 表示の色が淡ければ、数えない。
  assert.equal(measureChange(after, before, 3, [204, 204, 204])?.inked, 0);
  assert.equal(measureChange(after, bitmap(10, 10, white)), null);
});

test("2.4.13: 淡い枠と細い枠を、画素から測って不適合にする", async () => {
  const result = await checkKeyboardFocus({ url: fixture("focus-appearance-bad.html") });
  // 白地に #eee の枠は、太さがあっても 3:1 以上変わる画素がない。
  assert.deepEqual(severities(result, "2.4.13", "#faint"), ["fail"]);
  // 太さ 1px の枠は、濃くても面積が足りない。
  assert.deepEqual(severities(result, "2.4.13", "#thin"), ["fail"]);
  // 太さ 2px の枠でも、縁から内側へ離れていると面積が足りない (Understanding の Figure 4)。
  assert.deepEqual(severities(result, "2.4.13", "#inset-deep"), ["fail"]);
  // 折り返すリンクは、行をつなげた形の外周と比べる。太さ 1px の枠は、それにも届かない。
  assert.deepEqual(severities(result, "2.4.13", "#wrapped-thin"), ["fail"]);
  const faint = result.findings.find((f) => f.sc.id === "2.4.13" && f.selector === "#faint");
  assert.equal(faint?.details?.indicatorArea, 0);
  assert.ok(Number(faint?.details?.requiredArea) > 0);
});

test("2.4.7: 淡いフォーカス表示は不適合にせず、要確認にとどめる", async () => {
  const result = await checkKeyboardFocus({ url: fixture("focus-appearance-bad.html") });
  assert.deepEqual(severities(result, "2.4.7", "#faint"), ["review"]);
  // 3:1 以上変わる画素が少しでもあれば、2.4.7 では何も報告しない。
  for (const selector of ["#thin", "#two-tone", "#default", "#region", "#inset-deep", "#wrapped-thin", "#half-dark"]) assert.deepEqual(severities(result, "2.4.7", selector), [], selector);
});

test("2.4.13: 表示のない要素は 2.4.7 だけを不適合にし、2.4.13 では報告しない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("focus-appearance-bad.html") });
  assert.deepEqual(severities(result, "2.4.7", "#no-ring"), ["fail"]);
  assert.deepEqual(severities(result, "2.4.13", "#no-ring"), []);
});

test("2.4.13: 例外にあたりうる表示や、断定できない表示は、不適合にしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("focus-appearance-bad.html") });
  // 濃い線が 1px、淡い線が 1px。淡い線は輪郭をなめらかにする画素と見分けられない。
  assert.deepEqual(severities(result, "2.4.13", "#two-tone"), ["review"]);
  // ブラウザ既定の表示は、例外にあたりうる。
  assert.deepEqual(severities(result, "2.4.13", "#default"), ["review"]);
  // 太さ 2px の枠の半分が、黒い地に重なって見えない。指定は足りているので、不適合とはせず確認を求める。
  assert.deepEqual(severities(result, "2.4.13", "#half-dark"), ["review"]);
  const doubt = (selector: string): unknown => result.findings.find((f) => f.sc.id === "2.4.13" && f.selector === selector)?.details?.doubt;
  assert.deepEqual(["#two-tone", "#default", "#region", "#half-dark"].map(doubt), ["fringe", "ua-default", "not-component", "overlap"]);
  // tabindex を付けただけの領域は、操作する部品とは限らない。
  assert.deepEqual(severities(result, "2.4.13", "#region"), ["review"]);
});

test("2.4.13: 基準を満たすフォーカス表示では、何も報告しない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("focus-appearance-ok.html") });
  const sequence = result.data?.sequence as { selector: string }[];
  assert.deepEqual(
    sequence.map((s) => s.selector),
    ["#edge", "#shadow-ring", "#outline", "#rounded", "#inset", "#circle", "#fill", "#link", "#wrapped", "#mid-ring", "#inner", "#border-swap", "#inset-shadow", "#mid-wrapped", "#mid-wrapped-latin", "#check"],
  );
  assert.deepEqual(result.findings, []);
});
