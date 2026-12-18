import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { checkReflow } from "../packages/core/src/web/checks/reflow.js";
import { analyseFrames } from "../packages/core/src/web/flashes.js";
import type { Bitmap } from "../packages/core/src/web/pixels.js";
import type { CheckResult, Severity } from "../packages/core/src/types.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const severities = (result: CheckResult, sc: string, selector: string): Severity[] =>
  result.findings.filter((f) => f.sc.id === sc && f.selector === selector).map((f) => f.severity);

// --- 2.5.5 と 2.5.8: 文書の外に出したスキップリンク ---

test("2.5.5 / 2.5.8: 文書の左端や上端より外に出したリンクは、ターゲットにも隣の部品にも数えない", async () => {
  const result = await checkPresentation({ url: fixture("a2-pres-offscreen.html"), motion: false });
  for (const selector of ["#skip-main", "#skip-nav", "#top-jump", "#top-foot"]) {
    assert.deepEqual(severities(result, "2.5.5", selector), [], `${selector} の 2.5.5`);
    assert.deepEqual(severities(result, "2.5.8", selector), [], `${selector} の 2.5.8`);
  }
  // 見えている小さいリンクは、これまでどおり不適合。
  assert.deepEqual(severities(result, "2.5.5", "#tiny"), ["fail"]);
  assert.deepEqual(severities(result, "2.5.8", "#tiny"), ["fail"]);
  assert.deepEqual(severities(result, "2.5.8", "#tiny-next"), ["fail"]);
});

// --- 1.4.10: 切り取って隠した文字 ---

test("1.4.10: clip や clip-path で隠した文字は、はみ出した要素として示さない", async () => {
  const result = await checkReflow({ url: fixture("a2-reflow-clipped-text.html") });
  const reflow = result.findings.filter((f) => f.sc.id === "1.4.10");
  assert.ok(!reflow.some((f) => f.severity === "fail"), JSON.stringify(reflow.map((f) => [f.severity, f.selector, f.details])));
  assert.deepEqual(severities(result, "1.4.10", "#vh"), []);
  assert.deepEqual(severities(result, "1.4.10", "#vh-path"), []);
  // ページは広がるが、見える要素ははみ出していないので、ページ全体を要確認にする。
  assert.deepEqual(severities(result, "1.4.10", "html"), ["review"]);
});

test("1.4.10: 隠していない長い語のはみ出しは、これまでどおり不適合", async () => {
  const result = await checkReflow({ url: fixture("au-reflow-long-word.html") });
  const word = result.findings.filter((f) => f.sc.id === "1.4.10" && f.selector === "#word" && f.details?.side !== undefined);
  assert.deepEqual(word.map((f) => [f.severity, f.details?.side]), [["fail", "right"]]);
});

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
