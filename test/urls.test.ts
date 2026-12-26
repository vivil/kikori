import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { CheckResult } from "../packages/core/src/types.js";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import {
  auditUrls,
  listSiteUrls,
  lowerChanged,
} from "../packages/core/src/web/checks/urls.js";
import {
  allowingErrorPages,
  watchingUrlChanges,
  withPage,
} from "../packages/core/src/web/page.js";
import {
  getWebSettings,
  setWebSettings,
} from "../packages/core/src/web/settings.js";
import {
  groupCandidates,
  isDisallowed,
  onlySchemeUpgraded,
  parseRobots,
  parseSitemap,
} from "../packages/core/src/web/siteScope.js";
import { patternOf, urlKey } from "../packages/core/src/web/pageUrls.js";

let server: Server;
let other: Server;
let origin: string;
let otherOrigin: string;
const seen: string[] = [];
const otherSeen: string[] = [];

const page = (title: string, body: string): string =>
  `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title></head><body><main><h1>${title}</h1>${body}</main></body></html>`;

const pages: Record<string, () => string> = {
  "/": () =>
    page(
      "トップ",
      `<p><a href="/a">A のページ</a> <a href="/a/?utm_source=mail">A のページ (計測つき)</a> <a href="/b#top">B のページ</a>
       <a href="/account/logout">ログアウト</a> <a href="/private/report">非公開の報告</a> <a href="/deep">深いページ</a>
       <a href="${otherOrigin}/elsewhere">よそのサイト</a> <a href="/files/guide.pdf">手引き (PDF)</a> <a href="/app#/settings">設定の画面</a></p>`,
    ),
  "/a": () => page("A のページ", `<p>本文です。</p>`),
  "/b": () => page("B のページ", `<p>本文です。</p><img src="/x.png">`),
  "/deep": () =>
    page("深いページ", `<p><a href="/deeper">さらに深いページ</a></p>`),
  "/deeper": () => page("さらに深いページ", `<p>本文です。</p>`),
  "/account/logout": () =>
    page(
      "ログアウトしました",
      `<p><a href="/after-logout">ログアウトの先</a></p>`,
    ),
  "/private/report": () =>
    page("非公開の報告", `<p><a href="/private/more">非公開の続き</a></p>`),
  "/from-sitemap": () =>
    page("サイトマップにだけあるページ", `<p>本文です。</p>`),
  "/app": () => page("アプリ", `<p>本文です。</p>`),
};

