import assert from "node:assert/strict";
import { test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import type { CheckResult } from "../packages/core/src/types.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const of = (result: CheckResult, ...ids: string[]) => result.findings.filter((f) => ids.includes(f.sc.id)).map((f) => `${f.sc.id} ${f.severity} ${f.selector}`);

test("3.2.2: 遅れて始まった移動を、次に試した欄のせいにしない", async () => {
  for (const wait of [0, 400, 800]) {
    const result = await checkInteraction({ url: `${fixture("a9-move-delayed-select.html")}?wait=${wait}` });
    assert.deepEqual(of(result, "3.2.2"), ["3.2.2 review #country"], `${wait} ms`);
    const found = result.findings.find((f) => f.sc.id === "3.2.2")!;
    assert.match(String(found.details?.["nearbyText"]), /takes you to the store/);
    // 検査が付けた印は、結果に出さない。
    assert.deepEqual(Object.keys(found.details?.["movedTo"] as object), ["url", "method", "trigger", "target", "held"]);
  }
});

test("3.2.1 と 3.2.5: フォーカスの出入りから遅れて始まった移動を、次の欄のせいにしない", async () => {
  const blur = await checkInteraction({ url: `${fixture("a9-move-delayed-blur-focus.html")}?on=blur` });
  assert.deepEqual(of(blur, "3.2.1", "3.2.2", "3.2.5").sort(), ["3.2.1 review #one", "3.2.5 fail #one"]);
  const focus = await checkInteraction({ url: `${fixture("a9-move-delayed-blur-focus.html")}?on=focus` });
  assert.deepEqual(of(focus, "3.2.1", "3.2.2", "3.2.5"), ["3.2.1 fail #one"]);
});

test("3.2.2: 800 ミリ秒遅れる移動も見落とさず、続く欄の本当の違反も調べる", async () => {
  const result = await checkInteraction({ url: fixture("a9-move-two-fields.html") });
  assert.deepEqual(of(result, "3.2.2").map((each) => each.split(" ")[2]).sort(), ["#one", "#two"]);
});

test("3.2.2: 打った文字が次の欄に入って移動が始まったら、文字の入った欄を 1 回だけ挙げる", async () => {
  const result = await checkInteraction({ url: fixture("a9-move-split-code.html") });
  assert.deepEqual(of(result, "3.2.2").map((each) => each.split(" ")[2]), ["#part-2"]);
});

test("2.1.4: 遅れて移動するショートカットを、そのキーの名前で挙げ、3.2.2 には数えない", async () => {
  const result = await checkInteraction({ url: fixture("a9-move-key-delayed.html") });
  const keys = result.findings.filter((f) => f.sc.id === "2.1.4");
  assert.deepEqual(keys.map((f) => f.details?.["keys"]), [["Z"]]);
  assert.deepEqual(of(result, "3.2.2"), []);
});

test("3.2.1: 短いタイマーをつないだ時間制限を、最初にフォーカスした要素のせいにしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a9-move-session-chain.html") });
  assert.deepEqual(result.findings.filter((f) => f.sc.id === "3.2.1").map((f) => [f.severity, f.details?.["trigger"]]), [["review", "unknown"]]);
});

test("3.2.2: 取り消した送信のあとに始まった読み込み直しを、欄のせいにしない", async () => {
  const result = await checkInteraction({ url: fixture("a9-move-cancelled-submit.html") });
  // 読み込み直しは欄を変えた直後に起きるので、原因の分からない移動としては伝える。
  assert.deepEqual(result.findings.filter((f) => f.sc.id === "3.2.2").map((f) => [f.severity, f.details?.["trigger"]]), [["review", "unknown"]]);
});
