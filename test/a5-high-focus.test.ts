import assert from "node:assert/strict";
import { test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import type { CheckResult } from "../packages/core/src/types.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const textsOf = (result: CheckResult): string[] => (result.data?.sequence as { text: string }[]).map((s) => s.text);

test("H-01: 入れ子の Shadow DOM の中のボタンを、外側の部品に隠れているとしない", async () => {
  // フォーカス表示のよいページ。ボタンはどこも隠れていない。
  const good = await checkKeyboardFocus({ url: fixture("a5a-nested-good.html") });
  assert.deepEqual(textsOf(good), ["Inner 1", "Inner 2"]);
  assert.deepEqual(
    good.findings.filter((f) => f.sc.id === "2.4.11"),
    [],
  );
  assert.deepEqual(
    good.findings.filter((f) => f.severity === "fail"),
    [],
  );

  // フォーカスで何も変わらないページ。本当の問題は 2.4.7 で、2.4.11 ではない。
  const none = await checkKeyboardFocus({ url: fixture("a5a-nested-none.html") });
  assert.deepEqual(
    none.findings.filter((f) => f.sc.id === "2.4.11"),
    [],
  );
  const invisible = none.findings.filter((f) => f.sc.id === "2.4.7" && f.severity === "fail");
  assert.deepEqual(
    invisible.map((f) => f.details?.text),
    ["Inner 1", "Inner 2"],
  );

  // 薄い 1px の枠。2.4.13 を測り、不適合にする。
  const thin = await checkKeyboardFocus({ url: fixture("a5a-nested-thin.html") });
  assert.deepEqual(
    thin.findings.filter((f) => f.sc.id === "2.4.11"),
    [],
  );
  assert.deepEqual(
    thin.findings.filter((f) => f.sc.id === "2.4.13" && f.severity === "fail").map((f) => f.details?.text),
    ["Inner 1", "Inner 2"],
  );
});

test("H-01: 同じ Shadow DOM の中で本当に覆う要素は、これまでどおり隠れとして見つける", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a5a-nested-cover.html") });
  const hidden = result.findings.filter((f) => f.sc.id === "2.4.11");
  // 覆われているのは 2 つ目のボタンだけ。1 つ目は隠れていない。
  assert.deepEqual(
    hidden.map((f) => [f.severity, f.details?.text]),
    [["fail", "Inner 2"]],
  );
  // 覆っているのは、外側の部品 (host) ではなく、その Shadow DOM の中の板である。
  assert.notEqual(hidden[0]?.details?.obscuredBy, "body > my-app");
  // 1 つ目は、フォーカスで何も変わらないので、2.4.7 の不適合になる。
  assert.deepEqual(
    result.findings.filter((f) => f.sc.id === "2.4.7" && f.severity === "fail").map((f) => f.details?.text),
    ["Inner 1"],
  );
});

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

test("H-09: 読み込みのときから開いていたダイアログへフォーカスが戻っても、3.2.1 の不適合にしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a5a-open-modal.html") });
  assert.deepEqual(
    result.findings.filter((f) => f.sc.id === "3.2.1"),
    [],
  );
  // 裏のページを調べていないことは、これまでどおり補足する。
  assert.ok(result.unexamined?.some((u) => u.id === "2.4.7"));
});

test("H-09: 開いていたモーダルでないダイアログへ移されたときは、ほかの要素へ移されたときと同じく要確認にする", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a5a-open-panel.html") });
  const jumps = result.findings.filter((f) => f.sc.id === "3.2.1");
  assert.equal(jumps.length, 1);
  assert.equal(jumps[0]?.selector, "#logo");
  assert.equal(jumps[0]?.severity, "review");
  assert.equal(jumps[0]?.details?.intoDialog, false);
});

test("H-28: フォーカスを受けた要素が取り除かれても、一巡したとせず、走査を続ける", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a5a-removed.html") });
  const texts = textsOf(result);
  // 取り除かれた要素の後ろの要素まで届く。
  assert.ok(texts.includes("Three"), JSON.stringify(texts));
  assert.ok(texts.includes("Five"), JSON.stringify(texts));
  // 後ろの要素にある本当の問題を見つける。
  assert.ok(result.findings.some((f) => f.sc.id === "2.4.7" && f.severity === "fail" && f.selector === "#five"));
  // フォーカスを失ったこと自体を、要確認として報告する。
  const lost = result.findings.filter((f) => f.details?.trigger === "focus-removed");
  assert.equal(lost.length, 1);
  assert.equal(lost[0]?.severity, "review");
  assert.equal(lost[0]?.selector, "#two");
});

test("H-28: Tab を押すたびにフォーカスを受けた要素が取り除かれるときは、走査を止め、一巡したとしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a5a-removed-each.html") });
  assert.equal(result.data?.completedCycle, false);
  assert.equal(result.findings.filter((f) => f.details?.trigger === "focus-removed").length, 1);
  // 届いていない要素があることを、達成基準ごとに残す。
  assert.deepEqual(result.unexamined?.map((u) => u.id), ["2.1.1", "2.1.2", "2.4.3", "2.4.7", "2.4.11", "2.4.12", "2.4.13", "3.2.1"]);
  assert.deepEqual(result.checked, []);
  assert.ok(result.notes?.some((note) => note.includes("取り除かれた")));
});

test("M-02: 同じセレクターを持つ Shadow DOM の部品でも、巡回の始まりを要素で見分ける", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a5a-shadow-loop.html") });
  const traps = result.findings.filter((f) => f.sc.id === "2.1.2");
  assert.equal(traps.length, 1);
  // 巡るのは、2 つ目の部品のボタンと、その後ろのボタンの 2 つ。1 つ目の部品のボタンは含まない。
  assert.deepEqual(traps[0]?.details?.loop, ["#second >> button", "#back"]);
});
