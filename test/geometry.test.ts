import assert from "node:assert/strict";
import { test } from "node:test";
import { geometry, type Box } from "../packages/core/src/web/geometry.js";

// 計算だけを試すので、ブラウザは開かない。良い例と悪い例を対にし、境目の値を必ず入れる。
const box = (left: number, top: number, width: number, height: number): Box => ({ left, top, right: left + width, bottom: top + height });

test("2 つの矩形の距離は、重なるか接していれば 0、斜めなら角どうしの距離", () => {
  assert.equal(geometry.gapBetween(box(0, 0, 10, 10), box(10, 0, 10, 10)), 0);
  assert.equal(geometry.gapBetween(box(0, 0, 10, 10), box(5, 5, 2, 2)), 0);
  assert.equal(geometry.gapBetween(box(0, 0, 10, 10), box(17, 0, 10, 10)), 7);
  assert.equal(geometry.gapBetween(box(0, 0, 10, 10), box(13, 14, 10, 10)), 5);
  assert.equal(geometry.gapBetween(box(13, 14, 10, 10), box(0, 0, 10, 10)), 5);
});

test("重なりは、縦にも横にも指定の長さを超えたときだけ", () => {
  assert.equal(geometry.overlapsBy(box(0, 0, 10, 10), box(8, 0, 10, 10), 2), false);
  assert.equal(geometry.overlapsBy(box(0, 0, 10, 10), box(7, 0, 10, 10), 2), true);
  assert.equal(geometry.overlapsBy(box(0, 0, 10, 10), box(0, 9, 10, 10), 2), false);
  assert.equal(geometry.union([]), null);
  assert.deepEqual(geometry.union([box(0, 5, 10, 10), box(20, 0, 5, 5)]), { left: 0, top: 0, right: 25, bottom: 15, width: 25, height: 15 });
});

test("2.5.8 の間隔: 小さいターゲットどうしは、中心が 24px 離れていれば足りる", () => {
  const crowds = (other: Box, parts = [other]): boolean => geometry.crowds(box(0, 0, 16, 16), other, parts, 24);
  assert.equal(crowds(box(24, 0, 16, 16)), false);
  assert.equal(crowds(box(23, 0, 16, 16)), true);
  assert.equal(crowds(box(0, 24, 16, 16)), false);
  assert.equal(crowds(box(17, 17, 16, 16)), false);
});

test("2.5.8 の間隔: 大きい相手には、円が矩形に届くかで決める", () => {
  const crowds = (other: Box, parts = [other]): boolean => geometry.crowds(box(0, 0, 16, 16), other, parts, 24);
  assert.equal(crowds(box(20, 0, 100, 40)), false);
  assert.equal(crowds(box(19, 0, 100, 40)), true);
  // 折り返したリンクは、全体を囲む箱が届いても、行の矩形に届かなければ足りる。
  assert.equal(crowds(box(0, 18, 200, 48), [box(100, 18, 100, 24), box(0, 42, 60, 24)]), false);
  assert.equal(crowds(box(0, 18, 200, 48), [box(0, 18, 200, 24), box(0, 42, 60, 24)]), true);
});

test("2.4.13 の外周: 長方形、角の丸い長方形、小さい部品", () => {
  assert.equal(geometry.bandArea(100, 40, []), 544);
  assert.equal(geometry.bandArea(4, 40, []), 160);
  // 円は、外側と内側の円の面積の差になる。
  assert.ok(Math.abs(geometry.bandArea(40, 40, [20, 20, 20, 20]) - Math.PI * (20 ** 2 - 18 ** 2)) < 1e-9);
  const area = (corner: string): number => geometry.perimeterArea(box(0, 0, 100.9, 40.9), [], [corner, corner, corner, corner]).area;
  assert.equal(area("0px"), 544);
  assert.equal(area("50%"), area("20px 50px"));
  assert.ok(area("8px") < area("0px"));
});

test("2.4.13 の外周: 折り返したリンクは、1 行に並べた形と、行を合わせた形の短いほう", () => {
  const none = ["0px", "0px", "0px", "0px"];
  const lines = [box(0, 0, 100, 20), box(0, 20, 100, 20)];
  const { width, height, area } = geometry.perimeterArea(box(0, 0, 100, 40), lines, none);
  assert.deepEqual([width, height], [200, 20]);
  // 合わせた形の境界線は 280px。行どうしが接する辺は数えない。
  assert.equal(area, 2 * (280 - 4) - 32);
  // 行の間に隙間があっても、ひとまとまりの形として測る。
  assert.equal(geometry.perimeterArea(box(0, 0, 100, 50), [box(0, 0, 100, 20), box(0, 30, 100, 20)], none).area, 2 * (300 - 4) - 32);
});

test("2.4.13 の中身の範囲: 段で分かれていれば、段ごとの範囲を縦に積む", () => {
  assert.equal(geometry.contentsArea([], []), null);
  assert.equal(geometry.contentsArea([box(10, 0, 30, 20), box(50, 0, 50, 20)], []), geometry.bandArea(90, 20, []));
  const columns = [box(0, 0, 100, 40), box(120, 0, 100, 40)];
  assert.equal(geometry.contentsArea([box(0, 0, 80, 40), box(120, 0, 60, 20)], columns), geometry.bandArea(80, 60, []));
});

test("文字の行: 行の高さからはみ出した分を除き、近い位置は同じ行に数える", () => {
  assert.deepEqual(geometry.lineBand(0, 30, "20px"), [5, 25]);
  assert.deepEqual(geometry.lineBand(0, 20, "30px"), [0, 20]);
  assert.deepEqual(geometry.lineBand(0, 20, "normal"), [0, 20]);
  assert.equal(geometry.countLines([], 20), 0);
  assert.equal(geometry.countLines([50, 10, 12, 30], 20), 3);
  assert.equal(geometry.countLines([10, 20], 20), 1);
});

test("3.3.2 の手がかり: 欄のそばの文章、ボタン、アイコン", () => {
  const field = box(100, 100, 200, 30);
  const cues = (cue: Box, kind: "text" | "button" | "icon", others: Box[] = []): boolean =>
    geometry.cuesField(cue, kind, field, field, others, { nearPx: 48, iconPx: 48 });
  assert.equal(cues(box(20, 105, 70, 20), "text"), true);
  assert.equal(cues(box(-30, 105, 70, 20), "text"), false);
  assert.equal(cues(box(100, 75, 70, 20), "text"), true);
  assert.equal(cues(box(320, 75, 70, 20), "text"), false);
  // 間にほかの欄があれば、その欄の文章とみなす。
  assert.equal(cues(box(100, 50, 70, 10), "text"), true);
  assert.equal(cues(box(100, 50, 70, 10), "text", [box(100, 65, 200, 30)]), false);
  // ボタンは横だけ。欄の下の送信ボタンは手がかりにならない。
  assert.equal(cues(box(310, 100, 50, 30), "button"), true);
  assert.equal(cues(box(100, 140, 50, 30), "button"), false);
  // アイコンは、欄に重なっていてもよい。
  assert.equal(cues(box(105, 105, 20, 20), "icon"), true);
  assert.equal(cues(box(105, 135, 20, 20), "icon"), false);
});
