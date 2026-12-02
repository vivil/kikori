import type { Page } from "playwright";
import { decodePng, type Bitmap } from "./pixels.js";

/**
 * CSS や Web Animations API で宣言された、速い明滅を測る。
 *
 * 画面を撮り比べる方法では、1 秒に十数コマしか取れず、速い明滅を取りこぼす。
 * 宣言されたアニメーションは時刻を直接動かせるので、1 周期を細かく刻んで撮れば、取りこぼしなしに測れる。
 * 対象は、ページを表示した時点で動いていて、周期が 2 秒より短いものに限る。スクロールやホバーで始まるものは測らない。
 */

/**
 * - below: 閃光の閾値を下回る。回数が 1 秒に 3 回以下、面積が小さい、明るさの差が小さい、のいずれか
 * - fail: 回数、面積、明るさの差のすべてが、余裕をもって閾値を超える
 * - review: 閾値のあたりにあり、測定だけでは決めない
 * - unmeasured: 測れなかった
 */
export type FlashVerdict = "below" | "review" | "fail" | "unmeasured";

export interface FlashMeasure {
  selector: string;
  /** 明るさが元に戻るまでの 1 周期 (ミリ秒) */
  cycleMs: number;
  flashesPerSecond: number;
  /** 明滅している面積 (CSS px の 2 乗) */
  areaPx: number;
  /** 明滅している部分の、相対輝度の差 (0 から 1) */
  luminanceSwing: number;
  /** 彩度の高い赤を含む閃光があるか。明るさの差が小さくても、赤の閃光として数える */
  saturatedRed: boolean;
  verdict: FlashVerdict;
  /** 測れなかった理由 */
  reason?: string;
}

/** 1 周期を刻む間隔 (ミリ秒) と、刻む数の下限と上限。長い周期の中で何度も明滅するものも数えられるよう、周期に応じて細かく刻む。 */
const STEP_MS = 30;
const MIN_STEPS = 12;
const MAX_STEPS = 60;
/** 測る周期の上限 (ミリ秒)。これより長い周期のものは測らない。 */
const MAX_CYCLE_MS = 2000;
/** 測るアニメーションの対象の数の上限 */
const MAX_TARGETS = 8;
/**
 * WCAG が示す、閃光が問題にならない面積の目安。1024 × 768 の画面で、視野 10 度にあたる 341 × 256 px の 25%。
 * @see https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html
 */
export const SAFE_AREA_PX = Math.round(341 * 256 * 0.25);
/** 閃光とみなす相対輝度の差と、暗い側の上限 */
const MIN_SWING = 0.1;
const DARK_SIDE_MAX = 0.8;

interface Target {
  selector: string;
  cycleMs: number;
  /** 同じ要素に、周期の違うアニメーションが重なっているか */
  mixed: boolean;
}

type Rect = { x: number; y: number; width: number; height: number };

declare global {
  interface Window {
    __kikoriFlash?: { groups: { element: Element; animations: Animation[]; base: number[] }[]; paused: Animation[] };
  }
}

