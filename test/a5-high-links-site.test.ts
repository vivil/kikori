import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { checkLinkPurpose } from "../packages/core/src/web/checks/links.js";
import { auditSite, comparePages, takeSnapshot, type PageSnapshot } from "../packages/core/src/web/checks/site.js";
import type { CheckResult, Finding } from "../packages/core/src/types.js";

const fixtures = new URL("../../test/fixtures/", import.meta.url);
let server: Server;
let origin: string;

before(async () => {
  server = createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    try {
      const body = await readFile(new URL(`.${path}`, fixtures));
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => server.close());

const at = (name: string): string => `${origin}/${name}`;
const of = (result: CheckResult, sc: string): Finding[] => result.findings.filter((f) => f.sc.id === sc);
const kinds = (result: CheckResult, selector: string): string[] =>
  result.findings
    .filter((f) => f.selector === selector)
    .map((f) => `${f.sc.id}:${f.severity}`)
    .sort();
const detail = (result: CheckResult, selector: string, sc: string): Record<string, unknown> | undefined => result.findings.find((f) => f.selector === selector && f.sc.id === sc)?.details;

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

// H-34
test("3.2.3: フラグメントの違うリンクを同じ行き先にまとめず、現在のページの項目がリンクでなくても不適合にしない", async () => {
  const index = await takeSnapshot({ url: at("a5f-site-frag-index.html") });
  const about = await takeSnapshot({ url: at("a5f-site-frag-about.html") });
  const compared = comparePages([index, about]);
  assert.deepEqual(of(compared, "3.2.3"), []);
  assert.ok(compared.checked.includes("3.2.3"));
  // 巡回に使うリンクは、これまでどおりフラグメントを除く。
  assert.ok(index.internalLinks.every((href) => !href.includes("#")));
});

test("3.2.3: 同じ行き先のリンクを繰り返すナビゲーションは、重複を除いて並びを比べず、不適合にしない", async () => {
  const home = await takeSnapshot({ url: at("a5f-site-dup-home.html") });
  const products = await takeSnapshot({ url: at("a5f-site-dup-products.html") });
  // 繰り返す行き先は名前で見分ける。「Overview」は、どちらのページでも「News」の後ろにある。
  assert.deepEqual(of(comparePages([home, products]), "3.2.3"), []);

  // 1 回だけ現れるリンクの並びが本当に違えば、これまでどおり不適合にする。名前は、比べたリンクの名前を示す。
  const link = (name: string, path: string) => ({ name, href: `https://e.test/${path}` });
  const page = (url: string, links: { name: string; href: string }[]): PageSnapshot =>
    ({ url, title: url, navs: [{ key: "Main", named: true, selector: "nav", links }], repeatedLinks: [], internalLinks: [], helpLinks: [], hasSearch: false, hasSitemapLink: false, formFields: [], searchFields: [] }) as unknown as PageSnapshot;
  const swapped = of(
    comparePages([
      page("https://e.test/1", [link("Products", "p"), link("News", "n"), link("Blog", "b"), link("Overview", "p")]),
      page("https://e.test/2", [link("Blog", "b"), link("News", "n"), link("Overview", "p")]),
    ]),
    "3.2.3",
  );
  assert.deepEqual(swapped.map((f) => f.severity), ["fail"]);
  assert.deepEqual(swapped[0]?.details?.order, ["Blog", "News"]);
  assert.deepEqual(swapped[0]?.details?.expectedOrder, ["News", "Blog"]);

  // 並びの違いが、繰り返す行き先の項目にしかないときは、どれどうしを比べるかを決めきれないので、要確認にする。
  const repeated = of(
    comparePages([
      page("https://e.test/1", [link("Products", "p"), link("News", "n"), link("Overview", "p")]),
      page("https://e.test/2", [link("Overview", "p"), link("News", "n")]),
    ]),
    "3.2.3",
  );
  assert.deepEqual(repeated.map((f) => `${f.severity} ${f.details?.doubt}`), ["review repeated-link"]);
  assert.deepEqual(repeated[0]?.details?.order, ["Overview", "News"]);
});

// H-35
test("3.2.3: 名前のないナビゲーションは組み合わせ全体で確かさを決め、ヘッダーとフッターを比べて不適合にしない", async () => {
  const a = await takeSnapshot({ url: at("a5f-site-pair-a.html") });
  const b = await takeSnapshot({ url: at("a5f-site-pair-b.html") });
  // 共通するリンクの数が同じなら、ページの中での順番が同じもの (ヘッダーどうし、フッターどうし) を組み合わせる。どちらも並びは同じ。
  assert.deepEqual(of(comparePages([a, b]), "3.2.3"), []);
});

test("3.2.3: 同じ名前のナビゲーションの数がページで違うときも、相手を取られた組を確かな組とはしない", () => {
  const link = (name: string) => ({ name, href: `https://e.test/${name}` });
  const page = (url: string, navs: { name: string; href: string }[][]): PageSnapshot =>
    ({ url, title: url, navs: navs.map((links, i) => ({ key: "Site", named: true, selector: `nav:nth-of-type(${i + 1})`, links })), repeatedLinks: [], internalLinks: [], helpLinks: [], hasSearch: false, hasSitemapLink: false, formFields: [], searchFields: [] }) as unknown as PageSnapshot;
  const named = of(
    comparePages([
      page("https://e.test/x", [[link("a"), link("c"), link("b"), link("d")], [link("a"), link("b"), link("c"), link("d")]]),
      page("https://e.test/d", [[link("a"), link("c"), link("b")], [link("a"), link("b"), link("c"), link("d")], [link("z"), link("y")]]),
    ]),
    "3.2.3",
  );
  assert.deepEqual(named.filter((f) => f.severity === "fail"), []);
});

test("3.2.3: 同じ名前で数が同じナビゲーションも、位置の相手がほかのナビゲーションとより多く重なるなら、確かな組とはしない", () => {
  const link = (name: string) => ({ name, href: `https://e.test/${name}` });
  const page = (url: string, navs: { name: string; href: string }[][]): PageSnapshot =>
    ({ url, title: url, navs: navs.map((links, i) => ({ key: "Site", named: true, selector: `nav:nth-of-type(${i + 1})`, links })), repeatedLinks: [], internalLinks: [], helpLinks: [], hasSearch: false, hasSitemapLink: false, formFields: [], searchFields: [] }) as unknown as PageSnapshot;
  const ten = ["l1", "l2", "l3", "l4", "l5", "l6", "l7", "l8", "l9", "l10"];
  // 2 ページ目の 1 つ目は、1 ページ目の 1 つ目と 8 件を共有するが、2 ページ目の 2 つ目は 10 件すべてを共有する。位置だけでは組を決められない。
  const found = of(
    comparePages([
      page("https://e.test/1", [ten.map(link), [link("x"), link("y")]]),
      page("https://e.test/2", [["l2", "l1", "l3", "l4", "l5", "l6", "l7", "l8", "m1", "m2"].map(link), ten.map(link)]),
    ]),
    "3.2.3",
  );
  assert.deepEqual(found.map((f) => `${f.severity} ${f.details?.doubt}`), ["review unmatched-navigation"]);
});

test("3.2.3: フラグメントの付いたページ送りのリンクも、ページ送りとして比べない", async () => {
  const a = await takeSnapshot({ url: at("a5f-site-paged-a.html") });
  const b = await takeSnapshot({ url: at("a5f-site-paged-b.html") });
  const compared = comparePages([a, b]);
  assert.deepEqual(of(compared, "3.2.3"), []);
  assert.match((compared.notes ?? []).join("\n"), /ページ送り/);
});

// 3.2.3: ページごとに中身の変わる名前付きのナビゲーション (前の監査の H11)
test("3.2.3: 「関連記事」のように中身がページで変わるナビゲーションは、不適合にせず要確認にする", async () => {
  const a = await takeSnapshot({ url: at("a5f-site-related-a.html") });
  const b = await takeSnapshot({ url: at("a5f-site-related-b.html") });
  const found = of(comparePages([a, b]), "3.2.3");
  assert.deepEqual(
    found.map((f) => `${f.severity} ${f.details?.doubt}`),
    ["review content-dependent-navigation"],
  );
  assert.match(found[0]?.message ?? "", /Related articles/);
});

// H-25
test("3.2.6: ヘルプへのリンクを見つけられなくても、該当なしとはしない", async () => {
  const a = await takeSnapshot({ url: at("a5f-site-plain-a.html") });
  const b = await takeSnapshot({ url: at("a5f-site-plain-b.html") });
  assert.deepEqual([a.helpLinks, b.helpLinks], [[], []]);
  const compared = comparePages([a, b]);
  assert.ok(!(compared.inapplicable ?? []).includes("3.2.6"), JSON.stringify(compared.inapplicable));
  assert.ok(!compared.checked.includes("3.2.6"));
  assert.match((compared.notes ?? []).join("\n"), /3\.2\.6/);

  const site = await auditSite({ url: at("a5f-site-plain-a.html"), urls: [at("a5f-site-plain-b.html")], level: "A", motion: false });
  assert.equal(site.criteria.find((c) => c.id === "3.2.6")?.status, "not_checked");
});
