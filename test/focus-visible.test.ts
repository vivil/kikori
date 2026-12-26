import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { summarizeCriteria } from "../packages/core/src/summary.js";
import type { CheckResult } from "../packages/core/src/types.js";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { withPage } from "../packages/core/src/web/page.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { serveFixtures } from "./helpers/fixture-server.js";
import { brief, fixture, fixtures, linesOf, of, result, sequenceOf, severitiesIn } from "./helpers/support.js";

const openServer = serveFixtures("page");

const served = serveFixtures();

const textsOf = (result: CheckResult): string[] => (result.data?.sequence as { text: string }[]).map((s) => s.text);

// 閃光とメディアの検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();

const unexaminedIds = (result: CheckResult): string[] => [...new Set((result.unexamined ?? []).map((u) => u.id))].sort();

const BEHIND = ["2.1.1", "2.1.2", "2.4.11", "2.4.12", "2.4.13", "2.4.3", "2.4.7", "3.2.1"];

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

test("H-09: 読み込みのときから開いていたダイアログへフォーカスが戻っても、3.2.1 の不適合にしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a5a-open-modal.html") });
  assert.deepEqual(
    result.findings.filter((f) => f.sc.id === "3.2.1"),
    [],
  );
  // 裏のページを調べていないことは、これまでどおり補足する。
  assert.ok(result.unexamined?.some((u) => u.id === "2.4.7"));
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

test("A-1: 固定ヘッダーの下にない iframe 内のボタンを、戻る向きの 2.4.11 で不適合にしない", async (t) => {
  // file: の iframe は、既定では読み込みを許可していない。同じ場所の iframe を許可する。
  const original = getWebSettings();
  setWebSettings({ ...original, allowedFrameHosts: ["self"] });
  t.after(() => setWebSettings(original));

  const result = await checkKeyboardFocus({ url: fixture("a6-frame-focus-page.html") });
  const backward = result.findings.filter((f) => f.sc.id === "2.4.11" && f.details?.direction === "backward");
  assert.ok(!backward.some((f) => f.severity === "fail"), JSON.stringify(backward.map((f) => [f.severity, f.details?.text])));

  // iframe の中の要素のセレクターは、iframe 要素をたどる形になり、中の文書だけの組み立てにはならない。
  const selector = await withPage({ url: fixture("a6-frame-focus-page.html"), viewport: { width: 1280, height: 720 } }, async (page) => {
    // 決まった時間は待たず、iframe の中のボタンが読み込まれるのを待つ。
    await page.waitForFunction(() => document.querySelector("iframe")?.contentDocument?.getElementById("inner-btn") != null, null, { timeout: 5000 });
    return page.evaluate(() => {
      const frame = document.querySelector("iframe");
      const button = frame?.contentDocument?.getElementById("inner-btn");
      return button ? window.__kikori.describe(button).selector : null;
    });
  });
  assert.ok(selector !== null && selector.includes("iframe"), String(selector));
});

test("M-15: scroll-behavior: smooth でも、戻る向きの 2.4.11 の不適合を見逃さない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a6-smooth-header.html") });
  const backward = result.findings.filter((f) => f.sc.id === "2.4.11" && f.severity === "fail" && f.details?.direction === "backward");
  assert.ok(backward.length > 0, JSON.stringify(result.findings.filter((f) => f.sc.id === "2.4.11").map((f) => [f.severity, f.details?.direction, f.details?.text])));
});

// 以下は、先行の直しを確かめ直したときに補ったテスト。上の M-15 のテストは、直す前のコードでも通っていた。

test("M-15 (補い): smooth のスクロールの途中で測らないので、2.4.7 の要確認を増やさず、戻る向きの不適合をすべて出す", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a6-smooth-header.html") });
  const shown = result.findings.filter((f) => f.sc.id === "2.4.7" || f.sc.id === "2.4.11").map((f) => [f.sc.id, f.severity, f.details?.direction, f.details?.text]);
  // スクロールの途中で測ると、フォーカス表示が動いて見え、2.4.7 の要確認になる。
  assert.ok(!result.findings.some((f) => f.sc.id === "2.4.7"), JSON.stringify(shown));
  const backward = result.findings.filter((f) => f.sc.id === "2.4.11" && f.severity === "fail" && f.details?.direction === "backward").map((f) => f.details?.text);
  assert.ok(backward.includes("商品 B") && backward.includes("商品 E"), JSON.stringify(shown));
});

