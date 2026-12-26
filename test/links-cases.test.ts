import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { CheckResult } from "../packages/core/src/types.js";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { checkLinkPurpose } from "../packages/core/src/web/checks/links.js";
import { collectEvidence } from "../packages/core/src/web/evidence.js";
import { withPage } from "../packages/core/src/web/page.js";
import { probePurpose } from "../packages/core/src/web/purpose.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { sharedTitles } from "../packages/core/src/web/titles.js";
import { serveFixtures } from "./helpers/fixture-server.js";
import { fixture, fixtures, of, page, result, serveFiles, serveRoutes } from "./helpers/support.js";

const openServer = serveFixtures("page");

const served = serveFixtures();

// 閃光とメディアの検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();

const at = (name: string): string => `${served.origin}/${name}`;

const kinds = (result: CheckResult, selector: string): string[] =>
  result.findings
    .filter((f) => f.selector === selector)
    .map((f) => `${f.sc.id}:${f.severity}`)
    .sort();

const detail = (result: CheckResult, selector: string, sc: string): Record<string, unknown> | undefined => result.findings.find((f) => f.selector === selector && f.sc.id === sc)?.details;

const svgLinks = (first: string, second: string): string =>
  page(`<main><h2>Reports</h2><svg width="200" height="60"><a href="${first}"><text x="0" y="20">more</text></a><a href="${second}"><text x="0" y="50">more</text></a></svg></main>`);

// H-03
test("2.4.4 / 2.4.9: リンクの中の部品が shadow root に描いた文字も、名前に入れる", async () => {
  const result = await checkLinkPurpose({ url: at("a5f-link-shadow.html") });
  // Chromium の名前は「More about the annual report 2025」。決まった文言ではない。
  assert.deepEqual(kinds(result, "#described"), []);
  // shadow root の文字を足しても決まった文言のままなら、名前の計算を決めきれないので要確認にする。
  assert.deepEqual(kinds(result, "#generic-inside"), ["2.4.4:review", "2.4.9:review"]);
  assert.equal(detail(result, "#generic-inside", "2.4.4")?.name, "Read more");
  assert.deepEqual(detail(result, "#generic-inside", "2.4.4")?.uncertain, ["shadow"]);
  // 文字を描かない部品 (飾りのアイコン) は、名前を変えない。これまでどおり不適合にする。
  assert.deepEqual(kinds(result, "#icon-only"), ["2.4.4:fail", "2.4.9:fail"]);
});

test("2.4.4 / 2.4.9: 文字のない画像の子の title は名前に入れ、ほかの空の子の title は要確認にする (accname 1.2 の手順 2I)", async () => {
  const result = await checkLinkPurpose({ url: at("a5f-link-title.html") });
  // 画像の役割を持つ子の title は、名前に入る。Chromium の名前は「Pricing PDF More」。
  assert.deepEqual(kinds(result, "#icon-img"), []);
  // 空の span の title は、accname 1.2 の手順 2I では名前に入るが、Chromium は入れない (名前は「More」)。決めきれないので要確認にする。
  assert.deepEqual(kinds(result, "#empty-span"), ["2.4.4:review", "2.4.9:review"]);
  assert.deepEqual(detail(result, "#empty-span", "2.4.4")?.uncertain, ["title"]);
  // 文字を持つ子の title は、名前に入らない。
  assert.deepEqual(kinds(result, "#span-with-text"), ["2.4.4:fail", "2.4.9:fail"]);
});

// H-32
test("2.4.4: article の header や footer をまたいでも、同じ article の見出しを直前の見出しとする", async () => {
  const result = await checkLinkPurpose({ url: at("a5f-link-article.html") });
  assert.deepEqual(kinds(result, "#in-footer"), ["2.4.4:review", "2.4.9:fail"]);
  assert.equal(detail(result, "#in-footer", "2.4.4")?.heading, "Annual report 2025 published");
  assert.deepEqual(kinds(result, "#after-header"), ["2.4.4:review", "2.4.9:fail"]);
  assert.equal(detail(result, "#after-header", "2.4.4")?.heading, "New office in Osaka");
  // ページのバナーやコンテンツ情報 (ランドマークになる header と footer) をまたぐ見出しは、これまでどおり数えない。
  assert.deepEqual(kinds(result, "#under-banner-heading"), ["2.4.4:fail", "2.4.9:fail"]);
  assert.deepEqual(kinds(result, "#page-footer"), ["2.4.4:fail", "2.4.9:fail"]);
});

