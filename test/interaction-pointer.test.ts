import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { fixture, fixtures, notes, of, result, severityAndSelector } from "./helpers/support.js";

// 閃光とメディアの検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();

test("M-19: touchstart と touchend だけで作るスワイプを、2.5.1 の要確認の候補にする", async () => {
  const result = await checkInteraction({ url: fixture("a6-swipe-touchend.html") });
  const gestures = result.findings.filter((f) => f.sc.id === "2.5.1");
  const shown = JSON.stringify(gestures.map((f) => [f.severity, f.selector]));
  assert.ok(gestures.some((f) => f.selector === "#cards" && f.severity === "review"), shown);
  // マウスで押したまま動かす操作は、押したまま動かす試し (2.5.7) で扱う。2.5.1 の候補にはしない。
  assert.ok(!gestures.some((f) => f.selector === "#board"), shown);
});

test("M-23: Generic Sensor API のセンサーを使うページを、2.5.4 の要確認にする", async () => {
  const result = await checkInteraction({ url: fixture("a6-sensor-shake.html") });
  const motion = result.findings.filter((f) => f.sc.id === "2.5.4");
  assert.ok(motion.some((f) => f.severity === "review" && JSON.stringify(f.details).includes("Accelerometer")), JSON.stringify({ checked: result.checked, motion }));
});

test("M-23: iframe の中で作られたセンサーも、2.5.4 の要確認にする", async () => {
  const result = await checkInteraction({ url: fixture("a7-sensor-frame.html") });
  const motion = result.findings.filter((f) => f.sc.id === "2.5.4");
  assert.ok(motion.some((f) => f.severity === "review" && JSON.stringify(f.details).includes("Accelerometer")), JSON.stringify({ checked: result.checked, motion }));
});

test("M-23: キーを押したときに作られたセンサーも、2.5.4 の要確認にする", async () => {
  const result = await checkInteraction({ url: fixture("a7-sensor-on-key.html") });
  const motion = result.findings.filter((f) => f.sc.id === "2.5.4");
  assert.ok(motion.some((f) => f.severity === "review" && JSON.stringify(f.details).includes("Accelerometer")), JSON.stringify({ checked: result.checked, motion }));
});

test("M-23: センサーを使わない iframe があっても、すべてのフレームの記録を読めれば 2.5.4 を確かめたことにする", async () => {
  const result = await checkInteraction({ url: fixture("a7-sensor-none-frame.html") });
  assert.deepEqual(result.findings.filter((f) => f.sc.id === "2.5.4"), []);
  assert.ok(result.checked.includes("2.5.4"), JSON.stringify({ needsJudgment: result.needsJudgment, notes: result.notes }));
});

// L2-4
test("2.5.1: 空や空白だけの aria-label のボタンも、中の文字を名前にして近くのボタンに挙げる", { timeout: 120_000 }, async () => {
  const result = await checkInteraction({ url: fixture("lo2-swipe-empty-label.html") });
  const gesture = of(result, "2.5.1", "#swipe");
  assert.equal(gesture[0]?.severity, "review");
  assert.deepEqual(gesture[0]?.details?.controls, ["Previous photo", "Next photo"]);
});

describe("実験的な機能を有効にしたとき: flashes, media", () => {
  before(() => setWebSettings({ ...original, experimental: ["flashes", "media"] }));
  after(() => setWebSettings(original));

// --- H-23: 押したまま動かす操作を試していない候補が残るときは、2.5.7 を確かめたことにしない ---

test("H-23: 押したまま動かす操作を先頭の 8 個だけで試したときは、2.5.7 を確かめたことにしない", async () => {
  const result = await checkInteraction({ url: fixture("a5h-drag-many.html") });
  assert.ok(!result.checked.includes("2.5.7"));
  assert.match(notes(result), /先頭の 8 個の要素だけです。.*2\.5\.7 は確かめたことにしていません/);
});

test("H-23: 別の要素に覆われて押せなかった候補があるときは、2.5.7 を確かめたことにしない", async () => {
  const result = await checkInteraction({ url: fixture("a5h-drag-covered.html") });
  assert.ok(!result.checked.includes("2.5.7"));
  assert.match(notes(result), /1 個は、別の要素に隠れているなどで押せなかった.*2\.5\.7 は確かめたことにしていません/);
});

// --- H-24: リスナーを上限で切ったときは、補足に書き、ポインタの達成基準を確かめたことにしない ---

test("H-24: リスナーを上限で切ったときは、2.5.1、2.5.2、2.5.4 を判断待ちにし、2.5.7 も確かめたことにしない", async () => {
  const result = await checkInteraction({ url: fixture("a5h-listeners305.html") });
  for (const id of ["2.5.1", "2.5.2", "2.5.4", "2.5.7"]) assert.ok(!result.checked.includes(id), id);
  for (const id of ["2.5.1", "2.5.2", "2.5.4"]) assert.ok((result.needsJudgment ?? []).includes(id), id);
  assert.match(notes(result), /イベントの処理が多すぎて、すべては読んでいません/);
});

// --- 呼び出し側の変更 1: shadow root をまたぐセレクタを、shadow root をたどって解決する ---

test("shadow root の中のジェスチャの領域を 2.5.1 で、ドラッグするつまみを 2.5.7 で、そばのボタンと合わせて伝える", async () => {
  const result = await checkInteraction({ url: fixture("a5h-shadow-pointer.html") });
  const gestures = of(result, "2.5.1").filter((f) => f.details?.touchAction !== undefined);
  assert.deepEqual(severityAndSelector(gestures), ["review #pad >> section > div"]);
  assert.deepEqual(gestures[0]?.details?.controls, ["Next"]);
  const drags = of(result, "2.5.7");
  assert.deepEqual(severityAndSelector(drags), ["review #slider >> div > div > div"]);
  assert.deepEqual(
    (drags[0]?.details?.alternatives as { text: string }[] | undefined)?.map((a) => a.text),
    ["Less", "More"],
  );
});
});

describe("実験的な機能を有効にしたとき: states, extra-reviews, ja-reading, time-limits", () => {
  before(() => setWebSettings({ ...original, experimental: ["states", "extra-reviews", "ja-reading", "time-limits"] }));
  after(() => setWebSettings(original));

test("L-2.5.7: document の dragstart は、セレクタ「document」の要確認にしない", async () => {
  const result = await checkInteraction({ url: fixture("a8-l2-doc-dragstart.html") });
  const dragging = result.findings.filter((f) => f.sc.id === "2.5.7");
  assert.ok(!dragging.some((f) => f.selector === "document" || f.selector === "window"), JSON.stringify(dragging.map((f) => f.selector)));
  const whole = dragging.find((f) => f.selector === "html");
  assert.ok(whole, JSON.stringify(dragging));
  assert.equal(whole.details?.wholeDocument, true);
  assert.match(whole.message, /文書全体/);
});
});
