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
