import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { after, afterEach, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { auditUrls, listSiteUrls } from "../packages/core/src/web/checks/urls.js";
import { CheckTimeoutError, getPlatform, holdNavigations, setPlatform, withPage, type Platform } from "../packages/core/src/web/page.js";
import { getWebSettings, LOOPBACK_HOSTS, setWebSettings } from "../packages/core/src/web/settings.js";

// 基盤の Low の指摘の修正: 結果に残す axe-core の版、iframe の self、知らせの関数の偽装、ツールの入力と注記、時間の上限、起点を開けない理由、--file-root。

const require = createRequire(import.meta.url);
const entry = fileURLToPath(new URL("../src/index.js", import.meta.url));
const fixturePath = (name: string): string => fileURLToPath(new URL(`../../test/fixtures/${name}`, import.meta.url));
const fixtureUrl = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const original = getWebSettings();
const platform = getPlatform();
afterEach(() => {
  setWebSettings(original);
  setPlatform(platform);
});

let server: Server;
/** 最初に求めるホスト (127.0.0.1) */
let first = "";
/** 転送の先のホスト (localhost)。ポートは同じ */
let moved = "";
before(async () => {
  server = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0]!;
    if (path === "/lo4-start") return void res.writeHead(302, { location: `${moved}/lo4-frame-parent.html` }).end();
    if (path === "/lo4-frame-parent.html")
      return void res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(readFileSync(fixturePath("lo4-frame-parent.html"), "utf8").replace("FIRST_ORIGIN", first));
    if (path === "/lo4-frame-child.html") return void res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(readFileSync(fixturePath("lo4-frame-child.html")));
    res.writeHead(404, { "content-type": "text/html; charset=utf-8" }).end("<!doctype html><title>Missing</title><p>Missing</p>");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  first = `http://127.0.0.1:${port}`;
  moved = `http://localhost:${port}`;
});
after(() => new Promise<void>((resolve) => server.close(() => resolve())));

/** 決めた時間までに終わらなければ、失敗にする。直す前のコードが止まったままになっても、テストが終わるようにする。 */
function within<T>(ms: number, run: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    run,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`did not finish within ${ms} ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

test("2: audit_page と audit_urls の結果に、使った axe-core の版が入る", async () => {
  const axeVersion = (require("axe-core/package.json") as { version: string }).version;
  const page = await auditPage({ url: fixtureUrl("lo4-plain.html"), motion: false });
  assert.equal((page as unknown as { axeVersion?: string }).axeVersion, axeVersion);
  const urls = await auditUrls({ urls: [fixtureUrl("lo4-plain.html")], motion: false });
  assert.equal((urls as unknown as { axeVersion?: string }).axeVersion, axeVersion);
});

test("3: --allow-frame-host self は、転送のあとに着いたページのホストと比べる", async () => {
  setWebSettings({ ...original, allowedHosts: [...LOOPBACK_HOSTS], allowedFrameHosts: ["self"] });
  const result = await withPage({ url: `${first}/lo4-start`, viewport: { width: 800, height: 600 } }, async (page) => {
    const text = async (id: string): Promise<string | null> => {
      const frame = await (await page.$(`#${id}`))?.contentFrame();
      return frame ? frame.evaluate(() => document.body?.innerText.trim() ?? null).catch(() => null) : null;
    };
    return { check: "frames", landed: page.url(), same: await text("same"), first: await text("first"), notes: [] as string[] };
  });
  assert.equal(result.landed, `${moved}/lo4-frame-parent.html`);
  // 着いたページと同じホストの iframe は読み込む。
  assert.equal(result.same, "Child loaded");
  // 最初に求めたホストは、着いたページから見ると別のホスト。self では読み込まない。
  assert.notEqual(result.first, "Child loaded");
  assert.equal(result.notes.length, 1);
  assert.match(result.notes[0]!, /iframe/);
  assert.match(result.notes[0]!, /127\.0\.0\.1/);
});