// H-33
test("2.4.4: 見出しの範囲は、その見出しの区分の中に限る。後ろの区分のリンクを同じ見出しの下に数えない", async () => {
  const result = await checkLinkPurpose({ url: at("a5f-link-sections.html") });
  assert.deepEqual(kinds(result, "#heading-link"), ["2.4.4:review", "2.4.9:fail"]);
  assert.equal(detail(result, "#heading-link", "2.4.4")?.heading, "Annual report");
  assert.deepEqual(kinds(result, "#list-bare"), ["2.4.4:fail", "2.4.9:fail"]);
  // 中の区分が閉じたあとのリンクは、外の区分の見出しの下にある。
  assert.deepEqual(kinds(result, "#after-inner"), ["2.4.4:review", "2.4.9:fail"]);
  assert.equal(detail(result, "#after-inner", "2.4.4")?.heading, "Outer topic");
  // 同じ区分に文脈のないリンクが 2 つあれば、見出しでは区別できないので、これまでどおり不適合にする。
  assert.deepEqual(kinds(result, "#first"), ["2.4.4:fail", "2.4.9:fail"]);
  assert.deepEqual(kinds(result, "#second"), ["2.4.4:fail", "2.4.9:fail"]);
});

test("M-46〜M-48: リンクの文脈を決めきれないものは、2.4.4 の不適合にせず要確認にする", async () => {
  const result = await checkLinkPurpose({ url: fixture("a6-link-contexts.html") });
  const severity = (selector: string): string[] => result.findings.filter((f) => f.sc.id === "2.4.4" && f.selector === selector).map((f) => f.severity);
  // M-46: 同じ見出しの下の 2 つのリンクが、同じ行き先 (フラグメントの違いだけ) を指す。見出しで目的が分かるかもしれない。
  assert.deepEqual(severity("#same-1"), ["review"]);
  assert.deepEqual(severity("#same-2"), ["review"]);
  // M-47: 「Inc.」の点は文の終わりではないかもしれない。
  assert.deepEqual(severity("#abbr"), ["review"]);
  // M-48: 説明リストの dt は、dd のリンクの文脈かもしれない。
  assert.deepEqual(severity("#dl"), ["review"]);
  // 行き先の違う 2 つのリンクは、見出しでは区別できないので、これまでどおり不適合。
  assert.deepEqual(severity("#other-1"), ["fail"]);
  assert.deepEqual(severity("#other-2"), ["fail"]);
});

test("M-70: body のない文書でも、監査の全体を失わず、リンクを見ないまま 2.4.4 を確かめたことにしない", async () => {
  const links = await checkLinkPurpose({ url: fixture("a6-no-body.html") });
  // body がなくても、html の直下のリンクを調べる。
  assert.ok(links.findings.some((f) => f.sc.id === "2.4.4" && f.selector === "p > a"), JSON.stringify(links.findings.map((f) => [f.sc.id, f.severity, f.selector])));
  const result = await auditPage({ url: fixture("a6-no-body.html"), motion: false });
  assert.notEqual(result.conformance.verdict, "no_failure_found");
  assert.ok(result.results.some((r) => r.check === "axe"), JSON.stringify(result.results.map((r) => r.check)));
  // ページの中の処理で失敗した検査がない。
  assert.deepEqual((result.incomplete ?? []).filter((item) => item.reason === "failed"), [], JSON.stringify(result.incomplete));
  // 判断の材料も最後まで集める。既定の基準と、見出しの候補を集める処理を通る 1.3.1 と 2.4.10 の両方で試す。
  const defaults = await collectEvidence({ url: fixture("a6-no-body.html"), screenshot: false });
  assert.ok(defaults.items.some((item) => item.id === "2.4.4"), JSON.stringify(defaults.items.map((item) => item.id)));
  const evidence = await collectEvidence({ url: fixture("a6-no-body.html"), criteria: ["1.3.1", "2.4.10", "2.4.4"], screenshot: false });
  assert.deepEqual(evidence.items.map((item) => item.id).sort(), ["1.3.1", "2.4.10", "2.4.4"]);
  assert.ok(JSON.stringify(evidence.items.find((item) => item.id === "2.4.4")?.evidence ?? {}).includes("こちら"));
});

