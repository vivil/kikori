import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { checkReflow } from "../packages/core/src/web/checks/reflow.js";
import { checkTextSpacing } from "../packages/core/src/web/checks/textSpacing.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { fails, fixture, fixtures, linesOf, of, result, severities, shown, sizesOf } from "./helpers/support.js";

// 閃光とメディアの検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();

test("1.4.4: 固定配置の文字は、包含ブロックでない overflow: hidden の祖先に切られたとみなさない", async () => {
  const result = await checkReflow({ url: fixture("a5e-fixed-zoom.html") });
  assert.deepEqual(severities(result, "1.4.4", "#toast"), []);
  assert.deepEqual(severities(result, "1.4.4", "#cut"), ["review"]);
});

// --- H-15: サイズを変えたあと、配置が落ち着くのを待つ ---

test("1.4.10: 幅の遷移が終わるのを待ってから測る", async () => {
  const result = await checkReflow({ url: fixture("a5e-reflow-transition.html") });
  assert.deepEqual(fails(result, "1.4.10"), []);
});

test("1.4.10: 遅れて配置し直すスクリプトを待ってから測る", async () => {
  const result = await checkReflow({ url: fixture("a5e-reflow-debounce.html") });
  assert.deepEqual(fails(result, "1.4.10"), []);
});

test("M-12: html が overflow を隠し body がスクロールするページを、ページのスクロールとして扱う", async () => {
  const body = await checkReflow({ url: fixture("a6-body-scroll.html") });
  assert.ok(of(body, "1.4.10", "#wide").some((f) => f.severity === "fail"), JSON.stringify(of(body, "1.4.10")));

  // 画面全体を覆う殻をページのスクロール元とみなすのは形からの推定なので、殻の中のはみ出しは要確認にとどめる (R4-01)。
  const shell = await checkReflow({ url: fixture("a6-shell-scroll.html") });
  const wide = of(shell, "1.4.10", "#wide");
  assert.ok(wide.length > 0 && wide.every((f) => f.severity === "review"), JSON.stringify(of(shell, "1.4.10")));
});

test("M-13: 中身のない箱のはみ出しは要確認にし、端を越える文字は不適合にする", async () => {
  const decor = await checkReflow({ url: fixture("a6-decor-overflow.html") });
  const boxes = of(decor, "1.4.10", "#decor");
  assert.ok(boxes.length > 0, JSON.stringify(of(decor, "1.4.10")));
  assert.ok(boxes.every((f) => f.severity === "review"));

  const text = await checkReflow({ url: fixture("reflow-bad.html") });
  assert.ok(of(text, "1.4.10", "#wide").some((f) => f.severity === "fail"));
});

test("M-14: display: contents の中の文字を、拡大しても大きくならない文字として測る", async () => {
  const result = await checkReflow({ url: fixture("a6-contents-text.html") });
  const growth = result.findings.find((f) => f.sc.id === "1.4.4" && f.details?.smallestGrowth !== undefined);
  assert.ok(growth, JSON.stringify(result.findings.filter((f) => f.sc.id === "1.4.4")));
  assert.equal(growth?.severity, "fail");
});

test("M-03: 開いた shadow root の中で端を越える文字を、1.4.10 の不適合として特定する", async () => {
  const result = await checkReflow({ url: fixture("a6-shadow-overflow.html") });
  const fails = result.findings.filter((f) => f.sc.id === "1.4.10" && f.severity === "fail");
  assert.ok(fails.some((f) => f.selector.includes(">>") && f.selector.includes("#line")), JSON.stringify(fails.map((f) => f.selector)));
  assert.ok(!fails.some((f) => f.selector === "html"));
});

