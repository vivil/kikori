import assert from "node:assert/strict";
import { test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import type { CheckResult, Severity } from "../packages/core/src/types.js";

// 達成基準の例外にあたるかもしれないものは、不適合ではなく要確認にする。
const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const of = (result: CheckResult, sc: string, selector: string): { severity: Severity; doubt: unknown; details: Record<string, unknown> | undefined }[] =>
  result.findings.filter((f) => f.sc.id === sc && f.selector === selector).map((f) => ({ severity: f.severity, doubt: f.details?.doubt, details: f.details }));

test("2.5.8: 作成者が大きさを変えていない標準のチェックボックスは、不適合ではなく要確認にする", async () => {
  const result = await checkPresentation({ url: fixture("target-exceptions.html") });
  for (const selector of ["#plain-a", "#plain-b"]) {
    assert.deepEqual(of(result, "2.5.8", selector).map(({ severity, doubt }) => [severity, doubt]), [["review", "user-agent-control"]], `${selector} の 2.5.8`);
    // 2.5.5 にも同じ例外がある。
    assert.deepEqual(of(result, "2.5.5", selector).map(({ severity, doubt }) => [severity, doubt]), [["review", "user-agent-control"]], `${selector} の 2.5.5`);
  }
});

test("2.5.8: 作成者が小さくしたチェックボックスは、これまでどおり不適合にする", async () => {
  const result = await checkPresentation({ url: fixture("target-exceptions.html") });
  for (const selector of ["#shrunk-a", "#shrunk-b"]) {
    assert.deepEqual(of(result, "2.5.8", selector).map(({ severity }) => severity), ["fail"], `${selector} の 2.5.8`);
    assert.deepEqual(of(result, "2.5.5", selector).map(({ severity }) => severity), ["fail"], `${selector} の 2.5.5`);
  }
});

test("2.5.8: 同じ名前で大きさを満たす部品がほかにあるボタンは、その部品を示して要確認にする", async () => {
  const result = await checkPresentation({ url: fixture("target-exceptions.html") });
  const help = of(result, "2.5.8", "#help-icon");
  assert.deepEqual(help.map(({ severity, doubt }) => [severity, doubt]), [["review", "equivalent"]]);
  assert.equal(help[0]?.details?.equivalent, "#help-link");
  assert.equal(of(result, "2.5.8", "#print-icon")[0]?.details?.equivalent, "#print-link");
  // リンクは、同じ行き先のリンクを同じ機能の候補にする。名前が違っていてもよい。
  const top = of(result, "2.5.8", "#top-small");
  assert.deepEqual(top.map(({ severity, doubt }) => [severity, doubt]), [["review", "equivalent"]]);
  assert.equal(top[0]?.details?.equivalent, "#top-link");
});

test("2.5.8: 同じ機能の部品がないものは、これまでどおり不適合にする", async () => {
  const result = await checkPresentation({ url: fixture("target-exceptions.html") });
  for (const selector of ["#alone-a", "#alone-b", "#other-small"]) {
    assert.deepEqual(of(result, "2.5.8", selector).map(({ severity }) => severity), ["fail"], `${selector} の 2.5.8`);
  }
  // 44px の基準では、大きさを満たす同じ名前の部品が必要になる。ここにはないので不適合のまま。
  assert.deepEqual(of(result, "2.5.5", "#alone-a").map(({ severity }) => severity), ["fail"]);
});

test("2.5.8: Trusted Types を強制するページでも、大きさを変えたかどうかを比べられる", async () => {
  const result = await checkPresentation({ url: fixture("target-trusted-types.html") });
  // 比べられなければ、どちらも要確認になる。小さくしたほうが不適合のままなら、比べられている。
  assert.deepEqual(of(result, "2.5.8", "#plain-a").map(({ severity, doubt }) => [severity, doubt]), [["review", "user-agent-control"]]);
  assert.deepEqual(of(result, "2.5.8", "#shrunk-a").map(({ severity }) => severity), ["fail"]);
});

test("2.1.1: aria-activedescendant で示される項目は、フォーカスできなくても指摘しない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("role-focus-exceptions.html") });
  // 入れ物の中の項目、いま示されていない項目、aria-owns で結び付けた項目。
  for (const selector of ["#item-mail", "#item-phone", "#tool-bold", "#tool-italic"]) {
    assert.deepEqual(of(result, "2.1.1", selector), [], `${selector} の 2.1.1`);
  }
});

test("2.1.1: フォーカスできる祖先の中にある role は、不適合ではなく要確認にする", async () => {
  const result = await checkKeyboardFocus({ url: fixture("role-focus-exceptions.html") });
  const inner = of(result, "2.1.1", "#inner-button");
  assert.deepEqual(inner.map(({ severity, doubt }) => [severity, doubt]), [["review", "focusable-ancestor"]]);
  assert.equal(inner[0]?.details?.ancestor, "#card");
});

test("2.1.1: 単独で置かれた、フォーカスできない role は、これまでどおり不適合にする", async () => {
  const result = await checkKeyboardFocus({ url: fixture("role-focus-exceptions.html") });
  assert.deepEqual(of(result, "2.1.1", "#lone-button").map(({ severity }) => severity), ["fail"]);
});

test("2.1.1: tabindex が負の祖先は、フォーカスできる祖先として数えない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("role-focus-exceptions.html") });
  // ダイアログの入れ物のように、スクリプトがフォーカスを置くだけの祖先。中の部品は、これまでどおり不適合。
  assert.deepEqual(of(result, "2.1.1", "#in-panel").map(({ severity }) => severity), ["fail"]);
});

test("2.1.1: 負の tabindex が付いた role は、Tab で届かないので要確認にする", async () => {
  const result = await checkKeyboardFocus({ url: fixture("role-focus-exceptions.html") });
  assert.deepEqual(of(result, "2.1.1", "#minus-one").map(({ severity, doubt }) => [severity, doubt]), [["review", "negative-tabindex"]]);
});

test("2.1.1: 矢印キーで移る部品の集まりでは、負の tabindex の項目を指摘しない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("role-focus-exceptions.html") });
  assert.deepEqual(of(result, "2.1.1", "#rove-a"), []);
  assert.deepEqual(of(result, "2.1.1", "#rove-b"), []);
  // tabindex のない項目は、スクリプトからもフォーカスできないので、不適合のまま。
  assert.deepEqual(of(result, "2.1.1", "#rove-c").map(({ severity }) => severity), ["fail"]);
});