test("M-27: リンクの中や周りの描かれない文字を、名前と文脈に数えない", async () => {
  const result = await checkLinkPurpose({ url: fixture("a6-link-hidden-text.html") });
  const purpose = result.findings.filter((f) => f.sc.id === "2.4.4");
  const shown = JSON.stringify(purpose.map((f) => [f.severity, f.selector, f.details?.name]));
  // display: none の文字は、名前にも文脈にもならない (accname 1.2 の手順 2A)。どちらのリンクも、目的の分からない名前として報告する。
  assert.ok(purpose.some((f) => f.selector === "#name-hidden"), shown);
  assert.ok(purpose.some((f) => f.selector === "#context-hidden"), shown);

  // display: contents の要素は箱を持たないが、中の文字は描かれる。名前と文脈から落とさない。
  const contents = await checkLinkPurpose({ url: fixture("a6-link-contents-context.html") });
  const flagged = contents.findings.filter((f) => f.sc.id === "2.4.4").map((f) => f.selector);
  assert.deepEqual(flagged, [], JSON.stringify(contents.findings.map((f) => [f.sc.id, f.severity, f.selector])));
});

test("B-1: 同じ見出しの下で同じ行き先を指す SVG の a は、2.4.4 を要確認にする。行き先が違えば不適合のまま", async () => {
  await serveFiles({ "/same": ["text/html", svgLinks("/report", "/report")], "/diff": ["text/html", svgLinks("/report-1", "/report-2")] }, async (origin) => {
    const same = await checkLinkPurpose({ url: `${origin}/same` });
    const sameFound = same.findings.filter((f) => f.sc.id === "2.4.4").map((f) => f.severity);
    assert.ok(sameFound.length > 0 && sameFound.every((s) => s === "review"), JSON.stringify(sameFound));
    const diff = await checkLinkPurpose({ url: `${origin}/diff` });
    const diffFound = diff.findings.filter((f) => f.sc.id === "2.4.4").map((f) => f.severity);
    assert.deepEqual(diffFound, ["fail", "fail"]);
  });
});

test("R2-01: フラグメントの違いは、同じ文書へのリンクでだけ別の行き先に数える", async () => {
  const result = await checkLinkPurpose({ url: fixture("a7-link-fragments.html") });
  const severity = (selector: string): string[] => result.findings.filter((f) => f.sc.id === "2.4.4" && f.selector === selector).map((f) => f.severity);
  // 同じ文書の別の場所 (#term-a と #term-b) は、行き先が違う。見出しでは区別できないので不適合。
  assert.deepEqual(severity("#frag-1"), ["fail"]);
  assert.deepEqual(severity("#frag-2"), ["fail"]);
  // 別の文書 /report-2025 と /report-2025#summary は、同じ文書を指す。見出しで目的が分かるかもしれないので要確認。
  assert.deepEqual(severity("#doc-1"), ["review"]);
  assert.deepEqual(severity("#doc-2"), ["review"]);
});

test("R2-10: 小文字の略語 (etc.、vol.) の点では、文の終わりと決めない", async () => {
  const result = await checkLinkPurpose({ url: fixture("a7-link-fragments.html") });
  const find = (selector: string) => result.findings.find((f) => f.sc.id === "2.4.4" && f.selector === selector);
  for (const selector of ["#etc", "#vol"]) {
    assert.equal(find(selector)?.severity, "review", JSON.stringify(find(selector)));
    assert.deepEqual(find(selector)?.details?.uncertain, ["sentence"]);
  }
  // 略語でないふつうの語の後の点は、これまでどおり文の終わり。
  assert.equal(find("#home")?.severity, "fail", JSON.stringify(find("#home")));
});

test("R2-03: body のない文書で、ブロックの中にないリンクも調べる", async () => {
  const result = await checkLinkPurpose({ url: fixture("a7-no-body-bare-link.html") });
  const bare = result.findings.filter((f) => f.sc.id === "2.4.4" && f.selector === "#bare");
  assert.deepEqual(bare.map((f) => f.severity), ["fail"], JSON.stringify(result.findings));
  assert.deepEqual(result.checked, ["2.4.4", "2.4.9"]);
});

