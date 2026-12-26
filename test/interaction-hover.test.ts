import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { CheckResult } from "../packages/core/src/types.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { fixture, fixtures, notes, of, result, severityAndSelector } from "./helpers/support.js";

/** 1.4.13 の指摘を、重さ、部品、現れた内容、理由で並べる。 */
const hover = (result: CheckResult): string[] =>
  result.findings.filter((f) => f.sc.id === "1.4.13").map((f) => `${f.severity} ${f.selector} ${String(f.details?.content)}${f.details?.reason === undefined ? "" : ` ${String(f.details.reason)}`}`);

// 閃光とメディアの検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();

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

test("M-21: キーボードの試しのあとでホバーの内容が戻らなければ、1.4.13 を checked にせず、注記する", async () => {
  const result = await checkInteraction({ url: fixture("a6-hover-once-after-focus.html") });
  assert.ok(!result.checked.includes("1.4.13"), JSON.stringify(result.checked));
  assert.ok(result.notes?.some((note) => note.includes("1.4.13") && note.includes("載せ直しても現れませんでした")), JSON.stringify(result.notes));
});

test("1.4.13: 同時に現れた別の要素ではなく、部品のそばに現れた内容へポインタを動かす", async () => {
  const result = await checkInteraction({ url: fixture("rv-int-hover-nearest.html") });
  // ホバーで現れた内容を見つけている。見つけていなければ、下の「指摘がない」は何も確かめていない。
  assert.equal(result.data?.hoverContentFound, 1);
  assert.deepEqual(of(result, "1.4.13").map((f) => `${f.severity} ${f.details?.content}`), []);
  assert.ok(result.checked.includes("1.4.13"));
});

test("1.4.13: ホバーで現れる内容を上限で試すのをやめたら、補足を書き、1.4.13 を確かめたことにしない", async () => {
  const result = await checkInteraction({ url: fixture("rv-int-hover-many.html") });
  assert.equal(result.data?.hoverContentFound, 10);
  assert.ok(!result.checked.includes("1.4.13"));
  assert.match((result.notes ?? []).join("\n"), /ホバーで現れる内容が 10 個見つかり、先頭の 8 個/);
});

describe("実験的な機能を有効にしたとき: flashes, media", () => {
  before(() => setWebSettings({ ...original, experimental: ["flashes", "media"] }));
  after(() => setWebSettings(original));

// --- H-16: ポインタと関係なく見え方が変わる要素を、ホバーで現れた内容と取り違えない ---

test("H-16: 自分で点滅するバッジを、ホバーで現れた内容として不適合にしない。本物のツールチップは見つける", async () => {
  // 点滅の位相とホバーの時刻の重なり方で結果が変わっていたので、何度か試す。
  for (let run = 0; run < 3; run++) {
    const result = await checkInteraction({ url: fixture("a5h-blink.html") });
    assert.deepEqual(
      of(result, "1.4.13").filter((f) => f.details?.content === "#badge"),
      [],
      `run ${run}: ${JSON.stringify(severityAndSelector(of(result, "1.4.13")))}`,
    );
    assert.equal(result.data?.hoverContentFound, 1, `run ${run}`);
    assert.ok(result.checked.includes("1.4.13"), `run ${run}`);
  }
});

// --- H-22: ホバーを試していない部品が残るときは、1.4.13 を確かめたことにしない ---

test("H-22: 先頭の 40 個のあとにある部品はホバーを試していないので、1.4.13 を確かめたことにしない", async () => {
  const result = await checkInteraction({ url: fixture("a5h-hover45.html") });
  assert.ok(!result.checked.includes("1.4.13"));
  assert.match(notes(result), /先頭の 40 個の要素だけ.*1\.4\.13 は確かめたことにしていません/);
});

test("H-22: 開いた shadow root の中の部品はホバーを試していないので、1.4.13 を確かめたことにしない", async () => {
  const result = await checkInteraction({ url: fixture("a5h-hover-shadow.html") });
  assert.ok(!result.checked.includes("1.4.13"));
  assert.match(notes(result), /shadow root の中の部品 1 個には、ホバーを試していません/);
});
});
