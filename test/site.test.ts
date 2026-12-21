import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { collectEvidence } from "../packages/core/src/web/evidence.js";
import { auditSite, comparePages, takeSnapshot, type PageSnapshot, type SiteResult } from "../packages/core/src/web/checks/site.js";

const fixtures = new URL("../../test/fixtures/", import.meta.url);
let server: Server;
let origin: string;
let result: SiteResult;

before(async () => {
  // リンクをたどる動作は同じオリジンで判定するので、フィクスチャを HTTP で配信する。
  server = createServer(async (req, res) => {
    try {
      const body = await readFile(new URL(`.${new URL(req.url ?? "/", "http://x").pathname}`, fixtures));
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  result = await auditSite({ url: `${origin}/site/index.html`, level: "AAA" });
});

after(() => server.close());

const cross = (sc: string) => result.crossPage.findings.filter((f) => f.sc.id === sc);
const status = (id: string): string | undefined => result.criteria.find((c) => c.id === id)?.status;

test("サイト: 起点のページからリンクをたどって検査する", () => {
  assert.deepEqual(
    result.pages.map((p) => p.url.replace(origin, "")).sort(),
    ["/site/about.html", "/site/contact.html", "/site/index.html", "/site/sitemap.html"],
  );
});

test("サイト: ナビゲーションの並び順の違いを不適合として報告する", () => {
  const [finding] = cross("3.2.3");
  assert.equal(finding?.severity, "fail");
  assert.equal(finding?.details?.page, `${origin}/site/contact.html`);
  assert.deepEqual(finding?.details?.order, ["トップへ戻る", "お問い合わせ", "会社概要"]);
  assert.equal(status("3.2.3"), "fail");
});

test("サイト: 同じ行き先で名前が違うリンクと、重複したタイトルを報告する", () => {
  const names = (cross("3.2.4")[0]?.details?.names as { name: string }[]).map((n) => n.name);
  assert.deepEqual(names.sort(), ["トップへ戻る", "ホーム"]);
  assert.equal(cross("2.4.2")[0]?.details?.title, "会社概要 | サンプル商店");
});

test("サイト: たどり着く手段が 2 つあれば 2.4.5 を指摘せず、現在位置の手がかりがなければ要確認にする", () => {
  assert.equal(cross("2.4.5").length, 0);
  assert.equal(status("2.4.5"), "no_issue_found");
  // 4 ページそれぞれで、不適合ではなく要確認にする。
  assert.equal(cross("2.4.8").length, 4);
  assert.ok(cross("2.4.8").every((finding) => finding.severity === "review"));
  assert.equal(status("2.4.8"), "review");
});

test("サイト: ページごとの指摘も達成基準の状態に反映する", () => {
  assert.equal(result.conformance.verdict, "nonconformant");
  assert.equal(status("1.3.5"), "review");
  assert.equal(result.criteria.length, 86);
});

test("サイト: urls を指定すると、リンクをたどらずその一覧だけを検査する", async () => {
  const two = await auditSite({ url: `${origin}/site/index.html`, urls: [`${origin}/site/about.html`] });
  assert.equal(two.pages.length, 2);
  assert.equal(two.crossPage.findings.length, 0);
  assert.equal(two.criteria.find((c) => c.id === "3.2.3")?.status, "no_issue_found");
});

test("フォーカス: フォーカスしただけでページが移動する欄を報告する", async () => {
  const focus = await checkKeyboardFocus({ url: `${origin}/focus-jump.html` });
  const finding = focus.findings.find((f) => f.sc.id === "3.2.1");
  assert.equal(finding?.severity, "fail");
  // 移動は止めているので、移動を始めた欄そのものを指せる。
  assert.equal(finding?.selector, "#jumper");
  assert.equal(focus.data?.completedCycle, true);
});

test("提示: autocomplete のない個人情報の欄を要確認にし、入力欄がなければ該当なしにする", async () => {
  const contact = await checkPresentation({ url: `${origin}/site/contact.html` });
  const mail = contact.findings.find((f) => f.sc.id === "1.3.5" && f.selector === "#mail");
  assert.equal(mail?.details?.hint, "email");
  assert.equal(mail?.severity, "review");
  const home = await checkPresentation({ url: `${origin}/site/index.html` });
  assert.ok(home.inapplicable?.includes("3.3.1"));
});

test("サイト: 問い合わせへの案内の位置がページによって違うと、不適合として報告する", () => {
  const [finding] = cross("3.2.6");
  assert.equal(finding?.severity, "fail");
  assert.equal(finding?.details?.page, `${origin}/site/contact.html`);
  assert.equal(status("3.2.6"), "fail");
});

test("サイト: 同じ入力欄が複数のページにあると、再入力の確認を求める", () => {
  const page = (url: string, formFields: string[], helpLinks: string[] = []): PageSnapshot => ({
    url,
    title: url,
    navs: [],
    repeatedLinks: [],
    internalLinks: [],
    hasSearch: false,
    hasSitemapLink: false,
    hasBreadcrumb: false,
    hasCurrentMarker: false,
    helpLinks,
    formFields,
    searchFields: [],
    formCount: 0,
  });
  const repeated = comparePages([page("https://shop.test/cart", ["email", "postal-code"]), page("https://shop.test/pay", ["email", "cc-number"])]);
  const findings = repeated.findings.filter((f) => f.sc.id === "3.3.7");
  assert.equal(findings.length, 1);
  assert.equal(findings[0]?.details?.field, "email");
  // ヘルプへのリンクが見つからなくても、該当なしとはしない。調べていないものとする。
  assert.ok(!repeated.inapplicable?.includes("3.2.6"));
  assert.ok(!repeated.checked.includes("3.2.6"));

  const none = comparePages([page("https://shop.test/a", []), page("https://shop.test/b", [])]);
  assert.ok(none.inapplicable?.includes("3.3.7"));
});

test("判断材料: 同じ文言のリンクは、行き先の主な内容の抜粋と、文字が同じかどうかを添える", async () => {
  const evidence = await collectEvidence({ url: `${origin}/links/index.html`, criteria: ["2.4.9", "3.1.1"], screenshot: false });
  const links = evidence.items[0]!.evidence.links as { selector: string; destination?: { title: string; mainContent: string; mainTextComparedWithOthers?: string } }[];
  const destination = (selector: string) => links.find((link) => link.selector === selector)?.destination;
  assert.equal(destination("#sales")?.title, "営業へのお問い合わせ");
  assert.equal(destination("#sales")?.mainTextComparedWithOthers, "wording-differs");
  assert.equal(destination("#careers")?.mainTextComparedWithOthers, "wording-differs");
  assert.notEqual(destination("#sales")?.mainContent, destination("#careers")?.mainContent);
  assert.equal(destination("#about")?.mainTextComparedWithOthers, "identical");
  assert.equal(destination("#about-copy")?.mainTextComparedWithOthers, "identical");
  assert.equal(destination("#about")?.mainContent, "会社概要 私たちは、道具を作る会社です。");
  assert.match(evidence.items[0]!.unsureWhen ?? "", /destination/);

  // 別の lang 属性が付いた段落は、ページの言語の判断材料に含めない。
  const language = evidence.items[1]!.evidence as { textInPageLanguage: string; partsWithOwnLang: string[] };
  assert.doesNotMatch(language.textInPageLanguage, /English/);
  assert.match(language.textInPageLanguage, /お問い合わせ/);
  assert.deepEqual(language.partsWithOwnLang, ["en"]);
});

test("判断材料: 2.4.2 では、同じオリジンのほかのページのタイトルと比べる", async () => {
  const about = await collectEvidence({ url: `${origin}/site/about.html`, criteria: ["2.4.2"], screenshot: false });
  const evidence = about.items[0]!.evidence as { otherPagesOnSite: { url: string; title: string }[]; sameTitleAs?: string[] };
  assert.ok(evidence.otherPagesOnSite.some((page) => page.title === "ホーム | サンプル商店"));
  // サイトの検査と同じく、違うページに付いた同じタイトルを挙げる。
  assert.deepEqual(evidence.sameTitleAs, [`${origin}/site/contact.html`]);
  assert.match(about.items[0]!.unsureWhen ?? "", /sameTitleAs/);

  const home = await collectEvidence({ url: `${origin}/site/index.html`, criteria: ["2.4.2"], screenshot: false });
  assert.equal((home.items[0]!.evidence as { sameTitleAs?: string[] }).sameTitleAs, undefined);
});

test("サイト: どのページにもある検索の欄は、再入力の指摘にしない", async () => {
  const pages = [await takeSnapshot({ url: `${origin}/site-search/index.html` }), await takeSnapshot({ url: `${origin}/site-search/guide.html` })];
  // type="text" の欄でも、検索のランドマークの中にあれば検索の欄として扱う。
  assert.deepEqual(pages[0]!.searchFields, [{ name: "q", key: "q", value: "", visible: true }]);
  assert.deepEqual(pages[0]!.formFields, []);
  const compared = comparePages(pages);
  assert.equal(compared.findings.filter((f) => f.sc.id === "3.3.7").length, 0);
  // 検索結果のページを見ていないので、調べたとも、該当なしとも言わない。
  assert.ok(!compared.checked.includes("3.3.7"));
  assert.ok(!compared.inapplicable?.includes("3.3.7"));
  assert.ok(compared.notes?.some((note) => /検索結果のページは検査していない/.test(note)));
});

test("サイト: 検索の欄があっても、手続きの中で繰り返す入力欄は確認を求める", async () => {
  const compared = comparePages([await takeSnapshot({ url: `${origin}/site-process/step1.html` }), await takeSnapshot({ url: `${origin}/site-process/step2.html` })]);
  const findings = compared.findings.filter((f) => f.sc.id === "3.3.7");
  assert.deepEqual(findings.map((f) => [f.severity, f.details?.field]), [["review", "email"]]);
  assert.ok(compared.checked.includes("3.3.7"));
});

test("サイト: 検索結果のページで検索の欄が空なら確認を求め、語が入っていれば指摘しない", async () => {
  const home = await takeSnapshot({ url: `${origin}/site-search/index.html` });
  const empty = comparePages([home, await takeSnapshot({ url: `${origin}/site-search/results-empty.html?q=kikori` })]);
  const [finding, ...rest] = empty.findings.filter((f) => f.sc.id === "3.3.7");
  assert.equal(rest.length, 0);
  assert.equal(finding?.severity, "review");
  assert.equal(finding?.details?.term, "kikori");
  assert.equal(finding?.details?.page, `${origin}/site-search/results-empty.html?q=kikori`);

  const filled = comparePages([home, await takeSnapshot({ url: `${origin}/site-search/results.html?q=kikori` })]);
  assert.equal(filled.findings.filter((f) => f.sc.id === "3.3.7").length, 0);
  assert.ok(filled.checked.includes("3.3.7"));
});

test("サイト: あとからスクリプトで語が入る検索の欄と、隠れた空の検索の欄は、指摘しない", async () => {
  const home = await takeSnapshot({ url: `${origin}/site-search/index.html` });
  for (const name of ["results-late.html", "results-two.html"]) {
    const compared = comparePages([home, await takeSnapshot({ url: `${origin}/site-search/${name}?q=kikori` })]);
    assert.deepEqual(compared.findings.filter((f) => f.sc.id === "3.3.7"), [], name);
    assert.ok(compared.checked.includes("3.3.7"), name);
  }
});

test("サイト: 検索の欄で入れた内容を、あとのページのフォームでもう一度求めると、確認を求める", async () => {
  const pages = [await takeSnapshot({ url: `${origin}/site-booking/search.html` }), await takeSnapshot({ url: `${origin}/site-booking/book.html` })];
  const compared = comparePages(pages);
  const findings = compared.findings.filter((f) => f.sc.id === "3.3.7");
  assert.deepEqual(findings.map((f) => [f.severity, f.details?.field, (f.details?.pages as string[]).length]), [["review", "checkin", 2], ["review", "guests", 2]]);
  assert.ok(compared.checked.includes("3.3.7"));
  // method や action という名前の部品があっても、フォームを数え間違えない。dialog のフォームは数えない。
  assert.deepEqual(pages.map((page) => page.formCount), [1, 1]);
});

test("サイト: 上限で検査しなかったページと、起点にないリンクを、結果に出す", async () => {
  const site = await auditSite({ url: `${origin}/site-crawl/index.html`, maxPages: 3, motion: false });
  assert.deepEqual(site.pages.map((p) => p.url.replace(origin, "")), ["/site-crawl/index.html", "/site-crawl/p1.html", "/site-crawl/p2.html"]);
  assert.equal(site.crawl.stoppedAtMaxPages, true);
  assert.deepEqual(
    site.crawl.unvisited.map((link) => [link.url.replace(origin, ""), link.reason]),
    [
      ["/site-crawl/p3.html", "max_pages"],
      ["/site-crawl/deep.html", "not_on_start_page"],
    ],
  );
  assert.equal(site.crawl.unvisitedCount, 2);
  assert.ok(site.notes?.some((note) => /残りの 1 ページは検査していません/.test(note)));
  assert.ok(site.notes?.some((note) => /起点のページにないリンクを 1 件/.test(note)));
  // 検査しなかったページがあることは、指摘にはしない。
  assert.equal(site.crossPage.findings.filter((f) => /p3|deep/.test(JSON.stringify(f))).length, 0);
});

test("サイト: すべてのリンクを検査できたときは、検査しなかったページを挙げない", () => {
  assert.equal(result.crawl.stoppedAtMaxPages, false);
  assert.deepEqual(result.crawl.unvisited, []);
  assert.equal(result.crawl.formsNotSubmitted, 0);
  assert.ok(!result.notes?.some((note) => /検査していません|たどっていません/.test(note)));
});

test("サイト: フォームは送信せず、送信のあとのページを検査していないことを伝える", async () => {
  const site = await auditSite({ url: `${origin}/site-process/step1.html`, urls: [`${origin}/site-process/step2.html`], motion: false });
  // 検索のフォームと、手順のフォームが、2 ページに 1 つずつある。
  assert.equal(site.crawl.formsNotSubmitted, 4);
  assert.ok(site.notes?.some((note) => /kikori はフォームを送信しません/.test(note)));
  // urls で対象を決めたときは、残りのリンクを挙げない。
  assert.deepEqual(site.crawl.unvisited, []);
});
