import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { checkLinkPurpose } from "../packages/core/src/web/checks/links.js";
import { auditSite, comparePages, takeSnapshot } from "../packages/core/src/web/checks/site.js";
import { listSiteUrls } from "../packages/core/src/web/checks/urls.js";
import { withPage } from "../packages/core/src/web/page.js";
import { probePurpose } from "../packages/core/src/web/purpose.js";
import { MAX_CRAWLED, parseRobots } from "../packages/core/src/web/siteScope.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const page = (body: string): string => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>t</title></head><body>${body}</body></html>`;

/** パスごとの応答を返すサーバーを立て、届いた要求のパスを記録する。 */
async function serve(handler: (path: string) => { status?: number; type?: string; body: string }, run: (origin: string, seen: string[]) => Promise<void>): Promise<void> {
  const seen: string[] = [];
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    seen.push(path);
    const answer = handler(path);
    res.writeHead(answer.status ?? 200, { "content-type": answer.type ?? "text/html; charset=utf-8" }).end(answer.body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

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
  await serve(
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
  await serve(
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
  await serve(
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
  await serve(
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

test("R2-05: 長いリストの決まった文言のリンクを、時間をかけずに調べる", async () => {
  const items = Array.from({ length: 500 }, (_, i) => `<li><a href="/p${i}">Read more</a></li>`).join("");
  const text = Array.from({ length: 4000 }, (_, i) => `<li>t${i} u</li>`).join("");
  await serve(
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