test("M-01: 開いた shadow root の中の固定ヘッダーを見つけ、戻る向きの 2.4.11 を調べる", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a6-shadow-header.html") });
  const backward = result.findings.filter((f) => f.sc.id === "2.4.11" && f.details?.direction === "backward");
  assert.ok(backward.some((f) => f.severity === "fail"), JSON.stringify(backward.map((f) => [f.severity, f.details?.text])));
  const cut = await checkKeyboardFocus({ url: fixture("a6-shadow-header.html"), maxSteps: 3 });
  assert.equal(cut.data?.completedCycle, false);
  assert.ok(cut.notes?.some((note) => note.includes("2.4.11") && note.includes("Shift+Tab")));
});

test("M-02: フォーカス中だけ同じ id になる別の要素を、戻る向きで両方報告する", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a6-same-id-backward.html") });
  const backward = result.findings.filter((f) => f.sc.id === "2.4.11" && f.severity === "fail" && f.details?.direction === "backward");
  const texts = [...new Set(backward.map((f) => f.details?.text))];
  // フォーカス中はどれもセレクターが #current になる。番号で照合しないと、2 件目以降が落ちる。
  assert.ok(texts.length >= 2, JSON.stringify(texts));
});

test("M-18: 一巡のあとに文書が替わったら、1 以上の tabindex を見ていない 2.4.3 を checked にせず、届かなかった要素のギャップも残す", async () => {
  // フィクスチャは、一巡のあとの静的な検査の時点で、検査の共通の関数が消えたように見せる (文書が替わったときと同じに見える)。
  const done = await checkKeyboardFocus({ url: fixture("a6-focus-replace-after.html") });
  assert.ok(done.notes?.some((note) => note.includes("1 以上の tabindex")), JSON.stringify(done.notes));
  assert.ok(!done.checked.includes("2.4.3"), JSON.stringify(done.checked));
  assert.ok(done.checked.includes("2.4.7"), JSON.stringify(done.checked));

  const cut = await checkKeyboardFocus({ url: fixture("a6-focus-replace-after.html"), maxSteps: 2 });
  assert.deepEqual(cut.checked, []);
  const ids = (cut.unexamined ?? []).map((gap) => gap.id);
  // 走査を途中で打ち切ったので、後ろの要素のフォーカス表示などは見ていない。その記録を捨てず、checked にも残さない。
  assert.ok(ids.includes("2.1.2") && ids.includes("2.4.7") && ids.includes("2.4.11"), JSON.stringify(cut.unexamined));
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

test("L-focus-modal-limit: モーダルを閉じた回数が上限に達したら、閉じた後のページを調べていないことを補足に残す", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a8-l1-modal-chain.html") });
  assert.equal(result.data?.completedCycle, false);
  assert.ok(result.notes?.some((note) => note.includes("上限 (3 回)") && note.includes("#answer-4")), JSON.stringify(result.notes));
  // 裏のページの要素には届いていないので、届いていない要素の達成基準を確かめたことにしない。
  const gaps = (result.unexamined ?? []).map((gap) => gap.id);
  for (const id of ["2.1.1", "2.1.2", "2.4.3", "2.4.7", "2.4.11", "2.4.12", "2.4.13", "3.2.1"]) assert.ok(gaps.includes(id), JSON.stringify(result.unexamined));
  assert.deepEqual(result.checked, []);
  // 閉じ込めの指摘は出さない。
  assert.deepEqual(brief(result.findings).filter((f) => f.startsWith("2.1.2")), []);
});

test("L-focus-zero-removed: 先頭の要素が連続で消えて 1 件も調べられないまま止まったときも、確かめたことにしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a8-l9-focus-zero-removed.html") });
  assert.equal(result.data?.completedCycle, false);
  assert.equal(result.data?.focusableCount, 0);
  assert.deepEqual(result.checked, []);
  assert.deepEqual(
    (result.unexamined ?? []).map((gap) => gap.id).sort(),
    ["2.1.1", "2.1.2", "2.4.11", "2.4.12", "2.4.13", "2.4.3", "2.4.7", "3.2.1"],
  );
});

