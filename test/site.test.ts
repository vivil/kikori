import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { collectEvidence } from "../packages/core/src/web/evidence.js";
import { auditSite, comparePages, type PageSnapshot, type SiteResult } from "../packages/core/src/web/checks/site.js";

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
  assert.equal(cross("2.4.8").length, 4);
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
  assert.equal(finding?.selector, "#safe");
});

test("提示: autocomplete のない個人情報の欄を要確認にし、入力欄がなければ該当なしにする", async () => {
  const contact = await checkPresentation({ url: `${origin}/site/contact.html` });
  assert.ok(contact.findings.some((f) => f.sc.id === "1.3.5" && f.selector === "#mail" && f.details?.hint === "email"));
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
  });
  const repeated = comparePages([page("https://shop.test/cart", ["email", "postal-code"]), page("https://shop.test/pay", ["email", "cc-number"])]);
  const findings = repeated.findings.filter((f) => f.sc.id === "3.3.7");
  assert.equal(findings.length, 1);
  assert.equal(findings[0]?.details?.field, "email");
  assert.ok(repeated.inapplicable?.includes("3.2.6"));

  const none = comparePages([page("https://shop.test/a", []), page("https://shop.test/b", [])]);
  assert.ok(none.inapplicable?.includes("3.3.7"));
});

test("判断材料: 同じ文言のリンクは、行き先の内容が同じかどうかを添える", async () => {
  const evidence = await collectEvidence({ url: `${origin}/links/index.html`, criteria: ["2.4.9", "3.1.1"], screenshot: false });
  const links = evidence.items[0]!.evidence.links as { selector: string; destination?: { title: string; sameContentAsOthers?: boolean } }[];
  const destination = (selector: string) => links.find((link) => link.selector === selector)?.destination;
  assert.equal(destination("#sales")?.title, "営業へのお問い合わせ");
  assert.equal(destination("#sales")?.sameContentAsOthers, false);
  assert.equal(destination("#careers")?.sameContentAsOthers, false);
  assert.equal(destination("#about")?.sameContentAsOthers, true);
  assert.equal(destination("#about-copy")?.sameContentAsOthers, true);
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
