import assert from "node:assert/strict";
import { test } from "node:test";
import { changedOutsideMotion, changedRegions, changedWhenFocused, luminance, luminanceAt, measureChange, type Bitmap } from "../packages/core/src/web/pixels.js";

/** 画像の見比べ (pixels.ts) を、ブラウザを使わず、組み立てた画像で確かめる。どの決まりにも、当てはまる例と、当てはまらない例を並べる。 */
type Color = [number, number, number];
const WHITE: Color = [255, 255, 255];
const BLACK: Color = [0, 0, 0];
interface Paint {
  x: number;
  y: number;
  width: number;
  height: number;
  color: Color;
}
const image = (paints: Paint[] = [], width = 120, height = 80): Bitmap => {
  const data = new Uint8Array(width * height * 4).fill(255);
  for (const { x, y, width: w, height: h, color } of paints)
    for (let row = y; row < y + h; row++) for (let column = x; column < x + w; column++) data.set(color, (row * width + column) * 4);
  return { width, height, data };
};
const INDICATOR: Paint = { x: 10, y: 10, width: 30, height: 2, color: BLACK };
/** 時計の数字。値が同じなら、同じ形になる。離れた所にも、表示のすぐ隣にも置く。 */
const clock = (value: number, x = 90, y = 60): Paint => ({ x, y, width: 2 + (value % 5), height: 8, color: BLACK });
const lamp = (on: boolean): Paint => ({ x: 80, y: 20, width: 20, height: 20, color: on ? [255, 0, 0] : [0, 0, 255] });

test("changedWhenFocused: an indicator is found, also next to something that keeps moving", () => {
  assert.equal(changedWhenFocused([image([INDICATOR])], [image()]), true);
  assert.equal(changedWhenFocused([image([INDICATOR, clock(1)]), image([INDICATOR, clock(3)])], [image([clock(2)]), image([clock(4)])]), true);
  assert.equal(changedWhenFocused([image([INDICATOR, clock(1, 40, 8)]), image([INDICATOR, clock(3, 40, 8)])], [image([clock(2, 40, 8)]), image([clock(4, 40, 8)])]), true);
});

test("changedWhenFocused: an indicator that moves while focused is found", () => {
  assert.equal(changedWhenFocused([image([{ ...INDICATOR, color: [200, 0, 0] }]), image([{ ...INDICATOR, color: [0, 200, 0] }])], [image(), image()]), true);
});

test("changedWhenFocused: motion alone is not an indicator", () => {
  assert.equal(changedWhenFocused([image()], [image()]), false);
  assert.equal(changedWhenFocused([image([clock(1)]), image([clock(1)])], [image([clock(2)]), image([clock(1)])]), false);
  // 点滅は、フォーカスのない画像に両方の状態が写れば、表示とは取り違えない。
  assert.equal(changedWhenFocused([image([lamp(true)]), image([lamp(true)])], [image([lamp(false)]), image([lamp(true)])]), false);
  // フォーカスのある画像に、ない画像と同じ状態が 1 枚でもあれば、フォーカスのせいではない。
  assert.equal(changedWhenFocused([image([lamp(true)]), image([lamp(false)])], [image([lamp(false)]), image([lamp(false)])]), false);
});

test("changedWhenFocused: images of different sizes count as changed, and nothing to compare does not", () => {
  assert.equal(changedWhenFocused([image([], 100)], [image()]), true);
  assert.equal(changedWhenFocused([image([INDICATOR])], []), false);
  assert.equal(changedWhenFocused([], [image()]), false);
});

test("changedOutsideMotion: a change counts only away from what moves, and only when it is large enough", () => {
  const moving: [Bitmap, Bitmap] = [image([clock(1)]), image([clock(4)])];
  assert.equal(changedOutsideMotion(image([INDICATOR]), image(), moving), true);
  assert.equal(changedOutsideMotion(image([clock(2)]), image([clock(3)]), moving), false);
  assert.equal(changedOutsideMotion(image([{ ...INDICATOR, color: [250, 250, 250] }]), image(), moving), false);
});

test("changedRegions: touching cells form one region, separate changes stay separate", () => {
  assert.deepEqual(changedRegions(image(), image()), []);
  assert.equal(changedRegions(image([INDICATOR]), image()).length, 1);
  assert.equal(changedRegions(image([INDICATOR, clock(3)]), image()).length, 2);
});

test("measureChange counts the pixels that change by the asked contrast", () => {
  const strong = measureChange(image([INDICATOR]), image())!;
  assert.deepEqual([strong.changed, strong.strong, strong.maxContrast], [60, 60, 21]);
  const weak = measureChange(image([{ ...INDICATOR, color: [220, 220, 220] }]), image())!;
  assert.deepEqual([weak.changed, weak.strong], [60, 0]);
});

test("luminance follows the WCAG definition", () => {
  assert.equal(luminance(...BLACK), 0);
  assert.ok(Math.abs(luminance(...WHITE) - 1) < 1e-12);
  assert.ok(Math.abs(luminance(255, 0, 0) - 0.2126) < 1e-12);
  // 118 と 119 は、白に対するコントラスト比が 4.5 をまたぐ。
  const onWhite = (value: number): number => 1.05 / (luminance(value, value, value) + 0.05);
  assert.ok(onWhite(118) >= 4.5 && onWhite(119) < 4.5);
  assert.equal(luminanceAt(Uint8Array.from([9, 9, 9, 255, 255, 0, 0, 255]), 4), luminance(255, 0, 0));
});
