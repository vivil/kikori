import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { brief, fixture, fixtures, linesOf, of, result, severitiesIn } from "./helpers/support.js";

// 閃光とメディアの検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();

test("H-09: 開いていたモーダルでないダイアログへ移されたときは、ほかの要素へ移されたときと同じく要確認にする", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a5a-open-panel.html") });
  const jumps = result.findings.filter((f) => f.sc.id === "3.2.1");
  assert.equal(jumps.length, 1);
  assert.equal(jumps[0]?.selector, "#logo");
  assert.equal(jumps[0]?.severity, "review");
  assert.equal(jumps[0]?.details?.intoDialog, false);
});

test("L-focus-pinned: host が固定された shadow root の中の要素は、固定した要素として 2.4.3 の上へ戻る比較から外す", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a8-l1-shadow-pinned.html") });
  // 画面の上に固定したバーの中のリンクは、ページの下から上へ戻って見えるが、順序の飛びではない。light DOM の固定と同じに扱う。
  assert.deepEqual(brief(result.findings).filter((f) => f.startsWith("2.4.3")), [], JSON.stringify(brief(result.findings)));
});

test("L-focus-hash-route: フォーカスで SPA のハッシュのルート (#/) が変わったら 3.2.1 の要確認にし、ページ内の位置の変化は数えない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a8-l1-hash-route-focus.html") });
  const urls = result.findings.filter((f) => f.sc.id === "3.2.1" && f.details?.trigger === "focus-url");
  assert.deepEqual(brief(urls), ["3.2.1 review #settings"], JSON.stringify(brief(result.findings)));
});

test("L-focus-popup: 前へ進む走査の外 (Shift+Tab で戻る間) に開いたウィンドウも、要確認として報告する", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a8-l1-popup-backward.html") });
  const popups = result.findings.filter((f) => f.sc.id === "3.2.1" && String(f.details?.movedTo ?? "").includes("opened-on-shift-tab"));
  assert.deepEqual(brief(popups), ["3.2.1 review #late"], JSON.stringify(brief(result.findings)));
  assert.equal(popups[0]?.details?.afterWalk, true);
});

test("L-net-history-back: 戻る先の見えない history.back() を、about:blank への移動と書かない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a8-l1-history-back.html") });
  const moved = result.findings.find((f) => f.sc.id === "3.2.1" && f.selector === "#back");
  assert.equal(moved?.severity, "fail", JSON.stringify(brief(result.findings)));
  assert.match(moved?.message ?? "", /history\.back\(\) で前のページへ戻ろうとしました \(行き先は分かりません\)/);
  assert.doesNotMatch(JSON.stringify(result), /about:blank/);
});

test("3.2.1: 短いタイマーをつないだ時間制限を、最初にフォーカスした要素のせいにしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a9-move-session-chain.html") });
  assert.deepEqual(result.findings.filter((f) => f.sc.id === "3.2.1").map((f) => [f.severity, f.details?.["trigger"]]), [["review", "unknown"]]);
});

// H7
test("3.2.1: 描き直しで同じ内容の複製にフォーカスが移っただけなら報告せず、別の部品へ移したときは不適合にする", { timeout: 120_000 }, async () => {
  const focus = await checkKeyboardFocus({ url: fixture("au-focus-rerender.html") });
  const jumps = of(focus, "3.2.1");
  assert.deepEqual(jumps.filter((f) => f.details?.trigger === "focus-jump" && f.details?.to !== "#other"), []);
  assert.deepEqual(jumps.filter((f) => f.details?.to === "#other").map((f) => `${f.severity} ${f.details?.removed}`), ["fail true"]);
});

// L2-3
test("3.2.1: 描き直しで aria-labelledby の id が変わっても、参照する文字が同じなら同じ部品の複製とみなす", { timeout: 120_000 }, async () => {
  const focus = await checkKeyboardFocus({ url: fixture("lo2-focus-rerender-labelledby.html") });
  const jumps = of(focus, "3.2.1").filter((f) => f.details?.trigger === "focus-jump");
  // 参照する文字まで変わった複製 (#changed-row) だけを、これまでどおり別の部品とみなして、不適合にする。
  assert.equal(jumps.length, 1, JSON.stringify(jumps));
  assert.match(String(jumps[0]?.details?.to), /changed-row/);
  assert.equal(jumps[0]?.severity, "fail");
  assert.equal(jumps[0]?.details?.removed, true);
});

test("3.2.1: タイトルの変化の要確認が上限を埋めても、フォーカスの移動の不適合は落とさず、切った数を補足する", async () => {
  const result = await checkKeyboardFocus({ url: fixture("rv-focus-jumps-cap.html") });
  const jumps = of(result, "3.2.1");
  assert.ok(jumps.some((f) => f.severity === "fail" && f.selector === "#jumper" && f.details?.trigger === "focus-jump"), JSON.stringify(jumps.map((f) => [f.severity, f.selector])));
  assert.equal(jumps.filter((f) => f.details?.trigger === "focus-title").length, 20);
  assert.ok(result.notes?.some((note) => /^3\.2\.1: Tab で進んだときのタイトルの変化は 23 件あり、最初の 20 件だけ/.test(note)), String(result.notes));
  // tabindex が 1 以上の要素も、切った数を補足する。
  assert.equal(of(result, "2.4.3").filter((f) => f.message.includes("tabindex")).length, 20);
  assert.ok(result.notes?.some((note) => /^2\.4\.3: tabindex に 1 以上の値を持つ要素は 23 件あり、最初の 20 件だけ/.test(note)), String(result.notes));
});

test("3.2.1: タイマーで開いたウィンドウは、フォーカスのせいにせず要確認にし、開いたウィンドウの URL を示す", async () => {
  const result = await checkKeyboardFocus({ url: fixture("rv-focus-popup-timer.html") });
  const opened = of(result, "3.2.1").filter((f) => String(f.details?.movedTo ?? "").includes("#timer"));
  assert.deepEqual(severitiesIn(opened), ["review"]);
  assert.equal(opened[0]?.details?.trigger, "unknown");
  assert.match(String(opened[0]?.details?.movedTo), /rv-focus-cover\.html#timer$/);
});

test("3.2.1: フォーカスの処理で開いたウィンドウは、その要素の不適合にする", async () => {
  const result = await checkKeyboardFocus({ url: fixture("rv-focus-popup-focus.html") });
  const opened = of(result, "3.2.1").filter((f) => String(f.details?.movedTo ?? "").includes("#focus"));
  assert.deepEqual(severitiesIn(opened), ["fail"]);
  assert.equal(opened[0]?.selector, "#opener");
  assert.equal(opened[0]?.details?.trigger, "focus");
});

describe("実験的な機能を有効にしたとき: states", () => {
  before(() => setWebSettings({ ...original, experimental: ["states"] }));
  after(() => setWebSettings(original));

test("3.2.1: 走査の終わりに近い所で、フォーカスから遅れて始まった移動も見落とさない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a9-focus-late-move.html") });
  assert.deepEqual(linesOf(result, "3.2.1"), ["3.2.1 fail #second"]);
});
});