before(async () => {
  other = createServer((req, res) => {
    otherSeen.push(`${req.method} ${req.url}`);
    res
      .writeHead(200, { "content-type": "application/xml" })
      .end(`<urlset><url><loc>${origin}/smuggled</loc></url></urlset>`);
  });
  await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
  // 同じ機械の別のホスト名を、よそのオリジンとして使う。
  otherOrigin = `http://localhost:${(other.address() as AddressInfo).port}`;

  server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    seen.push(`${req.method} ${path}`);
    if (path === "/robots.txt") {
      res
        .writeHead(200, { "content-type": "text/plain" })
        .end(
          `User-agent: *\nDisallow: /private/\nSitemap: ${otherOrigin}/sitemap.xml\nSitemap: ${origin}/more.xml.gz\nSitemap: ${origin}/away.xml\n`,
        );
    } else if (path === "/sitemap.xml") {
      // 同じオリジンの中の転送には、付いていく。
      res.writeHead(301, { location: "/maps/main.xml" }).end();
    } else if (path === "/away.xml") {
      res.writeHead(302, { location: `${otherOrigin}/away.xml` }).end();
    } else if (path === "/maps/main.xml") {
      res
        .writeHead(200, { "content-type": "application/xml" })
        .end(
          `<?xml version="1.0"?><!DOCTYPE urlset [<!ENTITY x SYSTEM "${otherOrigin}/entity">]><urlset><url><loc>${origin}/from-sitemap</loc></url><url><loc> ${origin}/a?utm_medium=x&amp;utm_source=y </loc></url><url><loc>https://example.com/outside</loc></url><url><loc>&x;</loc></url></urlset>`,
        );
    } else if (path === "/moved") {
      res.writeHead(302, { location: "/a" }).end();
    } else if (path === "/gone") {
      res.writeHead(302, { location: "/deeper" }).end();
    } else if (pages[path]) {
      res
        .writeHead(200, { "content-type": "text/html; charset=utf-8" })
        .end(pages[path]!());
    } else {
      // 見つからないページも、HTML で返す。本文も Content-Type もない応答は、ブラウザがテキストの文書として扱い、検査しない。
      res
        .writeHead(404, { "content-type": "text/html; charset=utf-8" })
        .end('<!doctype html><html lang="ja"><head><title>見つかりません</title></head><body><main><h1>見つかりません</h1></main></body></html>');
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
  server.close();
  other.close();
});

const paths = (urls: { url: string }[]): string[] =>
  urls.map((each) => each.url.replace(origin, "")).sort();

test("URL の鍵: 計測用のクエリ、末尾のスラッシュ、クエリの並び、フラグメントの違いをまとめる", () => {
  assert.equal(
    urlKey("https://example.com/a/?utm_source=x&b=2&a=1#top"),
    urlKey("https://example.com/a?a=1&b=2"),
  );
  assert.notEqual(
    urlKey("https://example.com/a?page=2"),
    urlKey("https://example.com/a"),
  );
  // ref は、内容を変える意味で使うサイトがあるので、まとめない。
  assert.notEqual(
    urlKey("https://example.com/a?ref=top"),
    urlKey("https://example.com/a"),
  );
  // SPA の画面を指すフラグメントは、別のページとして残す。
  assert.notEqual(
    urlKey("https://example.com/app#/settings"),
    urlKey("https://example.com/app#/profile"),
  );
  assert.equal(urlKey("https://example.com/"), "https://example.com/");
  assert.equal(
    onlySchemeUpgraded(
      urlKey("http://example.com/a"),
      urlKey("https://example.com/a"),
    ),
    true,
  );
  assert.equal(
    onlySchemeUpgraded(
      urlKey("http://example.com/a"),
      urlKey("https://www.example.com/a"),
    ),
    false,
  );
  assert.equal(
    onlySchemeUpgraded(
      urlKey("http://example.com/a"),
      urlKey("https://example.com/b"),
    ),
    false,
  );
});

test("パスの形: 番号や UUID を {id} にして、同じ形の URL をまとめる", () => {
  assert.equal(patternOf("https://example.com/items/123"), "/items/{id}");
  assert.equal(
    patternOf(
      "https://example.com/u/0b0f3c1e-1a2b-4c3d-8e9f-001122334455/posts?page=3&utm_source=x",
    ),
    "/u/{id}/posts?page={…}",
  );
  const groups = groupCandidates([
    { url: "https://example.com/items/1", from: ["links"] },
    { url: "https://example.com/items/2", from: ["sitemap"], disallowed: true },
    { url: "https://example.com/about", from: ["links"] },
  ]);
  assert.deepEqual(
    groups.map((group) => [group.pattern, group.count]),
    [
      ["/items/{id}", 2],
      ["/about", 1],
    ],
  );
  assert.deepEqual(groups[0]?.from, ["links", "sitemap"]);
  assert.equal(groups[0]?.disallowed, true);
});

test("sitemap と robots.txt: 文字列として読み、決まりを最も長い一致で当てはめる", () => {
  assert.deepEqual(
    parseSitemap(
      `<urlset><url><loc>https://example.com/a?x=1&amp;y=2</loc></url><url><loc><![CDATA[https://example.com/b]]></loc></url></urlset>`,
    ),
    {
      index: false,
      locs: ["https://example.com/a?x=1&y=2", "https://example.com/b"],
    },
  );
  assert.equal(
    parseSitemap(
      `<sitemapindex><sitemap><loc>https://example.com/s1.xml</loc></sitemap></sitemapindex>`,
    ).index,
    true,
  );
  const robots = parseRobots(
    `# コメント\nUser-agent: somebot\nDisallow: /\n\nUser-agent: *\nDisallow: /private/\nAllow: /private/open\nDisallow: /*.cgi$\nSitemap: https://example.com/s.xml\n`,
  );
  assert.deepEqual(robots.sitemaps, ["https://example.com/s.xml"]);
  assert.equal(isDisallowed(robots, "https://example.com/private/x"), true);
  assert.equal(
    isDisallowed(robots, "https://example.com/private/open/x"),
    false,
  );
  assert.equal(isDisallowed(robots, "https://example.com/run.cgi"), true);
  assert.equal(isDisallowed(robots, "https://example.com/run.cgi/more"), false);
  assert.equal(isDisallowed(robots, "https://example.com/public"), false);
});

test("候補の収集: 同じオリジンの URL だけを集め、印の付いた URL は開かない", async () => {
  seen.length = 0;
  otherSeen.length = 0;
  const result = await listSiteUrls({
    url: `${origin}/`,
    depth: 2,
    urls: [`${origin}/b/`, `${otherOrigin}/listed`],
  });
  assert.deepEqual(paths(result.urls ?? []), [
    "/",
    "/a",
    "/account/logout",
    "/app#/settings",
    "/b/",
    "/deep",
    "/deeper",
    "/from-sitemap",
    "/private/report",
  ]);
  const find = (path: string) =>
    result.urls?.find((each) => each.url === `${origin}${path}`);
  assert.deepEqual(find("/a")?.from, ["sitemap", "links"]);
  assert.deepEqual(find("/b/")?.from, ["listed", "links"]);
  assert.equal(find("/account/logout")?.caution, true);
  assert.equal(find("/private/report")?.disallowed, true);
  assert.equal(result.total, 9);
  assert.equal(result.truncated, false);
  // 印の付いた URL は、リンクを集めるためには開かない。
  assert.ok(
    !seen.includes("GET /account/logout") &&
      !seen.includes("GET /private/report"),
    seen.join(", "),
  );
  assert.ok(seen.includes("GET /deep"));
  // よそのオリジンにある sitemap も、外部実体も、読みに行かない。
  assert.deepEqual(otherSeen, []);
  const notes = result.notes.join("\n");
  assert.match(notes, /まだ何も検査していません/);
  assert.match(notes, /ほかのホスト .* にある sitemap は読んでいません/);
  assert.match(notes, /圧縮された sitemap/);
});

test("候補の収集: 深さ 1 では起点のページだけを開き、ログイン状態では深さを 1 に抑える", async () => {
  seen.length = 0;
  const shallow = await listSiteUrls({ url: `${origin}/`, sources: ["links"] });
  assert.ok(!paths(shallow.urls ?? []).includes("/deeper"));
  assert.deepEqual(
    seen.filter(
      (line) => line !== "GET /robots.txt" && line !== "GET /favicon.ico",
    ),
    ["GET /"],
  );

  const original = getWebSettings();
  const statePath = join(
    mkdtempSync(join(tmpdir(), "kikori-urls-")),
    "state.json",
  );
  writeFileSync(statePath, JSON.stringify({ cookies: [], origins: [] }));
  setWebSettings({ ...original, storageState: statePath });
  seen.length = 0;
  try {
    const loggedIn = await listSiteUrls({
      url: `${origin}/`,
      sources: ["links"],
      depth: 3,
    });
    assert.ok(!paths(loggedIn.urls ?? []).includes("/deeper"));
    assert.ok(!seen.includes("GET /deep"), seen.join(", "));
    assert.match(loggedIn.notes.join("\n"), /ログイン状態を読み込んでいるため/);
  } finally {
    setWebSettings(original);
  }
});

test("候補の収集: 30 件を超えたら、パスの形ごとにまとめる", async () => {
  const result = await listSiteUrls({
    url: `${origin}/`,
    sources: [],
    urls: Array.from(
      { length: 40 },
      (_, index) => `${origin}/items/${index + 1}`,
    ),
  });
  assert.equal(result.total, 41);
  assert.equal(result.urls, undefined);
  const items = result.groups?.find((group) => group.pattern === "/items/{id}");
  assert.equal(items?.count, 40);
  assert.equal(items?.examples.length, 3);
});

test("複数の URL の検査: 渡された URL だけを開き、転送の先は検査しない", async () => {
  seen.length = 0;
  const result = await auditUrls({
    urls: [
      `${origin}/a`,
      `${origin}/a/?utm_source=mail`,
      `${origin}/moved`,
      `${origin}/gone`,
      `${origin}/b`,
    ],
    motion: false,
    judgments: [
      {
        url: `${origin}/a/`,
        id: "2.4.2",
        verdict: "fail",
        reason: "タイトルが内容を表していない。",
        evidenceIds: ["2.4.2:all"],
      },
    ],
  });
  const outcome = (path: string) =>
    result.pages.find((each) => each.requestedUrl === `${origin}${path}`);
  assert.equal(result.pages.length, 4);
  assert.equal(outcome("/a")?.outcome, "audited");
  assert.equal(outcome("/moved")?.outcome, "duplicate_of");
  assert.equal(outcome("/moved")?.duplicateOf, `${origin}/a`);
  assert.equal(outcome("/gone")?.outcome, "redirected_out_of_scope");
  assert.equal(outcome("/gone")?.finalUrl, `${origin}/deeper`);
  assert.equal(outcome("/b")?.outcome, "audited");
  assert.equal(outcome("/b")?.status, 200);
  assert.deepEqual(result.summary.pages, {
    audited: 2,
    duplicate_of: 1,
    redirected_out_of_scope: 1,
    could_not_open: 0,
    not_audited: 0,
  });
  // リンクはたどらない。転送の先は開くが、検査はしない。
  const opened = new Set(
    seen.filter(
      (line) => line.startsWith("GET /") && !/favicon|x\.png/.test(line),
    ),
  );
  assert.deepEqual([...opened].sort(), [
    "GET /a",
    "GET /b",
    "GET /deeper",
    "GET /gone",
    "GET /moved",
  ]);

  // URL ごとの結果は、単一ページの検査と同じになる。
  const single = await auditPage({ url: `${origin}/b`, motion: false });
  const b = outcome("/b");
  assert.deepEqual(b?.conformance, single.conformance);
  assert.deepEqual(
    b?.criteria?.map((row) => [row.id, row.status]),
    single.criteria
      .filter((row) =>
        ["fail", "review", "needs_judgment"].includes(row.status),
      )
      .map((row) => [row.id, row.status]),
  );
  assert.ok(
    b?.findings?.some(
      (finding) =>
        finding.sc.id === "1.1.1" &&
        finding.severity === "fail" &&
        finding.state === "initial",
    ),
  );
  assert.ok(
    result.summary.byCriterion
      .find((entry) => entry.sc === "1.1.1")
      ?.fail.includes(`${origin}/b`),
  );
  // 判断は、url の合うページにだけ当てはめる。
  assert.equal(
    outcome("/a")?.criteria?.find((row) => row.id === "2.4.2")?.status,
    "fail",
  );
  assert.notEqual(
    b?.criteria?.find((row) => row.id === "2.4.2")?.status,
    "fail",
  );
  assert.deepEqual(
    result.summary.byCriterion.find((entry) => entry.sc === "2.4.2")?.fail,
    [`${origin}/a`],
  );
  assert.match(
    result.notes.join("\n"),
    /サイト全体としての適合の判定ではありません/,
  );
  assert.match(result.notes.join("\n"), /1 つにまとめました/);
  assert.equal("conformance" in result, false);
});

test("複数の URL の検査: 範囲の外の URL が 1 つでもあれば何も開かず、20 件を超えたら断る", async () => {
  seen.length = 0;
  await assert.rejects(
    auditUrls({ urls: [`${origin}/a`, "https://example.com/"] }),
    /example\.com は、このサーバーが開いてよいホストに含まれていません/,
  );
  assert.deepEqual(seen, []);
  await assert.rejects(
    auditUrls({
      urls: Array.from(
        { length: 21 },
        (_, index) => `${origin}/items/${index}`,
      ),
    }),
    /20 URL までです \(21 件が渡されました\)/,
  );
  assert.deepEqual(seen, []);
});

test("複数の URL の検査: 予算を使い切ったら、残りを not_audited にする", async () => {
  const result = await allowingErrorPages(true, () =>
    auditUrls({
      urls: [`${origin}/missing`, `${origin}/deeper`],
      motion: false,
      budgetMinutes: 0.0001,
    }),
  );
  assert.deepEqual(
    result.pages.map((each) => each.outcome),
    ["audited", "not_audited"],
  );
  assert.equal(result.pages[1]?.reason, "budget");
  // エラーの応答で返されたページは、求められたときだけ検査し、そのことが分かるようにする。
  assert.equal(result.pages[0]?.status, 404);
  assert.match(
    (result.pages[0]?.notes ?? []).join("\n"),
    /HTTP 404 で返されました/,
  );
  assert.match(result.notes.join("\n"), /1 件の URL は、エラーの応答/);
  assert.match(result.notes.join("\n"), /時間の予算/);
  assert.equal(
    (result.pages[0]?.notes ?? []).filter((note) => /HTTP 404/.test(note))
      .length,
    1,
  );
});

test("複数の URL の検査: エラーの応答で返されたページは、求められなければ検査しない", async () => {
  const result = await auditUrls({
    urls: [`${origin}/missing`],
    motion: false,
  });
  assert.equal(result.pages[0]?.outcome, "could_not_open");
  assert.match(
    result.pages[0]?.reason ?? "",
    /HTTP 404 で返されました.*allowErrorPage/,
  );
  assert.equal(result.pages[0]?.criteria, undefined);
});

test("検査の間に URL が変わったら、その検査の不適合を要確認に下げる", async () => {
  const same = (a: string, b: string): boolean => urlKey(a) === urlKey(b);
  const run = (path: string | null) =>
    withPage(
      { url: `${origin}/a`, viewport: { width: 1280, height: 720 } },
      async (opened): Promise<CheckResult> => {
        if (path)
          await opened.evaluate((to) => history.pushState({}, "", to), path);
        return {
          check: "sample",
          url: `${origin}/a`,
          viewport: { width: 1280, height: 720 },
          summary: { fail: 1, review: 0 },
          findings: [
            {
              sc: { id: "1.1.1", name: "", level: "A" },
              severity: "fail",
              message: "m",
            },
          ],
          checked: ["1.1.1"],
        } as unknown as CheckResult;
      },
    );
  // 見張っていないときは、何も付けない。
  assert.equal((await run("/elsewhere")).urlChanged, undefined);
  // フラグメントや計測用のクエリが変わっただけなら、同じページとみなす。
  assert.equal(
    (await watchingUrlChanges(same, () => run("/a?utm_source=x#top")))
      .urlChanged,
    undefined,
  );
  const changed = await watchingUrlChanges(same, () => run("/elsewhere"));
  assert.deepEqual(changed.urlChanged, {
    from: `${origin}/a`,
    to: `${origin}/elsewhere`,
  });
  const [lowered] = lowerChanged([changed]);
  assert.equal(lowered?.findings[0]?.severity, "review");
  assert.deepEqual(lowered?.summary, { fail: 0, review: 1 });
  assert.match((lowered?.notes ?? []).join("\n"), /URL が .* に変わりました/);
});