test("L-focus-shadow-drop: shadow root の中で一度だけフォーカスを失う要素は、中の要素に当て直して確かめ、不適合にしない", async () => {
  const once = await checkKeyboardFocus({ url: fixture("a8-l1-shadow-drop-once.html") });
  assert.deepEqual(brief(once.findings).filter((f) => / fail /.test(f)), [], JSON.stringify(brief(once.findings)));
  // 毎回手放す要素は、これまでどおり不適合にする。
  const always = await checkKeyboardFocus({ url: fixture("a8-l1-shadow-drop-always.html") });
  assert.deepEqual(brief(always.findings).filter((f) => / fail /.test(f)).sort(), ["2.1.1 fail body > main > redraw-button", "2.4.7 fail body > main > redraw-button", "3.2.1 fail body > main > redraw-button"]);
});

test("2.4.12: 折り返したリンクや段をまたいだリンクの隣にある文字を、隠している要素とは数えない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a9-focus-wrapped-links.html") });
  const obscured = result.findings.filter((f) => f.sc.id === "2.4.12" || f.sc.id === "2.4.11");
  // 本当に隠れている所は、これまでどおり不適合にする。
  assert.deepEqual(obscured.map((f) => [f.sc.id, f.severity, f.selector, f.details?.["obscuredBy"]]), [["2.4.12", "fail", "#hidden-part", "#cover"]]);
  assert.ok(result.checked.includes("2.4.12"));
});

test("フォーカス: ラジオボタンの組と、Tab を留めない aria-modal の囲みがあっても、巡り終えた走査の結果を捨てない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a9-focus-radio-banner.html") });
  const sequence = (result.data?.["sequence"] as { selector: string }[]).map((s) => s.selector);
  assert.deepEqual(sequence, ["#r1", "#terms", "#accept"]);
  assert.equal(result.data?.["completedCycle"], true);
  for (const id of ["2.1.2", "2.4.3", "2.4.7", "2.4.11", "2.4.12", "2.4.13", "3.2.1"]) assert.ok(result.checked.includes(id), id);
  assert.equal(result.unexamined, undefined);
  assert.ok(!(result.notes ?? []).some((note) => note.includes("開いているモーダルダイアログ")), result.notes?.join("\n"));
});

test("2.4.11 と 2.4.12: 戻る向きの走査を途中で終えたら、指摘がなくても、どちらも確かめたことにしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a9-focus-many-links-header.html") });
  assert.deepEqual(result.findings.filter((f) => ["2.4.11", "2.4.12"].includes(f.sc.id)), []);
  for (const id of ["2.4.11", "2.4.12"]) {
    assert.ok(!result.checked?.includes(id), id);
    assert.ok(result.unexamined?.some((each) => each.id === id && /Shift\+Tab/.test(each.what)), id);
    const row = summarizeCriteria([result], "AAA").criteria.find((each) => each.id === id);
    assert.equal(row?.status, "not_checked", id);
    assert.match(row?.note ?? "", /Shift\+Tab/, id);
  }
});

test("2.4.13: 段をまたいで分かれたブロックのリンクに必要な面積を、両方の段を囲む大きさから求めない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a9-focus-split-block.html") });
  assert.deepEqual(result.findings.filter((f) => f.sc.id === "2.4.13").map((f) => f.selector), ["#thin"]);
});

// H4
test("2.4.7: 画面の外に出した入力欄は、ラベルの見た目で判断し、何も変わらない画面外のリンクだけを不適合にする", { timeout: 120_000 }, async () => {
  const focus = await checkKeyboardFocus({ url: fixture("au-focus-offscreen.html") });
  assert.deepEqual(of(focus, "2.4.7", "#subscribe"), []);
  assert.deepEqual(of(focus, "2.4.7", "#hidden-link").map((f) => f.severity), ["fail"]);
  assert.deepEqual(of(focus, "2.4.7", "#signal").map((f) => `${f.severity} ${f.details?.doubt}`), ["review changed-elsewhere"]);
});

