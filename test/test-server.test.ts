import assert from "node:assert/strict";
import { request } from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { FIXTURES, startFixtureServer } from "./helpers/fixture-server.js";

/** 生のパスのまま GET を送り、状態コードを返す。fetch や URL は `..` を送る前にたたむので使わない。 */
const get = (port: number, path: string): Promise<number> =>
  new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method: "GET" }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode ?? 0));
    });
    req.on("error", reject);
    req.end();
  });

test("M-102: テスト用のサーバーは 127.0.0.1 だけで受け付け、フィクスチャの外のファイルを 404 にする", async () => {
  const served = await startFixtureServer();
  try {
    const address = served.server.address();
    assert.ok(address !== null && typeof address === "object" && address.address === "127.0.0.1", JSON.stringify(address));
    assert.equal(served.base, `http://127.0.0.1:${served.port}/`);
    // フィクスチャは出す。
    assert.equal(await get(served.port, "/a6-iframe-page.html"), 200);
    assert.equal(await get(served.port, "/no-such-fixture.html"), 404);
    // リポジトリの package.json は、フィクスチャの 2 つ上にある。どの書き方でも出さない。
    const outside = fileURLToPath(new URL("../../package.json", FIXTURES));
    for (const path of [
      "/../package.json",
      "/../../package.json",
      "/..%2f..%2fpackage.json",
      "/%2e%2e/%2e%2e/package.json",
      "/..\\..\\package.json",
      `/${new URL("../../package.json", FIXTURES).href}`,
      `/.//${outside}`,
      `//${outside}`,
    ])
      assert.equal(await get(served.port, path), 404, path);
  } finally {
    await served.close();
  }
});
