import assert from "node:assert/strict";
import { test } from "node:test";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";

// 2.1.1: キーボードでは動かない、または届かない部品を見つける。

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

test("2.1.1: ポインタ専用の処理しか持たない部品を、キーボードで動く道がほかになければ不適合にする (F54)", async () => {
  const result = await checkKeyboardFocus({ url: fixture("pointer-only.html") });
  const found = result.findings.filter((f) => f.sc.id === "2.1.1" && f.details?.technique === "F54");
  const by = Object.fromEntries(found.map((f) => [f.selector, f]));
  assert.equal(by["#mouse-only"]?.severity, "fail");
  assert.deepEqual(by["#mouse-only"]?.details?.events, ["mousedown"]);
  // 外側の要素が click を受けているときは、そこで動くかもしれないので、要確認にとどめる。
  assert.equal(by["#inside"]?.severity, "review");
  assert.equal(by["#inside"]?.details?.handledBy, "#wrapper");
  // click の処理がある部品、送信するボタン、絵を描く領域は、指摘しない。
  assert.deepEqual(Object.keys(by).sort(), ["#inside", "#mouse-only"]);
});

test("2.1.1: 操作する部品だと分からない要素と、タッチだけを受ける要素は、不適合にせず確認に回す (F54)", async () => {
  const result = await checkKeyboardFocus({ url: fixture("pointer-only-mixed.html") });
  const found = result.findings.filter((f) => f.sc.id === "2.1.1" && f.details?.technique === "F54");
  const by = Object.fromEntries(found.map((f) => [f.selector, f]));
  // スワイプを受ける領域。同じ操作ができるボタンが別にある。
  assert.equal(by["#swipe"]?.severity, "review");
  assert.equal(by["#swipe"]?.details?.doubt, "touch-only");
  // ドラッグで動かす領域と、押下を記録しているだけの要素。操作する部品の role がない。
  assert.equal(by["#drag-scroll"]?.severity, "review");
  assert.equal(by["#drag-scroll"]?.details?.doubt, "not-a-control");
  assert.equal(by["#tracked"]?.severity, "review");
  // ボタンの role があっても、処理がタッチだけなら、何のための処理かを決められない。
  assert.equal(by["#touch-button"]?.severity, "review");
  assert.equal(by["#touch-button"]?.details?.doubt, "touch-only");
  // 記録のための処理が付いたリンクとボタンは、キーボードで動くので指摘しない。
  assert.equal(by["#tracked-link"], undefined);
  assert.equal(by["#tracked-button"], undefined);
  // ボタンの role があり、処理が mousedown だけの部品は、不適合のまま。
  assert.equal(by["#fake-button"]?.severity, "fail");
  assert.deepEqual(found.filter((f) => f.severity === "fail").map((f) => f.selector), ["#fake-button"]);
});

test("2.1.1: ホバーで開くサブメニューが、フォーカスでは開かないとき、中のリンクに届くかの確認に回す", async () => {
  const result = await checkInteraction({ url: fixture("hover-submenu.html") });
  const found = result.findings.filter((f) => f.sc.id === "2.1.1");
  assert.equal(found.length, 1);
  assert.equal(found[0]?.selector, "#notebooks");
  assert.equal(found[0]?.severity, "review");
  assert.equal(found[0]?.details?.controls, 2);
  // フォーカスでも開くメニューは、指摘しない。
  assert.ok(!found.some((f) => f.selector === "#pens"));
});