// H9
test("キーボード: Tab を押した回数で打ち切りを判断し、見ていない範囲と戻る向きを省いたことを伝える", { timeout: 120_000 }, async () => {
  const focus = await checkKeyboardFocus({ url: fixture("au-focus-cutshort.html"), maxSteps: 8 });
  assert.equal(focus.data?.completedCycle, false);
  assert.ok((focus.data?.focusableCount as number) < 8);
  assert.ok(focus.notes?.some((note) => /Tab キーを 8 回押しても/.test(note)), JSON.stringify(focus.notes));
  assert.ok(focus.notes?.some((note) => /^2\.4\.11 と 2\.4\.12: .*Shift\+Tab/.test(note) && /一巡/.test(note)), JSON.stringify(focus.notes));
  assert.deepEqual(focus.unexamined?.map((gap) => gap.id).sort(), ["2.1.1", "2.1.2", "2.4.11", "2.4.12", "2.4.13", "2.4.3", "2.4.7", "3.2.1"]);
  assert.deepEqual(focus.checked, []);
  const summary = summarizeCriteria([focus], "AAA");
  assert.match(summary.criteria.find((c) => c.id === "2.4.7")?.note ?? "", /maxSteps/);
});

// 1: 読み込んだときから開いているモーダルの中だけを巡ったときは、裏のページを見ていないと述べる。
test("2.4.7 ほか: showModal() で開いたままのダイアログの中を巡ったら、裏のページは見ていないと補足し、閉じ込めとはしない", async () => {
  const result = await checkKeyboardFocus({ url: `${served.origin}/a2-focus-dialog-behind.html` });
  assert.deepEqual(of(result, "2.1.2"), []);
  assert.deepEqual(unexaminedIds(result), BEHIND);
  assert.deepEqual(result.checked, []);
  for (const gap of result.unexamined ?? []) assert.match(gap.what, /#notice/);
  assert.ok(result.notes?.some((note) => note.includes("#notice") && note.includes("モーダル")), JSON.stringify(result.notes));
  // 裏のボタンには届いていない。届いていないものを、表示がないとは言わない。
  assert.ok(!sequenceOf(result).includes("#behind1"));
  assert.deepEqual(of(result, "2.4.7", "#behind1"), []);
});

test("2.4.7 ほか: aria-modal のダイアログを閉じるボタンで閉じられても、開いたままなら、裏のページは見ていないと補足する", async () => {
  const result = await checkKeyboardFocus({ url: `${served.origin}/a2-focus-aria-modal-behind.html` });
  assert.deepEqual(of(result, "2.1.2"), []);
  assert.deepEqual(sequenceOf(result), ["#mail", "#save", "#close"]);
  assert.deepEqual(unexaminedIds(result), BEHIND);
  assert.deepEqual(result.checked, []);
  assert.ok(result.notes?.some((note) => note.includes("#settings")), JSON.stringify(result.notes));
});

test("2.4.7: Esc キーでモーダルが閉じたら、そのままページの残りを調べ続ける", async () => {
  const result = await checkKeyboardFocus({ url: `${served.origin}/a2-focus-esc-closes-behind.html` });
  assert.deepEqual(of(result, "2.1.2"), []);
  const sequence = sequenceOf(result);
  assert.ok(sequence.includes("#behind1") && sequence.includes("#behind2"), JSON.stringify(sequence));
  assert.equal(of(result, "2.4.7", "#behind1")[0]?.severity, "fail");
  assert.equal(result.unexamined, undefined);
  assert.equal(result.data?.completedCycle, true);
});

// 読み込んだときにフォーカスがある要素から走査を始めると、文書の終わりのあとで先頭へ戻らないと、その要素より前の要素に届かない。
test("2.4.7: autofocus の欄より前にある要素も、先頭へ戻って調べる", async () => {
  const result = await checkKeyboardFocus({ url: fixture("hi-focus-autofocus-after-header.html") });
  // Tab キーは #q の次から進み、最後の要素のあとで先頭へ戻る。#q には、先頭から Tab キーで着いたときに調べる。
  assert.deepEqual(sequenceOf(result), ["#go", "#h1", "#h2", "#q"]);
  assert.equal(of(result, "2.4.7", "#h1")[0]?.severity, "fail");
  assert.equal(of(result, "2.4.7", "#h2")[0]?.severity, "fail");
  assert.deepEqual(of(result, "2.4.7", "#q"), []);
  assert.deepEqual(of(result, "2.1.2"), []);
  // 先頭へ戻ったことを、見た目の上で前の要素より上に戻ったとは言わない。
  assert.deepEqual(of(result, "2.4.3"), []);
  assert.equal(result.data?.completedCycle, true);
  assert.equal(result.data?.initialFocus, "#q");
  assert.ok(result.notes?.some((note) => note.includes("#q") && note.includes("先頭へ戻って")), JSON.stringify(result.notes));
  assert.equal(result.unexamined, undefined);
});

test("2.4.7: autofocus でフォーカスを受けた要素そのものも、フォーカス表示を調べる", async () => {
  const result = await checkKeyboardFocus({ url: fixture("hi-focus-autofocus-bad.html") });
  assert.deepEqual(sequenceOf(result), ["#g1", "#g2", "#bad"]);
  assert.equal(of(result, "2.4.7", "#bad")[0]?.severity, "fail");
  assert.deepEqual(of(result, "2.1.2"), []);
  assert.deepEqual(of(result, "2.4.3"), []);
  assert.deepEqual(of(result, "2.4.7", "#g1"), []);
  assert.equal(result.data?.completedCycle, true);
});

test("2.4.7: showModal() がフォーカスを移した要素も、モーダルの中で調べる", async () => {
  const result = await checkKeyboardFocus({ url: fixture("hi-focus-modal-at-load.html") });
  const sequence = sequenceOf(result);
  assert.ok(sequence.includes("#accept") && sequence.includes("#close"), JSON.stringify(sequence));
  assert.equal(of(result, "2.4.7", "#accept")[0]?.severity, "fail");
  assert.deepEqual(of(result, "2.1.2"), []);
  // 裏のページには届いていない。調べていないことを補足し、表示がないとは言わない。
  assert.ok(!sequence.includes("#behind1"));
  assert.deepEqual(of(result, "2.4.7", "#behind1"), []);
  assert.deepEqual(unexaminedIds(result), ["2.1.1", "2.1.2", "2.4.11", "2.4.12", "2.4.13", "2.4.3", "2.4.7", "3.2.1"]);
  assert.deepEqual(result.checked, []);
});

test("読み込んだときにフォーカスがなければ、これまでどおり先頭から一巡する", async () => {
  const result = await checkKeyboardFocus({ url: fixture("hi-focus-no-initial.html") });
  assert.deepEqual(sequenceOf(result), ["#h1", "#q", "#go"]);
  assert.equal(of(result, "2.4.7", "#h1")[0]?.severity, "fail");
  assert.equal(result.data?.completedCycle, true);
  assert.equal(result.data?.initialFocus, undefined);
});

test("スクリプトが Tab で止まらない見出しにフォーカスを移していても、先頭へ戻って一巡し、見出しは調べない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("hi-focus-script-heading.html") });
  const sequence = sequenceOf(result);
  assert.deepEqual([...sequence].sort(), ["#g1", "#g2", "#h1"], JSON.stringify(sequence));
  assert.equal(of(result, "2.4.7", "#h1")[0]?.severity, "fail");
  assert.deepEqual(of(result, "2.4.7", "#title"), []);
  assert.deepEqual(of(result, "2.1.2"), []);
  assert.equal(result.data?.completedCycle, true);
  assert.equal(result.data?.initialFocus, "#title");
});

