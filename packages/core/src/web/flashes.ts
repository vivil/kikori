import type { CDPSession, Page } from "playwright";
import { decodePng, type Bitmap } from "./pixels.js";

/**
 * 速い明滅を、2 つの方法で測る。
 *
 * 1 つめは、CSS や Web Animations API で宣言されたアニメーションを測る方法。
 * 宣言されたアニメーションは時刻を直接動かせるので、1 周期を細かく刻んで撮れば、取りこぼしなしに測れる。
 * 対象は、ページを表示した時点で動いていて、周期が 2 秒より短いものに限る。
 *
 * 2 つめは、ブラウザが描いたコマを、時刻つきで数秒ぶん受け取って測る方法。
 * スクリプトが色を書き換える明滅のように、宣言のないものも測れる。
 * 見るのはページの先頭の表示領域だけで、スクロールやホバーで始まるものは測らない。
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
  /**
   * 要素の枠の外にも描かれうる明滅 (影、outline、擬似要素、filter) なので、要素の枠ではなく表示領域の全体を撮って測った。
   * 表示領域のほかの部分の変化も写りうるので、不適合とは言い切らず、要確認にとどめる。
   */
  wholeViewport?: boolean;
  /**
   * 大きな要素のコマを縮めて測ったときの、縮めた倍率 (2 なら、縦横とも 2 画素を 1 画素にまとめた)。
   * 細かい部分の明暗が平均されて精度が下がるので、不適合とは言い切らず、要確認にとどめる。
   */
  reducedBy?: number;
  /**
   * アニメーションを同じ位置に止めて撮り直しても、見た目が変わっていた。スクリプトによる書き換えや動画など、宣言されたアニメーションのほかの変化が混ざっている。
   * 刻んで撮る間は、アニメーションの 1 周期よりずっと長い時間がかかるので、混ざった変化を 1 周期ぶんの回数に数えると、実際より速い明滅に見える。
   * そこで、撮り直して変わらなかった画素だけで測り直し、それでも不適合にあたるときだけ不適合とする。それ以外は、要確認にとどめる。
   */
  mixedChanges?: true;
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
/** 赤の閃光とみなす、赤さ ((R - G - B) × 320) の差 */
const RED_SWING = 20;

interface Target {
  selector: string;
  /** 実際の時間での 1 周期 (ミリ秒)。playbackRate で速めたり遅めたりしたものは、その分を割り戻す */
  cycleMs: number;
  /** アニメーションの時間での 1 周期 (ミリ秒)。周期を刻むときは、こちらで currentTime を動かす */
  localCycleMs: number;
  /** 要素の枠の外にも描かれうるので、表示領域の全体を撮る */
  wide: boolean;
  /** 文書の中の順。測る順は面積で並べ替えるので、結果はこの順に戻して返す */
  order: number;
  /** 同じ要素に、周期の違うアニメーションが重なっているか */
  mixed: boolean;
  /** アニメーション全体の周期の数。終わりなく繰り返すものは null */
  cycles: number | null;
}

type Rect = { x: number; y: number; width: number; height: number };

/** 測る数の上限を超えたため、測らなかった明滅の候補 */
export interface SkippedFlash {
  selector: string;
  cycleMs: number;
}

declare global {
  interface Window {
    __kikoriFlash?: { groups: { element: Element; animations: Animation[]; base: number[]; local: number[]; original: number[] }[]; paused: Animation[] };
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

/**
 * 平均の列から、明るさ (または赤さ) が上がって下がる組の数を、周期の端をまたいで数える。
 * WCAG の閃光は、向きの違う 2 つの変化の組で、どちらの変化も threshold 以上 (相対輝度なら 0.1 以上) 動き、暗い側が darkSideMax (0.8) より暗いもの。
 * 変化は、直前の山または谷から threshold 以上動いたときに 1 つと数える (analyseSamples の Transitions と同じ)。
 * 列全体の振れ幅を基準にすると、一度大きく変わったあとの小さな揺れを、閃光に数えてしまう。
 * @see https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html
 */
function countFlashes(series: number[], threshold: number, darkSideMax = Infinity): number {
  const length = series.length;
  let extreme = series[0]!;
  // いまの変化が始まったところの値。同じ向きに進み続けて、暗い側が十分に暗くなったら、そこで数える。
  let origin = extreme;
  let direction = 0;
  let counted = false;
  let transitions = 0;
  for (let k = 1; k <= length * 2; k++) {
    const value = series[k % length]!;
    const diff = value - extreme;
    if ((direction === 1 && diff >= 0) || (direction === -1 && diff <= 0)) {
      // 同じ向きに進んでいる間は、山または谷を更新する。
      extreme = value;
      if (!counted && Math.min(origin, value) < darkSideMax) {
        counted = true;
        // 1 周めは、始まりの向きを決めるために使う。2 周めの変化だけを数える。
        if (k > length) transitions++;
      }
      continue;
    }
    if (Math.abs(diff) < threshold) continue;
    direction = diff > 0 ? 1 : -1;
    origin = extreme;
    extreme = value;
    counted = Math.min(origin, value) < darkSideMax;
    if (counted && k > length) transitions++;
  }
  return Math.floor(transitions / 2);
}

/**
 * 印の付いた画素が最も多い、windowWidth × windowHeight の範囲と、その数。範囲が画像より大きければ、画像の大きさに縮める。
 * analyseSamples の中の densest と同じ求め方。
 */
function densestWindow(mask: Uint8Array, width: number, height: number, windowWidth: number, windowHeight: number): number {
  const ww = Math.max(1, Math.min(width, windowWidth));
  const wh = Math.max(1, Math.min(height, windowHeight));
  const sums = new Int32Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += mask[y * width + x]!;
      sums[(y + 1) * (width + 1) + x + 1] = sums[y * (width + 1) + x + 1]! + row;
    }
  }
  let best = 0;
  for (let y = 0; y + wh <= height; y++) {
    for (let x = 0; x + ww <= width; x++) {
      const count = sums[(y + wh) * (width + 1) + x + ww]! - sums[y * (width + 1) + x + ww]! - sums[(y + wh) * (width + 1) + x]! + sums[y * (width + 1) + x]!;
      if (count > best) best = count;
    }
  }
  return best;
}

/**
 * 宣言されたアニメーションを測るときの、1 コマの画素の数の上限。1280 × 720 の画面いっぱいまでは、そのまま測る。
 * 1 周期を最大 60 コマに刻み、コマはすべて持っておくので、画素の多い要素 (高精細の画面で大きく表示したものなど) では、メモリーを大きく使う。
 * 上限を超えるコマは、縦横を同じ倍率で縮めてから測る。
 */
export const MAX_FRAME_PIXELS = 1280 * 720;

/** コマを縮める倍率。上限に収まれば 1 で、縮めない。 */
export function frameReduction(width: number, height: number): number {
  const pixels = width * height;
  return pixels <= MAX_FRAME_PIXELS ? 1 : Math.ceil(Math.sqrt(pixels / MAX_FRAME_PIXELS));
}

/**
 * コマを、factor 四方の画素の色の平均で縮める。端で factor に満たない部分は、その中の画素だけで平均する。
 * 点を間引くのではなく平均するので、細かく明暗がつりあった模様が、縮めたあとで明滅に見えることはない。
 */
