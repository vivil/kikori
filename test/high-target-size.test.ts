import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import type { CheckResult } from "../packages/core/src/types.js";

// 2.5.5 と 2.5.8 で、押せる範囲として数えるもの。
const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const of = (result: CheckResult, sc: string, selector: string): { severity: string; doubt: unknown; width: unknown; height: unknown }[] =>
  result.findings
    .filter((f) => f.sc.id === sc && f.selector === selector)
    .map((f) => ({ severity: f.severity, doubt: f.details?.doubt, width: f.details?.width, height: f.details?.height }));

test("2.5.8: overflow: hidden の外にあって見えないリンクは、ターゲットにも隣の部品にも数えない", async () => {
  const result = await checkPresentation({ url: fixture("hi-pres-carousel.html") });
  // カルーセルの 2 枚目と 3 枚目のリンクは、トラックの外にあって押せない。
  for (const selector of ["#s2a", "#s2b", "#s3a", "#s3b"]) {
    assert.deepEqual(of(result, "2.5.8", selector), [], `${selector} の 2.5.8`);
    assert.deepEqual(of(result, "2.5.5", selector), [], `${selector} の 2.5.5`);
  }
  // 次へのボタンは小さいが、近くにあるのは見えないリンクだけなので、間隔の例外にあたる。
  assert.deepEqual(of(result, "2.5.8", "#next"), []);
  // 大きさだけを見る 2.5.5 では、これまでどおり不適合。
  assert.deepEqual(of(result, "2.5.5", "#next").map(({ severity }) => severity), ["fail"]);
});

test("2.5.8: 見えている小さいターゲットが並んでいれば、これまでどおり不適合にする", async () => {
  const result = await checkPresentation({ url: fixture("hi-pres-carousel.html") });
  // 見えている 2 つのボタン。
  for (const selector of ["#pair-a", "#pair-b"]) assert.deepEqual(of(result, "2.5.8", selector).map(({ severity }) => severity), ["fail"], selector);
  // 絶対配置のリンクは、包含ブロックでない overflow: hidden の箱には切り取られない。
  for (const selector of ["#esc-a", "#esc-b"]) assert.deepEqual(of(result, "2.5.8", selector).map(({ severity }) => severity), ["fail"], selector);
  // body の overflow: hidden はビューポートに移り、ページは内側の箱でスクロールする。下のほうのリンクにも届く。
  for (const selector of ["#deep-a", "#deep-b"]) assert.deepEqual(of(result, "2.5.8", selector).map(({ severity }) => severity), ["fail"], selector);
});

test("2.5.5: 一部だけが見えるターゲットは、見えている部分で測り、切り取りのせいで足りないなら要確認にする", async () => {
  const result = await checkPresentation({ url: fixture("hi-pres-carousel.html") });
  assert.deepEqual(of(result, "2.5.5", "#peek"), [{ severity: "review", doubt: "clipped", width: 10, height: 44 }]);
  // 端数のある大きさの箱にぴったり収まるリンクは、切り取られていない。
  assert.deepEqual(of(result, "2.5.5", "#card-link"), []);
});

test("2.5.8: 文章の中の inline-block や inline-flex のリンクも、行の高さに収まれば Inline の例外にあたる", async () => {
  const result = await checkPresentation({ url: fixture("hi-pres-inline-block.html") });
  // 脚注の参照番号 (sup の中の inline-block) と、アイコンを添えた inline-flex のリンク。
  // #cjk-ref は line-height: normal の行にあり、書体の行の高さは文字の大きさの 1.2 倍を超える。
  for (const selector of ["#r1", "#r2", "#docs", "#cjk-ref"]) {
    assert.deepEqual(of(result, "2.5.8", selector).filter(({ severity }) => severity === "fail"), [], `${selector} の 2.5.8`);
    assert.deepEqual(of(result, "2.5.5", selector), [], `${selector} の 2.5.5`);
  }
});

test("2.5.5: 文章の中のリンクは、行より高い inline-block でも Inline の例外にあたる。ボタンは、文の中にあるかを決めきれないので要確認にする", async () => {
  const result = await checkPresentation({ url: fixture("hi-pres-inline-block.html") });
  // 2.5.5 の Inline の例外は「文や文章の塊の中にある」ことだけを求め、行の高さの条件は 2.5.8 にしかない。
  assert.deepEqual(of(result, "2.5.5", "#tall-link"), []);
  assert.deepEqual(of(result, "2.5.5", "#tall"), [{ severity: "review", doubt: "inline", width: 16, height: 40 }]);
});

test("2.5.5: 自分のラベルの文字しかないチェックボックスは文章の中とみなさない。項目の隣のボタンは要確認にする", async () => {
  const result = await checkPresentation({ url: fixture("hi-pres-inline-block.html") });
  // チェックボックスの押せる範囲は、ラベルと合わせて測る。
  assert.deepEqual(of(result, "2.5.5", "#check").map(({ severity, doubt }) => [severity, doubt]), [["fail", undefined]]);
  assert.deepEqual(of(result, "2.5.5", "#remove"), [{ severity: "review", doubt: "inline", width: 16, height: 16 }]);
});
