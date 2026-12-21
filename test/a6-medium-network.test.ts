import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { auditSite } from "../packages/core/src/web/checks/site.js";
import { checkStates } from "../packages/core/src/web/checks/states.js";
import { listSiteUrls } from "../packages/core/src/web/checks/urls.js";
import { holdNavigations, withPage } from "../packages/core/src/web/page.js";
import { RISKY_LINK_NAME, safeToOpen } from "../packages/core/src/web/riskyLinks.js";

const page = (body: string): string => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>t</title></head><body>${body}</body></html>`;

/** パスごとの応答を返すサーバーを立て、届いた要求のパスを記録する。 */
async function serve(handler: (path: string, count: number) => { status?: number; type?: string; body: string }, run: (origin: string, seen: string[]) => Promise<void>): Promise<void> {
  const seen: string[] = [];
  const counts = new Map<string, number>();
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    seen.push(path);
    const count = (counts.get(path) ?? 0) + 1;
    counts.set(path, count);
    const answer = handler(path, count);
    res.writeHead(answer.status ?? 200, { "content-type": answer.type ?? "text/html; charset=utf-8" }).end(answer.body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test("M-61: 開き直したページで同じセレクタが名前の違う要素を指すときは、押さない", async () => {
  await serve(
    (path, count) => {
      if (path !== "/") return { body: "ok", type: "text/plain" };
      // 1 回めの読み込みでは、開閉のボタン。2 回め以降は、同じ位置に削除のボタンが来る (並びが読み込みごとに変わるページ)。
      const button =
        count === 1
          ? '<button type="button" aria-expanded="false" aria-controls="menu">メニュー</button>'
          : '<button type="button" aria-expanded="false" aria-controls="menu" onclick="fetch(\'/deleted\')">メモを削除</button>';
      return { body: page(`<h1>メモ</h1><div>${button}</div><ul id="menu" hidden><li>一覧</li></ul>`) };
    },
    async (origin, seen) => {
      const result = await checkStates({ url: `${origin}/` });
      assert.ok(!seen.includes("/deleted"), JSON.stringify(seen));
      assert.ok(result.notes?.some((note) => note.includes("名前の違う要素") && note.includes("押していません")), JSON.stringify(result.notes));
    },
  );
});

test("M-60: audit_site は、ログアウトなどの URL と robots.txt が拒む URL を開かず、理由を付けて crawl.unvisited に挙げる", async () => {
  await serve(
    (path) => {
      if (path === "/robots.txt") return { type: "text/plain", body: "User-agent: *\nDisallow: /private/\n" };
      if (path === "/") return { body: page('<h1>起点</h1><a href="/a">A</a> <a href="/account/logout">出る</a> <a href="/private/x">非公開</a>') };
      return { body: page(`<h1>${path}</h1>`) };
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
  await serve(
    (path) => {
      if (path !== "/") return { body: page(`<h1>${path}</h1>`) };
      return {
        body: page(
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

test("M-65、M-66: キャメルケースや下線の URL と、オプトアウトの文言を、危ないリンクとして見分ける", () => {
  for (const url of ["https://example.com/users/sign_out", "https://example.com/doLogout", "https://example.com/account/deleteAccount", "https://example.com/cart/addToCart"]) assert.equal(safeToOpen(url), false, url);
  assert.equal(safeToOpen("https://example.com/news/2025/summer"), true);
  assert.ok(RISKY_LINK_NAME.test("メールのオプトアウト"));
});

test("M-64: 見張りを始めたあとでページが登録した Navigation API のルーターが引き受ける移動を、止めて報告しない", async () => {
  await serve(
    (path) => ({
      body: page(`<h1>${path}</h1><script>
        // 見張りより後に、ルーターを登録する。同じオリジンの移動を intercept で引き受け、文書は替えない。
        window.startRouter = () => navigation.addEventListener("navigate", (event) => {
          if (event.canIntercept && !event.hashChange) event.intercept({ handler: async () => { document.querySelector("h1").textContent = "routed"; } });
        });
      </script>`),
    }),
    async (origin) => {
      await withPage({ url: `${origin}/`, viewport: { width: 800, height: 600 }, check: "test" }, async (p) => {
        const hold = await holdNavigations(p);
        await p.evaluate(() => (window as unknown as { startRouter: () => void }).startRouter());
        await p.evaluate(() => {
          location.href = "/next";
        });
        // 決まった時間は待たず、ルーターが見出しを書き換えるのを待つ。止められたら書き換わらず、ここで失敗する。
        await p.waitForFunction(() => document.querySelector("h1")?.textContent === "routed", null, { timeout: 5000 });
        assert.deepEqual(hold.attempts, []);
      });
    },
  );
});
