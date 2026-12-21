import assert from "node:assert/strict";
import { test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { collectListeners } from "../packages/core/src/web/listeners.js";
import { findRolelessControls } from "../packages/core/src/web/roleless.js";
import { withPage } from "../packages/core/src/web/page.js";

// 中程度の修正 (M-xx) を見直したときの指摘 (フォーカス、操作、点滅、イベントの処理) を確かめる。
const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const brief = (findings: { sc: { id: string }; severity: string; selector?: string }[]): string[] => findings.map((f) => `${f.sc.id} ${f.severity} ${f.selector}`);
const TYPES = ["click", "keydown", "pointerdown", "touchstart", "touchend"];

async function listenersOf(name: string, wait?: string) {
  return withPage({ url: fixture(name), viewport: { width: 1280, height: 720 }, ...(wait ? { waitForSelector: wait } : {}) }, async (page) => {
    await page.waitForTimeout(300);
    return collectListeners(page, TYPES);
  });
}

test("R5-01: 本物の React の根の処理を React 自身のものと見分け、根の要素の処理にしない", async () => {
  const report = await listenersOf("frameworks/react.html", "#ready");
  assert.equal(report.delegated, true);
  assert.deepEqual(report.listeners.filter((l) => l.selector === "#app"), [], JSON.stringify(report.listeners));
});

test("R5-01: React をまねた根で、React の処理だけを除き、ページが根に付けた keydown は残す", async () => {
  const report = await listenersOf("a6-react-root-keys.html");
  assert.equal(report.delegated, true);
  assert.deepEqual(report.listeners.filter((l) => l.selector === "#root"), [{ type: "keydown", selector: "#root" }]);
});

test("R5-01: React の部品がポインターでしか操作できなければ、F54 の不適合にする", async () => {
  const result = await checkKeyboardFocus({ url: fixture("frameworks/a7-react-f54.html"), waitForSelector: "#ready" });
  const keyboard = result.findings.filter((f) => f.sc.id === "2.1.1");
  assert.deepEqual(brief(keyboard), ["2.1.1 fail #opener"], JSON.stringify(keyboard.map((f) => f.message)));
});

test("R5-01: React の根の処理を、2.5.x の要確認にしない", async () => {
  const result = await checkInteraction({ url: fixture("frameworks/react.html"), waitForSelector: "#ready" });
  assert.deepEqual(result.findings.filter((f) => f.selector === "#app").map((f) => f.sc.id), []);
});

test("R5-02: 一度だけフォーカスを手放した要素に、あとで本当にフォーカスが来ても、閉じ込めにしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a7-drop-once-autofocus.html") });
  assert.deepEqual(brief(result.findings.filter((f) => f.sc.id === "2.1.2")), []);
  assert.equal(result.data?.completedCycle, true);
  // 手放した要素も順序の一覧に入り、フォーカス表示を調べる。
  assert.ok((result.data?.sequence as { selector: string }[]).some((s) => s.selector === "#help"), JSON.stringify(result.data?.sequence));
});

for (const [name, why] of [
  ["a7-csp-smooth-header.html", "Content Security Policy で style 要素を止めるページ"],
  ["a7-important-smooth-header.html", "html に scroll-behavior: smooth !important を書いたページ"],
] as const) {
  test(`R5-03: ${why}でも、スクロールの途中で測らない`, async () => {
    const result = await checkKeyboardFocus({ url: fixture(name) });
    const shown = result.findings.filter((f) => f.sc.id === "2.4.7" || f.sc.id === "2.4.11").map((f) => [f.sc.id, f.severity, f.details?.direction, f.details?.text]);
    assert.ok(!result.findings.some((f) => f.sc.id === "2.4.7"), JSON.stringify(shown));
    const backward = result.findings.filter((f) => f.sc.id === "2.4.11" && f.severity === "fail" && f.details?.direction === "backward").map((f) => f.details?.text);
    assert.ok(backward.includes("商品 B") && backward.includes("商品 E"), JSON.stringify(shown));
  });
}

for (const name of ["a7-sr-checkbox-shadow.html", "a7-sr-checkbox-shadow-nofocus.html", "a7-sr-checkbox-light-nofocus.html"]) {
  test(`R5-04: 見えない本物のチェックボックスが隣の見た目の箱に当たっても、2.4.11 にしない (${name})`, async () => {
    const result = await checkKeyboardFocus({ url: fixture(name) });
    assert.deepEqual(result.findings.filter((f) => f.sc.id === "2.4.11").map((f) => [f.severity, f.selector, f.details?.direction]), []);
    // 戻る向きの走査は行っている (固定したヘッダーがあり、一巡した)。
    assert.equal(result.data?.completedCycle, true);
  });
}

test("R5-12: 内部の番号 (focusIndex) を、指摘の details に出さない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a6-smooth-header.html") });
  const obscured = result.findings.filter((f) => f.sc.id === "2.4.11");
  assert.ok(obscured.length > 0);
  assert.ok(obscured.every((f) => !("focusIndex" in (f.details ?? {}))), JSON.stringify(obscured.map((f) => f.details)));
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

test("R5-06: Shift キーだけに反応するページで、大文字の英字をショートカットとして並べない", async () => {
  const result = await checkInteraction({ url: fixture("a7-shift-hints.html") });
  const keys = (result.findings.find((f) => f.sc.id === "2.1.4")?.details?.keys ?? []) as string[];
  assert.deepEqual(keys.filter((key) => /^[A-Z]$/.test(key)), [], JSON.stringify(keys));
  // 大文字のショートカットは試していないので、2.1.4 は確かめたことにしない。
  assert.ok(!result.checked.includes("2.1.4") && result.needsJudgment?.includes("2.1.4"), JSON.stringify({ checked: result.checked, notes: result.notes }));
});

test("R5-07: playbackRate の違うアニメーションを、それぞれの周期で刻んで明滅を数える", async () => {
  const result = await checkInteraction({ url: fixture("a7-flash-two-rates.html") });
  const flashes = result.findings.filter((f) => f.sc.id === "2.3.1" && f.selector === "#box");
  assert.ok(flashes.some((f) => f.severity === "fail"), JSON.stringify(result.findings.filter((f) => f.sc.id === "2.3.1")));
});

test("R5-10: 背景の位置を動かして作った明滅 (スプライト) も測る", async () => {
  const result = await checkInteraction({ url: fixture("a7-flash-sprite.html") });
  const flashes = result.findings.filter((f) => f.sc.id === "2.3.1" && f.selector === "#sprite");
  assert.ok(flashes.some((f) => f.severity === "fail"), JSON.stringify({ flashes: result.findings.filter((f) => f.sc.id === "2.3.1"), checked: result.checked }));
});

test("R5-14: Shadow DOM の中の範囲を渡されたら、中の部品を調べていないと補足する", async () => {
  const result = await withPage({ url: fixture("a7-roleless-shadow-root.html"), viewport: { width: 1280, height: 720 } }, async (page) => {
    await page.waitForTimeout(200);
    const root = await page.evaluate(() => window.__kikori.selector(document.querySelector("menu-box")!.shadowRoot!.getElementById("panel")!));
    return { root, found: await findRolelessControls(page, [root]) };
  });
  assert.ok(result.root.includes(" >> "), result.root);
  assert.ok(result.found.notes.some((note) => note.includes("Shadow DOM")), JSON.stringify(result.found.notes));
});