test("4: ページのスクリプトは、kikori の知らせの関数を呼んでも、移動を偽れない", async () => {
  const outcome = await withPage({ url: fixtureUrl("lo4-spoof.html"), viewport: { width: 800, height: 600 } }, async (page) => {
    const hold = await holdNavigations(page);
    // ページのスクリプトとして、kikori の関数を探して呼ぶ。
    const calls = await page.evaluate(() => (window as unknown as { lo4Spoof(): number }).lo4Spoof());
    // 知らせの関数は window から消してある。ページのスクリプトは、名前を数え上げても見つけられない。
    // (同じ形の名前で、関数でない記録の置き場 SENSORS_KEY もあるので、関数だけを数える。)
    const exposed = await page.evaluate(() => Object.getOwnPropertyNames(window).filter((name) => /^_[0-9a-f]{24}$/.test(name) && typeof (window as unknown as Record<string, unknown>)[name] === "function"));
    // 決まった時間を待つ代わりに、本物の移動を 1 つ起こし、それが記録されるまで待つ。
    // 知らせは届いた順に処理されるので、本物が記録されたときには、先に呼んだ偽の知らせも処理を終えている。
    await page.evaluate(() => void (location.href = "https://real.example/"));
    const deadline = Date.now() + 5_000;
    while (!hold.attempts.some((attempt) => attempt.url === "https://real.example/") && Date.now() < deadline) await page.waitForTimeout(20);
    return { calls, exposed, attempts: hold.attempts.map((attempt) => attempt.url) };
  });
  // 偽装は試みられた (Playwright の仕組みからは、関数の名前を見つけられる)。
  assert.ok(outcome.calls >= 1, `spoof calls: ${outcome.calls}`);
  assert.deepEqual(outcome.exposed, []);
  // 本物の移動だけが記録され、偽の移動は記録されない。
  assert.deepEqual(outcome.attempts, ["https://real.example/"]);
});

/** 実験的な検査を有効にして起動し、ツールの一覧を返す。 */
async function listTools(): Promise<{ name: string; inputSchema: { properties?: Record<string, unknown> }; annotations?: Record<string, unknown> }[]> {
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [entry, "--experimental", "form-errors,time-limits,ja-reading,site-scope,extra-reviews", "--states"], env: process.env as Record<string, string> }),
  );
  try {
    return (await client.listTools()).tools as never;
  } finally {
    await client.close();
  }
}

test("5: audit_urls の入力は 20 件まで。文字列の入力には長さの上限がある", async () => {
  const tools = await listTools();
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  const prop = (tool: string, name: string): Record<string, unknown> => byName.get(tool)!.inputSchema.properties![name] as Record<string, unknown>;
  assert.equal(prop("audit_urls", "urls").maxItems, 20);
  // URL、セレクタ、自由に書く文字列に、上限がある。
  for (const tool of tools) {
    for (const name of ["url", "waitForSelector", "selector"]) {
      const schema = tool.inputSchema.properties?.[name] as { maxLength?: number } | undefined;
      if (schema) assert.equal(typeof schema.maxLength, "number", `${tool.name}.${name}`);
    }
  }
  const items = (tool: string, name: string): { maxLength?: number } => (prop(tool, name) as { items: { maxLength?: number } }).items;
  assert.equal(typeof items("audit_urls", "urls").maxLength, "number");
  assert.equal(typeof items("audit_site", "urls").maxLength, "number");
  assert.equal(typeof items("list_site_urls", "urls").maxLength, "number");
  assert.equal(typeof items("collect_evidence", "criteria").maxLength, "number");
  for (const tool of ["audit_page", "audit_site", "audit_urls"]) {
    const judgment = (prop(tool, "judgments") as { items: { properties: Record<string, { maxLength?: number; items?: { maxLength?: number } }> } }).items.properties;
    assert.equal(typeof judgment.id!.maxLength, "number", `${tool}.judgments.id`);
    assert.equal(typeof judgment.reason!.maxLength, "number", `${tool}.judgments.reason`);
    assert.equal(typeof judgment.evidenceIds!.items!.maxLength, "number", `${tool}.judgments.evidenceIds`);
    if (tool === "audit_urls") assert.equal(typeof judgment.url!.maxLength, "number");
  }
  // 21 件の別々の URL は、1 件も検査せずに断る (黙って 20 件で切らない)。
  await assert.rejects(auditUrls({ urls: Array.from({ length: 21 }, (_, i) => `${first}/lo4-page-${i}.html`) }), /20 URL までです \(21 件が渡されました\)/);
});