test("R2-14: body のない文書で、ランドマークの外の内容を html の直下の要素ごとにまとめる", async () => {
  const report = await withPage({ url: fixture("a7-no-body-bare-link.html"), check: "a7-purpose", viewport: { width: 1280, height: 720 } }, (opened) => probePurpose(opened));
  const selectors = report.outsideLandmarks.map((each) => each.selector);
  assert.ok(!selectors.includes("html"), JSON.stringify(report.outsideLandmarks));
  assert.ok(selectors.includes("#bare"), JSON.stringify(report.outsideLandmarks));
});

test("R2-05: 長いリストの決まった文言のリンクを、時間をかけずに調べる", async () => {
  const items = Array.from({ length: 500 }, (_, i) => `<li><a href="/p${i}">Read more</a></li>`).join("");
  const text = Array.from({ length: 4000 }, (_, i) => `<li>t${i} u</li>`).join("");
  await serveRoutes(
    () => ({ body: page(`<main><h1>List</h1><ul>${text}${items}</ul></main>`) }),
    async (origin) => {
      const started = Date.now();
      const result = await checkLinkPurpose({ url: `${origin}/` });
      const elapsed = Date.now() - started;
      assert.equal(result.data?.examined, 500);
      // 直す前は、2000 項目のリストでも 4 秒ほどかかった (リンクごとにリスト全体の文字をたどり、文字ごとに計算済みの書式を読んでいた)。
      assert.ok(elapsed < 4000, `took ${elapsed} ms`);
    },
  );
});

// H8
test("2.4.4: inline-block の中のリンクは周りの文を文脈にし、フレックスの行は要確認、文字のない区画は不適合にする", async () => {
  const links = await checkLinkPurpose({ url: fixture("au-link-layout.html") });
  assert.deepEqual(of(links, "2.4.4", "#inline-block"), []);
  const flex = of(links, "2.4.4", "#flex");
  assert.deepEqual(flex.map((f) => f.severity), ["review"]);
  assert.ok((flex[0]?.details?.uncertain as string[]).includes("layout"));
  assert.deepEqual(of(links, "2.4.4", "#bare").map((f) => f.severity), ["fail"]);
  // 2.4.9 は文言だけを見るので、どれも不適合のまま。
  assert.equal(of(links, "2.4.9").filter((f) => f.severity === "fail").length, 3);
});

// 3, 4: フレックスやグリッドの項目に包まれたリンクと、リンクだけが並ぶ行。
test("2.4.4: 自分のグリッドの項目に包まれた決まった文言のリンクも、ほかの項目に文字があれば要確認にする", async () => {
  const result = await checkLinkPurpose({ url: `${served.origin}/a2-link-grid-item.html` });
  const [finding] = of(result, "2.4.4", "#wrapped");
  assert.equal(finding?.severity, "review");
  assert.deepEqual(finding?.details?.uncertain, ["layout"]);
});

test("2.4.4: リンクだけが並ぶフレックスの行では、ほかのリンクの文字を文脈にしない", async () => {
  const result = await checkLinkPurpose({ url: `${served.origin}/a2-link-flex-links.html` });
  assert.equal(of(result, "2.4.4", "#only-links")[0]?.severity, "fail");
  // リンクでない文字の項目がある行は、これまでどおり要確認。
  const [withText] = of(result, "2.4.4", "#with-text");
  assert.equal(withText?.severity, "review");
  assert.deepEqual(withText?.details?.uncertain, ["layout"]);
});

// L6-4
test("空や空白だけの aria-label は、リンクの名前にならない。中の文字が名前になる (2.4.4)", { timeout: 120_000 }, async () => {
  const result = await checkLinkPurpose({ url: `${openServer.origin}/lo6-empty-label.html` });
  for (const selector of ["#blank-more", "#child-more"]) {
    const found = of(result, "2.4.4", selector);
    assert.equal(found.length, 1, `${selector}: ${JSON.stringify(result.findings.map((f) => [f.sc.id, f.selector]))}`);
    assert.equal(found[0]!.details?.name, "more");
  }
});

test("2.4.9: アクセシブルな名前が決まった文言のときだけ指摘する", async () => {
  const result = await checkLinkPurpose({ url: at("md3-links-generic.html") });
  const of = (selector: string) => result.findings.filter((f) => f.selector === selector && f.sc.id === "2.4.9");
  assert.equal(of("#bare")[0]?.severity, "fail");
  assert.deepEqual(of("#labelled"), []);
  assert.deepEqual(of("#labelledby"), []);
  assert.deepEqual(of("#hidden-text"), []);
});

