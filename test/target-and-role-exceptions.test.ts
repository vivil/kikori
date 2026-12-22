import assert from "node:assert/strict";
import { test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import type { CheckResult, Severity } from "../packages/core/src/types.js";

// 達成基準の例外にあたるかもしれないものは、不適合ではなく要確認にする。
const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const of = (result: CheckResult, sc: string, selector: string): { severity: Severity; doubt: unknown; details: Record<string, unknown> | undefined }[] =>
  result.findings.filter((f) => f.sc.id === sc && f.selector === selector).map((f) => ({ severity: f.severity, doubt: f.details?.doubt, details: f.details }));

test("2.5.8: 作成者が大きさを変えていない標準のチェックボックスは、不適合ではなく要確認にする", async () => {
  const result = await checkPresentation({ url: fixture("target-exceptions.html") });
  for (const selector of ["#plain-a", "#plain-b"]) {
    assert.deepEqual(of(result, "2.5.8", selector).map(({ severity, doubt }) => [severity, doubt]), [["review", "user-agent-control"]], `${selector} の 2.5.8`);
    // 2.5.5 にも同じ例外がある。
    assert.deepEqual(of(result, "2.5.5", selector).map(({ severity, doubt }) => [severity, doubt]), [["review", "user-agent-control"]], `${selector} の 2.5.5`);
  }
});

test("2.5.8: 作成者が小さくしたチェックボックスは、これまでどおり不適合にする", async () => {
  const result = await checkPresentation({ url: fixture("target-exceptions.html") });
  for (const selector of ["#shrunk-a", "#shrunk-b"]) {
    assert.deepEqual(of(result, "2.5.8", selector).map(({ severity }) => severity), ["fail"], `${selector} の 2.5.8`);
    assert.deepEqual(of(result, "2.5.5", selector).map(({ severity }) => severity), ["fail"], `${selector} の 2.5.5`);
  }
});

test("2.5.8: 同じ名前で大きさを満たす部品がほかにあるボタンは、その部品を示して要確認にする", async () => {
  const result = await checkPresentation({ url: fixture("target-exceptions.html") });
  const help = of(result, "2.5.8", "#help-icon");
  assert.deepEqual(help.map(({ severity, doubt }) => [severity, doubt]), [["review", "equivalent"]]);
  assert.equal(help[0]?.details?.equivalent, "#help-link");
  assert.equal(of(result, "2.5.8", "#print-icon")[0]?.details?.equivalent, "#print-link");
  // リンクは、同じ行き先のリンクを同じ機能の候補にする。名前が違っていてもよい。
  const top = of(result, "2.5.8", "#top-small");
  assert.deepEqual(top.map(({ severity, doubt }) => [severity, doubt]), [["review", "equivalent"]]);
  assert.equal(top[0]?.details?.equivalent, "#top-link");
});

test("2.5.8: 同じ機能の部品がないものは、これまでどおり不適合にする", async () => {
  const result = await checkPresentation({ url: fixture("target-exceptions.html") });
  for (const selector of ["#alone-a", "#alone-b", "#other-small"]) {
    assert.deepEqual(of(result, "2.5.8", selector).map(({ severity }) => severity), ["fail"], `${selector} の 2.5.8`);
  }
  // 44px の基準では、大きさを満たす同じ名前の部品が必要になる。ここにはないので不適合のまま。
  assert.deepEqual(of(result, "2.5.5", "#alone-a").map(({ severity }) => severity), ["fail"]);
});

test("2.5.8: Trusted Types を強制するページでも、大きさを変えたかどうかを比べられる", async () => {
  const result = await checkPresentation({ url: fixture("target-trusted-types.html") });
  // 比べられなければ、どちらも要確認になる。小さくしたほうが不適合のままなら、比べられている。
  assert.deepEqual(of(result, "2.5.8", "#plain-a").map(({ severity, doubt }) => [severity, doubt]), [["review", "user-agent-control"]]);
  assert.deepEqual(of(result, "2.5.8", "#shrunk-a").map(({ severity }) => severity), ["fail"]);
});

test("2.1.1: aria-activedescendant で示される項目は、フォーカスできなくても指摘しない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("role-focus-exceptions.html") });
  // 入れ物の中の項目、いま示されていない項目、aria-owns で結び付けた項目。
  for (const selector of ["#item-mail", "#item-phone", "#tool-bold", "#tool-italic"]) {
    assert.deepEqual(of(result, "2.1.1", selector), [], `${selector} の 2.1.1`);
  }
});

