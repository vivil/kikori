import assert from "node:assert/strict";
import { test } from "node:test";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { checkTextSpacing } from "../packages/core/src/web/checks/textSpacing.js";
import type { CheckResult } from "../packages/core/src/types.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

/** 1.4.13 の指摘を、重さ、部品、現れた内容、理由で並べる。 */
const hover = (result: CheckResult): string[] =>
  result.findings.filter((f) => f.sc.id === "1.4.13").map((f) => `${f.severity} ${f.selector} ${String(f.details?.content)}${f.details?.reason === undefined ? "" : ` ${String(f.details.reason)}`}`);

/** 1.4.12 の指摘を、重さ、要素、重なった相手で並べる。 */
const spacing = (result: CheckResult): string[] =>
  result.findings.filter((f) => f.sc.id === "1.4.12").map((f) => `${f.severity} ${f.selector}${f.details?.overlapsWith === undefined ? "" : ` ${String(f.details.overlapsWith)}`}`);

// --- 1.4.13: ポインタは、部品か内容の上だけを通って、内容の見えている点へ動かす ---

test("1.4.13: 横に開くサブメニューと、背の高い部品の横に出る説明は、ポインタを載せても消えないので指摘しない", async () => {
  const result = await checkInteraction({ url: fixture("a5c-hover-flyout.html") });
  assert.deepEqual(hover(result), []);
  assert.equal(result.data?.hoverContentFound, 3);
  assert.ok(result.checked.includes("1.4.13"));
});

test("1.4.13: 中心が画面の下へはみ出す背の高いドロップダウンは、見えている部分へポインタを載せるので指摘しない", async () => {
  const result = await checkInteraction({ url: fixture("a5c-hover-tall.html") });
  assert.deepEqual(hover(result), []);
  assert.equal(result.data?.hoverContentFound, 1);
});

test("1.4.13: 固定したヘッダーが内容の中心を覆っていても、覆われていない部分へポインタを載せるので指摘しない", async () => {
  const result = await checkInteraction({ url: fixture("a5c-hover-sticky.html") });
  assert.deepEqual(hover(result), []);
  assert.equal(result.data?.hoverContentFound, 1);
});

test("1.4.13: すぐ隣にあっても、ポインタを載せると消える説明は、どの経路でも消えるので不適合にする", async () => {
  const result = await checkInteraction({ url: fixture("a5c-hover-vanish.html") });
  assert.deepEqual(hover(result), ["fail #js #js-tip", "fail #css #css-tip"]);
});

test("1.4.13: 部品とのあいだのすき間を通ると消え、一度に移すと残る説明は、ほかの道があるかもしれないので要確認にする", async () => {
  const result = await checkInteraction({ url: fixture("a5c-hover-gap.html") });
  assert.deepEqual(hover(result), ["review #gap #gap-tip gap"]);
  assert.equal(result.findings.find((f) => f.sc.id === "1.4.13")?.details?.gapPx, 24);
});

test("1.4.13: 接している説明が、試した経路では境目を覆う要素のせいで消え、一度に移すと残るときは、不適合にせず要確認にする", async () => {
  const result = await checkInteraction({ url: fixture("a5c-hover-detour.html") });
  assert.deepEqual(hover(result), ["review #detour #detour-tip jump-only"]);
});

test("1.4.13: 内容がすべて別の要素に覆われ、ポインタを置ける点がないときは、不適合にせず要確認にする", async () => {
  const result = await checkInteraction({ url: fixture("a5c-hover-covered.html") });
  assert.deepEqual(hover(result), ["review #covered #covered-tip no-point"]);
  assert.match(result.findings.find((f) => f.sc.id === "1.4.13")!.message, /#covered-tip.*ポインタを置ける点が見つかりません/);
});

// --- 1.4.12: 重なりは、まとめた箱ではなく、行ごとの矩形で比べる ---

test("1.4.12: 間隔を広げて折り返したリンクと、次の行の隣のリンクを、重なりとしない", async () => {
  const result = await checkTextSpacing({ url: fixture("a5c-spacing-wrap.html") });
  assert.deepEqual(spacing(result), []);
  assert.equal(result.summary.fail, 0);
});

test("1.4.12: 高さを固定した箱からあふれた文字が、同じ段落の次の行に本当に重なるときは、不適合にする", async () => {
  const result = await checkTextSpacing({ url: fixture("a5c-spacing-overlap.html") });
  assert.deepEqual(spacing(result), ["fail #fixed #below"]);
});

test("1.4.12: 高さを固定した箱からあふれた文字が、下の段落に重なるときは、これまでどおり不適合にする", async () => {
  const result = await checkTextSpacing({ url: fixture("text-spacing-bad.html") });
  assert.ok(spacing(result).includes("fail #spill #next"), spacing(result).join("\n"));
});