export function shrinkFrame(frame: Bitmap, factor: number): Bitmap {
  if (factor <= 1) return frame;
  const width = Math.ceil(frame.width / factor);
  const height = Math.ceil(frame.height / factor);
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sums = [0, 0, 0, 0];
      let count = 0;
      for (let sy = y * factor; sy < Math.min(frame.height, (y + 1) * factor); sy++) {
        for (let sx = x * factor; sx < Math.min(frame.width, (x + 1) * factor); sx++) {
          const at = (sy * frame.width + sx) * 4;
          for (let c = 0; c < 4; c++) sums[c]! += frame.data[at + c]!;
          count++;
        }
      }
      const to = (y * width + x) * 4;
      for (let c = 0; c < 4; c++) data[to + c] = Math.round(sums[c]! / count);
    }
  }
  return { width, height, data };
}

/** 同じ位置を撮り直したときに、変わったとみなす画素の差 (RGB の差の合計)。同じ見た目でも、描き直すたびに端の画素がわずかに揺れることがある。 */
const CHANGED_PIXEL = 24;

/** 2 枚の画像で色の違う画素に、印を付ける。大きさが違えば、すべての画素に付ける。 */
export function markChanged(mask: Uint8Array, first: Bitmap, second: Bitmap): void {
  if (first.width !== second.width || first.height !== second.height) {
    mask.fill(1);
    return;
  }
  for (let i = 0; i < mask.length; i++) {
    const at = i * 4;
    const diff = Math.abs(first.data[at]! - second.data[at]!) + Math.abs(first.data[at + 1]! - second.data[at + 1]!) + Math.abs(first.data[at + 2]! - second.data[at + 2]!);
    if (diff > CHANGED_PIXEL) mask[i] = 1;
  }
}

/** 印の付いた画素を、黒で塗りつぶす。すべてのコマで塗りつぶせば、その画素は変わらないので、明滅に数えない。 */
function blank(frame: Bitmap, mask: Uint8Array): void {
  for (let i = 0; i < mask.length; i++) if (mask[i] === 1) frame.data.fill(0, i * 4, i * 4 + 3);
}

/**
 * analyseFrames で明滅の回数を数える、ますの 1 辺 (CSS px)。
 * WCAG は、1 辺が視野 0.1 度より小さい市松模様のように、細かく明暗がつりあった模様を閃光に数えない。
 * 視野 10 度を 341 px とする目安では、0.1 度は約 3.4 px にあたるので、それを切り上げた 4 px とする。
 * @see https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html
 */
const CELL_CSS_PX = 4;

/**
 * 1 周期ぶんのコマから、明滅の回数、面積、明るさの差を求める。
 * scale は、画像の 1 辺が CSS px の何倍かを表す。端末の画素で撮った画像の面積を、CSS px に直すために使う。
 * cycles は、アニメーション全体の周期の数。繰り返しの回数が決まっているものは、全体の明滅の回数を超えて数えない。
 * 面積は、要素全体ではなく、視野 10 度にあたる 341 × 256 px の範囲ごとに数え、その最大をとる (analyseSamples と同じ)。
 */
