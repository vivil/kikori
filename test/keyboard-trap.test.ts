import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { configure, getSettings } from "../src/config.js";
import type { CheckResult, Finding } from "../packages/core/src/types.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const original = getSettings();
const trapOf = (result: CheckResult): Finding | undefined => result.findings.find((f) => f.sc.id === "2.1.2");

before(() => configure({ ...original, lang: "ja" }));
after(() => configure(original));

test("2.1.2: 標準のキーで抜けられず、キー入力を受け取る処理もない要素は、不適合にする", async () => {
  const trap = trapOf(await checkKeyboardFocus({ url: fixture("trap-certain.html") }));
  assert.equal(trap?.selector, "#stuck");
  assert.equal(trap?.severity, "fail");
  assert.equal(trap?.details?.exit, null);
  // 抜けられないと言う前に、Shift+Tab、Esc、矢印キーを試している。
  const tried = trap?.details?.tried as string[];
  for (const key of ["Tab", "Shift+Tab", "Escape", "ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft"]) assert.ok(tried.includes(key), key);
});

test("2.1.2: 複数の要素の間を巡って抜けられない場合も、同じ条件で不適合にする", async () => {
  const trap = trapOf(await checkKeyboardFocus({ url: fixture("trap-loop-certain.html") }));
  assert.equal(trap?.severity, "fail");
  assert.deepEqual(trap?.details?.loop, ["#one", "#two"]);
});

test("2.1.2: 最初の要素を含む領域にフォーカスが閉じ込められていれば、一巡とはみなさない", async () => {
  const trap = trapOf(await checkKeyboardFocus({ url: fixture("trap-with-first.html") }));
  assert.deepEqual(trap?.details?.loop, ["#one", "#two", "#three"]);
  // Tab で止まるはずなのに届かなかった要素を、指摘に添える。
  assert.deepEqual(trap?.details?.unreached, ["#after"]);
  // 最初の要素からは、Shift+Tab でブラウザの側へ出られる。そこから戻る向きに残りへ進めるかは、確認に回す。
  assert.equal(trap?.severity, "review");
  assert.equal(trap?.details?.exit, "Shift+Tab");
});

test("2.1.2: 最後の要素から最初の要素へ戻すだけで、止まる要素にすべて届くページは、閉じ込めとはしない", async () => {
  // tabindex="-1" のリンクと無効なボタンは、Tab で止まらないので、届かなくても数えない。
  assert.equal(trapOf(await checkKeyboardFocus({ url: fixture("loop-whole-page.html") })), undefined);
});

test("2.1.2: Esc キーで抜けられる領域は、不適合にしない", async () => {
  const trap = trapOf(await checkKeyboardFocus({ url: fixture("trap-escape.html") }));
  assert.equal(trap?.selector, "#held");
  assert.equal(trap?.severity, "review");
  assert.equal(trap?.details?.exit, "Escape");
  assert.match(trap?.message ?? "", /Escape/);
});

test("2.1.2: 標準のキーで抜けられなくても、キー入力を受け取る処理があれば、案内の有無を確認に回す", async () => {
  const trap = trapOf(await checkKeyboardFocus({ url: fixture("trap-advised.html") }));
  assert.equal(trap?.selector, "#editor");
  assert.equal(trap?.severity, "review");
  assert.equal(trap?.details?.exit, null);
  assert.match(trap?.message ?? "", /利用者に知らされているか/);
});

test("2.1.2: Tab や Shift+Tab でブラウザの側へ出られる要素は、不適合にしない", async () => {
  // 文書の最後の要素。Tab を押すと、フォーカスはページの外へ出る。
  const last = trapOf(await checkKeyboardFocus({ url: fixture("trap-last.html") }));
  assert.equal(last?.severity, "review");
  assert.equal(last?.details?.exit, "Tab");
  // 文書の最初の要素。Shift+Tab を押すと、フォーカスはページの外へ出る。
  const first = trapOf(await checkKeyboardFocus({ url: fixture("trap-self.html") }));
  assert.equal(first?.severity, "review");
  assert.equal(first?.details?.exit, "Shift+Tab");
  // Tab だけを止めている領域。Shift+Tab で手前へ戻れる。
  const forward = trapOf(await checkKeyboardFocus({ url: fixture("trap.html") }));
  assert.equal(forward?.severity, "review");
  assert.equal(forward?.details?.exit, "Shift+Tab");
});

test("2.1.2: ブラウザが中に Tab の停止位置を作る日付の欄は、指摘しない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("trap-native.html") });
  assert.equal(trapOf(result), undefined);
  // 欄の中を通り抜けて、次の要素まで進んでいる。
  const sequence = result.data?.sequence as { selector: string }[];
  assert.deepEqual(sequence.map((entry) => entry.selector), ["#before", "#day", "#moment", "#after"]);
});

test("2.1.2: キーで値や位置が変わる要素は、値によって放す作りを否定できないので、確認に回す", async () => {
  for (const [name, selector] of [["trap-required.html", "#name"], ["trap-agree.html", "#agree"], ["trap-scroll.html", "#terms"]] as const) {
    const trap = trapOf(await checkKeyboardFocus({ url: fixture(name) }));
    assert.equal(trap?.selector, selector, name);
    assert.equal(trap?.severity, "review", name);
    assert.equal(trap?.details?.exit, null, name);
    assert.match(trap?.message ?? "", /キーで値や位置が変わる要素/, name);
  }
});

test("2.1.2: ページの末尾まで進むと放す作りは、End キーを試して見つける", async () => {
  const trap = trapOf(await checkKeyboardFocus({ url: fixture("trap-end.html") }));
  assert.equal(trap?.selector, "#held");
  assert.equal(trap?.severity, "review");
  assert.equal(trap?.details?.exit, "End → Tab");
});

test("2.1.2: 開いているモーダルダイアログの中を Tab が巡っていても、閉じるボタンがあれば、閉じ込めとはしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("modal-open-good.html") });
  assert.equal(trapOf(result), undefined);
  // モーダルの中の 3 つの部品を巡っている。外のリンクには届かないが、それは意図された動きである。
  assert.deepEqual((result.data?.sequence as { selector: string }[]).map((s) => s.selector), ["#mail", "#save", "#close"]);
});

test("2.1.2: モーダルを閉じる手段が見つからなければ、不適合とは言い切らず、確認に回す", async () => {
  const trap = trapOf(await checkKeyboardFocus({ url: fixture("modal-open-no-close.html") }));
  assert.equal(trap?.severity, "review");
  assert.equal(trap?.details?.dialog, "#terms");
  assert.match(trap?.message ?? "", /モーダルダイアログ/);
});

test("2.1.2: aria-modal のない領域に閉じ込められていれば、ダイアログの role があっても不適合にする", async () => {
  const trap = trapOf(await checkKeyboardFocus({ url: fixture("trap-not-modal.html") }));
  assert.equal(trap?.severity, "fail");
  assert.deepEqual(trap?.details?.loop, ["#one", "#two"]);
});
