import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { type FlashMeasure, SAFE_AREA_PX, analyseFrames, measureAllFlashes, measureFlashes } from "../packages/core/src/web/flashes.js";
import { withPage } from "../packages/core/src/web/page.js";
import type { Bitmap } from "../packages/core/src/web/pixels.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { fixture, fixtures, flashFindings, viewport } from "./helpers/support.js";

// 閃光とメディアの検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();

// --- H-17: 閾値に届かない小さな揺れを、閃光に数えない ---

/** 1 色で塗った画像 */
const grey = (width: number, height: number, value: number): Bitmap => {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([value, value, value, 255], i * 4);
  return { width, height, data };
};

const flashesOf = (name: string): Promise<FlashMeasure[]> => withPage({ url: fixture(name), viewport: viewport }, (page) => measureFlashes(page));

// --- 2.3.1: 速く明滅する部分だけで面積を数える (H16) ---

/** 左の stripWidth px の帯は 1 秒に 5 回明滅し、残りは 1 秒に 1 回だけ明るくなって暗くなる、1 秒の周期の 34 コマ */
const stripAndSlow = (width: number, height: number, stripWidth: number, slow = true): Bitmap[] =>
  Array.from({ length: 34 }, (_, step) => {
    const t = (step * 1000) / 34;
    const data = new Uint8Array(width * height * 4);
    const bigOn = slow && t >= 500;
    const smallOn = Math.floor(t / 100) % 2 === 1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const v = x < stripWidth ? (smallOn ? 255 : 0) : bigOn ? 255 : 0;
        data.set([v, v, v, 255], (y * width + x) * 4);
      }
    }
    return { width, height, data };
  });

// 隠していない長い語のはみ出しが不適合のままであることは、reflow.test.ts で確かめる。

// --- 2.3.1: 宣言されたアニメーションのコマの分析 ---

/** width × height の画像を、steps コマ作る。前半のコマと後半のコマで、明暗を入れ替える。 */
const antiphase = (width: number, height: number, lit: (x: number, y: number) => boolean, steps = 12): Bitmap[] =>
  Array.from({ length: steps }, (_, step) => {
    const data = new Uint8Array(width * height * 4);
    const flip = step < steps / 2;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const v = lit(x, y) !== flip ? 255 : 0;
        data.set([v, v, v, 255], (y * width + x) * 4);
      }
    }
    return { width, height, data };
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

test("2.3.1: 終わりなく繰り返す細かい模様の入れ替わりでも、回数は数として返す", () => {
  // 2px の縞が入れ替わる。明暗はつりあっていて、ますの平均は変わらない。
  const stripes = analyseFrames(antiphase(400, 300, (x) => ((x >> 1) & 1) === 1), 250);
  assert.ok(Number.isFinite(stripes.flashesPerSecond), `flashesPerSecond ${stripes.flashesPerSecond}`);
  assert.equal(stripes.flashesPerSecond, 0);
  assert.ok(Number.isFinite(stripes.areaPx));
  assert.ok(Number.isFinite(stripes.luminanceSwing));
  assert.equal(stripes.verdict, "below");
});

test("2.3.1: 細かい模様かどうかは、端末の画素ではなく CSS px で決める", () => {
  // 1 辺 2 CSS px の市松模様。視野 0.1 度 (約 3.4 px) より細かいので、閃光に数えない。
  // 端末の画素が CSS px の 2 倍なら、画像では 1 辺 4 画素になる。
  const fine = analyseFrames(antiphase(800, 600, (x, y) => (((x >> 2) + (y >> 2)) & 1) === 1), 250, 2);
  assert.equal(fine.verdict, "below");
  assert.equal(fine.flashesPerSecond, 0);
  // 1 辺 8 CSS px の市松模様は、視野 0.1 度より大きいので、閃光に数える。
  const coarse = analyseFrames(antiphase(400, 300, (x, y) => (((x >> 3) + (y >> 3)) & 1) === 1), 250);
  assert.equal(coarse.verdict, "fail");
  // 面全体が 1 秒に 4 回明滅するものは、端末の画素の大きさによらず不適合。
  for (const scale of [1, 2]) {
    const whole = analyseFrames(antiphase(400 * scale, 300 * scale, () => true), 250, scale);
    assert.equal(whole.verdict, "fail", `scale ${scale}`);
    assert.equal(whole.flashesPerSecond, 4);
  }
});

