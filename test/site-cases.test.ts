import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { lang, setLang } from "../packages/core/src/i18n.js";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { type PageSnapshot, type SiteResult, auditSite, comparePages, takeSnapshot } from "../packages/core/src/web/checks/site.js";
import { type UrlResult, auditUrls, listSiteUrls, resolveDuplicates } from "../packages/core/src/web/checks/urls.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { MAX_CRAWLED, collectSiteUrls, isDisallowed, parseRobots, parseSitemap } from "../packages/core/src/web/siteScope.js";
import { serveFixtures } from "./helpers/fixture-server.js";
import { HANG, TEST_TIMEOUT, fixture, fixtures, hangingAtKeyboardFocus, linesOf, of, page, pageJa, result, serveRoutes } from "./helpers/support.js";

const openServer = serveFixtures("page");

const served = serveFixtures();

// 閃光とメディアの検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();

const at = (name: string): string => `${served.origin}/${name}`;

/** サイトの候補を集めるためのサーバー。robots.txt は 503、sitemap は 5001 件、/missing は 404、#ready は起点のページにだけある。 */
async function site(run: (origin: string) => Promise<void>): Promise<void> {
  const page = (body: string): string => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>p</title></head><body>${body}</body></html>`;
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    if (path === "/robots.txt") return void res.writeHead(503).end("busy");
    if (path === "/sitemap.xml") {
      const locs = Array.from({ length: 5001 }, (_, i) => `<url><loc>http://${req.headers.host}/p${i}</loc></url>`).join("");
      return void res.writeHead(200, { "content-type": "application/xml" }).end(`<urlset>${locs}</urlset>`);
    }
    if (path === "/") return void res.writeHead(200, { "content-type": "text/html" }).end(page('<p id="ready">起点</p><a href="/a">A</a> <a href="/missing">ない</a>'));
    if (path === "/a") return void res.writeHead(200, { "content-type": "text/html" }).end(page('<p>A のページ</p><a href="/b">B</a>'));
    if (path === "/b") return void res.writeHead(200, { "content-type": "text/html" }).end(page("<p>B のページ</p>"));
    res.writeHead(404, { "content-type": "text/html" }).end(page("<p>ありません</p>"));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const PLAIN = fixture("md5-plain.html");

const pagesOf = (result: SiteResult): SitePage[] => result.pages as SitePage[];

/** 検査できなかったページの印と、URL が変わった検査の一覧を含む、audit_site のページごとの結果。 */
type SitePage = SiteResult["pages"][number] & { audited?: boolean; error?: string; urlChanges?: { check: string; from: string; to: string }[] };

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

test("M-60: audit_site は、ログアウトなどの URL と robots.txt が拒む URL を開かず、理由を付けて crawl.unvisited に挙げる", async () => {
  await serveRoutes(
    (path) => {
      if (path === "/robots.txt") return { type: "text/plain", body: "User-agent: *\nDisallow: /private/\n" };
      if (path === "/") return { body: pageJa('<h1>起点</h1><a href="/a">A</a> <a href="/account/logout">出る</a> <a href="/private/x">非公開</a>') };
      return { body: pageJa(`<h1>${path}</h1>`) };
    },
    async (origin, seen) => {
      const result = await auditSite({ url: `${origin}/`, maxPages: 5, motion: false });
      const reasons = Object.fromEntries(result.crawl.unvisited.map((each) => [new URL(each.url).pathname, each.reason]));
      assert.equal(reasons["/account/logout"], "unsafe", JSON.stringify(result.crawl.unvisited));
      assert.equal(reasons["/private/x"], "robots", JSON.stringify(result.crawl.unvisited));
      assert.ok(!seen.includes("/account/logout") && !seen.includes("/private/x"), JSON.stringify(seen));
      assert.ok(seen.includes("/a"), JSON.stringify(seen));
    },
  );
});

test("M-62、M-63: list_site_urls の caution が、区切りや大文字、エンコードされた語、あとで見た名前にも当たる", async () => {
  await serveRoutes(
    (path) => {
      if (path !== "/") return { body: pageJa(`<h1>${path}</h1>`) };
      return {
        body: pageJa(
          [
            '<a href="/session/end"><svg width="16" height="16"></svg></a>',
            '<a href="/session/end">Log out</a>',
            '<a href="/users/sign_out">サインアウト以外の文言</a>',
            '<a href="/doLogout">出る</a>',
            `<a href="/${encodeURIComponent("ログアウト")}">出る</a>`,
            '<a href="/bye"><img src="x.png" alt="ログアウト"></a>',
            '<a href="/news">お知らせ</a>',
          ].join(" "),
        ),
      };
    },
    async (origin, seen) => {
      const result = await listSiteUrls({ url: `${origin}/`, sources: ["links"], depth: 2 });
      const marked = new Map((result.urls ?? []).map((candidate) => [decodeURIComponent(new URL(candidate.url).pathname), candidate.caution === true]));
      for (const path of ["/session/end", "/users/sign_out", "/doLogout", "/ログアウト", "/bye"]) assert.equal(marked.get(path), true, `${path}: ${JSON.stringify([...marked])}`);
      assert.equal(marked.get("/news"), false);
      // 印の付いた URL は、リンクを集めるためにも開かない。
      for (const path of ["/session/end", "/users/sign_out", "/doLogout", "/bye"]) assert.ok(!seen.includes(path), `${path} was opened`);
    },
  );
});

test("M-06: shadow root、area、SVG の a を集め、2000 件で打ち切ったことを注記する", async () => {
  const found = await collectSiteUrls({ url: fixture("a6-shadow-links.html"), sources: ["links"], depth: 1 });
  const urls = found.candidates.map((candidate) => candidate.url);
  assert.ok(urls.some((url) => url.includes("a6-shadow-target.html")), JSON.stringify(urls));
  assert.ok(urls.some((url) => url.includes("a6-area-target.html")), JSON.stringify(urls));
  assert.ok(urls.some((url) => url.includes("a6-svg-target.html")), JSON.stringify(urls));

  const cut = await collectSiteUrls({ url: fixture("a6-link-cut.html"), sources: ["links"], depth: 1 });
  assert.ok(cut.notes.some((note) => note.includes("2000")));
});

