import assert from "node:assert/strict";
import { test } from "node:test";
import type { CheckResult, Finding } from "../packages/core/src/types.js";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { brief, fixture, fixtures, of, result, sequenceOf, severitiesIn } from "./helpers/support.js";

const f59 = (result: CheckResult): Finding[] => of(result, "4.1.2").filter((f) => f.details?.technique === "F59");

const f54 = (result: CheckResult, selector?: string): Finding[] => of(result, "2.1.1", selector).filter((f) => f.details?.technique === "F54");

const selectorAndSeverity = (findings: Finding[]): string[] => findings.map((f) => `${f.selector}:${f.severity}`).sort();

test("H-08: 中の入力欄でキーボード操作できる、役割付きの外枠を 2.1.1 の不適合にしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a5a-combo11.html") });
  const keyboard = result.findings.filter((f) => f.sc.id === "2.1.1");
  const at = (selector: string) => keyboard.find((f) => f.selector === selector);
  // ARIA 1.1 の combobox。フォーカスは中のテキストボックスが受ける作りなので、報告しない。
  assert.equal(at("#combo"), undefined);
  // label に付けた switch。中のチェックボックスで操作できるが、外枠の状態が連動するかは分からないので、要確認にする。
  assert.equal(at("#dark")?.severity, "review");
  assert.equal(at("#dark")?.details?.doubt, "focusable-descendant");
  assert.equal(at("#dark")?.details?.descendant, "#dark > input");
  // 届かない本物の不適合は、そのまま残す。
  assert.equal(at("#fake")?.severity, "fail");
  assert.equal(keyboard.length, 2);
});

test("M-02: 同じセレクターを持つ Shadow DOM の部品でも、巡回の始まりを要素で見分ける", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a5a-shadow-loop.html") });
  const traps = result.findings.filter((f) => f.sc.id === "2.1.2");
  assert.equal(traps.length, 1);
  // 巡るのは、2 つ目の部品のボタンと、その後ろのボタンの 2 つ。1 つ目の部品のボタンは含まない。
  assert.deepEqual(traps[0]?.details?.loop, ["#second >> button", "#back"]);
});

test("H-02: shadow root の中の処理を、同じ形の light DOM の要素に当てない (F59 と F54)", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a5b-shadow-map.html") });
  // 処理のない light DOM の要素には、何も言わない。
  assert.deepEqual(
    [...f59(result), ...f54(result)].filter((f) => ["#light-div", "#light-span", "#twin"].includes(f.selector)).map((f) => f.selector),
    [],
  );
  // shadow root の中の、ポインタ専用の処理しかないボタンは、その要素を名指して F54 にする。処理の種類も入る。
  const inShadow = f54(result).filter((f) => f.selector.includes(" >> "));
  // shadow root の直下で同じ名前の要素が並ぶときは、shadow root の子どうしで数える。入れ子の shadow root は、ホストごとにつなぐ。
  assert.deepEqual(selectorAndSeverity(inShadow), ["#host2 >> span:fail", "#host3 >> #twin:fail", "#host4 >> span:nth-of-type(2):fail", "#host5 >> div >> span:fail"]);
  assert.deepEqual(inShadow.find((f) => f.selector === "#host2 >> span")?.details?.events, ["pointerdown"]);
  assert.deepEqual(inShadow.find((f) => f.selector === "#host3 >> #twin")?.details?.events, ["mousedown"]);
  assert.deepEqual(inShadow.find((f) => f.selector === "#host4 >> span:nth-of-type(2)")?.details?.events, ["pointerup"]);
  // 閉じた shadow root の中の処理は、たどれないので調べず、そう補足する。
  assert.ok(result.notes?.some((note) => note.includes("2.1.1 (F54)") && note.includes("閉じた Shadow DOM") && note.includes("1 個")), String(result.notes));
});

test("H-06: slot に入れたタブは、shadow 側の祖先にキーの処理があれば、F54 の不適合ではなく要確認にする", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a5b-slotted.html") });
  const found = f54(result);
  assert.deepEqual(selectorAndSeverity(found), ["#closed-tab:review", "#open-tab:review"]);
  assert.match(String(found.find((f) => f.selector === "#open-tab")?.details?.handledBy), / >> section$/);
  assert.match(String(found.find((f) => f.selector === "#closed-tab")?.details?.handledBy), /x-closed-tabs/);
});

