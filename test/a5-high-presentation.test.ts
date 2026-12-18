import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { checkReflow } from "../packages/core/src/web/checks/reflow.js";
import { checkTextSpacing } from "../packages/core/src/web/checks/textSpacing.js";
import type { CheckResult } from "../packages/core/src/types.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const of = (result: CheckResult, sc: string, selector: string): { severity: string; doubt: unknown; width: unknown; height: unknown }[] =>
  result.findings
    .filter((f) => f.sc.id === sc && f.selector === selector)
    .map((f) => ({ severity: f.severity, doubt: f.details?.doubt, width: f.details?.width, height: f.details?.height }));
const severities = (result: CheckResult, sc: string, selector: string): string[] => of(result, sc, selector).map(({ severity }) => severity);
const fails = (result: CheckResult, sc: string): string[] => result.findings.filter((f) => f.sc.id === sc && f.severity === "fail").map((f) => f.selector);

// --- H-12: 包含ブロックの外の overflow: hidden は、固定配置や絶対配置の文字を切らない ---

test("1.4.12: 固定配置や絶対配置の文字は、包含ブロックの連なりにない overflow: hidden の祖先には切られない", async () => {
  const result = await checkTextSpacing({ url: fixture("a5e-fixed-toast.html") });
  assert.deepEqual(severities(result, "1.4.12", "#toast"), []);
  assert.deepEqual(severities(result, "1.4.12", "#escape"), []);
  // 位置を決めた祖先や、transform を持つ祖先は包含ブロックなので、これまでどおり切れた文字を不適合にする。
  assert.deepEqual(severities(result, "1.4.12", "#held"), ["fail"]);
  assert.deepEqual(severities(result, "1.4.12", "#fixed-held"), ["fail"]);
});

test("1.4.4: 固定配置の文字は、包含ブロックでない overflow: hidden の祖先に切られたとみなさない", async () => {
  const result = await checkReflow({ url: fixture("a5e-fixed-zoom.html") });
  assert.deepEqual(severities(result, "1.4.4", "#toast"), []);
  assert.deepEqual(severities(result, "1.4.4", "#cut"), ["review"]);
});

// --- H-13: 画像やアイコンを囲むインラインのリンク ---

test("2.5.5: 画像やアイコンを囲むインラインのリンクは、中の画像の箱も合わせて測る", async () => {
  const result = await checkPresentation({ url: fixture("a5e-image-links.html") });
  for (const selector of ["#s1", "#s2", "#s3"]) {
    assert.deepEqual(of(result, "2.5.5", selector), [], `${selector} の 2.5.5`);
    assert.deepEqual(of(result, "2.5.8", selector), [], `${selector} の 2.5.8`);
  }
  // 16 × 16 の画像のリンクは、これまでどおり不適合。
  const small = of(result, "2.5.5", "#small");
  assert.deepEqual(small.map(({ severity, doubt, width }) => [severity, doubt, width]), [["fail", undefined, 16]]);
});

// --- M-54: 2.5.5 の Inline の例外に、行の高さの条件はない ---

test("2.5.5: 文の中のリンクは、行より高くても Inline の例外にあたる。2.5.8 では、これまでどおり測る", async () => {
  const result = await checkPresentation({ url: fixture("a5e-inline-sentence.html") });
  for (const selector of ["#prev", "#next"]) {
    assert.deepEqual(of(result, "2.5.5", selector), [], `${selector} の 2.5.5`);
    // 2.5.8 の Inline の例外は、行の高さに縛られたものだけ。並んだ 2 つの小さいリンクは、間隔も足りない。
    assert.deepEqual(severities(result, "2.5.8", selector), ["fail"], `${selector} の 2.5.8`);
  }
});

test("2.5.5: 文の中のボタンは、文の中にあるかを機械では決めきれないので要確認にする。自分のラベルしかないチェックボックスは不適合のまま", async () => {
  const result = await checkPresentation({ url: fixture("a5e-inline-sentence.html") });
  assert.deepEqual(of(result, "2.5.5", "#go"), [{ severity: "review", doubt: "inline", width: 16, height: 40 }]);
  assert.deepEqual(severities(result, "2.5.5", "#check"), ["fail"]);
});

// --- H-14: 前後の測定のあいだに動いたもの ---

test("1.4.12: CSS のアニメーションで流れるティッカーを、文字の間隔のせいで切れたとしない", async () => {
  for (let run = 0; run < 3; run++) {
    const result = await checkTextSpacing({ url: fixture("a5e-ticker-css.html") });
    assert.deepEqual(fails(result, "1.4.12"), ["#fixed-height"], `${run + 1} 回目`);
  }
});

test("1.4.12: スクリプトで動くティッカーは、間隔と関係なく動いたので、不適合にせず要確認にする", async () => {
  for (let run = 0; run < 3; run++) {
    const result = await checkTextSpacing({ url: fixture("a5e-ticker-js.html") });
    assert.deepEqual(fails(result, "1.4.12"), [], `${run + 1} 回目`);
    for (const finding of result.findings.filter((f) => f.sc.id === "1.4.12")) assert.equal(finding.details?.doubt, "moved", `${run + 1} 回目 ${finding.selector}`);
  }
});

// --- H-15: サイズを変えたあと、配置が落ち着くのを待つ ---

test("1.4.10: 幅の遷移が終わるのを待ってから測る", async () => {
  const result = await checkReflow({ url: fixture("a5e-reflow-transition.html") });
  assert.deepEqual(fails(result, "1.4.10"), []);
});

test("1.4.10: 遅れて配置し直すスクリプトを待ってから測る", async () => {
  const result = await checkReflow({ url: fixture("a5e-reflow-debounce.html") });
  assert.deepEqual(fails(result, "1.4.10"), []);
});