test("B-4: 有効なリンクがちょうど 2000 件で、後ろの無効な SVG リンクでは打ち切りにしない", async () => {
  const found = await collectSiteUrls({ url: fixture("a6-link-exact-2000.html"), sources: ["links"], depth: 1 });
  const pages = found.candidates.filter((candidate) => candidate.url.includes("a6-page-"));
  // 候補の上限 (500 件、起点のページを含む) まで、有効なリンクだけで埋まる。
  assert.equal(pages.length, 499);
  assert.ok(!found.notes.some((note) => note.includes("2000")), JSON.stringify(found.notes));
});

test("M-38: どのページにも当てなかった判断を、黙って捨てずに注記する", async () => {
  const page = fixture("a6-plain-page.html");
  const elsewhere = fixture("a6-not-in-the-list.html");
  const result = await auditUrls({
    urls: [page],
    motion: false,
    judgments: [
      { url: page, id: "1.1.1", verdict: "unsure", reason: "材料だけでは決められない。" },
      { url: elsewhere, id: "1.1.1", verdict: "pass", reason: "一覧にないページへの判断。" },
    ],
  });
  assert.ok(result.notes.some((note) => note.includes("1 件") && note.includes("a6-not-in-the-list.html")), JSON.stringify(result.notes));
  // 当てた判断は、これまでどおり反映する (unsure は要確認になる)。
  const row = result.pages[0]?.criteria?.find((c) => c.id === "1.1.1");
  assert.equal(row?.status, "review", JSON.stringify(row));
});

test("M-42: list_site_urls が、候補に加えなかった URL を理由とともに返す", async () => {
  await site(async (origin) => {
    const long = `${origin}/${"x".repeat(2100)}`;
    const result = await listSiteUrls({ url: `${origin}/`, sources: ["links"], depth: 1, urls: ["http://other.invalid/listed", `${origin}/report.pdf`, long, `${origin}/a`] });
    const reasons = (result.rejected ?? []).map((each) => each.reason).sort();
    assert.deepEqual(reasons, ["file-type", "out-of-scope", "too-long"], JSON.stringify(result.rejected));
    assert.ok(result.notes.some((note) => note.includes("3 件は、候補に加えていません")), JSON.stringify(result.notes));
  });
});

test("M-43: 開けなかったページを理由ごとに注記して crawled に数えず、waitForSelector は起点にだけ使う", async () => {
  await site(async (origin) => {
    const result = await listSiteUrls({ url: `${origin}/`, sources: ["links"], depth: 2, waitForSelector: "#ready" });
    const paths = (result.urls ?? []).map((candidate) => new URL(candidate.url).pathname).sort();
    // /a には #ready がない。待つ要素を全ページに当てると /a を開けず、その先の /b を見つけられなかった。
    assert.ok(paths.includes("/b"), JSON.stringify(paths));
    assert.ok(result.notes.some((note) => note.includes("1 ページは、開けませんでした")), JSON.stringify(result.notes));
  });
});

test("M-44: robots.txt を読めなかったことと、sitemap の件数の上限で打ち切ったことを注記する", async () => {
  await site(async (origin) => {
    const result = await listSiteUrls({ url: `${origin}/`, sources: ["sitemap"] });
    assert.ok(result.notes.some((note) => note.includes("robots.txt を読めませんでした") && note.includes("HTTP 503")), JSON.stringify(result.notes));
    assert.ok(result.notes.some((note) => note.includes("5000 件読んだところで打ち切りました")), JSON.stringify(result.notes));
  });
});

test("M-25: name や autocomplete のない入力欄だけのページを、3.3.7 の該当なしにも checked にもしない", async () => {
  const one = await takeSnapshot({ url: fixture("a6-unkeyed-fields.html") });
  assert.deepEqual(one.formFields, []);
  const compared = comparePages([one, { ...one, url: `${one.url}?step=2` }]);
  assert.ok(!compared.inapplicable?.includes("3.3.7"), JSON.stringify(compared.inapplicable));
  assert.ok(!compared.checked.includes("3.3.7"), JSON.stringify(compared.checked));
  assert.ok(compared.notes?.some((note) => note.includes("3.3.7") && note.includes("合わせて 4 個")), JSON.stringify(compared.notes));
});

test("M-25: ラジオボタンだけのページでも、同じ name の欄を複数のページで比べる", async () => {
  const one = await takeSnapshot({ url: fixture("a6-radio-fields.html") });
  const compared = comparePages([one, { ...one, url: `${one.url}?step=2` }]);
  assert.ok(!compared.inapplicable?.includes("3.3.7"), JSON.stringify(compared.inapplicable));
  assert.ok(compared.checked.includes("3.3.7"), JSON.stringify(compared.checked));
  assert.ok(compared.findings.some((f) => f.sc.id === "3.3.7" && f.details?.field === "delivery"), JSON.stringify(compared.findings));
});