test("H-07: F59 は計算された役割で判定し、暗黙の役割や ElementInternals の役割がある部品を不適合にしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a5b-implicit-roles.html") });
  const found = f59(result);
  // grid のセル (gridcell) と、ElementInternals で button の役割を持つカスタム要素は、役割がある。
  assert.deepEqual(found.filter((f) => f.selector === "#cell" || f.selector === "#internals").map((f) => f.selector), []);
  // 操作の部品ではない暗黙の役割 (listitem) は、「役割がない」とは言えないので要確認にする。
  const item = found.filter((f) => f.selector === "#item");
  assert.deepEqual(selectorAndSeverity(item), ["#item:review"]);
  assert.equal(item[0]?.details?.role, "listitem");
  assert.doesNotMatch(item[0]?.message ?? "", /役割 \(role\) がありません/);
  // 役割のない div は、これまでどおり不適合にする。
  assert.deepEqual(selectorAndSeverity(found.filter((f) => f.selector === "#plain")), ["#plain:fail"]);
});

test("H-10: 同じオリジンの iframe に処理があっても、主文書の F54 と F59 を調べ、フレームの中を読んでいないと補足する", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a5b-iframe-listener.html") });
  assert.deepEqual(selectorAndSeverity(f54(result)), ["#pointer-only:fail"]);
  assert.deepEqual(selectorAndSeverity(f59(result)), ["#no-role:fail"]);
  // フレームの中の要素は、主文書のものとして数えない。
  assert.equal([...f54(result), ...f59(result)].some((f) => f.selector === "#x"), false);
  assert.ok(result.notes?.some((note) => note.includes("2.1.1 (F54)") && note.includes("iframe")), String(result.notes));
  assert.ok(result.notes?.some((note) => note.includes("4.1.2 (F59)") && note.includes("iframe")), String(result.notes));
});

test("M-51: React の根にページが付けたキーの処理を捨てず、その下の部品を F54 の不適合にしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a6-react-root-keys.html") });
  const f54 = result.findings.filter((f) => f.sc.id === "2.1.1" && f.selector === "#item");
  assert.ok(f54.length > 0, JSON.stringify(result.findings.map((f) => [f.sc.id, f.severity, f.selector])));
  assert.ok(f54.every((f) => f.severity === "review"), JSON.stringify(f54));
  // React 自身の処理 (根に付けた click など) は、ページの処理として数えない。数えると、根の要素に要確認が出る。
  assert.deepEqual(result.findings.filter((f) => f.selector === "#root").map((f) => [f.sc.id, f.severity]), []);
});

test("M-52: F59 は tabindex を HTML の整数の読み方で読み、空の tabindex をフォーカスできるものにしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a6-empty-tabindex.html") });
  const f59 = result.findings.filter((f) => f.sc.id === "4.1.2").map((f) => f.selector);
  assert.ok(!f59.includes("#card"), JSON.stringify(f59));
  // 前後に空白のある「 0」は有効で、これまでどおり F59 の対象。
  assert.ok(f59.includes("#valid"), JSON.stringify(f59));
});

test("R5-01: React の部品がポインターでしか操作できなければ、F54 の不適合にする", async () => {
  const result = await checkKeyboardFocus({ url: fixture("frameworks/a7-react-f54.html"), waitForSelector: "#ready" });
  const keyboard = result.findings.filter((f) => f.sc.id === "2.1.1");
  assert.deepEqual(brief(keyboard), ["2.1.1 fail #opener"], JSON.stringify(keyboard.map((f) => f.message)));
});

test("R5-02: 一度だけフォーカスを手放した要素に、あとで本当にフォーカスが来ても、閉じ込めにしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a7-drop-once-autofocus.html") });
  assert.deepEqual(brief(result.findings.filter((f) => f.sc.id === "2.1.2")), []);
  assert.equal(result.data?.completedCycle, true);
  // 手放した要素も順序の一覧に入り、フォーカス表示を調べる。
  assert.ok((result.data?.sequence as { selector: string }[]).some((s) => s.selector === "#help"), JSON.stringify(result.data?.sequence));
});

test("2.1.2: autofocus の欄がページで唯一の部品でも、閉じ込めとはしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("hi-focus-autofocus-only.html") });
  assert.deepEqual(sequenceOf(result), ["#q"]);
  assert.deepEqual(of(result, "2.1.2"), []);
  assert.equal(result.data?.completedCycle, true);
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
  assert.deepEqual(severitiesIn(trap), ["review"]);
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
  assert.deepEqual(severitiesIn(glob), ["review"]);
  assert.equal(glob[0]?.details?.handledBy, "window");
});

test("F54: イベントの処理を読み切れなかったときは、不適合にせず、補足を付ける", async () => {
  const result = await checkKeyboardFocus({ url: fixture("rv-f54-many.html") });
  const ctl = f54(result, "#ctl");
  assert.deepEqual(severitiesIn(ctl), ["review"]);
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