test("2.1.1: フォーカスできる祖先の中にある role は、不適合ではなく要確認にする", async () => {
  const result = await checkKeyboardFocus({ url: fixture("role-focus-exceptions.html") });
  const inner = of(result, "2.1.1", "#inner-button");
  assert.deepEqual(inner.map(({ severity, doubt }) => [severity, doubt]), [["review", "focusable-ancestor"]]);
  assert.equal(inner[0]?.details?.ancestor, "#card");
});

test("2.1.1: 単独で置かれた、フォーカスできない role は、これまでどおり不適合にする", async () => {
  const result = await checkKeyboardFocus({ url: fixture("role-focus-exceptions.html") });
  assert.deepEqual(of(result, "2.1.1", "#lone-button").map(({ severity }) => severity), ["fail"]);
});

test("2.1.1: tabindex が負の祖先は、フォーカスできる祖先として数えない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("role-focus-exceptions.html") });
  // ダイアログの入れ物のように、スクリプトがフォーカスを置くだけの祖先。中の部品は、これまでどおり不適合。
  assert.deepEqual(of(result, "2.1.1", "#in-panel").map(({ severity }) => severity), ["fail"]);
});

test("2.1.1: 負の tabindex が付いた role は、Tab で届かないので要確認にする", async () => {
  const result = await checkKeyboardFocus({ url: fixture("role-focus-exceptions.html") });
  assert.deepEqual(of(result, "2.1.1", "#minus-one").map(({ severity, doubt }) => [severity, doubt]), [["review", "negative-tabindex"]]);
});

test("2.1.1: 矢印キーで移る部品の集まりでは、負の tabindex の項目を指摘しない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("role-focus-exceptions.html") });
  assert.deepEqual(of(result, "2.1.1", "#rove-a"), []);
  assert.deepEqual(of(result, "2.1.1", "#rove-b"), []);
  // tabindex のない項目は、スクリプトからもフォーカスできないので、不適合のまま。
  assert.deepEqual(of(result, "2.1.1", "#rove-c").map(({ severity }) => severity), ["fail"]);
});

const pairs = (result: CheckResult, sc: string, selector: string): [Severity, unknown][] => of(result, sc, selector).map(({ severity, doubt }) => [severity, doubt]);
const uaReview: [Severity, unknown][] = [["review", "user-agent-control"]];

test("2.5.8: box-sizing のリセットだけでは、標準の部品を不適合にしない", async () => {
  const result = await checkPresentation({ url: fixture("target-reset-border-box.html") });
  for (const selector of ["#plain-a", "#text-a"]) {
    assert.deepEqual(pairs(result, "2.5.8", selector), uaReview, `${selector} の 2.5.8`);
    assert.deepEqual(pairs(result, "2.5.5", selector), uaReview, `${selector} の 2.5.5`);
  }
  assert.deepEqual(pairs(result, "2.5.8", "#shrunk-a"), [["fail", undefined]]);
});

test("2.5.8: Tailwind 風と normalize 風のリセットでは、大きさの変わらないチェックボックスを不適合にしない", async () => {
  for (const name of ["target-reset-tailwind.html", "target-reset-normalize.html"]) {
    const result = await checkPresentation({ url: fixture(name) });
    assert.deepEqual(pairs(result, "2.5.8", "#plain-a"), uaReview, `${name} の #plain-a`);
    assert.deepEqual(pairs(result, "2.5.5", "#plain-a"), uaReview, `${name} の #plain-a の 2.5.5`);
    assert.deepEqual(pairs(result, "2.5.8", "#shrunk-a"), [["fail", undefined]], `${name} の #shrunk-a`);
    // 入力欄は、リセットの font-size: 100% で高さが 24px 以上になる。24px の基準には届き、44px の基準では
    // 描かれた高さが標準と違うので、作成者が大きさを変えたものとして不適合のまま。
    assert.deepEqual(pairs(result, "2.5.8", "#text-a"), [], `${name} の #text-a`);
    assert.deepEqual(pairs(result, "2.5.5", "#text-a"), [["fail", undefined]], `${name} の #text-a の 2.5.5`);
  }
});