test("M-36: 文字の上限ちょうどでは打ち切ったとせず、上限を超えたら 1.4.4、1.4.10、1.4.12 を checked にしない", async () => {
  // 見出しと n 個の語で、文字を持つ要素は n + 1 件。reflow の上限は 3000 件、text spacing の上限は 1500 件。
  const exact = await checkReflow({ url: `${fixture("a6-text-count.html")}?n=2999` });
  assert.ok(!exact.notes?.some((note) => note.includes("3000")), JSON.stringify(exact.notes));
  assert.ok(exact.checked.includes("1.4.4") && exact.checked.includes("1.4.10"), JSON.stringify(exact.checked));

  const over = await checkReflow({ url: `${fixture("a6-text-count.html")}?n=3000` });
  assert.ok(over.notes?.some((note) => note.includes("3000") && note.includes("1.4.4")), JSON.stringify(over.notes));
  assert.ok(!over.checked.includes("1.4.4") && !over.checked.includes("1.4.10"), JSON.stringify(over.checked));

  const spacingExact = await checkTextSpacing({ url: `${fixture("a6-text-count.html")}?n=1499` });
  assert.ok(spacingExact.checked.includes("1.4.12"), JSON.stringify(spacingExact.checked));
  assert.ok(!spacingExact.notes?.some((note) => note.includes("1500")), JSON.stringify(spacingExact.notes));
  const spacingOver = await checkTextSpacing({ url: `${fixture("a6-text-count.html")}?n=1500` });
  assert.ok(!spacingOver.checked.includes("1.4.12"), JSON.stringify(spacingOver.checked));
  assert.ok(spacingOver.notes?.some((note) => note.includes("1500")), JSON.stringify(spacingOver.notes));
});

test("M-37: 開く部品の後ろにあるとみなして除いた文字を、押して確かめていない要確認として伝える", async () => {
  const narrow = await checkReflow({ url: fixture("reflow-hidden-narrow.html") });
  const behind = narrow.findings.filter((f) => f.sc.id === "1.4.10" && f.details?.behindToggles !== undefined);
  assert.equal(behind.length, 1, JSON.stringify(narrow.findings));
  assert.equal(behind[0]?.severity, "review");
  assert.match(behind[0]?.message ?? "", /メニュー/);

  const zoomed = await checkReflow({ url: fixture("zoom-hidden.html") });
  const hidden = zoomed.findings.filter((f) => f.sc.id === "1.4.4" && f.details?.behindToggles !== undefined);
  assert.equal(hidden.length, 1, JSON.stringify(zoomed.findings));
  assert.equal(hidden[0]?.details?.zoom, "200%");
});

test("R4-01: 上端の横に流れるカルーセルを、ページのスクロール元とみなして 1.4.10 の不適合にしない", async () => {
  const result = await checkReflow({ url: fixture("a7-carousel.html") });
  assert.ok(!of(result, "1.4.10").some((f) => f.severity === "fail"), shown(result, "1.4.10"));
  // カルーセルは、横にスクロールする領域として要確認になる。
  assert.ok(of(result, "1.4.10", "#hero").some((f) => f.severity === "review"), shown(result, "1.4.10"));
});

test("R4-01: html と body が隠し、画面全体を覆ってスクロールする殻のはみ出しは、要確認にとどめる", async () => {
  const result = await checkReflow({ url: fixture("a6-shell-scroll.html") });
  const wide = of(result, "1.4.10", "#wide");
  assert.ok(wide.length > 0, shown(result, "1.4.10"));
  assert.ok(wide.every((f) => f.severity === "review"), shown(result, "1.4.10"));
  assert.ok(wide.some((f) => f.details?.doubt === "shell"), shown(result, "1.4.10"));
  // R4-12: ページ全体の要確認は、スクロールする殻の大きさを示す。
  const page = of(result, "1.4.10", "html")[0];
  assert.equal(page?.details?.pageScroller, "shell", shown(result, "1.4.10"));
  assert.equal(typeof page?.details?.scrollerScroll, "number");
});

test("R4-13: 固定した箱の中の殻は、固定した箱の中身としてではなく、殻のはみ出しとして示す", async () => {
  const result = await checkReflow({ url: fixture("a7-shell-in-fixed.html") });
  const wide = of(result, "1.4.10", "#wide");
  assert.ok(wide.length > 0 && wide.every((f) => f.severity === "review"), shown(result, "1.4.10"));
  assert.ok(wide.some((f) => f.details?.doubt === "shell"), shown(result, "1.4.10"));
});