export function analyseFrames(frames: Bitmap[], cycleMs: number, scale = 1, cycles = Infinity): Pick<FlashMeasure, "flashesPerSecond" | "areaPx" | "luminanceSwing" | "saturatedRed" | "verdict"> {
  const first = frames[0]!;
  const pixels = first.width * first.height;
  const low = new Float32Array(pixels).fill(1);
  const high = new Float32Array(pixels).fill(0);
  // 赤の閃光は、明るさの差が小さくても起きる。WCAG の定義に従い、彩度の高い赤を含む遷移を、明るさとは別に数える。
  // 赤さは (R - G - B) × 320 で、負の値は 0 とする。この値が 20 を超えて変わり、どちらかの状態で R / (R + G + B) が 0.8 以上のもの。
  const redLow = new Float32Array(pixels).fill(Infinity);
  const redHigh = new Float32Array(pixels).fill(0);
  const saturated = new Uint8Array(pixels);
  // コマごとの画素の値は、配列に持たず、必要なときにコマから求め直す。コマの数だけ画素ごとの配列を持つと、メモリーを大きく使う。
  // 求め直した値は、32 ビットの浮動小数点数に丸めて、配列に持っていたときと同じ値にする。
  const lumAt = (frame: Bitmap, i: number): number => Math.fround(luminance(frame.data[i * 4]!, frame.data[i * 4 + 1]!, frame.data[i * 4 + 2]!));
  const redAt = (frame: Bitmap, i: number): number => Math.fround((Math.max(0, frame.data[i * 4]! - frame.data[i * 4 + 1]! - frame.data[i * 4 + 2]!) / 255) * 320);
  for (const frame of frames) {
    for (let i = 0; i < pixels; i++) {
      const r = frame.data[i * 4]!;
      const g = frame.data[i * 4 + 1]!;
      const b = frame.data[i * 4 + 2]!;
      const value = lumAt(frame, i);
      if (value < low[i]!) low[i] = value;
      if (value > high[i]!) high[i] = value;
      const redness = redAt(frame, i);
      if (redness < redLow[i]!) redLow[i] = redness;
      if (redness > redHigh[i]!) redHigh[i] = redness;
      if (r + g + b > 0 && r / (r + g + b) >= 0.8) saturated[i] = 1;
    }
  }
  // 明滅している画素。明るさの差が大きく、暗い側が十分に暗いもの。
  const flashing: number[] = [];
  const redFlashing: number[] = [];
  for (let i = 0; i < pixels; i++) {
    if (high[i]! - low[i]! >= MIN_SWING && low[i]! < DARK_SIDE_MAX) flashing.push(i);
    if (saturated[i] === 1 && redHigh[i]! - redLow[i]! > 20) redFlashing.push(i);
  }
  // 1 秒のどの区間にも、1 秒に入る周期の数ぶんの明滅しか入らない。繰り返しの回数が決まっていれば、全体の回数より多くは入らない。
  // 200 ミリ秒の周期で 3 回だけ明滅するものは、全体で 3 回なので、1 秒に 3 回を超えない。
  // 明滅のない周期は、終わりなく繰り返しても 0 回 (0 × Infinity を NaN にしない)。
  const perSecond = (perCycle: number): number => (perCycle === 0 ? 0 : Math.round(Math.min((perCycle * 1000) / cycleMs, perCycle * cycles) * 10) / 10);
  const toCss = (count: number): number => Math.round(count / (scale * scale));
  // 視野 10 度にあたる範囲。画像の画素で数える。
  const windowWidth = Math.floor(341 * scale);
  const windowHeight = Math.floor(256 * scale);

  // 明滅の回数は、CELL_CSS_PX 四方のますごとに数える。ますは CSS px で決め、画像では scale 倍の画素になる。
  // 画像全体の平均で数えると、速く明滅する小さい部分と、ゆっくり変わる広い部分が混ざり、
  // 小さい部分の回数と広い部分の面積を組み合わせて、閾値を超えたと見誤る。
  // そこで、1 秒に 3 回を超えて明滅するますだけを集め、その面積を視野 10 度の範囲ごとに数える。
  // ますより細かく、明暗がつりあった模様は、ますの平均が変わらないので、閃光に数えない。
  const cell = Math.max(1, Math.round(CELL_CSS_PX * scale));
  const blocksAcross = Math.ceil(first.width / cell);
  const blocks = blocksAcross * Math.ceil(first.height / cell);
  const blockIndex = new Int32Array(pixels);
  for (let i = 0; i < pixels; i++) blockIndex[i] = Math.floor(Math.floor(i / first.width) / cell) * blocksAcross + Math.floor((i % first.width) / cell);
  const blockOf = (i: number): number => blockIndex[i]!;
  /** 明滅している画素について、ますごとの明滅の回数 (1 秒あたり) と、ますの平均の値の幅を求める。 */
  /**
   * sure を渡すと、変化ごとに sure 以上動いたものだけで数えた回数も求める。不適合と言うときの余裕に使う。
   */
  const perBlock = (of: number[], valueAt: (frame: Bitmap, i: number) => number, threshold: number, darkSideMax: number, sure?: number): { rate: Float64Array; sureRate: Float64Array; swing: Float64Array; members: Int32Array } => {
    const members = new Int32Array(blocks);
    for (const i of of) members[blockOf(i)]!++;
    const series = frames.map((frame) => {
      const sums = new Float32Array(blocks);
      for (const i of of) sums[blockOf(i)]! += valueAt(frame, i);
      return sums;
    });
    // 回数は 1 秒あたりの小数 (3.3 など) なので、丸めの誤差が出ないよう 64 ビットで持つ。
    const rate = new Float64Array(blocks);
    const sureRate = new Float64Array(blocks);
    const swing = new Float64Array(blocks);
    for (let block = 0; block < blocks; block++) {
      const count = members[block]!;
      if (count === 0) continue;
      const means = series.map((sums) => sums[block]! / count);
      rate[block] = perSecond(countFlashes(means, threshold, darkSideMax));
      if (sure !== undefined) sureRate[block] = perSecond(countFlashes(means, sure, darkSideMax));
      swing[block] = Math.max(...means) - Math.min(...means);
    }
    return { rate, sureRate, swing, members };
  };
  /** 条件に合うますの、明滅している画素が最も多い範囲の面積 (CSS px の 2 乗) */
  const areaOf = (of: number[], keep: (block: number) => boolean): number => {
    const mask = new Uint8Array(pixels);
    let any = false;
    for (const i of of) {
      if (!keep(blockOf(i))) continue;
      mask[i] = 1;
      any = true;
    }
    return any ? toCss(densestWindow(mask, first.width, first.height, windowWidth, windowHeight)) : 0;
  };
  /** 条件に合うますのうち、最も多い回数と、画素の数で重みをつけた値の幅の平均 */
  const summary = (measured: { rate: Float64Array; swing: Float64Array; members: Int32Array }, keep: (block: number) => boolean): { flashesPerSecond: number; swing: number } => {
    let most = 0;
    let swing = 0;
    let weight = 0;
    for (let block = 0; block < blocks; block++) {
      const count = measured.members[block]!;
      if (count === 0 || !keep(block)) continue;
      most = Math.max(most, measured.rate[block]!);
      swing += measured.swing[block]! * count;
      weight += count;
    }
    return { flashesPerSecond: most, swing: weight > 0 ? swing / weight : 0 };
  };

  // 閾値を超えるますと、余裕をもって超えるます。余裕は、回数が 3.5 回以上、明るさの差が下限の 2 倍以上。
  let general = { flashesPerSecond: 0, areaPx: 0, swing: 0, sureAreaPx: 0 };
  if (flashing.length > 0) {
    const measured = perBlock(flashing, lumAt, MIN_SWING, DARK_SIDE_MAX, MIN_SWING * 2);
    const over = (block: number): boolean => measured.rate[block]! > 3;
    // 余裕は、ますの値の幅ではなく、変化ごとに求める。1 回の大きな変化で幅が広がっても、ほかの小さな変化は余裕に数えない。
    const sure = (block: number): boolean => measured.sureRate[block]! >= 3.5;
    const areaPx = areaOf(flashing, over);
    // 閾値を超えるますがなければ、明滅しているますの中で、最も多い回数を示す。
    const shown = summary(measured, areaPx > 0 ? over : () => true);
    general = { ...shown, areaPx, sureAreaPx: areaOf(flashing, sure) };
  }
  let red = { flashesPerSecond: 0, areaPx: 0 };
  if (redFlashing.length > 0) {
    // 赤の閃光の変化は、赤さが 20 を超えて変わるもの (analyseSamples と同じ)。
    const measured = perBlock(redFlashing, redAt, RED_SWING, Infinity);
    const over = (block: number): boolean => measured.rate[block]! > 3;
    const areaPx = areaOf(redFlashing, over);
    red = { flashesPerSecond: summary(measured, areaPx > 0 ? over : () => true).flashesPerSecond, areaPx };
  }
  const generalOver = general.areaPx >= SAFE_AREA_PX;
  const redOver = red.areaPx >= SAFE_AREA_PX;
  const verdict: FlashVerdict =
    // 余裕をもって超えるときだけ、不適合とする。余裕をもって超えるますだけで、面積が閾値の 2 倍に届くこと。閾値のあたりは、測定だけでは決めない。
    general.sureAreaPx >= SAFE_AREA_PX * 2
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

/** measureAllFlashes の結果 */
export interface AllFlashes {
  /** 宣言されたアニメーションを測った結果 */
  declared: FlashMeasure[];
  /** 描かれたコマを受け取って測った結果。受け取れなかったときは null */
  sampled: SampledFlash | null;
  /**
   * 測る数の上限 (MAX_TARGETS) を超えたため、測らなかった候補。測らなかったので、閃光にあたるかは分からない。
   * 呼び出し側は、要確認として挙げ、2.3.1 を調べたとは言わない。
   */
  skipped: SkippedFlash[];
  /** 宣言されたアニメーションを測る途中で失敗した。declared と skipped は空になり、測っていない候補が残りうる */
  declaredFailed: boolean;
}

/**
 * 速い明滅を、2 つの方法で測る。宣言されたアニメーションを先に測り、そのあとで、描かれたコマを受け取って測る。
 * 先に測って不適合か要確認になった要素のアニメーションは、コマを受け取る間は止めておく。同じ明滅を 2 回指摘しないため。
 * 閾値を下回ると測ったものは止めない。測り方の及ばない明滅 (要素の枠の外に描くものなど) を、コマの方法で見直せるようにする。
 * ほかの変化が混ざって要確認になったものも止めない。コマの方法で同じ要素の明滅を測れたら、その結果のほうを使う。
 */
export async function measureAllFlashes(page: Page): Promise<AllFlashes> {
  try {
    const declared = await measureDeclared(page, true).catch(() => null);
    const sampled = await sampleFlashes(page).catch(() => null);
    const remeasured = (each: FlashMeasure): boolean => each.verdict === "review" && each.mixedChanges === true && sampled !== null && sampled.verdict !== "below" && sampled.selector === each.selector;
    return { declared: (declared?.results ?? []).filter((each) => !remeasured(each)), sampled, skipped: declared?.skipped ?? [], declaredFailed: declared === null };
  } finally {
    await page.evaluate(resumeFlashes, []).catch(() => undefined);
  }
}

/**
 * ページを表示した時点で動いている、速い明滅を測る。測ったあと、アニメーションは元どおり動かす。
 * holdReported を指定すると、不適合か要確認になった要素のアニメーションだけは止めたままにする。
 */
export async function measureFlashes(page: Page, holdReported = false): Promise<FlashMeasure[]> {
  return (await measureDeclared(page, holdReported)).results;
}

async function measureDeclared(page: Page, holdReported: boolean): Promise<{ results: FlashMeasure[]; skipped: SkippedFlash[] }> {
  const { targets, skipped } = await page.evaluate(prepareFlashes, { limit: MAX_TARGETS, maxCycleMs: MAX_CYCLE_MS });
  const results: (FlashMeasure & { order: number })[] = [];
  /** 止めたままにする対象の番号 */
  const held: number[] = [];
  try {
    for (const [index, target] of targets.entries()) {
      const base = { selector: target.selector, cycleMs: target.cycleMs, flashesPerSecond: 0, areaPx: 0, luminanceSwing: 0, saturatedRed: false };
      if (target.mixed) {
        results.push({ ...base, order: target.order, verdict: "unmeasured", reason: "animations with different periods overlap on this element" });
        continue;
      }
      // 要素を画面の中に運んでから、その位置を読む。ほかの要素を測る間にスクロールが動いているため。
      const rect = await page.evaluate(locateFlash, { index, wide: target.wide });
      if (!rect || rect.width < 1 || rect.height < 1) {
        results.push({ ...base, order: target.order, verdict: "unmeasured", reason: "the element is outside the viewport" });
        continue;
      }
      const steps = Math.min(MAX_STEPS, Math.max(MIN_STEPS, Math.ceil(target.cycleMs / STEP_MS)));
      const shoot = async (step: number): Promise<Bitmap> => {
        await page.evaluate(stepFlash, { index, fraction: step / steps, cycleMs: target.localCycleMs });
        return decodePng(await page.screenshot({ type: "png", clip: rect, caret: "hide" }));
      };
      const frames: Bitmap[] = [];
      // 画素の多いコマは、撮るたびに縮めて持つ。倍率は最初のコマの大きさで決める。
      let reduction = 1;
      for (let step = 0; step < steps; step++) {
        const shot = await shoot(step);
        if (step === 0) reduction = frameReduction(shot.width, shot.height);
        frames.push(shrinkFrame(shot, reduction));
      }
      // 端末では、画像が CSS px より細かい画素で撮られる。面積は CSS px で数える。縮めたコマでは、縮めた分だけ倍率が下がる。
      const analyse = (): ReturnType<typeof analyseFrames> => analyseFrames(frames, target.cycleMs, frames[0]!.width / rect.width, target.cycles ?? Infinity);
      let measured = analyse();
      // 縮めて測ったものは、精度が下がるので、不適合とは言い切らない。
      // 表示領域の全体を撮ったものは、ほかの要素の変化 (スクリプトによる書き換えなど) も写りうるので、不適合とは言い切らない。
      const lowered = reduction > 1 || target.wide;
      // 不適合にあたるときは、同じ位置をもう 1 周期ぶん撮り直し、アニメーションのほかに変わったところがないかを確かめる。
      let mixedChanges = false;
      if (measured.verdict === "fail" && !lowered) {
        const unsteady = new Uint8Array(frames[0]!.width * frames[0]!.height);
        for (let step = 0; step < steps; step++) markChanged(unsteady, frames[step]!, await shoot(step));
        if (unsteady.includes(1)) {
          mixedChanges = true;
          for (const frame of frames) blank(frame, unsteady);
          const steady = analyse();
          // 変わらなかった画素だけで不適合にあたるなら、その値を示す。あたらないときは、混ざったままの値を要確認として示す。
          if (steady.verdict === "fail") measured = steady;
          else measured = { ...measured, verdict: "review" };
        }
      }
      const result: FlashMeasure = {
        ...base,
        ...measured,
        verdict: lowered && measured.verdict === "fail" ? "review" : measured.verdict,
        ...(mixedChanges ? { mixedChanges: true as const } : {}),
        ...(target.wide ? { wholeViewport: true } : {}),
        ...(reduction > 1 ? { reducedBy: reduction } : {}),
      };
      results.push({ ...result, order: target.order });
      // ほかの変化が混ざって確かめられなかったものは、止めない。実際の時間で描かれたコマを測れば、確かめられることがある。
      if (result.verdict === "fail" || (result.verdict === "review" && !mixedChanges)) held.push(index);
    }
  } finally {
    await page.evaluate(resumeFlashes, holdReported ? held : []).catch(() => undefined);
  }
  // 結果は、文書の順に戻して返す。
  return { results: results.sort((a, b) => a.order - b.order).map(({ order: _order, ...result }) => result), skipped };
}

/**
 * ブラウザ側で実行する。速く明滅するアニメーションを、対象の要素ごとにまとめ、ページ全体のアニメーションを止める。
 * 測るのは limit 個までで、明滅しうる面積の広いものから選ぶ。残りは skipped に返す。
 */
function prepareFlashes({ limit, maxCycleMs }: { limit: number; maxCycleMs: number }): { targets: Target[]; skipped: SkippedFlash[] } {
  const kikori = window.__kikori;
  // 明るさや色を変えうるプロパティ。CSS アニメーションの getKeyframes は、短い形を長い形に開いて返す
  // (border-color は borderTopColor など、background は backgroundColor と backgroundImage など)。
  // 名前の完全一致では、そうした明滅が候補から落ちる。色の付くプロパティは末尾の Color で選び、画像と影も足す。
  const FLASHING = ["opacity", "visibility", "color", "filter", "backdropFilter", "fill", "stroke", "boxShadow", "textShadow", "background", "backgroundImage", "border", "borderImage", "borderImageSource", "outline"];
  // 塗りの透明度、表示の切り替え、背景の位置と大きさ (スプライトで絵を切り替える明滅)、切り抜きとマスク、辺ごとの枠の短い形も、明るさを変えうる。
  const MORE_FLASHING = ["fillOpacity", "strokeOpacity", "display", "content", "backgroundPosition", "backgroundPositionX", "backgroundPositionY", "backgroundSize", "clipPath", "borderTop", "borderRight", "borderBottom", "borderLeft"];
  const flashing = (prop: string): boolean => FLASHING.includes(prop) || MORE_FLASHING.includes(prop) || /Color$/.test(prop) || /^(webkitM|m)ask/.test(prop);
  // 要素の枠の外に描かれるもの。影、outline、filter (drop-shadow や blur) は、枠の外まで広がる。
  const OUTSIDE = ["boxShadow", "textShadow", "outlineColor", "outlineWidth", "outlineOffset", "outline", "filter", "borderImage", "borderImageSource"];
  // 明滅する要素は、調べた瞬間に透明なことがある。透明かどうかではなく、場所を占めているかで決める。
  // 擬似要素のアニメーションは、ホストの枠とは別の場所と大きさで描かれる。ホストが表示されていて、擬似要素が描かれていればよい。
  const occupiesSpace = (el: Element, pseudo: string | null): boolean => {
    if (getComputedStyle(el).display === "none") return false;
    if (pseudo) {
      const style = getComputedStyle(el, pseudo);
      return style.display !== "none" && !["none", "normal"].includes(style.content);
    }
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0;
  };
  /**
   * 要素の枠の外にも描かれうるかを返す。枠の外に描く影や outline、擬似要素は、要素の透明度や filter の変化に合わせて明滅する。
   * そうした明滅は、要素の枠で切り取って撮ると写らない。
   * - animated: 擬似要素のアニメーションか、枠の外に描く性質 (影、outline、filter) そのものが変わる。広さは分からない
   * - static: 要素に、枠の外に描く影や outline、位置を指定した擬似要素がある。広さは、その大きさまで
   * - null: 枠の中に描く
   */
  const drawsOutside = (el: Element, pseudo: string | null, keyframes: Keyframe[]): "animated" | "static" | null => {
    if (pseudo) return "animated";
    if (keyframes.some((frame) => OUTSIDE.some((prop) => prop in frame))) return "animated";
    const style = getComputedStyle(el);
    // 内側の影 (inset) は、枠の中に描かれる。
    if (style.boxShadow !== "none" && style.boxShadow.split(/,(?![^(]*\))/).some((shadow) => !/\binset\b/.test(shadow))) return "static";
    if (style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0) return "static";
    const generated = ["::before", "::after"].some((which) => {
      const box = getComputedStyle(el, which);
      return !["none", "normal"].includes(box.content) && ["absolute", "fixed"].includes(box.position);
    });
    return generated ? "static" : null;
  };
  const byElement = new Map<Element, { animation: Animation; cycleMs: number; localCycleMs: number; cycles: number | null; base: number; outside: "animated" | "static" | null }[]>();
  for (const animation of document.getAnimations()) {
    const effect = animation.effect;
    if (animation.playState !== "running" || !(effect instanceof KeyframeEffect) || !effect.target) continue;
    const timing = effect.getComputedTiming();
    const duration = Number(timing.duration);
    if (!(duration > 0)) continue;
    // 行って戻る指定では、明るさが元に戻るまでに 2 回ぶんかかる。
    const localCycleMs = duration * (/alternate/.test(String(timing.direction)) ? 2 : 1);
    // playbackRate が 2 なら、実際の時間では半分の長さで 1 周期が終わる。点滅の回数は、実際の時間で数える。
    const rate = Math.abs(animation.playbackRate);
    if (!(rate > 0)) continue;
    const cycleMs = localCycleMs / rate;
    // 1 周期の中で何度も明滅するものがあるので、周期の長いものも測る。回数は、測った結果から数える。
    if (cycleMs >= maxCycleMs) continue;
    // 繰り返しの回数が決まっているものは、全体の周期の数を覚えておき、全体の明滅の回数を超えて数えない。
    // 1 周期に満たないものは、周期を刻んで測れないので除く。
    const endless = timing.iterations === Infinity;
    const active = Number(timing.activeDuration);
    if (!endless && !(active >= localCycleMs)) continue;
    const keyframes = effect.getKeyframes();
    if (!keyframes.some((frame) => Object.keys(frame).some(flashing))) continue;
    const pseudo = effect.pseudoElement;
    if (!occupiesSpace(effect.target, pseudo)) continue;
    // 刻む 1 周期は、アニメーションが動いている間に収める。始まる前 (animation-delay の間) や終わった後を刻むと、明滅が写らない。
    const delay = Number(timing.delay) || 0;
    const now = Number(animation.currentTime ?? 0);
    const base = endless ? Math.max(now, delay) : Math.min(Math.max(now, delay), delay + active - localCycleMs);
    byElement.set(effect.target, [...(byElement.get(effect.target) ?? []), { animation, cycleMs, localCycleMs, cycles: endless ? null : active / localCycleMs, base, outside: drawsOutside(effect.target, pseudo, keyframes) }]);
  }
  // 上限で切る前に、明滅しうる面積の広い順、周期の短い順に並べる。閃光の閾値は面積で決まるので、広いものほど先に測る。
  // 擬似要素や、枠の外に描く性質そのものが変わるものは、表示領域の全体に広がりうるとみなす。
  // 動かない影や outline があるだけのものは、要素の枠の大きさで並べる。そうしないと、影のある小さな要素が上限を埋める。
  // 並びが同じものは、文書の順を保つ。
  const viewportArea = window.innerWidth * window.innerHeight;
  const areaOf = (el: Element, anywhere: boolean): number => {
    if (anywhere) return viewportArea;
    const box = el.getBoundingClientRect();
    return Math.min(viewportArea, box.width * box.height);
  };
  const ranked = [...byElement.entries()]
    .map(([element, list], order) => ({
      element,
      list,
      order,
      wide: list.some((each) => each.outside !== null),
      anywhere: list.some((each) => each.outside === "animated"),
      cycleMs: Math.min(...list.map((each) => each.cycleMs)),
    }))
    .map((entry) => ({ ...entry, area: areaOf(entry.element, entry.anywhere) }))
    .sort((a, b) => b.area - a.area || a.cycleMs - b.cycleMs);
  const groups = ranked.slice(0, limit).map((entry) => [entry.element, entry.list, entry.wide, entry.order] as const);
  const skipped = ranked.slice(limit).map((entry) => ({ selector: kikori.selector(entry.element), cycleMs: entry.cycleMs }));
  const paused: Animation[] = [];
  for (const animation of document.getAnimations()) {
    if (animation.playState === "running") {
      animation.pause();
      paused.push(animation);
    }
  }
  window.__kikoriFlash = { groups: groups.map(([element, list]) => ({ element, animations: list.map((each) => each.animation), base: list.map((each) => each.base), local: list.map((each) => each.localCycleMs), original: list.map((each) => Number(each.animation.currentTime ?? 0)) })), paused };
  const targets = groups.map(([el, list, wide, order]) => ({
    selector: kikori.selector(el),
    cycleMs: list[0]!.cycleMs,
    localCycleMs: list[0]!.localCycleMs,
    wide,
    order,
    mixed: list.some((each) => Math.abs(each.cycleMs - list[0]!.cycleMs) > 1),
    // 重なったアニメーションのうち、最も長く続くものの周期の数。
    cycles: list.some((each) => each.cycles === null) ? null : Math.max(...list.map((each) => each.cycles ?? 0)),
  }));
  return { targets, skipped };
}

/**
 * ブラウザ側で実行する。対象の要素を画面の中に運び、表示領域の中に見えている範囲を返す。
 * wide が真なら、枠の外にも描かれうるので、表示領域の全体を返す。
 * 範囲は、要素と、その子孫の枠を合わせたもの。子孫は、要素の透明度などの変化に合わせて明滅し、要素の枠をはみ出すことがある。
 */
function locateFlash({ index, wide }: { index: number; wide: boolean }): Rect | null {
  const el = window.__kikoriFlash?.groups[index]?.element;
  if (!el) return null;
  // scroll-behavior: smooth に従うと、画面の中に着く前に測ってしまう。instant は CSS の smooth を上書きする。
  el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  if (wide) return { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
  const own = el.getBoundingClientRect();
  const box = { left: own.left, top: own.top, right: own.right, bottom: own.bottom };
  for (const inner of Array.from(el.querySelectorAll("*")).slice(0, 1000)) {
    const rect = inner.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    box.left = Math.min(box.left, rect.left);
    box.top = Math.min(box.top, rect.top);
    box.right = Math.max(box.right, rect.right);
    box.bottom = Math.max(box.bottom, rect.bottom);
  }
  const x = Math.max(0, Math.floor(box.left));
  const y = Math.max(0, Math.floor(box.top));
  const width = Math.min(window.innerWidth, Math.ceil(box.right)) - x;
  const height = Math.min(window.innerHeight, Math.ceil(box.bottom)) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/**
 * ブラウザ側で実行する。対象のアニメーションを、周期の中の指定した位置に動かす。
 * currentTime はアニメーションの中の時間なので、それぞれのアニメーションの中の周期 (local) で刻む。
 * playbackRate の違うアニメーションは、実際の時間の周期が同じでも、中の周期が違う。
 */
async function stepFlash({ index, fraction, cycleMs }: { index: number; fraction: number; cycleMs: number }): Promise<void> {
  const group = window.__kikoriFlash?.groups[index];
  if (!group) return;
  group.animations.forEach((animation, i) => {
    animation.currentTime = group.base[i]! + (group.local[i] ?? cycleMs) * fraction;
  });
  // 動かした先の見た目が描かれるのを待つ。
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}

/** ブラウザ側で実行する。止めたアニメーションを、元どおり動かす。hold に番号を挙げた対象のものは、止めたままにする。 */
function resumeFlashes(hold: number[]): void {
  const state = window.__kikoriFlash;
  if (!state) return;
  const held = new Set(state.groups.filter((_, index) => hold.includes(index)).flatMap((group) => group.animations));
  // 刻むために動かした時刻を、測る前の時刻に戻す。
  for (const group of state.groups) {
    group.animations.forEach((animation, i) => {
      try {
        animation.currentTime = group.original[i]!;
      } catch {
        // 取り除かれたアニメーションは動かせない。
      }
    });
  }
  for (const animation of state.paused) {
    if (held.has(animation)) continue;
    try {
      animation.play();
    } catch {
      // 取り除かれたアニメーションは動かせない。
    }
  }
  if (held.size > 0) window.__kikoriFlash = { groups: [], paused: [...held] };
  else delete window.__kikoriFlash;
}

/** 描かれたコマを受け取って測った結果 */
export interface SampledFlash {
  /** 明滅している範囲の中の要素。範囲が閾値を下回るときは null */
  selector: string | null;
  /** 1 秒の間に起きた明滅の回数の、最大 */
  flashesPerSecond: number;
  /** 視野 10 度にあたる範囲の中で、同時に明滅している面積の最大 (CSS px の 2 乗) */
  areaPx: number;
  /** 明滅している部分の、相対輝度の差の平均 (0 から 1) */
  luminanceSwing: number;
  saturatedRed: boolean;
  verdict: Exclude<FlashVerdict, "unmeasured">;
  /** 視野 10 度にあたる範囲の中で、明滅している部分を囲む範囲 (CSS px) */
  region: Rect | null;
  /** 明滅している部分の中の 1 点 (CSS px) */
  point: { x: number; y: number } | null;
  /** 受け取ったコマの数 */
  frames: number;
}

/** 描かれたコマと、それが描かれた時刻 (ミリ秒) */
export interface FlashSample {
  bitmap: Bitmap;
  timeMs: number;
}

/** コマを受け取り続ける時間 (ミリ秒)。1 秒の間の回数を数えるので、1 秒より長くとる。 */
const SAMPLE_MS = 2500;
/** 受け取るコマの、CSS px に対する縮尺。細かい模様は、ブラウザが縮めるときに平均される。 */
const SAMPLE_SCALE = 0.25;
/** 1 秒の区間をずらす間隔 (ミリ秒) */
const SLOT_STEP_MS = 50;
/**
 * 1 秒の間に、明るさの向きの変化がこの数あれば、閃光は 3 回を超える。閃光 1 回は、向きの違う変化 2 つからなる。
 * @see https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html
 */
const OVER_TRANSITIONS = 8;
/** 不適合と言うときに求める数。区間の端で 1 つ数え違えても、3 回を超えることが変わらない。 */
const SURE_TRANSITIONS = 9;
/**
 * 組の平均の変化が、画素の変化の平均のこの割合に届けば、その組はそろって明滅しているとみなす。
 * そろっていれば割合は 1 になり、流れる文字では 0.2 ほどにとどまる。その間をとった値で、WCAG が定める数ではない。
 */
const TOGETHER_SHARE = 0.5;
/** 細かい模様かどうかを見る、ますの 1 辺 (受け取ったコマの画素の数) */
const BLOCK = 4;

/**
 * 画素ごとに、値が上がって下がる向きの変化を数える。変化は、直前の山または谷から threshold 以上動いたときに 1 つと数える。
 * 数えた変化は、その時刻を含む 1 秒の区間のすべてに足す。
 */
class Transitions {
  private readonly extreme: Float32Array;
  private readonly direction: Int8Array;
  readonly counts: Uint8Array[];

  constructor(size: number, slots: number, private readonly threshold: number, private readonly darkSideMax = Infinity) {
    this.extreme = new Float32Array(size);
    this.direction = new Int8Array(size);
    this.counts = Array.from({ length: slots }, () => new Uint8Array(size));
  }

  start(i: number, value: number): void {
    this.extreme[i] = value;
  }

  feed(i: number, value: number, firstSlot: number, lastSlot: number): void {
    const from = this.extreme[i]!;
    const direction = this.direction[i]!;
    const diff = value - from;
    // 同じ向きに進んでいる間は、山または谷を更新するだけ。
    if ((direction === 1 && diff >= 0) || (direction === -1 && diff <= 0)) {
      this.extreme[i] = value;
      return;
    }
    if (Math.abs(diff) < this.threshold) return;
    this.direction[i] = diff > 0 ? 1 : -1;
    this.extreme[i] = value;
    // 暗い側が十分に暗くない変化は、閃光に数えない。
    if (Math.min(from, value) >= this.darkSideMax) return;
    for (let k = firstSlot; k <= lastSlot; k++) {
      const counts = this.counts[k]!;
      if (counts[i]! < 255) counts[i]!++;
    }
  }
}

const LINEAR = Float32Array.from({ length: 256 }, (_, value) => {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

/**
 * 時刻つきのコマの並びから、閃光を測る。scale は、コマの 1 辺が CSS px の何倍かを表す。
 *
 * WCAG の閾値に従い、次の 3 つを見る。
 * - 回数: 1 秒のどの区間でも、閃光が 3 回以下か。区間を 50 ミリ秒ずつずらして、画素ごとに数える。
 * - 面積: 同じ区間に明滅している画素が、視野 10 度にあたる 341 × 256 px のどの範囲でも、その 25% 以下か。
 * - 細かい模様: 細かい市松模様のように、明暗がつりあった模様は閃光に数えない。ますの平均の明るさが変わらない画素は除く。
 * - そろい方: 面積に数えるのは、そろって明滅している画素だけ。文字や絵が流れるときの、画素ごとにばらばらな明暗の入れ替わりは、閃光に数えない。
 *
 * コマとコマの間の変化は見えないので、回数は少なく数えることはあっても、多く数えることはない。
 * @see https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html
 */
export function analyseSamples(samples: FlashSample[], scale = 1): Omit<SampledFlash, "selector"> {
  const none = { flashesPerSecond: 0, areaPx: 0, luminanceSwing: 0, saturatedRed: false, verdict: "below" as const, region: null, point: null, frames: samples.length };
  const first = samples[0];
  if (!first || samples.length < OVER_TRANSITIONS + 1) return none;
  const { width, height } = first.bitmap;
  const pixels = width * height;
  const start = first.timeMs;
  const span = samples[samples.length - 1]!.timeMs - start;
  const slots = Math.max(1, Math.floor((span - 1000) / SLOT_STEP_MS) + 1);
  const blocksAcross = Math.ceil(width / BLOCK);
  const blocks = blocksAcross * Math.ceil(height / BLOCK);
  const blockOf = new Int32Array(pixels);
  const blockSize = new Float32Array(blocks);
  for (let i = 0; i < pixels; i++) {
    blockOf[i] = Math.floor(Math.floor(i / width) / BLOCK) * blocksAcross + Math.floor((i % width) / BLOCK);
    blockSize[blockOf[i]!]!++;
  }

  const general = new Transitions(pixels, slots, MIN_SWING, DARK_SIDE_MAX);
  const sure = new Transitions(pixels, slots, MIN_SWING * 2, DARK_SIDE_MAX);
  // 赤の閃光は、明るさの差が小さくても起きる。赤さの求め方は analyseFrames と同じ。
  const red = new Transitions(pixels, slots, 20);
  const blockLum = new Transitions(blocks, slots, MIN_SWING / 5);
  const blockRed = new Transitions(blocks, slots, 4);
  const low = new Float32Array(pixels).fill(1);
  const high = new Float32Array(pixels);
  const saturated = new Uint8Array(pixels);
  const lumSum = new Float32Array(blocks);
  const redSum = new Float32Array(blocks);

  /** その時刻を含む 1 秒の区間の、最初と最後 */
  const slotsAt = (time: number): [number, number] => [Math.max(0, Math.ceil((time - 1000) / SLOT_STEP_MS)), Math.min(slots - 1, Math.floor(time / SLOT_STEP_MS))];
  for (const [index, sample] of samples.entries()) {
    const data = sample.bitmap.data;
    const time = sample.timeMs - start;
    const [firstSlot, lastSlot] = slotsAt(time);
    lumSum.fill(0);
    redSum.fill(0);
    for (let i = 0; i < pixels; i++) {
      const r = data[i * 4]!;
      const g = data[i * 4 + 1]!;
      const b = data[i * 4 + 2]!;
      const lum = 0.2126 * LINEAR[r]! + 0.7152 * LINEAR[g]! + 0.0722 * LINEAR[b]!;
      const redness = (Math.max(0, r - g - b) / 255) * 320;
      if (lum < low[i]!) low[i] = lum;
      if (lum > high[i]!) high[i] = lum;
      if (r + g + b > 0 && r / (r + g + b) >= 0.8) saturated[i] = 1;
      lumSum[blockOf[i]!]! += lum;
      redSum[blockOf[i]!]! += redness;
      if (index === 0) {
        general.start(i, lum);
        sure.start(i, lum);
        red.start(i, redness);
      } else {
        general.feed(i, lum, firstSlot, lastSlot);
        sure.feed(i, lum, firstSlot, lastSlot);
        red.feed(i, redness, firstSlot, lastSlot);
      }
    }
    for (let block = 0; block < blocks; block++) {
      const lum = lumSum[block]! / blockSize[block]!;
      const redness = redSum[block]! / blockSize[block]!;
      if (index === 0) {
        blockLum.start(block, lum);
        blockRed.start(block, redness);
      } else {
        blockLum.feed(block, lum, firstSlot, lastSlot);
        blockRed.feed(block, redness, firstSlot, lastSlot);
      }
    }
  }

  // 視野 10 度にあたる範囲。コマの画素で数える。
  const windowWidth = Math.max(1, Math.min(width, Math.floor(341 * scale)));
  const windowHeight = Math.max(1, Math.min(height, Math.floor(256 * scale)));
  const toCss = (count: number): number => Math.round(count / (scale * scale));
  /** 印の付いた画素が最も多い範囲と、その数 */
  const densest = (mask: Uint8Array): { count: number; x: number; y: number } => {
    const sums = new Int32Array((width + 1) * (height + 1));
    for (let y = 0; y < height; y++) {
      let row = 0;
      for (let x = 0; x < width; x++) {
        row += mask[y * width + x]!;
        sums[(y + 1) * (width + 1) + x + 1] = sums[y * (width + 1) + x + 1]! + row;
      }
    }
    let best = { count: 0, x: 0, y: 0 };
    for (let y = 0; y + windowHeight <= height; y++) {
      for (let x = 0; x + windowWidth <= width; x++) {
        const count = sums[(y + windowHeight) * (width + 1) + x + windowWidth]! - sums[y * (width + 1) + x + windowWidth]! - sums[(y + windowHeight) * (width + 1) + x]! + sums[y * (width + 1) + x]!;
        if (count > best.count) best = { count, x, y };
      }
    }
    return best;
  };

  const lumAt = (data: Bitmap["data"], i: number): number => 0.2126 * LINEAR[data[i * 4]!]! + 0.7152 * LINEAR[data[i * 4 + 1]!]! + 0.0722 * LINEAR[data[i * 4 + 2]!]!;
  const rednessAt = (data: Bitmap["data"], i: number): number => (Math.max(0, data[i * 4]! - data[i * 4 + 1]! - data[i * 4 + 2]!) / 255) * 320;

  type Candidate = { slot: number; mask: Uint8Array; x: number; y: number };
  type Found = Candidate & { count: number; transitions: number; members: number[] };
  /**
   * 範囲の中の印の付いた画素のうち、そろって明滅しているものを返す。
   *
   * 閃光は、ある面積の明るさが変わること。文字や絵が横に流れると、画素ごとには明暗が何度も入れ替わる。
   * しかし、入れ替わる時がそろわないので、面積としての明るさはほとんど変わらない。これは動きであって、閃光ではない。
   * そこで、画素を、区間の最初のコマで暗い側にあるものと明るい側にあるものの 2 組に分ける。
   * 組ごとに平均の値の変化を数え、それが閾値を超えた組の画素だけを、閃光の面積に数える。
   * 平均の変化は、画素の変化の半分以上の大きさのものだけを数える。文字が流れるときも、字の並びの間隔に合わせて平均が小さく揺れるため。
   * そろって明滅する画素は、同じ組に入り、平均も同じように変わる。互い違いに明滅する 2 つの面は、別の組として、どちらも数えられる。
   */
  const together = (candidate: Candidate, valueAt: (data: Bitmap["data"], i: number) => number, threshold: number, darkSideMax: number, least: number): Found => {
    const members: number[] = [];
    for (let y = candidate.y; y < candidate.y + windowHeight; y++) {
      for (let x = candidate.x; x < candidate.x + windowWidth; x++) if (candidate.mask[y * width + x] === 1) members.push(y * width + x);
    }
    const from = candidate.slot * SLOT_STEP_MS;
    const inside = samples.filter((sample) => sample.timeMs - start >= from && sample.timeMs - start <= from + 1000);
    const nothing = { ...candidate, count: 0, transitions: 0, members: [] };
    const reference = inside[0];
    if (!reference) return nothing;
    // 画素ごとに、区間の中での値の幅を求め、最初のコマでその中ほどより下にあるか上にあるかで、組に分ける。
    const group = new Uint8Array(members.length);
    const sizes = [0, 0];
    const swings = [0, 0];
    for (const [m, i] of members.entries()) {
      let bottom = Infinity;
      let top = -Infinity;
      for (const sample of inside) {
        const value = valueAt(sample.bitmap.data, i);
        if (value < bottom) bottom = value;
        if (value > top) top = value;
      }
      group[m] = valueAt(reference.bitmap.data, i) < (bottom + top) / 2 ? 0 : 1;
      sizes[group[m]!]!++;
      swings[group[m]!]! += top - bottom;
    }
    // そろって変わる画素の平均は、画素そのものと同じ幅で変わる。平均の変化が画素の変化の半分に届かない組は、そろっていない。
    const means = [0, 1].map((g) => new Transitions(1, slots, Math.max(threshold, sizes[g]! > 0 ? (swings[g]! / sizes[g]!) * TOGETHER_SHARE : 0), darkSideMax));
    for (const [index, sample] of samples.entries()) {
      const sums = [0, 0];
      for (const [m, i] of members.entries()) sums[group[m]!]! += valueAt(sample.bitmap.data, i);
      const [firstSlot, lastSlot] = slotsAt(sample.timeMs - start);
      for (const g of [0, 1]) {
        if (sizes[g] === 0) continue;
        if (index === 0) means[g]!.start(0, sums[g]! / sizes[g]!);
        else means[g]!.feed(0, sums[g]! / sizes[g]!, firstSlot, lastSlot);
      }
    }
    const flashing = [0, 1].filter((g) => sizes[g]! > 0 && means[g]!.counts[candidate.slot]![0]! >= least);
    if (flashing.length === 0) return nothing;
    return {
      ...candidate,
      count: flashing.reduce((sum, g) => sum + sizes[g]!, 0),
      transitions: Math.max(...flashing.map((g) => means[g]!.counts[candidate.slot]![0]!)),
      members: members.filter((_, m) => flashing.includes(group[m]!)),
    };
  };
  const strongest = (of: Transitions, guard: Transitions, least: number, valueAt: (data: Bitmap["data"], i: number) => number, threshold: number, darkSideMax: number, only?: Uint8Array): Found | null => {
    let best: Found | null = null;
    for (let slot = 0; slot < slots; slot++) {
      const counts = of.counts[slot]!;
      const guards = guard.counts[slot]!;
      const mask = new Uint8Array(pixels);
      let any = false;
      for (let i = 0; i < pixels; i++) {
        if (counts[i]! >= least && guards[blockOf[i]!]! >= OVER_TRANSITIONS && (!only || only[i] === 1)) {
          mask[i] = 1;
          any = true;
        }
      }
      if (!any) continue;
      const candidate = densest(mask);
      // そろって明滅する画素は、印の付いた画素より多くはならない。すでに見つけた数に届かない区間は、調べなくてよい。
      if (best && candidate.count <= best.count) continue;
      const found = together({ slot, mask, x: candidate.x, y: candidate.y }, valueAt, threshold, darkSideMax, least);
      if (found.count > 0 && (!best || found.count > best.count)) best = found;
    }
    return best;
  };

  const over = strongest(general, blockLum, OVER_TRANSITIONS, lumAt, MIN_SWING, DARK_SIDE_MAX);
  const certain = strongest(sure, blockLum, SURE_TRANSITIONS, lumAt, MIN_SWING * 2, DARK_SIDE_MAX);
  const redOver = strongest(red, blockRed, OVER_TRANSITIONS, rednessAt, 20, Infinity, saturated);
  const verdict: SampledFlash["verdict"] =
    // 余裕をもって超えるときだけ、不適合とする。求める余裕は analyseFrames と同じで、面積は閾値の 2 倍、明るさの差は 2 倍。
    certain && toCss(certain.count) >= SAFE_AREA_PX * 2
      ? "fail"
      : // 赤の閃光は、明るさの閃光ほど確かめられていないので、要確認にとどめる。
        (over && toCss(over.count) >= SAFE_AREA_PX) || (redOver && toCss(redOver.count) >= SAFE_AREA_PX)
        ? "review"
        : "below";
  const shown = verdict === "fail" ? certain : over && (!redOver || over.count >= redOver.count) ? over : redOver;
  if (!shown) return none;

  let swing = 0;
  let left = width;
  let top = height;
  let right = 0;
  let bottom = 0;
  for (const i of shown.members) {
    const x = i % width;
    const y = Math.floor(i / width);
    swing += high[i]! - low[i]!;
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + 1);
    bottom = Math.max(bottom, y + 1);
  }
  const middle = shown.members[Math.floor(shown.members.length / 2)]!;
  return {
    flashesPerSecond: Math.floor(shown.transitions / 2),
    areaPx: toCss(shown.count),
    luminanceSwing: Math.round((swing / shown.members.length) * 100) / 100,
    saturatedRed: redOver !== null,
    verdict,
    region: { x: Math.round(left / scale), y: Math.round(top / scale), width: Math.round((right - left) / scale), height: Math.round((bottom - top) / scale) },
    point: { x: Math.round(((middle % width) + 0.5) / scale), y: Math.round((Math.floor(middle / width) + 0.5) / scale) },
    frames: samples.length,
  };
}

/**
 * ページの先頭の表示領域について、ブラウザが描いたコマを数秒ぶん受け取り、閃光を測る。
 * コマは、表示が変わるたびに、描かれた時刻とともに届く。Chromium のデバッグ用プロトコルを使う。
 */
export async function sampleFlashes(page: Page): Promise<SampledFlash | null> {
  const viewport = await page.evaluate(() => {
    window.scrollTo({ left: 0, top: 0, behavior: "instant" });
    return { width: window.innerWidth, height: window.innerHeight };
  });
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const received: { data: string; timeMs: number }[] = [];
  try {
    cdp.on("Page.screencastFrame", (frame) => {
      if (frame.metadata.timestamp !== undefined) received.push({ data: frame.data, timeMs: frame.metadata.timestamp * 1000 });
      // 受け取ったことを知らせないと、次のコマが届かない。
      void cdp.send("Page.screencastFrameAck", { sessionId: frame.sessionId }).catch(() => undefined);
    });
    await cdp.send("Page.startScreencast", { format: "png", maxWidth: Math.round(viewport.width * SAMPLE_SCALE), maxHeight: Math.round(viewport.height * SAMPLE_SCALE), everyNthFrame: 1 });
    await page.waitForTimeout(SAMPLE_MS);
    await cdp.send("Page.stopScreencast");
  } finally {
    await cdp.detach().catch(() => undefined);
  }
  const decoded = received.map((frame) => ({ bitmap: decodePng(Buffer.from(frame.data, "base64")), timeMs: frame.timeMs }));
  const first = decoded[0];
  if (!first) return null;
  // 途中で大きさの変わったコマは、比べられないので使わない。
  const samples = decoded.filter((sample) => sample.bitmap.width === first.bitmap.width && sample.bitmap.height === first.bitmap.height);
  const measured = analyseSamples(samples, first.bitmap.width / viewport.width);
  const point = measured.point;
  const selector = measured.verdict === "below" || !point ? null : await page.evaluate(({ x, y }) => {
    const el = document.elementFromPoint(x, y);
    return el ? window.__kikori.selector(el) : null;
  }, point);
  return { ...measured, selector };
}