test("R2-04: caution は語の切れ目で見る。パスと名前をつないで当てない", async () => {
  const links = [
    // 当たらないもの
    ['/blog', "Outdoor tips"],
    ['/catalog', "Outlet sale"],
    ['/changelog', "Out now: v2"],
    ['/sign-offers', "Offers"],
    ['/catalog-outlet', "Outlet"],
    ['/dialogs', "Dialog Out of the box"],
    ['/press', "Blog outreach"],
    // 当たるもの
    ['/session/end', "Log out"],
    ['/doLogout', "Exit"],
    ['/users/sign_out', "Bye"],
    ['/account/delete', "Account"],
    ['/bye', "Sign off"],
    [`/${encodeURIComponent("ログアウト")}`, "出る"],
    ['/withdrawal', "Money"],
    ['/deleteaccount', "Account"],
    ['/userlogout', "Exit"],
    ['/policy', "Cancellation"],
  ];
  await serveRoutes(
    (path) => (path === "/" ? { body: page(`<h1>Top</h1>${links.map(([href, name]) => `<a href="${href}">${name}</a>`).join(" ")}`) } : { body: page(`<h1>${path}</h1>`) }),
    async (origin, seen) => {
      const result = await listSiteUrls({ url: `${origin}/`, sources: ["links"], depth: 2 });
      const marked = new Map((result.urls ?? []).map((candidate) => [new URL(candidate.url).pathname, candidate.caution === true]));
      for (const path of ["/blog", "/catalog", "/changelog", "/sign-offers", "/catalog-outlet", "/dialogs", "/press"]) {
        assert.equal(marked.get(path), false, `${path}: ${JSON.stringify([...marked])}`);
        assert.ok(seen.includes(path), `${path} was not opened: ${JSON.stringify(seen)}`);
      }
      for (const path of ["/session/end", "/doLogout", "/users/sign_out", "/account/delete", "/bye", `/${encodeURIComponent("ログアウト")}`, "/withdrawal", "/deleteaccount", "/userlogout", "/policy"]) {
        assert.equal(marked.get(path), true, `${path}: ${JSON.stringify([...marked])}`);
        assert.ok(!seen.includes(path), `${path} was opened: ${JSON.stringify(seen)}`);
      }
    },
  );
});

test("R2-02、R2-13: 開けなかったページも、開くページの数の上限に数える。理由には HTTP の状態を書く", async () => {
  const links = Array.from({ length: 45 }, (_, i) => `<a href="/gone${i}">p${i}</a>`).join(" ");
  await serveRoutes(
    (path) => (path === "/" ? { body: page(`<h1>Top</h1>${links}`) } : { status: 404, body: page("<h1>Not found</h1>") }),
    async (origin, seen) => {
      const result = await listSiteUrls({ url: `${origin}/`, sources: ["links"], depth: 2 });
      const tried = seen.filter((path) => path.startsWith("/gone")).length;
      // 起点を含めて MAX_CRAWLED ページまで。
      assert.ok(tried <= MAX_CRAWLED - 1, `tried ${tried}`);
      assert.ok(result.notes.some((note) => note.includes(`${MAX_CRAWLED} ページまで`)), JSON.stringify(result.notes));
      assert.ok(result.notes.some((note) => note.includes("開けませんでした") && note.includes("HTTP 404")), JSON.stringify(result.notes));
      assert.ok(!result.notes.some((note) => note.includes("crawled")), JSON.stringify(result.notes));
    },
  );
});

test("R2-06: audit_site は、URL が無害に見えても、ログアウトや削除を思わせる名前のリンクを開かない", async () => {
  await serveRoutes(
    (path) => (path === "/" ? { body: page('<h1>Top</h1><a href="/about">About</a> <a href="/session/end">Log out</a> <a href="/items/42/x">Delete</a>') } : { body: page(`<h1>${path}</h1><main><p>hi</p></main>`) }),
    async (origin, seen) => {
      const result = await auditSite({ url: `${origin}/`, maxPages: 5, motion: false });
      const reasons = Object.fromEntries(result.crawl.unvisited.map((each) => [new URL(each.url).pathname, each.reason]));
      assert.equal(reasons["/session/end"], "unsafe", JSON.stringify(result.crawl.unvisited));
      assert.equal(reasons["/items/42/x"], "unsafe", JSON.stringify(result.crawl.unvisited));
      assert.ok(!seen.includes("/session/end") && !seen.includes("/items/42/x"), JSON.stringify(seen));
      assert.ok(seen.includes("/about"), JSON.stringify(seen));
    },
  );
});

test("R2-08: audit_site は、robots.txt を読めなかったことを注記する", async () => {
  await serveRoutes(
    (path) => {
      if (path === "/robots.txt") return { status: 503, type: "text/plain", body: "busy" };
      if (path === "/") return { body: page('<h1>Top</h1><a href="/about">About</a>') };
      return { body: page(`<h1>${path}</h1>`) };
    },
    async (origin) => {
      const result = await auditSite({ url: `${origin}/`, maxPages: 2, motion: false });
      assert.ok(result.notes?.some((note) => note.includes("robots.txt を読めませんでした") && note.includes("HTTP 503")), JSON.stringify(result.notes));
    },
  );
});

test("R2-09: ちょうど 5000 行で末尾に改行のある robots.txt を、打ち切ったことにしない", () => {
  const lines = ["User-agent: *", ...Array.from({ length: 4999 }, () => "# c")];
  assert.equal(parseRobots(`${lines.join("\n")}\n`).truncated, undefined);
  assert.equal(parseRobots(`${lines.join("\r\n")}\r\n`).truncated, undefined);
  assert.equal(parseRobots(`${[...lines, "Disallow: /x"].join("\n")}\n`).truncated, true);
});

test("R2-12: autocomplete が off でも name のある欄は、手がかりのない欄に数えない", async () => {
  const one = await takeSnapshot({ url: fixture("a7-coupon-field.html") });
  assert.deepEqual(one.formFields, ["coupon"]);
  assert.equal(one.unkeyedFields, 1);
  const compared = comparePages([one, { ...one, url: `${one.url}?step=2` }]);
  assert.ok(compared.notes?.some((note) => note.includes("3.3.7") && note.includes("合わせて 2 個")), JSON.stringify(compared.notes));
  // 名前で比べられる欄は、複数のページにあれば要確認にする。不適合にはしない。
  const coupon = compared.findings.filter((f) => f.sc.id === "3.3.7" && f.details?.field === "coupon");
  assert.deepEqual(coupon.map((f) => f.severity), ["review"], JSON.stringify(compared.findings));
});