test("R4-03: 文字が端を越える箱は、中の飾りの線も一緒にはみ出していても、不適合にする", async () => {
  const result = await checkReflow({ url: fixture("a7-text-with-rule.html") });
  assert.ok(of(result, "1.4.10", "#wide").some((f) => f.severity === "fail"), shown(result, "1.4.10"));
  // 中身のない箱だけのはみ出しは、これまでどおり要確認にする。
  const decor = await checkReflow({ url: fixture("a6-decor-overflow.html") });
  assert.ok(!of(decor, "1.4.10").some((f) => f.severity === "fail"), shown(decor, "1.4.10"));
});

test("R4-06: body のない文書でも、reflow と presentation が最後まで調べる", async () => {
  const reflow = await checkReflow({ url: fixture("a6-no-body.html") });
  assert.deepEqual(reflow.checked, ["1.4.4", "1.4.10"]);
  const presentation = await checkPresentation({ url: fixture("a6-no-body.html") });
  assert.ok(presentation.checked.includes("2.5.8"), JSON.stringify(presentation.checked));
  const result = await auditPage({ url: fixture("a6-no-body.html") });
  assert.deepEqual(
    (result.incomplete ?? []).filter((item) => item.reason === "failed"),
    [],
    JSON.stringify(result.incomplete),
  );
});

test("R4-02: 文字の上限で打ち切ったとき、1.4.4 と 1.4.12 を axe だけで補足なしの no_issue_found にしない", async () => {
  const url = `${fixture("a7-text-count-inline.html")}?n=3000`;
  const reflow = await checkReflow({ url });
  assert.deepEqual((reflow.unexamined ?? []).map((gap) => gap.id).sort(), ["1.4.10", "1.4.4"]);
  const spacing = await checkTextSpacing({ url });
  assert.deepEqual((spacing.unexamined ?? []).map((gap) => gap.id), ["1.4.12"]);

  const result = await auditPage({ url, motion: false });
  for (const id of ["1.4.4", "1.4.10", "1.4.12"]) {
    const row = result.criteria.find((c) => c.id === id);
    assert.ok(row && (row.status !== "no_issue_found" || (row.note ?? "") !== ""), JSON.stringify(row));
  }
});

// --- フィクスチャ ---

// 22 L3
test("L3: role=grid の表も、行 (row) の中のはみ出しを、表と同じく要確認にする", async () => {
  const result = await checkReflow({ url: fixture("au-reflow-role-table.html") });
  const sheet = result.findings.filter((f) => f.sc.id === "1.4.10" && f.selector.startsWith("#sheet"));
  assert.deepEqual(sheet.map((f) => [f.severity, f.details?.side]), [["review", "right"]]);
});

test("L-cut-moves: 止めた移動の行き先を 3 件で切るときは、残りの数と総数を書く", async () => {
  const result = await checkReflow({ url: fixture("a8-l1-moves-many.html") });
  const note = result.notes?.find((each) => each.includes("別の文書へ移ろうとしました")) ?? "";
  assert.match(note, /a8-l1-move-target-3\.html ほか \d+ 件、全 \d+ 件\)/, JSON.stringify(result.notes));
});

test("L-net-reflow-names: 1.4.10 の指摘に入るボタンの名前を、60 字で切る", async () => {
  const result = await checkReflow({ url: fixture("a8-l1-reflow-long-button.html") });
  const lost = result.findings.find((f) => f.sc.id === "1.4.10" && Array.isArray(f.details?.controls));
  const controls = lost?.details?.controls as string[];
  assert.equal(controls.length, 1, JSON.stringify(result.findings));
  assert.ok(controls[0]!.length <= 61 && controls[0]!.endsWith("…"), controls[0]);
});

test("1.4.10: content-visibility: auto の要素そのものからはみ出した文字も、切り取られているおそれとして要確認にする", async () => {
  const result = await checkReflow({ url: fixture("a9-reflow-own-skipped.html") });
  const cut = result.findings.find((f) => f.sc.id === "1.4.10" && f.selector === "#address");
  assert.equal(cut?.severity, "review", JSON.stringify(result.findings));
  assert.equal(cut?.details?.paintClipped, true);
});