test("2.4.7: :focus-visible で表示を出すページでは、autofocus の欄を不適合にしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("hi-focus-autofocus-visible.html") });
  assert.ok(sequenceOf(result).includes("#q"));
  assert.ok(sequenceOf(result).includes("#h1"));
  assert.deepEqual(of(result, "2.4.7").filter((f) => f.severity === "fail"), []);
});

test("2.4.7: autofocus のボタンも、showModal() が移した先のボタンも、:focus-visible で表示を出すなら不適合にしない", async () => {
  const button = await checkKeyboardFocus({ url: fixture("hi-focus-autofocus-visible-button.html") });
  assert.deepEqual(sequenceOf(button), ["#later", "#h1", "#start"]);
  assert.deepEqual(of(button, "2.4.7"), []);
  const modal = await checkKeyboardFocus({ url: fixture("hi-focus-modal-visible.html") });
  assert.ok(sequenceOf(modal).includes("#accept"), JSON.stringify(sequenceOf(modal)));
  assert.deepEqual(of(modal, "2.4.7"), []);
  assert.deepEqual(of(modal, "2.1.2"), []);
});

test("2.4.11: 先頭へ戻って一巡したあとも、Shift+Tab で戻る向きの隠れを、autofocus の要素より後ろまで調べる", async () => {
  const result = await checkKeyboardFocus({ url: fixture("hi-focus-fixed-header-autofocus.html") });
  assert.equal(result.data?.completedCycle, true);
  const backward = of(result, "2.4.11").filter((f) => f.details?.direction === "backward");
  // 固定ヘッダーのない場合と同じ要素が隠れる。#pe は、autofocus の #pc より後ろにある。
  assert.deepEqual(backward.map((f) => f.selector), ["#pe", "#pb"]);
  assert.ok(backward.every((f) => f.severity === "fail"));
});