test("L-cut-crawl: 上限で開かなかったページは、何ページからリンクされていても 1 つと数える", async () => {
  const page = (body: string): string => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>t</title></head><body>${body}</body></html>`;
  // 起点は 40 ページへリンクし、どのページも同じ /shared へリンクする。開くのは起点を含めて 30 ページまで。
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    const body = path === "/" ? Array.from({ length: 40 }, (_, i) => `<a href="/p${i}">p${i}</a>`).join(" ") : '<a href="/shared">Shared</a>';
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page(body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const result = await listSiteUrls({ url: `${origin}/`, sources: ["links"], depth: 3 });
    // 開かなかったのは /p29 から /p39 の 11 ページと /shared の 1 ページ。/shared を 29 回数えない。
    assert.ok(result.notes.some((note) => note.includes("12 ページは開いておらず")), JSON.stringify(result.notes));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("L-cut-site: 3.2.4 と 3.3.7 の指摘を上限で切ったら、総数を注記に書く", async () => {
  const pages = [await takeSnapshot({ url: fixture("a8-l1-nav-a.html") }), await takeSnapshot({ url: fixture("a8-l1-nav-b.html") })];
  const result = comparePages(pages);
  assert.equal(result.findings.filter((f) => f.sc.id === "3.2.4").length, 20);
  assert.equal(result.findings.filter((f) => f.sc.id === "3.3.7").length, 20);
  assert.ok(result.notes?.some((note) => note.startsWith("3.2.4:") && note.includes("25 件")), JSON.stringify(result.notes));
  assert.ok(result.notes?.some((note) => note.startsWith("3.3.7:") && note.includes("25 件")), JSON.stringify(result.notes));
});

// ---- 通信と安全 ----

test("L-net-robots: robots.txt にそのまま書いた ASCII でない文字の決まりも、% の並びの URL に当てる", () => {
  const robots = parseRobots("User-agent: *\nDisallow: /ログアウト\nDisallow: /%e3%81%82\nAllow: /公開/\nDisallow: /公開/");
  assert.equal(isDisallowed(robots, `https://example.com/${encodeURIComponent("ログアウト")}`), true);
  // 16 進の小文字で書いた決まりも、ブラウザの大文字の % の並びに当てる。
  assert.equal(isDisallowed(robots, `https://example.com/${encodeURIComponent("あ")}`), true);
  // 長さが同じなら Allow を優先する。
  assert.equal(isDisallowed(robots, `https://example.com/${encodeURIComponent("公開")}/a`), false);
  assert.equal(isDisallowed(robots, "https://example.com/other"), false);
});

test("L-net-sitemap: sitemap の接頭辞付きの loc、閉じ括弧の前の空白、数値の文字参照を読む", () => {
  const text = `<?xml version="1.0"?><sm:urlset xmlns:sm="http://www.sitemaps.org/schemas/sitemap/0.9">
    <sm:url><sm:loc>https://example.com/a?x=1&#38;y=2</sm:loc></sm:url>
    <url><loc >https://example.com/&#x30ED;&#12464;</loc ></url>
    <url><loc>https://example.com/c&amp;d&#0;&#xD800;</loc></url>
  </sm:urlset>`;
  assert.deepEqual(parseSitemap(text).locs, ["https://example.com/a?x=1&y=2", "https://example.com/ログ", "https://example.com/c&d&#0;&#xD800;"]);
  assert.equal(parseSitemap('<sm:sitemapindex xmlns:sm="x"><sm:sitemap><sm:loc>https://example.com/s.xml</sm:loc></sm:sitemap></sm:sitemapindex>').index, true);
  // 閉じていない loc で止まる。前から 1 回たどるだけで、長い入力でも遅くならない。
  const started = performance.now();
  parseSitemap(`<loc>${"<sm".repeat(200_000)}`);
  assert.ok(performance.now() - started < 3000);
});