test("1.4.10: 書字の向きは、本文ではなく、実際にスクロールする入れ物で決める", async () => {
  const result = await checkReflow({ url: fixture("a9-reflow-ltr-shell.html") });
  const found = result.findings.filter((f) => f.sc.id === "1.4.10");
  assert.ok(found.some((f) => f.selector === "#address"), JSON.stringify(found));
  assert.ok(!found.some((f) => f.message.includes("見えている要素に、端からはみ出したものはない")), JSON.stringify(found));
});

// --- 1.4.10: 切り取って隠した文字 ---

test("1.4.10: clip や clip-path で隠した文字は、はみ出した要素として示さない", async () => {
  const result = await checkReflow({ url: fixture("a2-reflow-clipped-text.html") });
  const reflow = result.findings.filter((f) => f.sc.id === "1.4.10");
  assert.ok(!reflow.some((f) => f.severity === "fail"), JSON.stringify(reflow.map((f) => [f.severity, f.selector, f.details])));
  assert.deepEqual(severities(result, "1.4.10", "#vh"), []);
  assert.deepEqual(severities(result, "1.4.10", "#vh-path"), []);
  // ページは広がるが、見える要素ははみ出していないので、ページ全体を要確認にする。
  assert.deepEqual(severities(result, "1.4.10", "html"), ["review"]);
});

// --- 1.4.10: contain: paint の祖先 ---

test("1.4.10: contain: paint、strict、content の箱の中のはみ出しは、ページを広げないので不適合にせず、切り取られた部分を要確認にする", async () => {
  const result = await checkReflow({ url: fixture("md2-reflow-contain.html") });
  for (const selector of ["#in-paint", "#in-strict", "#in-content"]) {
    assert.deepEqual(
      result.findings.filter((f) => f.sc.id === "1.4.10" && f.selector === selector).map((f) => [f.severity, f.details?.paintClipped]),
      [["review", true]],
      selector,
    );
  }
  for (const selector of ["#paint", "#strict", "#content"]) assert.deepEqual(severities(result, "1.4.10", selector), [], selector);
  // 箱の外の、本当にはみ出した段落は、これまでどおり不適合。
  assert.deepEqual(severities(result, "1.4.10", "#real"), ["fail"]);
});

test("1.4.10: contain: paint の箱の中だけがはみ出すページは、切り取られた部分だけを要確認にする", async () => {
  const result = await checkReflow({ url: fixture("md2-reflow-contain-only.html") });
  assert.deepEqual(
    result.findings.filter((f) => f.sc.id === "1.4.10").map((f) => [f.severity, f.selector, f.details?.paintClipped]),
    [["review", "#in-paint", true]],
  );
});

// --- 1.4.10、1.4.4: 文字を持つ要素の上限 ---

test("1.4.10: 文字を持つ要素が上限を超えたら、先頭だけを調べたと注記する", async () => {
  const result = await checkReflow({ url: fixture("md2-reflow-many.html") });
  const notes = result.notes ?? [];
  // 「3000」を含むだけでは、ほかの数にも当たるので、補足の文言ごと確かめる。
  assert.ok(notes.some((note) => /先頭の 3000 件だけを検査しました/.test(note)), JSON.stringify(notes));
});

test("1.4.10: 文字を持つ要素が上限に届かなければ、上限の注記はない", async () => {
  const result = await checkReflow({ url: fixture("md2-reflow-contain.html") });
  const notes = result.notes ?? [];
  assert.ok(!notes.some((note) => /先頭の 3000 件だけを検査しました/.test(note)), JSON.stringify(notes));
});

describe("実験的な機能を有効にしたとき: states, extra-reviews, ja-reading, time-limits", () => {
  before(() => setWebSettings({ ...original, experimental: ["states", "extra-reviews", "ja-reading", "time-limits"] }));
  after(() => setWebSettings(original));

test("L-RTL: 右から左に書くページで右へはみ出した部分は、スクロールさせるとは言わず、見えない部分として要確認にする", async () => {
  const right = await checkReflow({ url: fixture("a8-l2-rtl-right.html") });
  const off = right.findings.filter((f) => f.sc.id === "1.4.10");
  assert.deepEqual(off.map((f) => [f.selector, f.severity]), [["#off", "review"]]);
  assert.match(off[0]!.message, /画面の外に出た部分が見えません/);
  const left = await checkReflow({ url: fixture("a8-l2-rtl-left.html") });
  assert.ok(left.findings.some((f) => f.sc.id === "1.4.10" && f.selector.includes("#wide")), JSON.stringify(left.findings.map((f) => [f.selector, f.details])));
  const ltr = await checkReflow({ url: fixture("a8-l2-ltr-right.html") });
  assert.ok(ltr.findings.some((f) => f.sc.id === "1.4.10" && f.selector.includes("#wide")), JSON.stringify(ltr.findings.map((f) => [f.selector, f.details])));
});
});