describe("実験的な機能を有効にしたとき: flashes, media", () => {
  before(() => setWebSettings({ ...original, experimental: ["flashes", "media"] }));
  after(() => setWebSettings(original));

test("2.3.1 (H-17): 1 秒に 1 回だけ大きく変わり、あとは 0.05 ずつ揺れるものは、閃光を 1 回と数え、below にする", () => {
  // 0 から 0.30 (rgb 149) へ 1 回変わり、そのあと 0.30 と 0.25 (rgb 137) の間を 10 回揺れる。WCAG の閃光は 1 回だけ。
  const valueAt = (fraction: number): number => {
    const percent = fraction * 100;
    if (percent < 8) return 0;
    const step = Math.floor((percent - 8) / 8);
    if (step >= 11) return 0;
    return step % 2 === 0 ? 149 : 137;
  };
  const frames = Array.from({ length: 34 }, (_, step) => grey(500, 300, valueAt(step / 34)));
  const measured = analyseFrames(frames, 1000);
  assert.equal(measured.verdict, "below", JSON.stringify(measured));
  assert.equal(measured.flashesPerSecond, 1);
});

test("2.3.1 (H-17): 0.1 以上の変化がそろった明滅は、これまでどおり数える", () => {
  // 0 と 0.30 を 1 秒に 5 回行き来する。どの変化も 0.1 以上で、暗い側は 0.8 未満。
  const frames = Array.from({ length: 40 }, (_, step) => grey(500, 300, Math.floor(step / 4) % 2 === 0 ? 0 : 149));
  const measured = analyseFrames(frames, 1000);
  assert.equal(measured.flashesPerSecond, 5);
  assert.equal(measured.verdict, "fail");
});

test("2.3.1 (H-17): 明るい側どうしの揺れ (暗い側が 0.8 以上) は、閃光に数えない", () => {
  // 0 から 1 へ 1 回変わり、そのあと 1 と 0.85 (rgb 239) の間を揺れる。揺れの暗い側は 0.8 を超える。
  const frames = Array.from({ length: 40 }, (_, step) => grey(500, 300, step < 4 ? 0 : step % 2 === 0 ? 255 : 239));
  const measured = analyseFrames(frames, 1000);
  assert.equal(measured.verdict, "below", JSON.stringify(measured));
  assert.equal(measured.flashesPerSecond, 1);
});

// --- H-18: 測る数の上限で切った要素を、黙って捨てない ---

for (const [name, what] of [
  ["a5d-flash-cap.html", ""],
  ["a5d-flash-cap-glow.html", "影のある"],
] as const) {
  test(`2.3.1 (H-18): ${what}小さな脈動 8 個の後ろにある大きな閃光も測り、測らなかった要素を返す`, async () => {
    const measured = await withPage({ url: fixture(name), viewport }, (page) => measureAllFlashes(page));
    const big = measured.declared.find((each) => each.selector === "#big");
    assert.ok(big, JSON.stringify(measured.declared.map((each) => each.selector)));
    assert.equal(big.verdict, "fail");
    // 9 個のうち、上限 8 個を超えた 1 個は、測らなかったものとして返す。
    assert.equal(measured.skipped?.length, 1, JSON.stringify(measured.skipped));
    assert.equal(measured.declaredFailed, false);
  });
}

test("2.3.1 (H-19): box-shadow の明滅は、画面全体を撮って測り、閾値を超えると分かる。ほかの変化も写りうるので、要確認にとどめる", async () => {
  const measured = await withPage({ url: fixture("a5d-flash-box-shadow.html"), viewport }, (page) => measureAllFlashes(page));
  const dot = measured.declared.find((each) => each.selector === "#dot");
  assert.ok(dot, JSON.stringify(measured.declared));
  assert.deepEqual([dot.verdict, dot.wholeViewport], ["review", true], JSON.stringify(dot));
  assert.ok(dot.areaPx > 21824 * 2, JSON.stringify(dot));
});

test("2.3.1 (H-19): 枠の外に小さな影を持つ、ゆっくりした脈動は、画面全体を撮っても指摘しない", async () => {
  const measured = await withPage({ url: fixture("a5d-flash-glow-ok.html"), viewport }, (page) => measureAllFlashes(page));
  const badge = measured.declared.find((each) => each.selector === "#badge");
  assert.ok(badge, JSON.stringify(measured.declared));
  assert.deepEqual([badge.verdict, badge.wholeViewport], ["below", true]);
  const result = await checkInteraction({ url: fixture("a5d-flash-glow-ok.html") });
  assert.deepEqual(flashFindings(result), []);
});
});

describe("実験的な機能を有効にしたとき: states", () => {
  before(() => setWebSettings({ ...original, experimental: ["states"] }));
  after(() => setWebSettings(original));

test("2.3.1: ゆるやかなアニメーションの中でスクリプトが中身を書き換えても、その分を明滅の回数に足して不適合にしない", async () => {
  // 書き換えは 1 秒に 2 回足らずの明滅で、閾値を下回る。刻んで撮る間は時間がゆっくり進むので、1 周期の中の回数が多く見える。
  for (const name of ["a9-flash-pulse-script.html", "a9-flash-fade-in-script.html"]) {
    const verdicts = (await flashesOf(name)).map((each) => each.verdict);
    assert.ok(!verdicts.includes("fail"), `${name}: ${verdicts.join(",")}`);
  }
  // 広い面積が速く明滅するものは、同じ囲みの隅で小さな数字が変わっていても、不適合のまま。
  assert.deepEqual((await flashesOf("a9-flash-real-with-clock.html")).map((each) => each.verdict), ["fail"]);
});
});

describe("実験的な機能を有効にしたとき: flashes", () => {
  before(() => setWebSettings({ ...original, experimental: ["flashes"] }));
  after(() => setWebSettings(original));

test("2.3.1: 速く明滅する小さい帯と、ゆっくり変わる広い面を、1 つの閃光として数えない", () => {
  // 帯は 70 × 300 = 21000px で、閾値に届かない。広い面は 1 秒に 1 回しか明滅しない。
  const mixed = analyseFrames(stripAndSlow(400, 300, 70), 1000);
  assert.equal(mixed.verdict, "below");
  assert.ok(mixed.areaPx < SAFE_AREA_PX, `areaPx ${mixed.areaPx}`);
  // 帯が広く、それだけで閾値の 2 倍を超えるなら、これまでどおり不適合。
  const wide = analyseFrames(stripAndSlow(400, 300, 200), 1000);
  assert.equal(wide.verdict, "fail");
  assert.equal(wide.flashesPerSecond, 5);
});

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
});