/** 相対輝度 (WCAG の定義) */
function luminance(r: number, g: number, b: number): number {
  const channel = (value: number): number => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** 平均の列から、明るさ (または赤さ) が上がって下がる組の数を、周期の端をまたいで数える。小さな揺れは数えない。 */
function countFlashes(series: number[], floor: number): number {
  const swing = Math.max(...series) - Math.min(...series);
  const noise = Math.max(floor, swing * 0.1);
  let direction = 0;
  let turns = 0;
  let last = series[0]!;
  for (let k = 1; k <= series.length * 2; k++) {
    const value = series[k % series.length]!;
    if (Math.abs(value - last) < noise) continue;
    const next = value > last ? 1 : -1;
    // 2 周めに入ってからの向きの変化だけを数える。1 周めは、始まりの向きを決めるために使う。
    if (direction !== 0 && next !== direction && k > series.length) turns++;
    direction = next;
    last = value;
  }
  return Math.floor(turns / 2);
}

/**
 * 1 周期ぶんのコマから、明滅の回数、面積、明るさの差を求める。
 * scale は、画像の 1 辺が CSS px の何倍かを表す。端末の画素で撮った画像の面積を、CSS px に直すために使う。
 */
export function analyseFrames(frames: Bitmap[], cycleMs: number, scale = 1): Pick<FlashMeasure, "flashesPerSecond" | "areaPx" | "luminanceSwing" | "saturatedRed" | "verdict"> {
  const first = frames[0]!;
  const pixels = first.width * first.height;
  const low = new Float32Array(pixels).fill(1);
  const high = new Float32Array(pixels).fill(0);
  // 赤の閃光は、明るさの差が小さくても起きる。WCAG の定義に従い、彩度の高い赤を含む遷移を、明るさとは別に数える。
  // 赤さは (R - G - B) × 320 で、負の値は 0 とする。この値が 20 を超えて変わり、どちらかの状態で R / (R + G + B) が 0.8 以上のもの。
  const redLow = new Float32Array(pixels).fill(Infinity);
  const redHigh = new Float32Array(pixels).fill(0);
  const saturated = new Uint8Array(pixels);
  const lums: Float32Array[] = [];
  const reds: Float32Array[] = [];
  for (const frame of frames) {
    const lum = new Float32Array(pixels);
    const red = new Float32Array(pixels);
    for (let i = 0; i < pixels; i++) {
      const r = frame.data[i * 4]!;
      const g = frame.data[i * 4 + 1]!;
      const b = frame.data[i * 4 + 2]!;
      const value = luminance(r, g, b);
      lum[i] = value;
      if (value < low[i]!) low[i] = value;
      if (value > high[i]!) high[i] = value;
      const redness = (Math.max(0, r - g - b) / 255) * 320;
      red[i] = redness;
      if (redness < redLow[i]!) redLow[i] = redness;
      if (redness > redHigh[i]!) redHigh[i] = redness;
      if (r + g + b > 0 && r / (r + g + b) >= 0.8) saturated[i] = 1;
    }
    lums.push(lum);
    reds.push(red);
  }
  // 明滅している画素。明るさの差が大きく、暗い側が十分に暗いもの。
  const flashing: number[] = [];
  const redFlashing: number[] = [];
  for (let i = 0; i < pixels; i++) {
    if (high[i]! - low[i]! >= MIN_SWING && low[i]! < DARK_SIDE_MAX) flashing.push(i);
    if (saturated[i] === 1 && redHigh[i]! - redLow[i]! > 20) redFlashing.push(i);
  }
  const mean = (values: Float32Array, of: number[]): number => of.reduce((sum, i) => sum + values[i]!, 0) / of.length;
  const perSecond = (perCycle: number): number => Math.round(((perCycle * 1000) / cycleMs) * 10) / 10;
  const toCss = (count: number): number => Math.round(count / (scale * scale));

  let general = { flashesPerSecond: 0, areaPx: 0, swing: 0 };
  if (flashing.length > 0) {
    const series = lums.map((values) => mean(values, flashing));
    general = { flashesPerSecond: perSecond(countFlashes(series, 0.02)), areaPx: toCss(flashing.length), swing: Math.max(...series) - Math.min(...series) };
  }
  let red = { flashesPerSecond: 0, areaPx: 0 };
  if (redFlashing.length > 0) {
    const series = reds.map((values) => mean(values, redFlashing));
    red = { flashesPerSecond: perSecond(countFlashes(series, 4)), areaPx: toCss(redFlashing.length) };
  }
  const generalOver = general.flashesPerSecond > 3 && general.areaPx >= SAFE_AREA_PX;
  const redOver = red.flashesPerSecond > 3 && red.areaPx >= SAFE_AREA_PX;
  const verdict: FlashVerdict =
    // 余裕をもって超えるときだけ、不適合とする。閾値のあたりは、測定だけでは決めない。
    generalOver && general.flashesPerSecond >= 3.5 && general.areaPx >= SAFE_AREA_PX * 2 && general.swing >= MIN_SWING * 2
      ? "fail"
      : // 赤の閃光は、明るさの閃光ほど確かめられていないので、要確認にとどめる。
        generalOver || redOver
        ? "review"
        : "below";
  return {
    flashesPerSecond: Math.max(general.flashesPerSecond, red.flashesPerSecond),
    areaPx: Math.max(general.areaPx, red.areaPx),
    luminanceSwing: Math.round(general.swing * 100) / 100,
    saturatedRed: redFlashing.length > 0,
    verdict,
  };
}

/** ページを表示した時点で動いている、速い明滅を測る。測ったあと、アニメーションは元どおり動かす。 */
export async function measureFlashes(page: Page): Promise<FlashMeasure[]> {
  const targets = await page.evaluate(prepareFlashes, { limit: MAX_TARGETS, maxCycleMs: MAX_CYCLE_MS });
  const results: FlashMeasure[] = [];
  try {
    for (const [index, target] of targets.entries()) {
      const base = { selector: target.selector, cycleMs: target.cycleMs, flashesPerSecond: 0, areaPx: 0, luminanceSwing: 0, saturatedRed: false };
      if (target.mixed) {
        results.push({ ...base, verdict: "unmeasured", reason: "animations with different periods overlap on this element" });
        continue;
      }
      // 要素を画面の中に運んでから、その位置を読む。ほかの要素を測る間にスクロールが動いているため。
      const rect = await page.evaluate(locateFlash, index);
      if (!rect || rect.width < 1 || rect.height < 1) {
        results.push({ ...base, verdict: "unmeasured", reason: "the element is outside the viewport" });
        continue;
      }
      const steps = Math.min(MAX_STEPS, Math.max(MIN_STEPS, Math.ceil(target.cycleMs / STEP_MS)));
      const frames: Bitmap[] = [];
      for (let step = 0; step < steps; step++) {
        await page.evaluate(stepFlash, { index, fraction: step / steps, cycleMs: target.cycleMs });
        frames.push(decodePng(await page.screenshot({ type: "png", clip: rect, caret: "hide" })));
      }
      // 端末では、画像が CSS px より細かい画素で撮られる。面積は CSS px で数える。
      results.push({ ...base, ...analyseFrames(frames, target.cycleMs, frames[0]!.width / rect.width) });
    }
  } finally {
    await page.evaluate(resumeFlashes).catch(() => undefined);
  }
  return results;
}

/** ブラウザ側で実行する。速く明滅するアニメーションを、対象の要素ごとにまとめ、ページ全体のアニメーションを止める。 */
function prepareFlashes({ limit, maxCycleMs }: { limit: number; maxCycleMs: number }): Target[] {
  const kikori = window.__kikori;
  const FLASHING = ["opacity", "visibility", "backgroundColor", "color", "filter", "boxShadow", "borderColor", "outlineColor", "fill", "stroke"];
  // 明滅する要素は、調べた瞬間に透明なことがある。透明かどうかではなく、場所を占めているかで決める。
  const occupiesSpace = (el: Element): boolean => {
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(el).display !== "none";
  };
  const byElement = new Map<Element, { animation: Animation; cycleMs: number }[]>();
  for (const animation of document.getAnimations()) {
    const effect = animation.effect;
    if (animation.playState !== "running" || !(effect instanceof KeyframeEffect) || !effect.target) continue;
    const timing = effect.getComputedTiming();
    const duration = Number(timing.duration);
    const repeats = timing.iterations === Infinity || Number(timing.iterations) >= 3;
    if (!repeats || !(duration > 0)) continue;
    // 行って戻る指定では、明るさが元に戻るまでに 2 回ぶんかかる。
    const cycleMs = duration * (/alternate/.test(String(timing.direction)) ? 2 : 1);
    // 1 周期の中で何度も明滅するものがあるので、周期の長いものも測る。回数は、測った結果から数える。
    if (cycleMs >= maxCycleMs) continue;
    if (!effect.getKeyframes().some((frame) => FLASHING.some((prop) => prop in frame))) continue;
    if (!occupiesSpace(effect.target)) continue;
    byElement.set(effect.target, [...(byElement.get(effect.target) ?? []), { animation, cycleMs }]);
  }
  const groups = [...byElement.entries()].slice(0, limit);
  const paused: Animation[] = [];
  for (const animation of document.getAnimations()) {
    if (animation.playState === "running") {
      animation.pause();
      paused.push(animation);
    }
  }
  window.__kikoriFlash = { groups: groups.map(([element, list]) => ({ element, animations: list.map((each) => each.animation), base: list.map((each) => Number(each.animation.currentTime ?? 0)) })), paused };
  return groups.map(([el, list]) => ({
    selector: kikori.selector(el),
    cycleMs: list[0]!.cycleMs,
    mixed: list.some((each) => Math.abs(each.cycleMs - list[0]!.cycleMs) > 1),
  }));
}

/** ブラウザ側で実行する。対象の要素を画面の中に運び、表示領域の中に見えている範囲を返す。 */
function locateFlash(index: number): Rect | null {
  const el = window.__kikoriFlash?.groups[index]?.element;
  if (!el) return null;
  el.scrollIntoView({ block: "center", inline: "center" });
  const box = el.getBoundingClientRect();
  const x = Math.max(0, Math.floor(box.left));
  const y = Math.max(0, Math.floor(box.top));
  const width = Math.min(window.innerWidth, Math.ceil(box.right)) - x;
  const height = Math.min(window.innerHeight, Math.ceil(box.bottom)) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/** ブラウザ側で実行する。対象のアニメーションを、周期の中の指定した位置に動かす。 */
async function stepFlash({ index, fraction, cycleMs }: { index: number; fraction: number; cycleMs: number }): Promise<void> {
  const group = window.__kikoriFlash?.groups[index];
  if (!group) return;
  group.animations.forEach((animation, i) => {
    animation.currentTime = group.base[i]! + cycleMs * fraction;
  });
  // 動かした先の見た目が描かれるのを待つ。
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}

/** ブラウザ側で実行する。止めたアニメーションを、元どおり動かす。 */
function resumeFlashes(): void {
  for (const animation of window.__kikoriFlash?.paused ?? []) {
    try {
      animation.play();
    } catch {
      // 取り除かれたアニメーションは動かせない。
    }
  }
  delete window.__kikoriFlash;
}
