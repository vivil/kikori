import assert from "node:assert/strict";
import { request } from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseArgs } from "../src/config.js";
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

const NO_AUTO_INSTALL = ["--no-auto-install"];

test("M-86: 真偽の環境変数は、1 と true、yes、on を有効と読み、0 と false、no、off、空を無効と読む", () => {
  for (const on of ["1", "true", "yes", "on", "TRUE", " Yes "]) {
    const { settings } = parseArgs([], { KIKORI_LANG: "ja", KIKORI_NO_AUTO_INSTALL: on, KIKORI_NO_FILE: on, KIKORI_STATES: on, KIKORI_KEEP_RECORD_TRACE: on });
    assert.equal(settings.autoInstall, false, `KIKORI_NO_AUTO_INSTALL=${on}`);
    assert.equal(settings.allowFile, false, `KIKORI_NO_FILE=${on}`);
    assert.ok(settings.experimental.includes("states"), `KIKORI_STATES=${on}`);
    assert.equal(settings.keepRecordTrace, true, `KIKORI_KEEP_RECORD_TRACE=${on}`);
  }
  for (const off of ["0", "false", "no", "off", ""]) {
    const { settings } = parseArgs([], { KIKORI_LANG: "ja", KIKORI_NO_AUTO_INSTALL: off, KIKORI_NO_FILE: off, KIKORI_STATES: off, KIKORI_KEEP_RECORD_TRACE: off });
    assert.equal(settings.autoInstall, true, `KIKORI_NO_AUTO_INSTALL=${off}`);
    assert.equal(settings.allowFile, true, `KIKORI_NO_FILE=${off}`);
    assert.ok(!settings.experimental.includes("states"), `KIKORI_STATES=${off}`);
    assert.equal(settings.keepRecordTrace, false, `KIKORI_KEEP_RECORD_TRACE=${off}`);
  }
  // 古い名前の KIKORI_KEEP_EVIDENCE_TRACE も、同じ読み方をする。
  assert.equal(parseArgs([], { KIKORI_LANG: "ja", KIKORI_KEEP_EVIDENCE_TRACE: "true" }).settings.keepRecordTrace, true);
  // 引数は、環境変数より優先する。
  assert.equal(parseArgs(NO_AUTO_INSTALL, { KIKORI_LANG: "ja", KIKORI_NO_AUTO_INSTALL: "false" }).settings.autoInstall, false);
});

test("M-86: 真偽の環境変数が、どちらとも読めない値なら、変数の名前を挙げて起動を止める", () => {
  for (const name of ["KIKORI_NO_FILE", "KIKORI_NO_AUTO_INSTALL", "KIKORI_STATES", "KIKORI_KEEP_RECORD_TRACE", "KIKORI_KEEP_EVIDENCE_TRACE"]) {
    for (const value of ["2", "enabled", "y"]) {
      assert.throws(() => parseArgs([], { KIKORI_LANG: "en", [name]: value }), (error: Error) => error.message.includes(`${name}=${value}`) && error.message.startsWith("These environment variables take 1 or 0"), `${name}=${value}`);
    }
  }
  // 知らせは、--lang で選んだ言語で書く。
  assert.throws(() => parseArgs(["--lang", "ja"], { KIKORI_LANG: "en", KIKORI_STATES: "2" }), /^Error: 次の環境変数には 1 か 0 .*KIKORI_STATES=2/);
});