test("6: ページを操作する検査は readOnlyHint を false、destructiveHint を false にし、読み込んで調べるだけの検査は readOnlyHint を true のまま", async () => {
  const tools = await listTools();
  const hints = Object.fromEntries(tools.map((tool) => [tool.name, tool.annotations ?? {}]));
  // check_time_limits は時計を進めて、ページのタイマーの処理を動かす。その処理が通信しうるので、ページを操作するツールに数える。
  const operating = ["check_keyboard_focus", "check_interaction", "check_form_errors", "check_time_limits", "check_states", "check_extra_reviews", "collect_evidence", "audit_page", "audit_site", "audit_urls"];
  const reading = ["check_reflow", "check_text_spacing", "check_axe", "check_link_purpose", "check_presentation", "check_ja_reading", "capture_screenshot", "list_site_urls"];
  assert.deepEqual([...operating, ...reading].sort(), Object.keys(hints).sort());
  for (const name of operating) {
    assert.equal(hints[name]!.readOnlyHint, false, name);
    assert.equal(hints[name]!.openWorldHint, true, name);
    // どのツールも、ページを操作する間は GET 以外の要求を止めるので、サーバー側を変えない。
    assert.equal(hints[name]!.destructiveHint, false, name);
  }
  for (const name of reading) {
    assert.equal(hints[name]!.readOnlyHint, true, name);
    assert.equal(hints[name]!.openWorldHint, true, name);
  }
});

test("7: ブラウザの起動が止まっても、時間の上限で打ち切る", async () => {
  setPlatform({ ...platform, open: () => new Promise<never>(() => undefined) });
  const started = Date.now();
  await within(10_000, assert.rejects(withPage({ url: fixtureUrl("lo4-plain.html"), viewport: { width: 800, height: 600 }, deadlineMs: 500 }, async () => "done"), CheckTimeoutError));
  assert.ok(Date.now() - started < 5_000);
});

test("7: ブラウザを閉じるのが止まっても、時間の上限を過ぎて待たない", async () => {
  const open: Platform["open"] = async (request) => {
    const opened = await platform.open(request);
    // 閉じる処理は、裏で本当に閉じるが、終わったことを知らせない。
    return { ...opened, close: () => new Promise<void>(() => void opened.close().catch(() => undefined)) };
  };
  setPlatform({ ...platform, open });
  const started = Date.now();
  const result = await within(20_000, withPage({ url: fixtureUrl("lo4-plain.html"), viewport: { width: 800, height: 600 }, deadlineMs: 3_000 }, async () => "done"));
  assert.equal(result, "done");
  assert.ok(Date.now() - started < 12_000, `took ${Date.now() - started} ms`);
});

test("8: list_site_urls は、起点のページを開けなかった理由を返す", async () => {
  setWebSettings({ ...original, allowedHosts: [...LOOPBACK_HOSTS] });
  await assert.rejects(listSiteUrls({ url: `${first}/lo4-missing.html`, sources: ["links"] }), (error: Error) => {
    assert.match(error.message, /lo4-missing\.html/);
    // 理由 (HTTP 404 で返ってきたこと) が入る。数字だけでは、URL のポートの番号にも当たるので、文言ごと確かめる。
    assert.match(error.message, /HTTP 404/);
    return true;
  });
});

test("9: 存在しない --file-root は、起動の時点で止める", () => {
  const run = (args: string[], env: Record<string, string> = {}): { status: number | null; stderr: string } => {
    const result = spawnSync(process.execPath, [entry, ...args], { env: { ...process.env, KIKORI_LANG: "en", ...env }, input: "", encoding: "utf8", timeout: 10_000 });
    return { status: result.status, stderr: result.stderr };
  };
  const missing = fixturePath("lo4-no-such-directory");
  const byArg = run(["--file-root", missing]);
  assert.equal(byArg.status, 2);
  assert.match(byArg.stderr, /--file-root/);
  assert.match(byArg.stderr, /lo4-no-such-directory/);
  const byEnv = run([], { KIKORI_FILE_ROOT: missing });
  assert.equal(byEnv.status, 2);
  // ファイルは、ディレクトリではないので止める。
  assert.equal(run(["--file-root", fixturePath("lo4-plain.html")]).status, 2);
  // file: を受け付けないときは、確かめない。サーバーは起動し、標準入力が閉じると正常に終わる。
  // (2 でないことだけを見ると、起動の失敗 (1) や、終わらずに打ち切られた場合 (null) でも通ってしまう。)
  const noFile = run(["--file-root", missing, "--no-file"]);
  assert.equal(noFile.status, 0, noFile.stderr);
  assert.doesNotMatch(noFile.stderr, /--file-root/);
});