test("2.4.9: リンクの文言を変える仕組みがありそうなら、不適合にせず要確認にする (F84)", async () => {
  for (const name of ["md3-links-mechanism.html", "md3-links-japanese-mechanism.html"]) {
    const result = await checkLinkPurpose({ url: at(name) });
    const found = result.findings.filter((f) => f.selector === "#short" && f.sc.id === "2.4.9");
    assert.equal(found.length, 1, name);
    assert.equal(found[0]!.severity, "review", name);
    assert.equal(found[0]!.details?.["doubt"], "link-text-mechanism", name);
    assert.ok(typeof found[0]!.details?.["mechanism"] === "string", name);
    // 2.4.4 の判定は変えない。文脈があれば指摘しない。
    assert.ok(!result.findings.some((f) => f.selector === "#short" && f.sc.id === "2.4.4" && f.severity === "fail"), name);
  }
  // リンクの一覧を開くだけの部品は、文言を変える仕組みとはみなさない。
  const plain = await checkLinkPurpose({ url: at("md3-links-no-mechanism.html") });
  const found = plain.findings.filter((f) => f.selector === "#short" && f.sc.id === "2.4.9");
  assert.equal(found.length, 1);
  assert.equal(found[0]!.severity, "fail");
  assert.equal(found[0]!.details?.["doubt"], undefined);
});

test("2.4.4 / 2.4.9: aria-labelledby の参照先は、aria-label、代替テキスト、隠れた子孫を名前の計算どおりに扱う", async () => {
  const result = await checkLinkPurpose({ url: fixture("rv-link-labelledby.html") });
  const at = (selector: string): string[] => result.findings.filter((f) => f.selector === selector).map((f) => `${f.sc.id} ${f.severity} ${f.details?.name}`).sort();
  assert.deepEqual(at("#by-label"), []);
  assert.deepEqual(at("#by-alt"), []);
  assert.deepEqual(at("#by-hidden-part"), ["2.4.4 fail Read more", "2.4.9 fail Read more"]);
  // 参照先に入力欄があると、その値が名前に入る。kikori は計算しないので、要確認にする。
  assert.deepEqual(at("#by-control"), ["2.4.4 review Read more", "2.4.9 review Read more"]);
  assert.deepEqual(result.findings.find((f) => f.selector === "#by-control")?.details?.uncertain, ["labelledby"]);
});

test("2.4.4 / 2.4.9: 要確認のリンクが上限を埋めても、後ろの不適合のリンクを報告する", async () => {
  const result = await checkLinkPurpose({ url: fixture("rv-link-cap.html") });
  assert.deepEqual(of(result, "2.4.4", "#last").map((f) => f.severity), ["fail"]);
  assert.equal(new Set(result.findings.filter((f) => f.severity === "review").map((f) => f.selector)).size, 30);
  assert.match((result.notes ?? []).join("\n"), /要確認.*31 件/);
});

describe("実験的な機能を有効にしたとき: states, extra-reviews, ja-reading, time-limits", () => {
  before(() => setWebSettings({ ...original, experimental: ["states", "extra-reviews", "ja-reading", "time-limits"] }));
  after(() => setWebSettings(original));

test("L-link_purpose: 500 件で打ち切ったら、2.4.4 と 2.4.9 を確かめたことにしない", async () => {
  const result = await checkLinkPurpose({ url: fixture("a8-l2-many-links.html") });
  assert.ok(!result.checked.includes("2.4.4") && !result.checked.includes("2.4.9"), JSON.stringify(result.checked));
  assert.ok(result.notes?.some((note) => note.includes("2.4.4")), JSON.stringify(result.notes));
});

test("L-sharedTitles: 空白の違いだけの題名は、同じ題名にまとめる", () => {
  const groups = sharedTitles([
    { url: "https://e.test/a", title: "Foo\u00a0Bar" },
    { url: "https://e.test/b", title: "Foo  Bar " },
  ]);
  assert.deepEqual(groups, [{ title: "Foo Bar", urls: ["https://e.test/a", "https://e.test/b"] }]);
});
});