test("2.5.8: 基準に届かない寸法だけを標準と比べる", async () => {
  const result = await checkPresentation({ url: fixture("target-dimensions.html") });
  // 幅だけを広げた入力欄は、高さが標準のままなので要確認。
  assert.deepEqual(pairs(result, "2.5.8", "#wide-a"), uaReview);
  assert.deepEqual(pairs(result, "2.5.5", "#wide-a"), uaReview);
  // 高さも変えた入力欄は不適合。
  assert.deepEqual(pairs(result, "2.5.8", "#short-a"), [["fail", undefined]]);
  assert.deepEqual(pairs(result, "2.5.5", "#short-a"), [["fail", undefined]]);
});

test("2.5.8: 縦書きのページでも、標準の入力欄と選択欄を不適合にしない", async () => {
  const result = await checkPresentation({ url: fixture("target-vertical.html") });
  for (const selector of ["#v-text-a", "#v-select-a"]) {
    assert.deepEqual(pairs(result, "2.5.8", selector), uaReview, `${selector} の 2.5.8`);
  }
});

test("2.5.8: ページの div の規則は、比べるための入れ物に届かない", async () => {
  for (const name of ["target-zoom-div.html", "target-hidden-div.html"]) {
    const result = await checkPresentation({ url: fixture(name) });
    assert.deepEqual(pairs(result, "2.5.8", "#plain-a"), uaReview, `${name} の #plain-a`);
    assert.deepEqual(pairs(result, "2.5.8", "#shrunk-a"), [["fail", undefined]], `${name} の #shrunk-a`);
  }
});

test("2.5.8: 間隔の例外を満たす部品と文章の中のリンクも、同じ機能の候補にする", async () => {
  const result = await checkPresentation({ url: fixture("target-equivalent.html") });
  const del = of(result, "2.5.8", "#delete-icon");
  assert.deepEqual(del.map(({ severity, doubt }) => [severity, doubt]), [["review", "equivalent"]]);
  assert.equal(del[0]?.details?.equivalent, "#delete-alone");
  // 2.5.5 には間隔の例外がない。44px に届かない部品は、候補にならない。
  assert.deepEqual(pairs(result, "2.5.5", "#delete-icon"), [["fail", undefined]]);
  // 文章の中のリンクは、2.5.5 でも 2.5.8 でも候補になる。リンクは行き先、ボタンは名前で探す。
  for (const sc of ["2.5.8", "2.5.5"]) {
    const terms = of(result, sc, "#terms-icon");
    assert.deepEqual(terms.map(({ severity, doubt }) => [severity, doubt]), [["review", "equivalent"]], `${sc} の #terms-icon`);
    assert.equal(terms[0]?.details?.equivalent, "#terms-inline");
    assert.equal(of(result, sc, "#save-icon")[0]?.details?.equivalent, "#save-inline", `${sc} の #save-icon`);
  }
});

test("2.5.5 と 2.5.8: 要確認が上限を超えても、不適合を報告から落とさない", async () => {
  const result = await checkPresentation({ url: fixture("target-limit.html") });
  for (const sc of ["2.5.8", "2.5.5"]) {
    assert.deepEqual(pairs(result, sc, "#made-button"), [["fail", undefined]], `${sc} の #made-button`);
    assert.ok(result.findings.filter((f) => f.sc.id === sc && f.severity === "review").length <= 15, `${sc} の要確認の件数`);
  }
  assert.ok(result.notes?.some((note) => note.includes("要確認は 20 件")), "要確認を切ったことの注記");
});

