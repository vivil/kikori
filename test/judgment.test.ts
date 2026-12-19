import assert from "node:assert/strict";
import { test } from "node:test";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { captureScreenshot, collectEvidence } from "../packages/core/src/web/evidence.js";
import type { CheckResult, Severity } from "../packages/core/src/types.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const has = (result: CheckResult, sc: string, severity: Severity, selector: string): boolean =>
  result.findings.some((f) => f.sc.id === sc && f.severity === severity && f.selector === selector);

/** 1.4.13 の指摘を、重さ、部品、現れた内容、その文章、消えるまでの時間があるかで並べる。 */
const hoverFindings = (result: CheckResult): string[] =>
  result.findings
    .filter((f) => f.sc.id === "1.4.13")
    .map((f) => `${f.severity} ${f.selector} ${String(f.details?.content)} ${String(f.details?.text)} ${f.details?.vanishedAfterMs === undefined ? "-" : "timed"}`);

/** 時間で消える内容の指摘で、消えるまでの時間を返す。 */
const vanishedAfter = (result: CheckResult, selector: string): unknown =>
  result.findings.find((f) => f.sc.id === "1.4.13" && f.selector === selector)?.details?.vanishedAfterMs;

test("操作: ホバーで現れる内容のうち、ポインタを載せられないものだけを不適合にする", async () => {
  const result = await checkInteraction({ url: fixture("interaction-bad.html") });
  // #sturdy の説明は、ポインタを載せても残るが、Esc キーでは消えない。ほかの内容を隠すかは分からないので、要確認にする。
  assert.deepEqual(hoverFindings(result), [
    "fail #fragile #fragile-tip ポインタを載せられない説明 -",
    "review #sturdy #sturdy-tip ポインタを載せても残る説明 -",
  ]);
  assert.match(result.findings.find((f) => f.sc.id === "1.4.13" && f.selector === "#fragile")!.message, /#fragile-tip.*ポインタを載せようとすると消えます/);
  assert.equal(result.data?.hoverContentFound, 2);
});

test("操作: ポインタを載せたままでも時間で消えるホバーの内容を、不適合にする", async () => {
  const result = await checkInteraction({ url: fixture("hover-timeout.html") });
  assert.deepEqual(hoverFindings(result), [
    "fail #timed #timed-tip 1.5 秒で消える説明 timed",
    "review #steady #steady-tip ポインタを外すまで残る説明 -",
  ]);
  // 説明は、ポインタを載せてから 1.5 秒で消える。
  const after = vanishedAfter(result, "#timed");
  assert.ok(typeof after === "number" && after > 0 && after <= 2500, String(after));
});

test("操作: 一度だけ現れて消えた内容は 1.4.13 の不適合にせず、載せるたびに時間で消える内容は不適合にする", async () => {
  const result = await checkInteraction({ url: fixture("hover-oneshot.html") });
  // 1 回限りの通知 (#oneshot) は、指摘しない。
  assert.deepEqual(hoverFindings(result), ["fail #timed #timed-tip 1.5 秒で消える説明 timed"]);
  const after = vanishedAfter(result, "#timed");
  assert.ok(typeof after === "number" && after > 0 && after <= 2500, String(after));
  // ただし #oneshot は、載せても消えないことと消せることを確かめられていない。
  // 指摘しないことと、確かめたことは別なので、1.4.13 は確かめたことにせず、その理由を注記する。
  assert.ok(!result.checked?.includes("1.4.13"), "1.4.13 を確かめたことにしている");
  assert.ok(
    result.notes?.some((note) => note.includes("1.4.13") && note.includes("現れませんでした")),
    "1.4.13 を確かめたことにしない理由の注記がない",
  );
});

test("操作: pointer のイベントと touch-action で作ったスワイプを、2.5.1 の要確認にし、近くのボタンを候補として書く", async () => {
  const result = await checkInteraction({ url: fixture("swipe-gallery.html") });
  const gestures = result.findings.filter((f) => f.sc.id === "2.5.1");
  const only = gestures.find((f) => f.selector === "#swipe-only");
  const withButtons = gestures.find((f) => f.selector === "#swipe-with-buttons");
  assert.equal(only?.severity, "review");
  assert.deepEqual(only?.details?.controls, []);
  assert.equal(withButtons?.severity, "review");
  assert.deepEqual(withButtons?.details?.controls, ["前の写真", "次の写真"]);
});

test("操作: 文字キーのショートカットと、値を変えただけで移動する欄を報告する", async () => {
  const result = await checkInteraction({ url: fixture("interaction-bad.html") });
  const keys = result.findings.find((f) => f.sc.id === "2.1.4");
  assert.deepEqual(keys?.details?.keys, ["s"]);
  // 欄に結び付いた知らせはないが、欄の近くの文章で知らせているかもしれないので、要確認にする (達成方法 G13)。
  assert.ok(has(result, "3.2.2", "review", "#sort"));
  assert.ok(!result.findings.some((f) => f.selector === "#quiet"));
});

test("操作: 事前の説明がある欄の移動と、ページ内の入れ替えは要確認にする", async () => {
  const result = await checkInteraction({ url: fixture("interaction-change.html") });
  // 説明が結び付いた欄の移動は、説明が変化を知らせているかを機械では確かめられないので、要確認にする (達成方法 G13)。
  assert.ok(has(result, "3.2.2", "review", "#region"));
  assert.ok(!has(result, "3.2.2", "fail", "#region"));
  // 3 桁を入れると、移動しないまま内容を入れ替える。欄に合った値を入れなければ、この処理は動かない。
  const replaced = result.findings.find((f) => f.sc.id === "3.2.2" && f.selector === "#code");
  assert.equal(replaced?.severity, "review");
  assert.equal(replaced?.details?.controlGone, true);
  assert.equal(replaced?.details?.focusMovedTo, "#done");
  // 一覧を絞り込むだけの欄は、タイトルも見出しも変えないので、報告しない。
  assert.ok(!result.findings.some((f) => f.selector === "#filter"));
});

test("操作: イベントリスナー、境界のコントラスト、ステータスの領域を報告する", async () => {
  const result = await checkInteraction({ url: fixture("interaction-bad.html") });
  assert.ok(has(result, "2.5.1", "review", "#drag-area"));
  assert.ok(has(result, "2.5.2", "review", "#drag-area"));
  assert.ok(has(result, "1.4.11", "review", "#faint-input"));
  assert.ok(!result.findings.some((f) => f.selector === "#clear-input"));
  assert.ok(has(result, "4.1.3", "review", "#toast"));
  assert.ok(result.checked.includes("2.5.4"));
});

test("操作: 問題のないページでは指摘が出ない", async () => {
  const result = await checkInteraction({ url: fixture("good.html") });
  assert.deepEqual(result.findings, []);
  // 入力欄があるページでは、ステータスメッセージの有無を内容から判断する必要がある。
  assert.ok(result.needsJudgment?.includes("4.1.3"));

  const plain = await checkInteraction({ url: fixture("site/index.html") });
  assert.ok(plain.inapplicable?.includes("4.1.3"));
  assert.ok(plain.inapplicable?.includes("3.2.2"));
});

test("判断材料: 問いと材料とスクリーンショットを返す", async () => {
  const result = await collectEvidence({ url: fixture("evidence.html") });
  const item = (id: string) => result.items.find((i) => i.id === id);
  assert.ok(item("1.1.1")?.question);
  assert.equal((item("1.1.1")?.evidence.images as { alt: string }[])[0]?.alt, "IMG_0042.jpg");
  assert.equal((item("1.3.3")?.evidence.candidates as { selector: string }[])[0]?.selector, "#hint");
  const link = (item("2.4.4")?.evidence.links as { selector: string; generic?: boolean; context?: string }[]).find((l) => l.selector === "#here");
  assert.equal(link?.generic, true);
  assert.match(link?.context ?? "", /料金の説明/);
  assert.deepEqual((item("2.4.6")?.evidence.headings as { text: string }[]).map((h) => h.text), ["判断が必要なページ", "その他"]);
  const mismatch = (item("1.3.2")?.evidence.visualOrderMismatches as { laterInHtml: string }[])[0];
  assert.equal(mismatch?.laterInHtml, "#first");
  assert.equal(result.screenshots.length, 1);
  // JPEG は FF D8 で始まる。
  assert.equal(Buffer.from(result.screenshots[0]!.data, "base64").subarray(0, 2).toString("hex"), "ffd8");
});

test("判断材料: 達成基準を絞り込める", async () => {
  const result = await collectEvidence({ url: fixture("evidence.html"), criteria: ["2.4.4"], screenshot: false });
  assert.deepEqual(result.items.map((i) => i.id), ["2.4.4"]);
  assert.equal(result.screenshots.length, 0);
});

test("スクリーンショット: 要素を指定して撮影できる", async () => {
  const shot = await captureScreenshot({ url: fixture("evidence.html"), selector: "#photo" });
  assert.equal(shot.mimeType, "image/jpeg");
  assert.ok(shot.data.length > 100);
});

test("監査: 判断を渡すと状態に反映し、すべて解消すると no_failure_found になる", async () => {
  const url = fixture("good.html");
  const before = await auditPage({ url });
  const pending = before.criteria.filter((c) => c.status === "needs_judgment" || c.status === "not_checked").map((c) => c.id);
  assert.ok(pending.includes("2.4.4"));
  assert.equal(before.conformance.verdict, "undetermined");

  const after = await auditPage({ url, judgments: pending.map((id) => ({ id, verdict: "pass" as const, reason: "テスト用の判断" })) });
  assert.equal(after.criteria.find((c) => c.id === "2.4.4")?.status, "judged_pass");
  assert.equal(after.criteria.find((c) => c.id === "2.4.4")?.judgment?.reason, "テスト用の判断");
  assert.equal(after.conformance.verdict, "no_failure_found");
});

test("監査: 判断で不適合にでき、自動検査の不適合は判断で覆せない", async () => {
  const judged = await auditPage({ url: fixture("good.html"), judgments: [{ id: "2.4.6", verdict: "fail", reason: "見出しが内容と合わない", evidenceIds: ["2.4.6:all"] }] });
  assert.equal(judged.criteria.find((c) => c.id === "2.4.6")?.status, "fail");
  assert.equal(judged.conformance.verdict, "nonconformant");

  // 根拠の箇所がない不適合と、決められないという答えは、要確認にとどめる。
  const weak = await auditPage({
    url: fixture("good.html"),
    judgments: [
      { id: "2.4.6", verdict: "fail", reason: "見出しが内容と合わない" },
      { id: "2.4.4", verdict: "unsure", reason: "行き先を確かめられない" },
    ],
  });
  assert.equal(weak.criteria.find((c) => c.id === "2.4.6")?.status, "review");
  assert.match(weak.criteria.find((c) => c.id === "2.4.6")?.note ?? "", /根拠/);
  assert.equal(weak.criteria.find((c) => c.id === "2.4.4")?.status, "review");
  assert.equal(weak.conformance.verdict, "undetermined");

  const overridden = await auditPage({ url: fixture("axe-bad.html"), judgments: [{ id: "1.1.1", verdict: "pass", reason: "問題なし" }] });
  const row = overridden.criteria.find((c) => c.id === "1.1.1");
  assert.equal(row?.status, "fail");
  assert.match(row?.note ?? "", /反映していません/);
});

test("判断材料: canvas や svg の画像、支援技術から隠された画像、タイトル、言語、エラーの文言を返す", async () => {
  const result = await collectEvidence({ url: fixture("evidence-more.html"), screenshot: false });
  const item = (id: string) => result.items.find((i) => i.id === id);

  const images = item("1.1.1")?.evidence.images as { selector: string; tag: string; name: string | null; ignoredByAssistiveTech: boolean }[];
  const image = (selector: string) => images.find((i) => i.selector === selector);
  assert.equal(image("#drawn")?.tag, "canvas");
  assert.equal(image("#drawn")?.name, "会社のロゴ");
  assert.equal(image("#titled")?.name, "星の印");
  assert.equal(image("#hidden-photo")?.ignoredByAssistiveTech, true);
  assert.equal(image("#drawn")?.ignoredByAssistiveTech, false);

  assert.equal(item("2.4.2")?.evidence.title, "りんごの収穫時期");
  assert.equal(item("3.1.1")?.evidence.lang, "en");
  assert.match(String(item("3.1.1")?.evidence.textInPageLanguage), /日本語で書かれています/);
  assert.deepEqual((item("3.1.2")?.evidence.parts as { selector: string; lang: string }[]).map((p) => [p.selector, p.lang]), [["#french", "fr"]]);
  // lang 属性のない別の言語の文章を探せるように、3.1.2 にもページの言語の文章を渡す。
  assert.match(String(item("3.1.2")?.evidence.textInPageLanguage), /日本語で書かれています/);
  const message = (item("3.3.1")?.evidence.messages as { selector: string; label: string; message: string }[]).find((m) => m.selector === "#age");
  assert.equal(message?.label, "年齢");
  assert.equal(message?.message, "入力に誤りがあります。");
  assert.ok(item("2.4.9")?.question);
});

test("判断材料: レイアウト用の表は、セルを HTML の順に並べて返す", async () => {
  const result = await collectEvidence({ url: fixture("layout-table.html"), criteria: ["1.3.2"], screenshot: false });
  const tables = result.items[0]!.evidence.layoutTables as { selector: string; cellsInHtmlOrder: { text: string }[] }[];
  // 入れ子の表はいちばん外側の表にまとめ、見出しのセルを持つデータの表は含めない。
  assert.deepEqual(tables.map((t) => t.selector), ["#layout"]);
  assert.deepEqual(tables[0]!.cellsInHtmlOrder.map((c) => c.text), ["Opening hours", "Address", "Monday to Friday, 9 to 5", "1 Main Road"]);
  // 各ラベルの下に値がある表を、HTML は行ごとに読む。見出しのセルを持つ表は、手がかりに含めない。
  const columns = result.items[0]!.evidence.rowOrderedColumns as { rowsInHtmlOrder: { texts: string[] }[] }[];
  assert.deepEqual(columns.map((c) => c.rowsInHtmlOrder.map((r) => r.texts)), [[["Opening hours", "Address"], ["Monday to Friday, 9 to 5", "1 Main Road"]]]);
});

type Columns = { rowsInHtmlOrder: { texts: string[] }[] }[];
const readingOrder = async (name: string): Promise<Record<string, unknown>> => (await collectEvidence({ url: fixture(name), criteria: ["1.3.2"], screenshot: false })).items[0]!.evidence;

test("判断材料: 列に見える内容を HTML が行ごとに並べていれば、横に並んだ組を返す", async () => {
  const evidence = await readingOrder("columns-row-ordered.html");
  // div や span が直接持つ文字も、ブロックとして返す。長い文は頭と末尾を残す。
  const texts = (evidence.blocks as { text: string }[]).map((b) => b.text);
  assert.ok(texts.includes("Spring planting"));
  assert.ok(texts.some((t) => t.startsWith("Bring your own seeds") && t.endsWith("you want to grow this year.") && t.includes(" … ")));
  assert.equal(evidence.blocksTruncated, false);
  // どのブロックも上下の位置は保たれているので、上下の食い違いとしては出ない。
  assert.deepEqual(evidence.visualOrderMismatches, []);
  const columns = evidence.rowOrderedColumns as Columns;
  assert.equal(columns.length, 1);
  assert.deepEqual(columns[0]!.rowsInHtmlOrder[0]!.texts, ["Spring planting", "Water saving", "New members"]);
  assert.equal(columns[0]!.rowsInHtmlOrder[1]!.texts.length, 3);
  assert.match(String(evidence.rowOrderedColumnsNote), /列の一つ一つが意味のまとまり/);
});

test("判断材料: 列ごとに見出しと文章がまとまった HTML や、カードの格子では、横に並んだ組を返さない", async () => {
  const together = await readingOrder("columns-column-ordered.html");
  assert.deepEqual(together.rowOrderedColumns, []);
  assert.equal(together.rowOrderedColumnsNote, undefined);
  const order = (together.blocks as { text: string }[]).map((b) => b.text);
  assert.equal(order[1], "Spring planting");
  assert.ok(order[2]!.startsWith("Bring your own seeds"));

  // カードは見出しと文章を一つずつ持つので、組にならない。1 語だけのタグの格子は組になるが、行ごとに読んでも意味が通る。
  const grid = await readingOrder("card-grid.html");
  const columns = grid.rowOrderedColumns as Columns;
  assert.deepEqual(columns.map((c) => c.rowsInHtmlOrder.map((r) => r.texts)), [[["Roses", "Herbs", "Bulbs"], ["Ferns", "Moss", "Ivy"]]]);
  assert.match(String(grid.rowOrderedColumnsNote), /カードやタグを並べた格子/);
});

test("判断材料: レイアウト用の表は、入れ子の表の外にあるセル自身の文字を残し、省いたことを示す", async () => {
  const evidence = await readingOrder("layout-table-nested-label.html");
  const tables = evidence.layoutTables as { selector: string; cellsTotal: number; cellsTruncated: boolean; cellsInHtmlOrder: { text: string; outsideNestedTable?: boolean }[] }[];
  assert.deepEqual(tables.map((t) => t.selector), ["#layout", "#many"]);
  const cells = tables[0]!.cellsInHtmlOrder;
  assert.deepEqual(cells.slice(1).map((c) => c.text), ["Opening hours", "Monday", "9 to 5"]);
  assert.equal(cells[1]!.outsideNestedTable, true);
  // 長いセルは、頭と末尾を残す。
  assert.ok(cells[0]!.text.startsWith("Our library lends tools") && cells[0]!.text.endsWith("before you take it home today."));
  assert.equal(tables[0]!.cellsTruncated, false);
  assert.equal(tables[1]!.cellsTotal, 90);
  assert.equal(tables[1]!.cellsTruncated, true);
  assert.equal(tables[1]!.cellsInHtmlOrder.length, 40);
  assert.equal(evidence.blocksTruncated, true);
  assert.ok((evidence.blocksTotal as number) > 80);
  assert.equal((evidence.blocks as unknown[]).length, 80);
});

type HeadingCandidate = { text: string; selector: string; fontSize: number; sizeRatio: number; fontWeight: number; italic: boolean; top: number; followedBy: string };

test("1.3.1: 見出しのように目立たせた div、p、span の文字を、後に本文が続くときだけ候補にして判断待ちにする", async () => {
  const result = await checkPresentation({ url: fixture("pseudo-headings.html"), motion: false });
  assert.ok(result.needsJudgment?.includes("1.3.1"));
  // 指摘にはしない。数え方を変えないため。
  assert.ok(!result.findings.some((f) => f.sc.id === "1.3.1"));
  assert.ok(!result.checked.includes("1.3.1"));
  const candidates = result.data?.headingCandidates as HeadingCandidate[];
  // リンクの文字と、文の中の強調は候補にしない。
  assert.deepEqual(candidates.map((c) => c.text), ["Opening times", "What to bring", "Booking a bench", "Safety rules"]);
  assert.deepEqual(result.data?.bodyText, { fontSize: 16, fontWeight: 400 });
  // 内側の要素が大きさを決めていれば、その大きさで測る。
  const inner = candidates.find((c) => c.text === "Booking a bench")!;
  assert.equal(inner.fontSize, 25);
  assert.equal(inner.fontWeight, 700);
  assert.ok(inner.followedBy.startsWith("Benches can be reserved"));
  const italic = candidates.find((c) => c.text === "Safety rules")!;
  assert.equal(italic.italic, true);
  assert.equal(italic.sizeRatio, 1.19);
  // ブロックの一部の文字だけが候補でも、続く文章を返す。
  assert.ok(candidates.find((c) => c.text === "What to bring")!.followedBy.startsWith("Sturdy shoes"));
});

test("1.3.1: 見出しをマークアップしたページでは候補がなく、状態を変えない", async () => {
  const result = await checkPresentation({ url: fixture("headings-marked-up.html"), motion: false });
  assert.ok(!result.needsJudgment?.includes("1.3.1"));
  assert.equal(result.data?.headingCandidates, undefined);
  // 候補がなければ、collect_evidence も、求められていない限り 1.3.1 の項目を返さない。
  const evidence = await collectEvidence({ url: fixture("headings-marked-up.html"), screenshot: false });
  assert.ok(!evidence.items.some((item) => item.id === "1.3.1"));
  const audit = await auditPage({ url: fixture("headings-marked-up.html"), motion: false });
  assert.notEqual(audit.criteria.find((c) => c.id === "1.3.1")?.status, "needs_judgment");
});

test("1.3.1: 候補があれば判断待ちになり、判断を渡すとその結果になる。自動検査の指摘はそのまま残す", async () => {
  // 標語と価格は div で、axe の p-as-heading は当てはまらない。候補があるので判断待ちになる。
  const url = fixture("price-slogan.html");
  const before = await auditPage({ url, motion: false });
  assert.equal(before.criteria.find((c) => c.id === "1.3.1")?.status, "needs_judgment");
  const passed = await auditPage({ url, motion: false, judgments: [{ id: "1.3.1", verdict: "pass", reason: "標語と価格で、後に続く内容の見出しではない" }] });
  assert.equal(passed.criteria.find((c) => c.id === "1.3.1")?.status, "judged_pass");
  const unsure = await auditPage({ url, motion: false, judgments: [{ id: "1.3.1", verdict: "unsure", reason: "標語か見出しか決められない" }] });
  assert.equal(unsure.criteria.find((c) => c.id === "1.3.1")?.status, "review");

  // 後ろに p が続く p は、axe の試験的なルール p-as-heading が違反とする。試験的なルールなので、不適合ではなく要確認になる。
  // 候補があっても、自動検査の要確認は判断待ちに置き換わらない。
  const styled = await auditPage({ url: fixture("pseudo-headings.html"), motion: false });
  assert.ok(styled.results.some((r) => r.check === "axe" && r.findings.some((f) => f.sc.id === "1.3.1" && f.severity === "review" && f.details?.rule === "p-as-heading")));
  assert.ok(styled.results.some((r) => r.check === "presentation" && r.needsJudgment?.includes("1.3.1")));
  assert.equal(styled.criteria.find((c) => c.id === "1.3.1")?.status, "review");
});

test("1.3.1: 判断材料は候補と本文の大きさを返し、強調を不適合の理由にしない", async () => {
  const result = await collectEvidence({ url: fixture("pseudo-headings.html"), criteria: ["1.3.1"], screenshot: false });
  const item = result.items[0]!;
  assert.equal(item.id, "1.3.1");
  const candidates = item.evidence.candidates as HeadingCandidate[];
  assert.equal(candidates.length, 4);
  assert.equal(item.evidence.candidatesTotal, 4);
  assert.ok(candidates.every((c) => c.selector && c.top > 0 && c.followedBy));
  assert.deepEqual(item.evidence.markedUpHeadings, []);
  assert.match(String(item.evidence.screenshotNote), /capture_screenshot/);
  assert.match(item.failWhen, /強調は、ここでは不適合の理由にしない/);
  assert.ok(item.unsureWhen);
});

test("1.3.1: 大きな価格や標語は候補になりうるが、判断の問いは不適合以外の答えを許す", async () => {
  const result = await collectEvidence({ url: fixture("price-slogan.html"), criteria: ["1.3.1"], screenshot: false });
  const item = result.items[0]!;
  const texts = (item.evidence.candidates as HeadingCandidate[]).map((c) => c.text);
  assert.ok(texts.length > 0 && texts.every((t) => ["Keep rolling all year", "£9"].includes(t)));
  // 本当の見出しは候補にせず、比べるために返す。
  assert.ok(!texts.includes("Bike repair plan"));
  assert.deepEqual((item.evidence.markedUpHeadings as { text: string }[]).map((h) => h.text), ["Bike repair plan"]);
  // はっきり見出しでない標語や価格は不適合にせず、決められなければ unsure と答える。
  assert.match(item.failWhen, /標語、価格、数値、引用の抜き出しのように、後に続く内容の見出しではないことがはっきりしている候補は、不適合にしない/);
  assert.match(item.unsureWhen ?? "", /標語、価格、数値、引用の抜き出しなどかもしれず/);
});

type FieldMaterial = {
  selector: string;
  kind: string;
  name: string;
  nameSource: string;
  visibleLabel: string;
  placeholder: string | null;
  selectedOption?: string;
  options?: string[];
  optionCount?: number;
  headingBefore: string | null;
  nearbyVisibleText: { direction: string; text: string; distance: number; inButton?: boolean }[];
};
const fieldMaterial = async (name: string): Promise<{ item: { failWhen: string; unsureWhen?: string; evidence: Record<string, unknown> }; fields: FieldMaterial[] }> => {
  const result = await collectEvidence({ url: fixture(name), criteria: ["3.3.2"], screenshot: false });
  const item = result.items.find((i) => i.id === "3.3.2")!;
  return { item, fields: item.evidence.fields as FieldMaterial[] };
};

test("3.3.2: 値を入力する欄があれば判断待ちにし、指摘にはしない", async () => {
  const result = await checkPresentation({ url: fixture("fields-labelled.html"), motion: false });
  assert.ok(result.needsJudgment?.includes("3.3.2"));
  assert.ok(!result.inapplicable?.includes("3.3.2"));
  assert.equal(result.data?.hasInputFields, true);
  assert.ok(!result.findings.some((f) => f.sc.id === "3.3.2"));
});

test("3.3.2: 送信ボタンだけのフォームでは、判断待ちにせず該当なしのままにする", async () => {
  const result = await checkPresentation({ url: fixture("form-submit-only.html"), motion: false });
  assert.ok(!result.needsJudgment?.includes("3.3.2"));
  assert.ok(result.inapplicable?.includes("3.3.2"));
  assert.equal(result.data?.hasInputFields, false);
  const audit = await auditPage({ url: fixture("form-submit-only.html"), motion: false });
  assert.equal(audit.criteria.find((c) => c.id === "3.3.2")?.status, "inapplicable");
  // 求められていない限り、collect_evidence も 3.3.2 の項目を返さない。
  const evidence = await collectEvidence({ url: fixture("form-submit-only.html"), screenshot: false });
  assert.ok(!evidence.items.some((item) => item.id === "3.3.2"));
});

test("3.3.2: axe の form-field-multiple-labels の合格だけでは確かめたことにせず、判断待ちにする", async () => {
  const audit = await auditPage({ url: fixture("field-aria-label-only.html"), motion: false });
  const axe = audit.results.find((r) => r.check === "axe")!;
  assert.ok(!axe.checked.includes("3.3.2"));
  assert.ok(!axe.inapplicable?.includes("3.3.2"));
  const row = audit.criteria.find((c) => c.id === "3.3.2")!;
  assert.equal(row.status, "needs_judgment");
  assert.equal(row.fail, 0);
  // 判断を渡すと、その結果になる。
  const judged = await auditPage({ url: fixture("field-aria-label-only.html"), motion: false, judgments: [{ id: "3.3.2", verdict: "unsure", reason: "画面に欄を示す文字がない" }] });
  assert.equal(judged.criteria.find((c) => c.id === "3.3.2")?.status, "review");
});

test("3.3.2: 見えるラベルのある欄は、名前の出どころと、周りに見える文章を位置つきで返す", async () => {
  const { item, fields } = await fieldMaterial("fields-labelled.html");
  assert.deepEqual(fields.map((f) => f.selector), ["#mail", "#plot", "#by-phone", "#by-post", "#news"]);
  assert.equal(item.evidence.fieldsTotal, 5);
  const mail = fields[0]!;
  assert.equal(mail.nameSource, "label");
  assert.equal(mail.visibleLabel, "E-mail address");
  assert.deepEqual(mail.nearbyVisibleText.map((t) => [t.direction, t.text]), [["above", "E-mail address"]]);
  // 結び付いていないラベルは名前にならないが、左に見える文章として返す。
  const plot = fields[1]!;
  assert.equal(plot.nameSource, "none");
  assert.equal(plot.visibleLabel, "");
  assert.deepEqual(plot.nearbyVisibleText.map((t) => [t.direction, t.text]), [["left", "Plot number"]]);
  // 選択肢の文字は右のセルに、問いは上にある。
  const phone = fields[2]!;
  assert.ok(phone.nearbyVisibleText.some((t) => t.direction === "right" && t.text === "Phone"));
  assert.ok(phone.nearbyVisibleText.some((t) => t.direction === "above" && t.text === "How should we contact you?"));
  assert.ok(fields[3]!.nearbyVisibleText.some((t) => t.direction === "right" && t.text === "Post"));
  const news = fields[4]!;
  assert.equal(news.nameSource, "label");
  assert.equal(news.visibleLabel, "Send me the monthly newsletter");
  assert.ok(phone.nearbyVisibleText.every((t) => t.distance <= 150));
  // 結び付きは 1.3.1 と 4.1.2 の問題で、3.3.2 の不適合の理由にしない。
  assert.match(item.failWhen, /HTML で欄と結び付いていないことは、1\.3\.1 と 4\.1\.2 で扱う/);
});

test("3.3.2: 手がかりが最初の選択肢だけのセレクトは、選ばれている選択肢と先頭の選択肢を返す", async () => {
  const { item, fields } = await fieldMaterial("field-select-options-only.html");
  assert.equal(fields.length, 1);
  const season = fields[0]!;
  assert.equal(season.kind, "select");
  assert.equal(season.nameSource, "none");
  assert.equal(season.selectedOption, "Pick one");
  assert.deepEqual(season.options, ["Pick one", "Spring", "Summer", "Autumn", "Winter"]);
  assert.equal(season.optionCount, 6);
  // 選択肢の文字は、周りの文章に含めない。周りには何もない。
  assert.deepEqual(season.nearbyVisibleText, []);
  assert.equal(season.headingBefore, "Seed library");
  // 選択肢だけで目的が分かるかは決めつけず、決められなければ unsure と答える。
  assert.match(item.unsureWhen ?? "", /セレクトの手がかりが選択肢の文言だけ/);
  // 自動では不適合にしない。
  const audit = await auditPage({ url: fixture("field-select-options-only.html"), motion: false });
  assert.equal(audit.criteria.find((c) => c.id === "3.3.2")?.status, "needs_judgment");
});

test("3.3.2: aria-label だけの欄は、名前が画面に見えないことを材料で示す", async () => {
  const { item, fields } = await fieldMaterial("field-aria-label-only.html");
  assert.equal(fields.length, 1);
  const member = fields[0]!;
  assert.equal(member.name, "Membership number");
  assert.equal(member.nameSource, "aria-label");
  assert.equal(member.visibleLabel, "");
  assert.equal(member.placeholder, null);
  assert.deepEqual(member.nearbyVisibleText, []);
  // 見えない名前は数えない。入力で消えるプレースホルダーだけなら unsure。
  assert.match(item.failWhen, /画面に見えない名前は数えない/);
  assert.match(item.unsureWhen ?? "", /入力すると消えるプレースホルダーだけ/);
});