test("L-net-start-page: 起点のページに印が付いていても開くが、そのことを注記に書く", async () => {
  const page = (body: string): string => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>t</title></head><body>${body}</body></html>`;
  const seen: string[] = [];
  const server = createServer((req, res) => {
    seen.push(new URL(req.url ?? "/", "http://x").pathname);
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page('<a href="/about">About</a>'));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const result = await listSiteUrls({ url: `${origin}/account/delete`, sources: ["links"], depth: 1 });
    assert.ok(result.notes.some((note) => note.includes("起点のページには caution の印")), JSON.stringify(result.notes));
    const plain = await listSiteUrls({ url: `${origin}/`, sources: ["links"], depth: 1 });
    assert.ok(!plain.notes.some((note) => note.includes("起点のページには")), JSON.stringify(plain.notes));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("L-net-caution-narrow: list_site_urls の caution に RISKY_LINK_NAME やトグル名を巻き込まず、先のページまでたどる", async () => {
  const page = (body: string): string => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>t</title></head><body>${body}</body></html>`;
  const server = createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://x").pathname;
    const body =
      pathname === "/"
        ? '<a href="/follow-guide">フォロー</a> <a href="/orders">注文履歴</a> <a href="/logout">ログアウト</a>'
        : pathname === "/follow-guide"
          ? '<a href="/follow-detail">詳しい案内</a>'
          : pathname === "/orders"
            ? '<a href="/order-detail">注文の見方</a>'
            : "<p>leaf</p>";
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page(body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const result = await listSiteUrls({ url: `${origin}/`, sources: ["links"], depth: 2 });
    const byPath = new Map((result.urls ?? []).map((each) => [new URL(each.url).pathname, each]));
    assert.equal(byPath.get("/follow-guide")?.caution, undefined);
    assert.equal(byPath.get("/orders")?.caution, undefined);
    assert.equal(byPath.get("/logout")?.caution, true);
    // フォローや注文履歴に caution が付かないので、その先のページまでたどれる。
    assert.ok(byPath.has("/follow-detail"), JSON.stringify([...byPath.keys()]));
    assert.ok(byPath.has("/order-detail"), JSON.stringify([...byPath.keys()]));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("L-net-sitemap-cut: 上限ちょうどのページの loc のあとに、読まない拡張の loc だけが残っても、打ち切りにしない", () => {
  const pages = Array.from({ length: 5000 }, (_, i) => `<url><loc>https://example.com/p${i}</loc></url>`).join("");
  const text = `<urlset xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">${pages}<url><image:image><image:loc>https://example.com/i.png</image:loc></image:image></url></urlset>`;
  const parsed = parseSitemap(text);
  assert.equal(parsed.locs.length, 5000);
  assert.equal(parsed.truncated, undefined);
  assert.equal(parseSitemap(`${text.slice(0, -9)}<url><loc>https://example.com/over</loc></url></urlset>`).truncated, true);
});

test("L-net-sitemap-extensions: 画像、動画、ニュースの拡張の loc は、ページの URL として読まない", () => {
  const text =
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:img="http://www.google.com/schemas/sitemap-image/1.1" xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">' +
    "<url><loc>https://example.com/a</loc><img:image><img:loc>https://example.com/photo</img:loc></img:image>" +
    "<video:video><video:loc>https://example.com/clip</video:loc></video:video></url></urlset>";
  assert.deepEqual(parseSitemap(text).locs, ["https://example.com/a"]);
});

test("3.2.4、3.2.6: ページ全体を包む main の中のフッターも、繰り返し現れるリンクに数える", async () => {
  const snapshot = await takeSnapshot({ url: fixture("a9-site-wrapped-footer.html") });
  const repeated = snapshot.repeatedLinks.map((link) => new URL(link.href).pathname);
  assert.deepEqual(repeated, ["/about", "/contact.html", "/terms.html"]);
  assert.deepEqual(snapshot.repeatedLinks.map((link) => link.region), ["header", "footer", "footer"]);
  assert.deepEqual(snapshot.helpLinks.map((href) => new URL(href).pathname), ["/contact.html"]);
});

test("3.2.4、3.2.6: 区分の中の見出しの header は、画面に固定したヘッダーや、header のないナビがあっても、ページのバナーとみなさない", async () => {
  const fixed = await takeSnapshot({ url: fixture("a9-site-fixed-header.html") });
  assert.deepEqual(fixed.repeatedLinks.map((link) => `${link.region}:${new URL(link.href).pathname}`), ["header:/", "nav:Main:/pricing", "footer:/terms"]);
  const plain = await takeSnapshot({ url: fixture("a9-site-nav-only.html") });
  assert.deepEqual(plain.repeatedLinks.map((link) => `${link.region}:${new URL(link.href).pathname}`), ["nav:Main:/pricing"]);
});

test("3.2.6: 問い合わせのフォルダーの中の入力ページは、ヘルプへの案内に数える", async () => {
  const snapshot = await takeSnapshot({ url: fixture("a9-site-help-forms.html") });
  assert.deepEqual(snapshot.helpLinks.map((href) => new URL(href).pathname), ["/contact/form.html", "/inquiry/contact/input.php"]);
});

test("audit_site: 入力欄のあるページとないページを合わせても、3.3.2 と 3.3.5 を該当しないとしない", { timeout: 300_000 }, async () => {
  const site = await auditSite({ url: `${served.origin}/au-site-noform.html`, urls: [`${served.origin}/au-site-noform.html`, `${served.origin}/au-site-form.html`], level: "AAA", motion: false, media: false });
  assert.equal(site.pages.length, 2);
  for (const id of ["3.3.2", "3.3.5"]) assert.notEqual(site.criteria.find((c) => c.id === id)?.status, "inapplicable", id);
  assert.equal(site.criteria.find((c) => c.id === "3.3.5")?.status, "needs_judgment");
});

// H5
test("3.2.3: 同じページにある同じ名前のナビゲーションどうしは比べず、ほかのページの同じ位置のものと比べる", async () => {
  const a = await takeSnapshot({ url: `${served.origin}/au-site-nav-a.html` });
  const b = await takeSnapshot({ url: `${served.origin}/au-site-nav-b.html` });
  assert.equal(a.navs.filter((nav) => nav.key === "Site").length, 2);
  const compared = comparePages([a, b]);
  assert.deepEqual(of(compared, "3.2.3"), []);
  assert.ok(compared.checked.includes("3.2.3"));
  // ヘッダーのナビゲーションの並びが本当に違えば、不適合にする。
  const c = await takeSnapshot({ url: `${served.origin}/au-site-nav-c.html` });
  const changed = of(comparePages([a, c]), "3.2.3");
  assert.deepEqual(changed.map((f) => `${f.severity} ${f.selector}`), [`fail ${c.navs[0]!.selector}`]);
});

test("3.2.3: 同じ名前のナビゲーションの数がページで違い、組み合わせを決めきれないときは要確認にする", () => {
  const link = (name: string) => ({ name, href: `https://e.test/${name}` });
  const page = (url: string, navs: { name: string; href: string }[][]): PageSnapshot =>
    ({ url, title: url, navs: navs.map((links, i) => ({ key: "Site", named: true, selector: `nav:nth-of-type(${i + 1})`, links })), repeatedLinks: [], internalLinks: [], helpLinks: [], hasSearch: false, hasSitemapLink: false, formFields: [], searchFields: [] }) as unknown as PageSnapshot;
  const compared = comparePages([
    page("https://e.test/1", [[link("a"), link("b"), link("x")], [link("a"), link("b"), link("y")]]),
    page("https://e.test/2", [[link("b"), link("a")]]),
  ]);
  assert.deepEqual(of(compared, "3.2.3").map((f) => `${f.severity} ${f.details?.doubt}`), ["review unmatched-navigation"]);
});

// H6
test("3.2.6: ページだけの補助ナビゲーションが同じリンクを先に繰り返しても、ヘルプの位置が変わったとはしない", async () => {
  const a = await takeSnapshot({ url: `${served.origin}/au-site-help-a.html` });
  const b = await takeSnapshot({ url: `${served.origin}/au-site-help-b.html` });
  assert.deepEqual(of(comparePages([a, b]), "3.2.6"), []);
  // ヘッダーからフッターへ本当に動いたヘルプへの案内は、これまでどおり不適合にする。
  const c = await takeSnapshot({ url: `${served.origin}/au-site-help-c.html` });
  const d = await takeSnapshot({ url: `${served.origin}/au-site-help-d.html` });
  const moved = of(comparePages([c, d]), "3.2.6");
  assert.deepEqual(moved.map((f) => f.severity), ["fail"]);
  assert.deepEqual(moved[0]?.details?.moved, [`${served.origin}/au-site-contact.html`]);
});

test("3.2.6: ヘルプへの案内そのものが繰り返し現れて、どれを比べるか決められないときは要確認にする", () => {
  const link = (name: string) => ({ name, href: `https://e.test/${name}` });
  const page = (url: string, repeated: string[]): PageSnapshot =>
    ({ url, title: url, navs: [], repeatedLinks: repeated.map(link), internalLinks: [], helpLinks: ["https://e.test/contact"], hasSearch: false, hasSitemapLink: false, formFields: [], searchFields: [] }) as unknown as PageSnapshot;
  const compared = comparePages([page("https://e.test/1", ["home", "about", "contact"]), page("https://e.test/2", ["home", "contact", "about", "contact"])]);
  assert.deepEqual(of(compared, "3.2.6").map((f) => `${f.severity} ${f.details?.doubt}`), ["review repeated-help-link"]);
});

// 5: ヘルプへの案内の順は、同じ領域のリンクどうしで比べる。
test("3.2.6: ほかのリンクがパンくずへ移っても、ヘッダーの中で動いていないヘルプへの案内は不適合にしない", async () => {
  const a = await takeSnapshot({ url: `${served.origin}/a2-site-help-a.html` });
  const b = await takeSnapshot({ url: `${served.origin}/a2-site-help-b.html` });
  assert.deepEqual(of(comparePages([a, b]), "3.2.6"), []);
  // ヘッダーからフッターへ移ったヘルプへの案内は、これまでどおり不適合。
  const c = await takeSnapshot({ url: `${served.origin}/a2-site-help-c.html` });
  const moved = of(comparePages([a, c]), "3.2.6");
  assert.equal(moved[0]?.severity, "fail");
  assert.deepEqual(moved[0]?.details?.moved, [`${served.origin}/a2-site-contact.html`]);
});

test("3.2.6: 領域の情報を持たない記録でも、名前のあるナビゲーションから領域を決めて比べる", () => {
  const link = (name: string): { name: string; href: string } => ({ name, href: `https://e.test/${name.toLowerCase()}` });
  const base = { title: "", hasSearch: true, hasSitemapLink: true, hasBreadcrumb: true, hasCurrentMarker: true, formFields: [], searchFields: [], formCount: 0, internalLinks: [] };
  const a: PageSnapshot = {
    ...base,
    url: "https://e.test/",
    title: "Home",
    navs: [{ key: "Main", named: true, selector: "nav", links: [link("Products"), link("Contact")] }],
    repeatedLinks: [link("Products"), link("Contact"), link("Privacy")],
    helpLinks: ["https://e.test/contact"],
  };
  const b: PageSnapshot = {
    ...base,
    url: "https://e.test/products/widget",
    title: "Widget",
    navs: [
      { key: "Main", named: true, selector: "nav", links: [link("Contact")] },
      { key: "Breadcrumb", named: true, selector: "nav.bc", links: [link("Products")] },
    ],
    repeatedLinks: [link("Contact"), link("Products"), link("Privacy")],
    helpLinks: ["https://e.test/contact"],
  };
  assert.deepEqual(of(comparePages([a, b]), "3.2.6"), []);
});

// L2-2, L2-4
test("3.2.6: ヘルプへの案内は語として見分け、空の aria-label は名前にしない", async () => {
  const snapshot = await takeSnapshot({ url: `${served.origin}/lo2-site-help-words.html` });
  const found = snapshot.helpLinks.map((href) => href.replace(`${served.origin}/`, "")).sort();
  assert.deepEqual(found, ["lo2-site-center.html", "lo2-site-desk.html", "lo2-site-help.html", "lo2-site-questions.html", "lo2-site-reach.html"]);
  // 空の aria-label は無視され、リンクの名前は中の文字になる (accname 1.2)。
  assert.equal(snapshot.repeatedLinks.find((link) => link.href.endsWith("/lo2-site-reach.html"))?.name, "Contact us");
});

// L6-2, L6-3
test("3.2.6: ヘルプの語は、リンクの名前と URL のパスとクエリで見る。ホスト名では見ない。電話とメールのリンクは連絡先に数える", async () => {
  const snapshot = await takeSnapshot({ url: `${openServer.origin}/lo6-site-host.html` });
  assert.deepEqual([...snapshot.helpLinks].sort(), ["https://support.example.com/faq", "mailto:office@example.com", "tel:+81-3-0000-0000"]);
  // 電話とメールのリンクも、繰り返し現れるリンクとして並びの比較に入る。
  const hrefs = snapshot.repeatedLinks.map((link) => link.href);
  assert.ok(hrefs.includes("tel:+81-3-0000-0000") && hrefs.includes("mailto:office@example.com"), JSON.stringify(hrefs));
});

test("3.2.6: 電話番号のリンクがページによって別の位置に並ぶと、不適合にする", async () => {
  const pages = [await takeSnapshot({ url: `${openServer.origin}/lo6-site-tel-a.html` }), await takeSnapshot({ url: `${openServer.origin}/lo6-site-tel-b.html` })];
  const result = comparePages(pages);
  assert.ok(result.checked?.includes("3.2.6"), JSON.stringify(result.checked));
  const help = of(result, "3.2.6");
  assert.equal(help.length, 1, JSON.stringify(help));
  assert.equal(help[0]!.severity, "fail");
  assert.deepEqual(help[0]!.details?.moved, ["tel:+81-3-0000-0000"]);
  // 電話のリンクは、3.2.4 の名前の比較には入れない。
  assert.deepEqual(of(result, "3.2.4"), []);
});

test("空白だけの aria-label は、サイトの URL を集めるときの名前にならない。退会のリンクに印を付ける", { timeout: 120_000 }, async () => {
  const collected = await collectSiteUrls({ url: `${openServer.origin}/lo6-empty-label.html`, sources: ["links"], depth: 1 });
  const logout = collected.candidates.find((candidate) => candidate.url.endsWith("/lo6-session.html"));
  assert.equal(logout?.caution, true, JSON.stringify(logout));
});

test("着いた先: 読み込みのときにスクリプトが URL を書き換えても、転送とみなさず、読み込んだ文書の URL を着いた先にする", async () => {
  const url = fixture("lo5-replace-at-load.html");
  const snapshot = await takeSnapshot({ url });
  assert.equal(snapshot.landedAt, url);
});

test("audit_urls: 時間の上限は呼び出しの全体で 1 つ。上限で検査しなかった URL は not_audited で、開けなかったとはしない", TEST_TIMEOUT, async () => {
  const result = await hangingAtKeyboardFocus(() => auditUrls({ urls: [HANG, PLAIN], motion: false }));
  assert.deepEqual(
    result.pages.map((page) => page.outcome),
    ["audited", "not_audited"],
  );
  const [first, second] = result.pages;
  // 1 つ目の URL は、打ち切った検査を除いて結果が残る。
  assert.ok(first?.findings?.some((finding) => finding.sc.id === "1.1.1" && finding.severity === "fail"));
  assert.deepEqual(first?.incomplete?.map((each) => each.check), ["keyboard_focus", "interaction", "link_purpose"]);
  assert.match((first?.notes ?? []).join("\n"), /keyboard_focus.*時間の上限/);
  assert.equal(second?.reason, "deadline");
  assert.equal(result.summary.pages.could_not_open, 0);
  // 上限は、予算の既定の 15 分に、1 ページ分の 10 分を足した 25 分。
  assert.match(result.notes.join("\n"), /呼び出しの時間の上限 \(25 分\) に達したので、1 件の URL は検査していません/);
});

test("audit_site: 時間の上限は呼び出しの全体で 1 つ。上限で検査しなかったページは、検査していないページとして残す", TEST_TIMEOUT, async () => {
  const result = await hangingAtKeyboardFocus(() => auditSite({ url: HANG, urls: [PLAIN], motion: false }));
  assert.equal(result.pages.length, 2);
  const [first, second] = result.pages;
  // 起点のページは検査した。打ち切った検査を除いて、指摘が残る。
  assert.equal(first?.audited, true);
  assert.ok(first?.findings.some((finding) => finding.sc.id === "1.1.1" && finding.severity === "fail"));
  assert.deepEqual(first?.incomplete?.map((each) => each.check), ["keyboard_focus", "interaction", "link_purpose"]);
  // 2 ページ目は、時間がないので検査していない。失敗したとはしない。
  assert.equal(second?.audited, false);
  assert.equal(second?.outOfTime, true);
  const notes = (result.notes ?? []).join("\n");
  assert.match(notes, /呼び出しの時間の上限 \(25 分\) を使い切ったため、1 ページは検査していません/);
  assert.doesNotMatch(notes, /検査の途中で失敗した/);
  assert.notEqual(result.conformance.verdict, "no_failure_found");
});

test("URL が検査の間に変わったら、audit_site も audit_urls と同じく要確認に下げる", async () => {
  const site = await auditSite({ url: at("md3-moving.html"), urls: [at("md3-moving.html")], level: "A", motion: false });
  const page = pagesOf(site)[0]!;
  const noAlt = page.findings.filter((f) => f.sc.id === "1.1.1" && f.selector === "#no-alt");
  assert.ok(noAlt.length > 0);
  for (const finding of noAlt) assert.equal(finding.severity, "review");
  assert.ok((page.urlChanges ?? []).length > 0, "URL が変わった検査を、ページごとに示す");

  const urls = await auditUrls({ urls: [at("md3-moving.html")], level: "A", motion: false });
  const audited = urls.pages[0]!;
  assert.equal(audited.outcome, "audited");
  for (const finding of (audited.findings ?? []).filter((f) => f.sc.id === "1.1.1")) assert.equal(finding.severity, "review");
  assert.ok((audited.urlChanges ?? []).length > 0);
});

test("audit_site の説明は、ページではなくサイトについて書く", async () => {
  const before = lang();
  setLang("en");
  try {
    const site = await auditSite({ url: at("md3-site-ok.html"), urls: [at("md3-site-ok.html")], level: "A", motion: false });
    assert.equal(site.conformance.verdict, "nonconformant");
    assert.doesNotMatch(site.conformance.explanation, /The page does not conform/);
    assert.match(site.conformance.explanation, /audited pages do not conform/);
    const page = await auditPage({ url: at("md3-site-ok.html"), level: "A", motion: false });
    assert.match(page.conformance.explanation, /The page does not conform/);
  } finally {
    setLang(before);
  }
});

test("3.2.3: ページ送りのナビゲーションは、並び順を比べず、不適合にしない", () => {
  const blog = "https://e.test/blog/";
  const link = (n: number, name?: string) => ({ name: name ?? String(n), href: `${blog}page/${n}` });
  const main = { key: "Main", selector: "nav", links: [{ name: "Home", href: "https://e.test/" }, { name: "Blog", href: blog }] };
  const page = (url: string, pages: { name: string; href: string }[]): PageSnapshot => ({
    url,
    title: url,
    navs: [main, { key: "Pagination", selector: "nav.p", links: pages }],
    repeatedLinks: [],
    internalLinks: [],
    helpLinks: [],
    hasSearch: false,
    hasSitemapLink: false,
    formFields: [],
    searchFields: [],
  } as unknown as PageSnapshot);
  const compared = comparePages([
    page(`${blog}page/1`, [link(2), link(3), link(4), link(5), link(10), link(2, "Next")]),
    page(`${blog}page/5`, [link(4, "Previous"), link(1), link(3), link(4), link(6), link(7), link(10), link(6, "Next")]),
  ]);
  assert.deepEqual(of(compared, "3.2.3"), []);
  assert.ok(compared.checked.includes("3.2.3"));
});

test("3.2.3: 名前のないナビゲーションは、位置ではなくリンクの重なりで組み合わせ、aria-labelledby の名前を先に使う", async () => {
  const p1 = await takeSnapshot({ url: `${served.origin}/rv-site-p1.html` });
  const p5 = await takeSnapshot({ url: `${served.origin}/rv-site-p5.html` });
  // aria-labelledby の id をすべて読み、aria-label より先に使う。
  assert.ok(p1.navs.some((nav) => nav.key === "Blog archive"));
  assert.ok(p5.navs.some((nav) => nav.key === "Blog archive"));
  const compared = comparePages([p1, p5]);
  assert.deepEqual(of(compared, "3.2.3").map((f) => `${f.severity} ${f.selector}`), []);
  assert.ok(compared.checked.includes("3.2.3"));

  // 主なナビゲーションの並びが本当に違うときは、これまでどおり不適合にする。
  const swapped = { ...p5, url: `${p5.url}?swapped`, navs: p5.navs.map((nav, index) => (index === 1 ? { ...nav, links: [...nav.links].reverse() } : nav)) };
  assert.deepEqual(of(comparePages([p1, swapped]), "3.2.3").map((f) => f.severity), ["fail"]);
});

test("3.2.3: 名前のないナビゲーションを確かに組み合わせられないときは、要確認にする", () => {
  const link = (name: string) => ({ name, href: `https://e.test/${name}` });
  const page = (url: string, navs: { name: string; href: string }[][]): PageSnapshot =>
    ({ url, title: url, navs: navs.map((links, i) => ({ key: `nav ${i + 1}`, named: false, selector: `nav:nth-of-type(${i + 1})`, links })), repeatedLinks: [], internalLinks: [], helpLinks: [], hasSearch: false, hasSitemapLink: false, formFields: [], searchFields: [] }) as unknown as PageSnapshot;
  // 1 ページ目の 2 つのナビゲーションは、2 ページ目のものと同じだけ重なる。どちらと比べるべきか決められない。
  const compared = comparePages([
    page("https://e.test/1", [[link("a"), link("b"), link("x")], [link("a"), link("b"), link("y")]]),
    page("https://e.test/2", [[link("b"), link("a")]]),
  ]);
  assert.deepEqual(of(compared, "3.2.3").map((f) => f.severity), ["review"]);
});

describe("実験的な機能を有効にしたとき: states, extra-reviews, ja-reading, time-limits", () => {
  before(() => setWebSettings({ ...original, experimental: ["states", "extra-reviews", "ja-reading", "time-limits"] }));
  after(() => setWebSettings(original));

test("L-3.2.6 と article の header: ヘルプはフォルダー名で決めず、区分の中の header はバナーに数えない", async () => {
  const snapshot = await takeSnapshot({ url: fixture("a8-l2-site-links.html") });
  const help = snapshot.helpLinks.map((href) => new URL(href).pathname).sort();
  assert.deepEqual(help, ["/help/index.html", "/support"]);
  const repeated = snapshot.repeatedLinks.map((link) => new URL(link.href).pathname);
  assert.ok(!repeated.some((path) => path.startsWith("/news/") || path.startsWith("/promo/")), JSON.stringify(snapshot.repeatedLinks));
  assert.ok(repeated.includes("/about"), JSON.stringify(snapshot.repeatedLinks));
});

test("L-audit_urls: duplicate_of の指す先を検査していないときは、reason と補足に書く", () => {
  const pages: UrlResult[] = [
    { requestedUrl: "https://e.test/a", outcome: "duplicate_of", finalUrl: "https://e.test/b", duplicateOf: "https://e.test/b" },
    { requestedUrl: "https://e.test/b", outcome: "could_not_open", reason: "x" },
    { requestedUrl: "https://e.test/c", outcome: "duplicate_of", finalUrl: "https://e.test/d", duplicateOf: "https://e.test/d" },
    { requestedUrl: "https://e.test/d", outcome: "duplicate_of", finalUrl: "https://e.test/e", duplicateOf: "https://e.test/e" },
    { requestedUrl: "https://e.test/e", outcome: "audited" },
  ];
  const notes: string[] = [];
  resolveDuplicates(pages, notes);
  assert.match(pages[0]?.reason ?? "", /https:\/\/e\.test\/b/);
  assert.equal(pages[2]?.duplicateOf, "https://e.test/e");
  assert.equal(pages[2]?.reason, undefined);
  assert.equal(notes.length, 1);
});
});

describe("実験的な機能を有効にしたとき: states", () => {
  before(() => setWebSettings({ ...original, experimental: ["states"] }));
  after(() => setWebSettings(original));

test("3.2.6: 同じヘッダーのヘルプは、ページの初めの文章が違っても、動いたとしない", async () => {
  const pages = [await takeSnapshot({ url: fixture("a9-site-inner-header-1.html") }), await takeSnapshot({ url: fixture("a9-site-inner-header-2.html") })];
  for (const page of pages) assert.equal(page.repeatedLinks.find((link) => link.name === "Help")?.region, "header");
  const result = comparePages(pages);
  assert.deepEqual(linesOf(result, "3.2.6"), []);
  assert.ok(result.checked.includes("3.2.6"));
});
});