describe("実験的な機能を有効にしたとき: states", () => {
  before(() => setWebSettings({ ...original, experimental: ["states"] }));
  after(() => setWebSettings(original));

test("1.4.10: 右から左に書くページで、狭い幅でだけ右端の外へ切れる文章を、要確認にする", async () => {
  const result = await checkReflow({ url: fixture("a8-l2-rtl-right.html") });
  const found = result.findings.filter((f) => f.sc.id === "1.4.10");
  assert.deepEqual(found.map((f) => [f.selector, f.severity, f.details?.["side"]]), [["#off", "review", "right"]]);
  // 右端の外へは、スクロールで届かない。スクロールが起きているとは書かない。
  assert.match(found[0]!.message, /画面の外に出た部分が見えません/);
  assert.doesNotMatch(found[0]!.message, /スクロールが発生/);
});

test("1.4.10: RTL のページで、中の要素が届かない側へわずかに出ていても、段落の本当のはみ出しを隠さない", async () => {
  const result = await checkReflow({ url: fixture("a9-reflow-rtl-highlight.html") });
  assert.ok(linesOf(result, "1.4.10").includes("1.4.10 fail #card"), linesOf(result, "1.4.10").join(", "));
});
});

describe("実験的な機能を有効にしたとき: flashes", () => {
  before(() => setWebSettings({ ...original, experimental: ["flashes"] }));
  after(() => setWebSettings(original));

// --- 1.4.10: ARIA で作った表 (H12) ---

test("1.4.10: role=table や role=grid の中のはみ出しは、表と同じく要確認にする", async () => {
  const result = await checkReflow({ url: fixture("au-reflow-role-table.html") });
  const reflow = result.findings.filter((f) => f.sc.id === "1.4.10");
  assert.ok(!reflow.some((f) => f.severity === "fail"), JSON.stringify(reflow.map((f) => [f.severity, f.selector])));
  // role=table と role=grid のどちらの中のはみ出しも、要確認として示す。
  const reviewed = reflow.filter((f) => f.severity === "review" && f.details?.side === "right").map((f) => f.selector);
  assert.ok(reviewed.some((selector) => selector.startsWith("#prices ")), JSON.stringify(reviewed));
  assert.ok(reviewed.some((selector) => selector.startsWith("#sheet ")), JSON.stringify(reviewed));
});

// --- 1.4.10: 画面に固定した箱の中身 (H13) ---

test("1.4.10: 画面に固定した箱の中の文字は、ページを横にスクロールさせたとは言わない", async () => {
  const result = await checkReflow({ url: fixture("au-reflow-fixed.html") });
  const cookie = of(result, "1.4.10", "#cookie").filter((f) => f.details?.side !== undefined);
  assert.deepEqual(cookie.map((f) => f.severity), ["review"]);
  assert.ok(!result.findings.some((f) => f.sc.id === "1.4.10" && f.severity === "fail"));
});

// --- 1.4.10: 見えない要素がページを広げる (H14) ---

test("1.4.10: 見える要素がはみ出していないのにページが広がるときは、要確認にする", async () => {
  const result = await checkReflow({ url: fixture("au-reflow-hidden-drawer.html") });
  const page = of(result, "1.4.10", "html");
  assert.deepEqual(page.map((f) => f.severity), ["review"]);
  assert.match(page[0]!.message, /見えない/);
  assert.ok(!result.findings.some((f) => f.sc.id === "1.4.10" && f.severity === "fail"));
});

test("1.4.10: 箱は収まっていても、文字が画面の外へはみ出してページを広げるなら、不適合のまま", async () => {
  const result = await checkReflow({ url: fixture("au-reflow-long-word.html") });
  // はみ出した文字を持つ要素を、原因として示す。
  const word = of(result, "1.4.10", "#word").filter((f) => f.details?.side !== undefined);
  assert.deepEqual(word.map((f) => [f.severity, f.details?.side]), [["fail", "right"]]);
});

// --- 1.4.10: 横のはみ出しを隠すページ (A4) ---

test("1.4.10: html と body が横のはみ出しを隠すページでは、はみ出した要素を要確認にする", async () => {
  const result = await checkReflow({ url: fixture("rv-reflow-clipped.html") });
  // はみ出しの指摘。切れた文字の指摘 (要確認) は、これとは別に出る。
  const wide = of(result, "1.4.10", "#wide").filter((f) => f.details?.side !== undefined);
  assert.deepEqual(wide.map((f) => [f.severity, f.details?.clippedBy]), [["review", "html"]]);
  assert.ok(!result.findings.some((f) => f.sc.id === "1.4.10" && f.severity === "fail"));
});

test("1.4.10: body だけが横のはみ出しを隠すページでも、要確認にする", async () => {
  const result = await checkReflow({ url: fixture("rv-reflow-body-clipped.html") });
  const wide = of(result, "1.4.10", "#wide-body").filter((f) => f.details?.side !== undefined);
  assert.deepEqual(wide.map((f) => [f.severity, f.details?.clippedBy]), [["review", "body"]]);
  assert.ok(!result.findings.some((f) => f.sc.id === "1.4.10" && f.severity === "fail"));
});

// --- 1.4.10: 縦書きと右から左のページ (A5) ---

test("1.4.10: 縦書きのページの、横に進む読み方は不適合にしない", async () => {
  const result = await checkReflow({ url: fixture("rv-reflow-vertical.html") });
  assert.deepEqual(
    result.findings.filter((f) => f.sc.id === "1.4.10").map((f) => [f.severity, f.selector]),
    [],
  );
});

test("1.4.10: 縦書きのページで、高さ 256px を超えて下にはみ出す要素は不適合にする", async () => {
  const result = await checkReflow({ url: fixture("rv-reflow-vertical-bad.html") });
  const tall = of(result, "1.4.10", "#tall");
  assert.deepEqual(tall.map((f) => f.severity), ["fail"]);
  assert.equal(tall[0]?.details?.side, "bottom");
  assert.ok(!result.findings.some((f) => f.sc.id === "1.4.10" && f.selector === "html"));
});

test("1.4.10: 右から左に書くページで左にはみ出した要素を、原因として示す", async () => {
  const result = await checkReflow({ url: fixture("rv-reflow-rtl.html") });
  const wide = of(result, "1.4.10", "#wide-rtl");
  assert.deepEqual(wide.map((f) => f.severity), ["fail"]);
  assert.equal(wide[0]?.details?.side, "left");
});

// --- 1.4.10: 上限 (B1、B2) ---

test("1.4.10: 要確認が上限を埋めても、不適合は報告から落ちない", async () => {
  const result = await checkReflow({ url: fixture("rv-reflow-many.html") });
  assert.deepEqual(severities(result, "1.4.10", "#small-wide"), ["fail"]);
  assert.equal(result.findings.filter((f) => f.sc.id === "1.4.10" && f.severity === "review" && f.selector.startsWith("#cell-")).length, 20);
  assert.ok(!result.findings.some((f) => f.sc.id === "1.4.10" && f.selector === "html"));
  assert.match((result.notes ?? []).join("\n"), /要確認は 21 件/);
});

test("1.4.10: 横にスクロールする領域は、表などを除いてから上限で切り、注記を添える", async () => {
  const result = await checkReflow({ url: fixture("rv-reflow-regions.html") });
  const regions = result.findings.filter((f) => f.sc.id === "1.4.10" && f.selector.startsWith("#text-scroll-"));
  assert.equal(regions.length, 20);
  assert.match((result.notes ?? []).join("\n"), /横にスクロールする領域は 21 件/);
});
});