test("2.4.7: 読み込んだ少しあとにタイマーがフォーカスを移しても、その欄より前の要素を調べる", async () => {
  const result = await checkKeyboardFocus({ url: fixture("hi-focus-timer.html") });
  assert.deepEqual(sequenceOf(result), ["#go", "#h1", "#q"]);
  assert.equal(of(result, "2.4.7", "#h1")[0]?.severity, "fail");
  assert.equal(result.data?.initialFocus, "#q");
  assert.equal(result.data?.completedCycle, true);
});

test("maxSteps: 先頭へ戻る前に上限に達したら、一巡したとは言わず、調べていない要素があると補足する", async () => {
  const result = await checkKeyboardFocus({ url: fixture("hi-focus-autofocus-after-header.html"), maxSteps: 2 });
  assert.equal(result.data?.completedCycle, false);
  assert.ok(!sequenceOf(result).includes("#h1"));
  assert.ok(unexaminedIds(result).includes("2.4.7"));
  assert.ok(result.notes?.some((note) => note.includes("maxSteps")), JSON.stringify(result.notes));
  // 走査を始めた #q より前の要素にも届いていないと述べる。
  assert.ok(result.unexamined?.every((gap) => gap.what.includes("#q")), JSON.stringify(result.unexamined));
});

// L2-1
test("2.4.x: Tab での走査が途中で止まったら、届いていない要素に頼る達成基準をすべて、調べていない範囲に挙げる", { timeout: 120_000 }, async () => {
  const focus = await checkKeyboardFocus({ url: fixture("lo2-focus-cutshort.html"), maxSteps: 3 });
  assert.equal(focus.data?.completedCycle, false);
  assert.deepEqual([...new Set((focus.unexamined ?? []).map((gap) => gap.id))].sort(), ["2.1.1", "2.1.2", "2.4.11", "2.4.12", "2.4.13", "2.4.3", "2.4.7", "3.2.1"]);
  assert.deepEqual(focus.checked, []);
});

// L6-8
test("3.2.1: Tab の走査が途中で止まったときと、モーダルの中だけを巡ったときは、3.2.1 も調べていない範囲に挙げる", { timeout: 180_000 }, async () => {
  const cut = await checkKeyboardFocus({ url: `${openServer.origin}/lo2-focus-cutshort.html`, maxSteps: 3 });
  assert.equal(cut.data?.completedCycle, false);
  assert.deepEqual(unexaminedIds(cut), ["2.1.1", "2.1.2", "2.4.11", "2.4.12", "2.4.13", "2.4.3", "2.4.7", "3.2.1"]);
  assert.deepEqual(cut.checked, []);
  const modal = await checkKeyboardFocus({ url: `${openServer.origin}/lo6-focus-modal.html` });
  assert.deepEqual(unexaminedIds(modal), ["2.1.1", "2.1.2", "2.4.11", "2.4.12", "2.4.13", "2.4.3", "2.4.7", "3.2.1"]);
  assert.deepEqual(modal.checked, []);
});

