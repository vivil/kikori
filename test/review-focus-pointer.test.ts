import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { configure, getSettings } from "../src/config.js";
import type { CheckResult, Finding } from "../packages/core/src/types.js";

// フォーカスの表示、隠れ、閉じ込め、ポインタ専用の処理、ウィンドウを開く処理を、誤って不適合にしないことを確かめる。
const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const original = getSettings();
const of = (result: CheckResult, sc: string, selector?: string): Finding[] => result.findings.filter((f) => f.sc.id === sc && (selector === undefined || f.selector === selector));
const severities = (findings: Finding[]): string[] => findings.map((f) => f.severity);
const f54 = (result: CheckResult, selector?: string): Finding[] => of(result, "2.1.1", selector).filter((f) => f.details?.technique === "F54");
const f59 = (result: CheckResult): Finding[] => of(result, "4.1.2").filter((f) => f.details?.technique === "F59");

before(() => configure({ ...original, lang: "ja" }));
after(() => configure(original));

for (const name of ["rv-focus-offset.html", "rv-focus-offset-motion.html"]) {
  test(`2.4.7: 要素から離れた場所に出るフォーカス表示は、不適合ではなく要確認にする (${name})`, async () => {
    const result = await checkKeyboardFocus({ url: fixture(name) });
    for (const selector of ["#offset", "#within"]) {
      const found = of(result, "2.4.7", selector);
      assert.deepEqual(severities(found), ["review"], `${selector} の 2.4.7`);
      assert.equal(found[0]?.details?.doubt, "changed-elsewhere", selector);
    }
    // どこも変わらない要素は、これまでどおり不適合にする。
    assert.deepEqual(severities(of(result, "2.4.7", "#nothing")), ["fail"]);
  });
}

test("2.4.7: 離れた場所で 2 つの色が点滅し続けていても、フォーカス表示のない要素は不適合、離れた表示のある要素は要確認にする", async () => {
  // 点滅の状態と撮る時刻の組み合わせで結果が変わらないことを、何度か続けて確かめる。
  for (let i = 0; i < 5; i++) {
    const result = await checkKeyboardFocus({ url: fixture("focus-blinking.html") });
    assert.deepEqual(severities(of(result, "2.4.7", "#nothing")), ["fail"], `${i + 1} 回目`);
    assert.deepEqual(severities(of(result, "2.4.7", "#offset")), ["review"], `${i + 1} 回目`);
  }
});

test("2.4.12: 何も描かない要素が重なっているだけなら要確認、半透明で暗くする要素が重なれば不適合にする", async () => {
  const result = await checkKeyboardFocus({ url: fixture("rv-focus-cover.html") });
  const clear = of(result, "2.4.12", "#clear");
  assert.deepEqual(severities(clear), ["review"]);
  assert.equal(clear[0]?.details?.doubt, "cover-paints-nothing");
  // Understanding 2.4.12 は、半透明の重なりでも隠れているとする。
  assert.deepEqual(severities(of(result, "2.4.12", "#dimmed")), ["fail"]);
});

test("2.1.2: 閉じた Shadow DOM の中を Tab で進むことを、閉じ込めにしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("rv-focus-closed.html") });
  assert.deepEqual(of(result, "2.1.2"), []);
  assert.equal(result.data?.completedCycle, true);
  const sequence = (result.data?.sequence as { selector: string }[]).map((s) => s.selector);
  assert.deepEqual(sequence, ["#before", "#host", "#after"]);
  assert.ok(result.notes?.some((note) => note.includes("#host") && note.includes("Shadow DOM")), String(result.notes));
});

test("2.1.2: 閉じた Shadow DOM の中で上限まで進んでも出ないときは、不適合ではなく要確認にし、残りを調べていないと補足する", async () => {
  const result = await checkKeyboardFocus({ url: fixture("rv-focus-closed-many.html") });
  const trap = of(result, "2.1.2");
  assert.deepEqual(severities(trap), ["review"]);
  assert.equal(trap[0]?.selector, "#host");
  assert.equal(trap[0]?.details?.doubt, "closed-shadow-root");
  assert.ok(result.notes?.some((note) => note.includes("調べていません")), String(result.notes));
});

test("F54: popovertarget と commandfor のボタンはブラウザが動かすので、ポインタ専用の処理があっても指摘しない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("rv-f54-builtin.html") });
  assert.deepEqual(f54(result, "#pop"), []);
  assert.deepEqual(f54(result, "#cmd"), []);
  // window のキーの処理で動くかもしれないので、要確認にとどめる。
  const glob = f54(result, "#glob");
  assert.deepEqual(severities(glob), ["review"]);
  assert.equal(glob[0]?.details?.handledBy, "window");
});

test("F54: イベントの処理を読み切れなかったときは、不適合にせず、補足を付ける", async () => {
  const result = await checkKeyboardFocus({ url: fixture("rv-f54-many.html") });
  const ctl = f54(result, "#ctl");
  assert.deepEqual(severities(ctl), ["review"]);
  assert.equal(ctl[0]?.details?.doubt, "listeners-truncated");
  assert.ok(result.notes?.some((note) => note.includes("F54") && note.includes("すべては読んでいません")), String(result.notes));
});

test("F54 と F59: 要確認が上限を埋めても、不適合は報告から落とさない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("rv-f54-cap.html") });
  const pointer = f54(result);
  assert.deepEqual(pointer.filter((f) => f.severity === "fail").map((f) => f.selector), ["#press-1", "#press-2", "#press-3"]);
  assert.equal(pointer.filter((f) => f.severity === "review").length, 20);
  const roleless = f59(result);
  assert.deepEqual(roleless.filter((f) => f.severity === "fail").map((f) => f.selector), ["#fake-1", "#fake-2", "#fake-3"]);
  assert.equal(roleless.filter((f) => f.severity === "review").length, 20);
  // 「25」を含むだけでは、ほかの数にも当たるので、補足の文言ごと確かめる。
  assert.ok(result.notes?.some((note) => /^2\.1\.1 \(F54\): .*要確認は 25 件あり、文書の順に最初の 20 件だけ/.test(note)), String(result.notes));
  assert.ok(result.notes?.some((note) => /^4\.1\.2 \(F59\): .*要確認は 25 件あり、文書の順に最初の 20 件だけ/.test(note)), String(result.notes));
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
  assert.deepEqual(severities(opened), ["review"]);
  assert.equal(opened[0]?.details?.trigger, "unknown");
  assert.match(String(opened[0]?.details?.movedTo), /rv-focus-cover\.html#timer$/);
});

test("3.2.1: フォーカスの処理で開いたウィンドウは、その要素の不適合にする", async () => {
  const result = await checkKeyboardFocus({ url: fixture("rv-focus-popup-focus.html") });
  const opened = of(result, "3.2.1").filter((f) => String(f.details?.movedTo ?? "").includes("#focus"));
  assert.deepEqual(severities(opened), ["fail"]);
  assert.equal(opened[0]?.selector, "#opener");
  assert.equal(opened[0]?.details?.trigger, "focus");
});
