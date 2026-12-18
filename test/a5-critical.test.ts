import assert from "node:assert/strict";
import { test } from "node:test";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import type { CheckResult } from "../packages/core/src/types.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

/** 1.4.13 の指摘を、重さ、部品、現れた内容、理由で並べる。 */
const hover = (result: CheckResult): string[] =>
  result.findings.filter((f) => f.sc.id === "1.4.13").map((f) => `${f.severity} ${f.selector} ${String(f.details?.content)}${f.details?.reason === undefined ? "" : ` ${String(f.details.reason)}`}`);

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