test("2.1.1: slot で差し込まれた部品は、Shadow DOM の中の、Tab で届く入れ物を祖先として数える", async () => {
  const result = await checkKeyboardFocus({ url: fixture("role-focus-more.html") });
  const slotted = of(result, "2.1.1", "#slotted");
  assert.deepEqual(slotted.map(({ severity, doubt }) => [severity, doubt]), [["review", "focusable-ancestor"]]);
  // 祖先として数えたのは、Shadow DOM の中の、Tab で届く入れ物 (#shadow-card) で、ほかの要素ではない。
  assert.match(String(slotted[0]?.details?.ancestor), /#shadow-card$/);
});

test("2.1.1: tabindex は、HTML の整数の読み取りのとおりに扱う", async () => {
  const result = await checkKeyboardFocus({ url: fixture("role-focus-more.html") });
  // 数字で始まらない値は、属性がないのと同じで、フォーカスできない。
  assert.deepEqual(pairs(result, "2.1.1", "#ti-empty"), [["fail", undefined]]);
  assert.deepEqual(pairs(result, "2.1.1", "#ti-abc"), [["fail", undefined]]);
  // "0abc" は 0 として読まれ、Tab で届く。
  assert.deepEqual(pairs(result, "2.1.1", "#ti-0abc"), []);
  // "-1x" は -1 として読まれ、スクリプトからだけフォーカスできる。
  assert.deepEqual(pairs(result, "2.1.1", "#ti-minus-x"), [["review", "negative-tabindex"]]);
  // contenteditable="false" はフォーカスできない。
  assert.deepEqual(pairs(result, "2.1.1", "#ce-false"), [["fail", undefined]]);
});

test("2.1.1: aria-activedescendant の入れ物は、Tab で届き、表示されているものだけを数える", async () => {
  const result = await checkKeyboardFocus({ url: fixture("role-focus-more.html") });
  // フォーカスはできても Tab で届かない入れ物の中の項目は、要確認。
  const ship = of(result, "2.1.1", "#ship-fast");
  assert.deepEqual(ship.map(({ severity, doubt }) => [severity, doubt]), [["review", "owner-not-tabbable"]]);
  assert.equal(ship[0]?.details?.ancestor, "#owner-minus");
  // 表示されていない入れ物は数えない。
  assert.deepEqual(pairs(result, "2.1.1", "#shown-item"), [["fail", undefined]]);
});

test("2.1.1: aria-controls の先では、composite の role の中の項目だけを指摘から外す", async () => {
  const result = await checkKeyboardFocus({ url: fixture("role-focus-more.html") });
  assert.deepEqual(pairs(result, "2.1.1", "#plain-control"), [["fail", undefined]]);
  assert.deepEqual(pairs(result, "2.1.1", "#linked-tool"), []);
});

test("2.1.1: Tab で届く項目がなくてもよいのは、メニューだけ", async () => {
  const result = await checkKeyboardFocus({ url: fixture("role-focus-more.html") });
  // メニューバーには、Tab で届く項目が 1 つ要る。
  assert.deepEqual(pairs(result, "2.1.1", "#bar-a"), [["review", "negative-tabindex"]]);
  assert.deepEqual(pairs(result, "2.1.1", "#menu-a"), []);
});

test("2.1.1: body と html は、フォーカスできる祖先として数えない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("role-focus-body-tabindex.html") });
  assert.deepEqual(pairs(result, "2.1.1", "#lone"), [["fail", undefined]]);
});

test("2.1.1: 要確認が上限を超えても、不適合を報告から落とさない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("role-focus-limit.html") });
  assert.deepEqual(pairs(result, "2.1.1", "#lone"), [["fail", undefined]]);
  assert.ok(result.findings.filter((f) => f.sc.id === "2.1.1" && f.severity === "review").length <= 20);
  assert.ok(result.notes?.some((note) => note.startsWith("2.1.1") && note.includes("要確認は 22 件")), "要確認を切ったことの注記");
});

test("2.5.8: 祖先の拡大で標準の大きさに近づいても、小さくした部品は不適合のまま", async () => {
  const zoom = await checkPresentation({ url: fixture("target-ancestor-zoom.html") });
  // ページ全体の拡大は、標準の部品の大きさを作成者が変えたことにはならない。
  assert.deepEqual(pairs(zoom, "2.5.8", "#plain-a"), uaReview);
  assert.deepEqual(pairs(zoom, "2.5.8", "#shrunk-a"), [["fail", undefined]]);
  const transform = await checkPresentation({ url: fixture("target-ancestor-transform.html") });
  assert.deepEqual(pairs(transform, "2.5.8", "#grown-a"), [["fail", undefined]]);
  // 祖先の縮小で標準より小さく描かれた部品と、自身を縮小した部品は、作成者が大きさを変えたもの。
  assert.deepEqual(pairs(transform, "2.5.8", "#scaled-a"), [["fail", undefined]]);
  assert.deepEqual(pairs(transform, "2.5.8", "#own-a"), [["fail", undefined]]);
  assert.deepEqual(pairs(transform, "2.5.8", "#plain-a"), uaReview);
});