for (const name of ["rv-focus-offset.html", "rv-focus-offset-motion.html"]) {
  test(`2.4.7: 要素から離れた場所に出るフォーカス表示は、不適合ではなく要確認にする (${name})`, async () => {
    const result = await checkKeyboardFocus({ url: fixture(name) });
    for (const selector of ["#offset", "#within"]) {
      const found = of(result, "2.4.7", selector);
      assert.deepEqual(severitiesIn(found), ["review"], `${selector} の 2.4.7`);
      assert.equal(found[0]?.details?.doubt, "changed-elsewhere", selector);
    }
    // どこも変わらない要素は、これまでどおり不適合にする。
    assert.deepEqual(severitiesIn(of(result, "2.4.7", "#nothing")), ["fail"]);
  });
}

test("2.4.7: 離れた場所で 2 つの色が点滅し続けていても、フォーカス表示のない要素は不適合、離れた表示のある要素は要確認にする", async () => {
  // 点滅の状態と撮る時刻の組み合わせで結果が変わらないことを、何度か続けて確かめる。
  for (let i = 0; i < 5; i++) {
    const result = await checkKeyboardFocus({ url: fixture("focus-blinking.html") });
    assert.deepEqual(severitiesIn(of(result, "2.4.7", "#nothing")), ["fail"], `${i + 1} 回目`);
    assert.deepEqual(severitiesIn(of(result, "2.4.7", "#offset")), ["review"], `${i + 1} 回目`);
  }
});

test("2.4.12: 何も描かない要素が重なっているだけなら要確認、半透明で暗くする要素が重なれば不適合にする", async () => {
  const result = await checkKeyboardFocus({ url: fixture("rv-focus-cover.html") });
  const clear = of(result, "2.4.12", "#clear");
  assert.deepEqual(severitiesIn(clear), ["review"]);
  assert.equal(clear[0]?.details?.doubt, "cover-paints-nothing");
  // Understanding 2.4.12 は、半透明の重なりでも隠れているとする。
  assert.deepEqual(severitiesIn(of(result, "2.4.12", "#dimmed")), ["fail"]);
});

describe("実験的な機能を有効にしたとき: states", () => {
  before(() => setWebSettings({ ...original, experimental: ["states"] }));
  after(() => setWebSettings(original));

test("フォーカス: 外へ出たフォーカスを中へ戻すダイアログがあれば、裏にある部品まで調べたことにしない", async () => {
  for (const name of ["a9-focus-pulled-back.html", "a9-focus-pulled-back-later.html"]) {
    const result = await checkKeyboardFocus({ url: fixture(name) });
    // 裏のリンクはフォーカスが見えない。調べていないので、2.4.7 を確かめたとは言わない。
    assert.ok(!result.checked.includes("2.4.7"), name);
    assert.ok(result.unexamined?.some((each) => each.id === "2.4.7"), name);
    assert.ok(result.notes?.some((note) => note.includes("モーダルダイアログ")), `${name}: ${result.notes?.join("\n")}`);
  }
});

test("2.4.12: 行の高さが小さく、隣の行の文字の範囲と少し重なるだけのリンクを、隠れているとは数えない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a9-focus-tight-lines.html") });
  assert.deepEqual(linesOf(result, "2.4.11", "2.4.12"), []);
  assert.ok(result.checked.includes("2.4.12"));
});

test("2.4.13: 文字だけが部品に見えるリンクは、段で分かれていても、分かれていなくても、同じ結果にする", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a9-focus-split-text.html") });
  assert.ok(!linesOf(result, "2.4.13").some((each) => each.includes("fail")), linesOf(result, "2.4.13").join(", "));
  const severity = (selector: string) => result.findings.find((f) => f.sc.id === "2.4.13" && f.selector === selector)?.severity;
  assert.equal(severity("#split"), severity("#whole"));
});

test("2.4.13: 段で分かれたリンクの細すぎる表示を、分かれる前の箱なら足りるという理由で、指摘なしにしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a9-focus-split-thin.html") });
  const found = result.findings.filter((f) => f.sc.id === "2.4.13").map((f) => [f.selector, f.severity, f.details?.["doubt"]]);
  assert.deepEqual(found, [["#split", "review", "extent"]]);
});

test("フォーカス: フォーカスを中へ渡す tablist と、編集できる領域の中のリンクがあっても、巡り終えた走査の結果を捨てない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a9-focus-banner-handed-on.html") });
  for (const id of ["2.1.2", "2.4.3", "2.4.7", "2.4.11"]) assert.ok(result.checked.includes(id), `${id}: ${JSON.stringify(result.unexamined)}`);
});
});
