import assert from "node:assert/strict";
import { test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkReflow } from "../packages/core/src/web/checks/reflow.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

test("キーボード: 上に固定した要素の裏に、Shift+Tab で戻った要素が全体ごと隠れたら 2.4.11 の不適合にする", async () => {
  const result = await checkKeyboardFocus({ url: fixture("fixed-header-backward.html") });
  const backward = result.findings.filter((f) => f.sc.id === "2.4.11" && f.details?.direction === "backward");
  assert.ok(backward.length > 0);
  assert.ok(backward.every((f) => f.severity === "fail"));
  // scroll-padding-top で余白を取れば、戻っても隠れない。
  const padded = await checkKeyboardFocus({ url: fixture("fixed-header-padded.html") });
  assert.ok(!padded.findings.some((f) => f.sc.id === "2.4.11"));
});

test("リフロー: 文字の大きさを画面の幅だけで決めたページは、拡大しても文字が大きくならないので 1.4.4 の不適合にする", async () => {
  const result = await checkReflow({ url: fixture("viewport-text.html") });
  const growth = result.findings.find((f) => f.sc.id === "1.4.4" && f.details?.smallestGrowth !== undefined);
  assert.equal(growth?.severity, "fail");
  assert.equal(growth?.details?.smallestGrowth, 1);
  // px や rem で決めた文字は、幅を変えても大きさが変わらないので、拡大すれば 2 倍になる。
  const plain = await checkReflow({ url: fixture("good.html") });
  assert.ok(!plain.findings.some((f) => f.sc.id === "1.4.4" && f.details?.smallestGrowth !== undefined));
});
