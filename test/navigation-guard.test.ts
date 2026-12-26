import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { holdNavigations, withPage } from "../packages/core/src/web/page.js";
import { RISKY_LINK_NAME, safeToOpen } from "../packages/core/src/web/riskyLinks.js";
import { page, pageJa, serveRoutes } from "./helpers/support.js";

/** パスごとの応答を返すサーバーを立てる。 */
async function servePages(handler: (path: string) => string, run: (origin: string) => Promise<void>): Promise<void> {
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(handler(path));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

/** 見張りを始めたあとで、ページが navigate の処理を登録する。variant ごとに、配っている途中の振る舞いを変える。 */
const listenerPage = (path: string): string =>
  page(`<h1>${path}</h1><p><a id="go" href="/next">Next</a></p><script>
    window.start = (variant) => {
      navigation.addEventListener("navigate", (event) => {
        if (variant === "add") navigation.addEventListener("navigate", () => {});
        if (variant === "onnavigate") navigation.onnavigate = () => {};
        if (variant === "stop") event.stopImmediatePropagation();
        if (variant === "stop-then-route") {
          event.stopImmediatePropagation();
          if (event.canIntercept && !event.hashChange) event.intercept({ handler: async () => { document.querySelector("h1").textContent = "routed"; } });
        }
      });
    };
  </script>`);

test("M-65、M-66: キャメルケースや下線の URL と、オプトアウトの文言を、危ないリンクとして見分ける", () => {
  for (const url of ["https://example.com/users/sign_out", "https://example.com/doLogout", "https://example.com/account/deleteAccount", "https://example.com/cart/addToCart"]) assert.equal(safeToOpen(url), false, url);
  assert.equal(safeToOpen("https://example.com/news/2025/summer"), true);
  assert.ok(RISKY_LINK_NAME.test("メールのオプトアウト"));
});

test("M-64: 見張りを始めたあとでページが登録した Navigation API のルーターが引き受ける移動を、止めて報告しない", async () => {
  await serveRoutes(
    (path) => ({
      body: pageJa(`<h1>${path}</h1><script>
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

for (const variant of ["none", "add", "onnavigate", "stop"]) {
  for (const how of ["script", "link"]) {
    test(`R3-03: navigate を配る途中でページが処理を足しても、止めても、移動の原因を失わない (${variant}, ${how})`, async () => {
      await servePages(listenerPage, async (origin) => {
        await withPage({ url: `${origin}/`, viewport: { width: 800, height: 600 }, check: "test" }, async (p) => {
          const hold = await holdNavigations(p);
          await p.evaluate((v) => (window as unknown as { start: (v: string) => void }).start(v), variant);
          if (how === "script") {
            await p.evaluate(() => document.querySelector("h1")!.addEventListener("click", () => (location.href = "/next")));
            await p.click("h1");
          } else {
            await p.click("#go");
          }
          await p.waitForTimeout(300);
          assert.equal(hold.attempts.length, 1, JSON.stringify(hold.attempts));
          assert.equal(hold.attempts[0]?.held, "page", JSON.stringify(hold.attempts));
          // リンクの既定の動作で始まる移動は、click を配り終えたあとに始まるので、もとから原因を結び付けない。
          if (how === "script") assert.equal(hold.attempts[0]?.trigger, "click", JSON.stringify(hold.attempts));
        });
      });
    });
  }
}

test("R3-03: 処理が止めたうえで intercept で引き受けた移動は、止めず、報告しない", async () => {
  await servePages(listenerPage, async (origin) => {
    await withPage({ url: `${origin}/`, viewport: { width: 800, height: 600 }, check: "test" }, async (p) => {
      const hold = await holdNavigations(p);
      await p.evaluate(() => (window as unknown as { start: (v: string) => void }).start("stop-then-route"));
      await p.click("#go");
      await p.waitForTimeout(300);
      assert.equal(await p.evaluate(() => document.querySelector("h1")?.textContent), "routed");
      assert.deepEqual(hold.attempts, []);
    });
  });
});
