import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { assertAllowedUrl, withPage } from "../packages/core/src/web/page.js";
import { checkReflow } from "../packages/core/src/web/checks/reflow.js";
import { auditSite } from "../packages/core/src/web/checks/site.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/client";
import { configNotices, getWebSettings, setConfigNotices, setWebSettings } from "../packages/core/src/web/settings.js";
import { createServer as createMcpServer } from "../src/server.js";
import { configure, filterStorageState, getSettings, isHostAllowed, LOOPBACK_HOSTS, parseArgs, type Settings } from "../src/config.js";

const settings = (hosts: string[] | null, frames: string[] = []): Settings => ({ lang: "ja", allowedHosts: hosts, allowedFrameHosts: frames, fileRoot: null, allowFile: true, autoInstall: true, storageState: null, experimental: [] });
const original = getSettings();
let server: Server;
let port: number;
const pixelHits: string[] = [];
// 切り替えの経路ごとに、届いた数を数える (fetch、img、beacon、frame)。
const toggleHits = new Map<string, number>();
const toggleCount = (): number => [...toggleHits.values()].reduce((a, b) => a + b, 0);

before(async () => {
  server = createServer((req, res) => {
    if (req.url === "/redirect") {
      // 許可していないホスト (localhost) へ転送する。
      res.writeHead(302, { location: `http://localhost:${port}/page` }).end();
      return;
    }
    if (req.url?.startsWith("/toggle?via=")) {
      const via = req.url.slice("/toggle?via=".length);
      toggleHits.set(via, (toggleHits.get(via) ?? 0) + 1);
      res.writeHead(204).end();
      return;
    }
    if (req.url === "/settings") {
      // チェックを切り替えると、GET の通信で設定を書き換える作りのページ。
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html lang="ja"><title>設定</title><body><h1>設定</h1>
        <label><input id="notify" type="checkbox" onchange="fetch('/toggle?via=fetch')"> 通知を受け取る</label>
        <label><input id="beacon" type="checkbox" onchange="new Image().src = '/toggle?via=img'; navigator.sendBeacon('/toggle?via=beacon')"> 画像と送信用の API で切り替える</label>
        <label><input id="framed" type="checkbox" onchange="const f = document.createElement('iframe'); f.src = '/toggle?via=frame'; document.body.append(f)"> iframe で切り替える</label></body></html>`);
      return;
    }
    if (req.url === "/members") {
      // セッションの Cookie を持っているときだけ、会員向けの内容を返す。
      const loggedIn = /(^|;\s*)session=valid(;|$)/.test(req.headers.cookie ?? "");
      if (!loggedIn) {
        res.writeHead(302, { location: "/login" }).end();
        return;
      }
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html lang="ja"><title>会員ページ</title><body><h1 id="members">会員ページ</h1><p>ログイン後の内容です。</p></body></html>`);
      return;
    }
    if (req.url === "/login") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html lang="ja"><title>ログイン</title><body><h1 id="login">ログイン</h1><p>ログインしてください。</p></body></html>`);
      return;
    }
    if (req.url === "/pixel") {
      // どのホスト名あてに届いたかを記録する。
      pixelHits.push(req.headers.host ?? "");
      res.writeHead(200, { "content-type": "image/gif" });
      res.end(Buffer.from("R0lGODlhAQABAAAAACwAAAAAAQABAAA=", "base64"));
      return;
    }
    if (req.url === "/redirect-pixel") {
      res.writeHead(302, { location: `http://localhost:${port}/pixel` }).end();
      return;
    }
    if (req.url === "/with-redirected-image") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html lang="ja"><title>転送される画像</title><body><h1>転送される画像</h1><img alt="転送" src="/redirect-pixel"></body></html>`);
      return;
    }
    if (req.url === "/with-image") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html lang="ja"><title>画像のあるページ</title><body><h1>画像のあるページ</h1>
        <img alt="同じホスト" src="/pixel"><img alt="別のホスト" src="http://localhost:${port}/pixel"></body></html>`);
      return;
    }
    if (req.url === "/framed") {
      // 同じホストの iframe と、別のホスト (localhost) の iframe を 1 つずつ持つ。
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html lang="ja"><title>枠のあるページ</title><body><h1>枠のあるページ</h1>
        <iframe id="same" title="同じホスト" src="/inner"></iframe>
        <iframe id="other" title="別のホスト" src="http://localhost:${port}/inner"></iframe></body></html>`);
      return;
    }
    if (req.url === "/inner") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html lang="ja"><title>中身</title><body><p id="secret">枠の中の文章</p></body></html>`);
      return;
    }
    if (req.url === "/late") {
      // 読み込みのあと、同じホストの転送用の URL を経由して、許可していないホストへ移動する。
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html lang="ja"><title>あとで移動</title><body><h1>あとで移動</h1><script>setTimeout(() => (location.href = "/redirect"), 50)</script></body></html>`);
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><html lang="ja"><title>ページ</title><body><h1>ページ</h1><p>本文です。</p></body></html>`);
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  port = (server.address() as AddressInfo).port;
});

after(() => {
  configure(original);
  server.close();
});

test("起動時の引数: ホストの一覧、file: の範囲、無効化を読む", () => {
  const { settings: parsed } = parseArgs(["--allow-host", "localhost:3000,Example.com", "--allow-host=*.example.org", "--allow-frame-host", "self,player.example.com", "--file-root", "/srv/site", "--no-file"], {});
  assert.deepEqual(parsed, {
    lang: "en",
    allowedHosts: ["localhost:3000", "example.com", "*.example.org"],
    allowedFrameHosts: ["self", "player.example.com"],
    fileRoot: "/srv/site",
    allowFile: false,
    autoInstall: true,
    storageState: null,
    keepRecord: null,
    keepRecordScope: "review",
    keepRecordTrace: false,
    experimental: [],
  });
  assert.equal(parseArgs(["--no-auto-install"], {}).settings.autoInstall, false);
  // 実験的な検査は、名前を挙げたものだけを有効にする。知らない名前は、起動時に断る。
  assert.deepEqual(parseArgs(["--experimental", "media,Form-Errors", "--experimental=media"], {}).settings.experimental, ["media", "form-errors"]);
  assert.deepEqual(parseArgs([], { KIKORI_EXPERIMENTAL: "time-limits, flashes" }).settings.experimental, ["time-limits", "flashes"]);
  assert.deepEqual(parseArgs(["--experimental", "media"], { KIKORI_EXPERIMENTAL: "flashes" }).settings.experimental, ["media"]);
  assert.throws(() => parseArgs(["--experimental", "videos"], { KIKORI_LANG: "ja" }), /知らない実験的な機能です: videos/);
  // states は --states で有効にする。
  const viaFlag = parseArgs(["--states"], { KIKORI_LANG: "ja" });
  assert.deepEqual(viaFlag.settings.experimental, ["states"]);
  assert.deepEqual(viaFlag.warnings, []);
  assert.deepEqual(parseArgs([], { KIKORI_STATES: "1" }).settings.experimental, ["states"]);
  assert.deepEqual(parseArgs(["--states", "--experimental", "media"], {}).settings.experimental, ["media", "states"]);
  assert.equal(parseArgs([], { KIKORI_NO_AUTO_INSTALL: "1" }).settings.autoInstall, false);
  assert.deepEqual(parseArgs([], {}).settings, { lang: "en", allowedHosts: LOOPBACK_HOSTS, allowedFrameHosts: [], fileRoot: null, allowFile: true, autoInstall: true, storageState: null, keepRecord: null, keepRecordScope: "review", keepRecordTrace: false, experimental: [] });
  // 記録の保存先、範囲、trace は、オプションでも環境変数でも指定できる。指定しなければ残さない。
  const kept = parseArgs(["--keep-record", "kept", "--keep-record-scope", "all", "--keep-record-trace"], {}).settings;
  assert.deepEqual([kept.keepRecord, kept.keepRecordScope, kept.keepRecordTrace], ["kept", "all", true]);
  const fromEnv = parseArgs([], { KIKORI_KEEP_RECORD: "kept", KIKORI_KEEP_RECORD_SCOPE: "all", KIKORI_KEEP_RECORD_TRACE: "1" }).settings;
  assert.deepEqual([fromEnv.keepRecord, fromEnv.keepRecordScope, fromEnv.keepRecordTrace], ["kept", "all", true]);
  assert.throws(() => parseArgs(["--keep-record-scope", "some"], {}), /review or all/);
  // 新しい名前では、知らせは出ない。
  assert.deepEqual(parseArgs(["--keep-record", "kept", "--keep-record-scope", "all", "--keep-record-trace"], {}).warnings, []);
  // * を指定したときだけ、すべてのホストを開く。
  assert.equal(parseArgs(["--allow-host", "*"], {}).settings.allowedHosts, null);
  assert.equal(parseArgs([], { KIKORI_ALLOWED_HOSTS: "*" }).settings.allowedHosts, null);
  assert.deepEqual(parseArgs(["--allow-frame-host", "*"], {}).settings.allowedFrameHosts, ["*"]);
  assert.equal(parseArgs(["--help"], {}).help, true);
});

test("起動時の引数: 使えなくなった古い名前は、新しい名前をすべて示して起動を止める", async () => {
  // mobile の設定のモジュールは、読み込んだときに Web の設定を置き換えるので、元に戻す。
  const web = getWebSettings();
  const { parseArgs: parseMobileArgs } = await import("../packages/mobile/src/config.js");
  setWebSettings(web);
  const parsers: [string, (argv: string[], env: NodeJS.ProcessEnv) => { settings: { keepRecord?: string | null; experimental: string[] }; warnings: string[] }][] = [
    ["kikori", parseArgs],
    ["kikori-mobile", (argv, env) => parseMobileArgs(["--browser", "com.android.chrome", ...argv], env)],
  ];
  const messageOf = (run: () => unknown): string => {
    try {
      run();
    } catch (error) {
      return (error as Error).message;
    }
    return assert.fail("起動が止まらない");
  };
  for (const [product, parse] of parsers) {
    // オプションは、値の書き方によらず、まとめて知らせる。
    const flags = messageOf(() => parse(["--keep-evidence", "kept", "--keep-evidence-scope=all", "--keep-evidence-trace", "--lang", "ja"], { KIKORI_LANG: "en" }));
    assert.match(flags, /起動を止めました/, product);
    for (const suffix of ["", "-scope", "-trace"]) assert.ok(flags.includes(`「--keep-evidence${suffix}」は「--keep-record${suffix}」に変わりました。`), `${product}: ${flags}`);
    // 環境変数は、黙って無視しない。
    for (const suffix of ["", "_SCOPE", "_TRACE"]) {
      const env = messageOf(() => parse([], { KIKORI_LANG: "en", [`KIKORI_KEEP_EVIDENCE${suffix}`]: "1" }));
      assert.ok(env.includes(`"KIKORI_KEEP_EVIDENCE${suffix}" is now "KIKORI_KEEP_RECORD${suffix}".`), `${product}: ${env}`);
    }
    assert.match(messageOf(() => parse(["--experimental", "states,media"], { KIKORI_LANG: "ja" })), /から states を外し、「--states」\(または KIKORI_STATES=1\) を足してください。/, product);
    assert.match(messageOf(() => parse(["--states"], { KIKORI_LANG: "en", KIKORI_EXPERIMENTAL: "states" })), /Remove "states" from --experimental/, product);
    // --experimental で上書きしても、環境変数の states を黙って落とさない。states がなければ、上書きして起動する。
    for (const old of ["states", "states,media"]) assert.match(messageOf(() => parse(["--experimental", "media"], { KIKORI_LANG: "en", KIKORI_EXPERIMENTAL: old })), /Remove "states" from --experimental/, product);
    assert.deepEqual(parse(["--experimental", "media"], { KIKORI_LANG: "en", KIKORI_EXPERIMENTAL: "time-limits" }).settings.experimental, ["media"], product);
    // --help と一緒でも止める。次のオプションは、古い名前の値として読み飛ばさない。
    assert.match(messageOf(() => parse(["--keep-evidence", "kept", "--help"], { KIKORI_LANG: "en" })), /"--keep-evidence" is now/, product);
    assert.equal(messageOf(() => parse(["--keep-evidence-trace", "--bogus"], { KIKORI_LANG: "en" })), "Unknown option: --bogus", product);
    // 0 でも、古い名前を使っていることに変わりはない。
    assert.match(messageOf(() => parse([], { KIKORI_LANG: "en", KIKORI_KEEP_EVIDENCE_TRACE: "0" })), /"KIKORI_KEEP_EVIDENCE_TRACE" is now/, product);
    // - で始まる値も読み飛ばし、値ではなく古い名前を知らせる。
    assert.ok(messageOf(() => parse(["--keep-evidence", "-kept"], { KIKORI_LANG: "en" })).includes('"--keep-evidence" is now "--keep-record".'), product);
    // 古い名前ではない引数は、これまでどおり知らないものとして止める。
    for (const other of ["--keep-proof", "KIKORI_KEEP_EVIDENCE", "constructor"]) assert.equal(messageOf(() => parse([other], { KIKORI_LANG: "en" })), `Unknown option: ${other}`, product);
    assert.match(messageOf(() => parse(["--experimental", "constructor"], { KIKORI_LANG: "en" })), /^Unknown experimental feature: constructor/, product);
    // 知らない名前の候補に、使えない states を挙げない。
    assert.doesNotMatch(messageOf(() => parse(["--experimental", "videos"], { KIKORI_LANG: "en" })), /states/, product);
    // 新しい名前の環境変数もあれば、そちらを使う。空の値は、指定なしとみなす。
    const both = parse([], { KIKORI_KEEP_RECORD: "new", KIKORI_KEEP_EVIDENCE: "old" });
    assert.deepEqual([both.settings.keepRecord, both.warnings], ["new", []], product);
    assert.equal(parse([], { KIKORI_KEEP_EVIDENCE: "" }).settings.keepRecord, null, product);
  }
});

test("起動時の引数: 環境変数を読み、引数があればそちらを使う", () => {
  const env = { KIKORI_ALLOWED_HOSTS: "a.test", KIKORI_FILE_ROOT: "/env" };
  assert.deepEqual(parseArgs([], env).settings.allowedHosts, ["a.test"]);
  assert.deepEqual(parseArgs(["--allow-host", "b.test"], env).settings.allowedHosts, ["b.test"]);
  assert.equal(parseArgs(["--file-root", "/arg"], env).settings.fileRoot, "/arg");
});

test("起動時の引数: 誤った指定を拒否する", () => {
  const ja = { KIKORI_LANG: "ja" };
  assert.throws(() => parseArgs(["--allow-host"], ja), /値が必要/);
  assert.throws(() => parseArgs(["--allow-host", "http://example.com/"], ja), /解釈できません/);
  assert.throws(() => parseArgs(["--unknown"], ja), /知らないオプション/);
  assert.throws(() => parseArgs(["--unknown"], {}), /Unknown option/);
  assert.throws(() => parseArgs(["--lang", "fr"], {}), /must be ja or en/);
});

test("起動時の引数: 言語は、指定、環境変数、環境の言語設定の順に決まる", () => {
  assert.equal(parseArgs([], {}).settings.lang, "en");
  assert.equal(parseArgs([], { LANG: "ja_JP.UTF-8" }).settings.lang, "ja");
  assert.equal(parseArgs([], { LANG: "ja_JP.UTF-8", KIKORI_LANG: "en" }).settings.lang, "en");
  assert.equal(parseArgs(["--lang", "ja"], { KIKORI_LANG: "en" }).settings.lang, "ja");
});

test("ホストの照合: ポート、ワイルドカード、IPv6 を扱う", () => {
  const allowed = (url: string, hosts: string[] | null): boolean => isHostAllowed(new URL(url), settings(hosts));
  assert.equal(allowed("http://anything.test/", null), true);
  assert.equal(allowed("http://localhost:3000/a", ["localhost:3000"]), true);
  assert.equal(allowed("http://localhost:4000/a", ["localhost:3000"]), false);
  assert.equal(allowed("http://localhost:4000/a", ["localhost"]), true);
  assert.equal(allowed("https://example.com/", ["example.com:443"]), true);
  assert.equal(allowed("https://www.example.com/", ["*.example.com"]), true);
  assert.equal(allowed("https://example.com/", ["*.example.com"]), false);
  assert.equal(allowed("https://evilexample.com/", ["*.example.com"]), false);
  assert.equal(allowed("https://example.com.evil.test/", ["example.com"]), false);
  assert.equal(allowed("http://[::1]:8080/", ["[::1]:8080"]), true);
  assert.equal(allowed("http://169.254.169.254/", ["localhost"]), false);
  // ポートを省いた wss: は 443、ws: は 80 として照合する。
  assert.equal(allowed("wss://example.com/socket", ["example.com:443"]), true);
  assert.equal(allowed("wss://example.com/socket", ["example.com:80"]), false);
  assert.equal(allowed("ws://example.com/socket", ["example.com:80"]), true);
});

test("宛先の制限: 何も指定しなければ、自分のコンピューターのサーバーだけを開く", async () => {
  configure(parseArgs([], { KIKORI_LANG: "ja" }).settings);
  const ok = await checkReflow({ url: `http://127.0.0.1:${port}/page` });
  assert.equal(ok.check, "reflow");
  assert.equal(assertAllowedUrl("http://localhost:3000/").hostname, "localhost");
  assert.equal(assertAllowedUrl("http://app.localhost:5173/").hostname, "app.localhost");
  assert.throws(() => assertAllowedUrl("https://example.com/"), /開いてよいホストに含まれていません/);
  assert.throws(() => assertAllowedUrl("http://192.168.0.1/"), /開いてよいホスト/);
  assert.throws(() => assertAllowedUrl("http://localhost.example.com/"), /開いてよいホスト/);
});

test("宛先の制限: 許可したホストは検査でき、ほかのホストは開かない", async () => {
  configure(settings([`127.0.0.1:${port}`]));
  const ok = await checkReflow({ url: `http://127.0.0.1:${port}/page` });
  assert.equal(ok.check, "reflow");
  await assert.rejects(checkReflow({ url: `http://localhost:${port}/page` }), /開いてよいホストに含まれていません/);
  assert.throws(() => assertAllowedUrl("http://169.254.169.254/latest/meta-data/"), /開いてよいホスト/);
});

test("宛先の制限: 許可したホストから別のホストへ転送されたら、結果を返さない", async () => {
  configure(settings([`127.0.0.1:${port}`]));
  await assert.rejects(checkReflow({ url: `http://127.0.0.1:${port}/redirect` }), /開いてよいホストに含まれていません/);
});

test("宛先の制限: 読み込みのあとで別のホストへ転送されても、結果を返さない", async () => {
  configure(settings([`127.0.0.1:${port}`]));
  await assert.rejects(checkReflow({ url: `http://127.0.0.1:${port}/late`, waitMs: 400 }), /開いてよいホストに含まれていません/);
});

test("読み込み: 画像などの読み込みも、開いてよいホストの一覧に従う", async () => {
  configure(settings([`127.0.0.1:${port}`]));
  pixelHits.length = 0;
  const blocked = await checkReflow({ url: `http://127.0.0.1:${port}/with-image` });
  assert.deepEqual(pixelHits, [`127.0.0.1:${port}`]);
  assert.match(blocked.notes?.join("\n") ?? "", new RegExp(`1 件の宛先 \\(localhost:${port}\\) からの読み込みを止めました`));

  configure(settings([`127.0.0.1:${port}`, `localhost:${port}`]));
  pixelHits.length = 0;
  const allowed = await checkReflow({ url: `http://127.0.0.1:${port}/with-image` });
  assert.deepEqual(pixelHits.sort(), [`127.0.0.1:${port}`, `localhost:${port}`]);
  assert.equal(allowed.notes, undefined);
});

test("読み込み: 画像の転送が許可したホストの一覧にないホストへ向かうなら、送らずに止めて、結果の補足に書く", async () => {
  configure(settings([`127.0.0.1:${port}`]));
  pixelHits.length = 0;
  const blocked = await checkReflow({ url: `http://127.0.0.1:${port}/with-redirected-image` });
  assert.ok((blocked.notes ?? []).some((note) => note.includes(`localhost:${port}`)), JSON.stringify(blocked.notes));
  // 補足に書くだけでなく、転送先へ実際に要求が届いていないことも確かめる。
  assert.deepEqual(pixelHits, []);
  configure(settings([`127.0.0.1:${port}`, `localhost:${port}`]));
  assert.equal((await checkReflow({ url: `http://127.0.0.1:${port}/with-redirected-image` })).check, "reflow");
});

/** それぞれの iframe の中身が読み込まれたかを調べる。 */
const loadedFrames = (): Promise<Record<string, boolean>> =>
  withPage({ url: `http://127.0.0.1:${port}/framed`, viewport: { width: 800, height: 600 }, waitMs: 200 }, async (page) => {
    const loaded: Record<string, boolean> = {};
    for (const id of ["same", "other"]) {
      const frame = await (await page.$(`#${id}`))!.contentFrame();
      loaded[id] = (await frame?.locator("#secret").count().catch(() => 0)) === 1;
    }
    return loaded;
  });

test("iframe: 既定ではすべての読み込みを止め、止めたことを結果に書く", async () => {
  configure(settings(null));
  const { same, other } = (await loadedFrames()) as { same: boolean; other: boolean };
  assert.deepEqual({ same, other }, { same: false, other: false });
  const result = await checkReflow({ url: `http://127.0.0.1:${port}/framed` });
  assert.match(result.notes?.join("\n") ?? "", /iframe の読み込みを 2 件止めました/);
});

test("iframe: self は同じホストだけを、ホストの指定はそのホストだけを、* はすべてを許可する", async () => {
  const pick = async (frames: string[]): Promise<{ same: boolean; other: boolean }> => {
    configure(settings(null, frames));
    const { same, other } = (await loadedFrames()) as { same: boolean; other: boolean };
    return { same, other };
  };
  assert.deepEqual(await pick(["self"]), { same: true, other: false });
  assert.deepEqual(await pick([`localhost:${port}`]), { same: false, other: true });
  assert.deepEqual(await pick(["*"]), { same: true, other: true });
});

test("file: のページは、許可したディレクトリの外のファイルを、移動でも iframe でも読めない", async () => {
  // 範囲の内側と外側に、それぞれ目印の文を置いたファイルを用意する。
  // 内側が読めることを先に確かめてから、外側が読めないことを確かめる。
  // 内側も読めていないのに「外側が読めなかった」だけを見ると、file: が丸ごと開けていない場合と区別できない。
  const inside = mkdtempSync(path.join(tmpdir(), "kikori-inside-"));
  const outside = mkdtempSync(path.join(tmpdir(), "kikori-outside-"));
  writeFileSync(path.join(inside, "page.html"), `<!doctype html><html lang="ja"><title>内側</title><body><h1>範囲の内側のページ</h1></body></html>`);
  writeFileSync(path.join(outside, "secret.html"), `<!doctype html><html lang="ja"><title>外側</title><body><h1>範囲の外側の秘密</h1></body></html>`);
  try {
    configure({ ...settings(null, ["self"]), fileRoot: inside });
    const url = pathToFileURL(path.join(inside, "page.html")).href;
    const outsideUrl = pathToFileURL(path.join(outside, "secret.html")).href;
    const viewport = { width: 800, height: 600 };

    // 対照: 範囲の内側のページは、本文まで読める。
    const control = await withPage({ url, viewport }, async (page) => page.locator("body").innerText());
    assert.ok(control.includes("範囲の内側のページ"), "範囲の内側のページが開けていない");

    // 移動は止めるか、止められなければ結果を返さない。どちらでも、外側の中身は外に出ない。
    const moved = await withPage({ url, viewport }, async (page) => {
      await page.evaluate((target) => (location.href = target), outsideUrl).catch(() => undefined);
      await page.waitForTimeout(300);
      return { url: page.url(), text: await page.locator("body").innerText().catch(() => "") };
    }).catch(() => ({ url: "rejected", text: "" }));
    assert.ok(!moved.url.includes("secret.html"), `範囲の外へ移動できた: ${moved.url}`);
    assert.ok(!moved.text.includes("範囲の外側の秘密"), "移動で範囲の外側の中身が読めた");

    const framed = await withPage({ url, viewport }, async (page) => {
      await page.evaluate((target) => {
        const frame = document.createElement("iframe");
        frame.id = "outside";
        frame.src = target;
        document.body.append(frame);
      }, outsideUrl);
      await page.waitForTimeout(300);
      const frame = await (await page.$("#outside"))!.contentFrame();
      return { text: (await frame?.locator("body").innerText().catch(() => "")) ?? "" };
    }).catch(() => ({ text: "" }));
    assert.ok(!framed.text.includes("範囲の外側の秘密"), "iframe で範囲の外側の中身が読めた");
  } finally {
    rmSync(inside, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("ログイン済みの状態: 指定すると、ログイン後のページを開ける", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "kikori-state-"));
  const file = path.join(dir, "state.json");
  writeFileSync(
    file,
    JSON.stringify({
      cookies: [{ name: "session", value: "valid", domain: "127.0.0.1", path: "/", expires: -1, httpOnly: true, secure: false, sameSite: "Lax" }],
      origins: [],
    }),
  );
  const heading = (): Promise<string> =>
    withPage({ url: `http://127.0.0.1:${port}/members`, viewport: { width: 800, height: 600 } }, (page) => page.locator("h1").innerText());

  configure(settings([`127.0.0.1:${port}`]));
  assert.equal(await heading(), "ログイン");

  configure({ ...settings([`127.0.0.1:${port}`]), storageState: file });
  assert.equal(await heading(), "会員ページ");
  const audited = await checkReflow({ url: `http://127.0.0.1:${port}/members` });
  assert.equal(audited.check, "reflow");

  // ログイン状態では、ページ内のリンクを自動ではたどらない。
  const site = await auditSite({ url: `http://127.0.0.1:${port}/members` });
  assert.ok(site.notes?.some((note) => /リンクは自動ではたどっていません/.test(note)));
});

test("ログイン済みの状態: 開いてよいホストに属さない Cookie とローカルストレージは持ち込まない", () => {
  const state = {
    cookies: [
      { name: "a", domain: "app.example.com", secure: true },
      { name: "b", domain: ".example.com", secure: true },
      { name: "c", domain: "tracker.test", secure: false },
      { name: "d", domain: "localhost", secure: false },
    ],
    origins: [{ origin: "https://app.example.com" }, { origin: "https://tracker.test" }],
  };
  const only = (hosts: string[] | null): { cookies: string[]; origins: string[] } => {
    const filtered = filterStorageState(state, settings(hosts));
    return { cookies: filtered.cookies.map((c) => c.name), origins: filtered.origins.map((o) => o.origin) };
  };
  // .example.com の Cookie は app.example.com にも送られるので、残す。
  assert.deepEqual(only(["app.example.com"]), { cookies: ["a", "b"], origins: ["https://app.example.com"] });
  assert.deepEqual(only(["*.example.com"]), { cookies: ["a", "b"], origins: ["https://app.example.com"] });
  assert.deepEqual(only(["other.example.com"]), { cookies: ["b"], origins: [] });
  // ポートつきの指定でも、Cookie はホスト名で照合する。
  assert.deepEqual(only(["localhost:3000"]), { cookies: ["d"], origins: [] });
  assert.deepEqual(only(["example.org"]), { cookies: [], origins: [] });
  // すべてのホストを許可しているときは、そのまま使う。
  assert.equal(only(null).cookies.length, 4);
});

test("ログイン済みの状態: 操作を試す間は、スクリプトからの通信を止める", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "kikori-state-"));
  const file = path.join(dir, "state.json");
  writeFileSync(file, JSON.stringify({ cookies: [{ name: "session", value: "valid", domain: "127.0.0.1", path: "/", expires: -1, httpOnly: true, secure: false, sameSite: "Lax" }], origins: [] }));
  const url = `http://127.0.0.1:${port}/settings`;

  try {
    // 状態を読み込んでいなければ、チェックの切り替えで通信が届く。経路ごとに確かめるので、
    // どれかの経路が凍結の前から届かなくなれば、下の「届かない」は何も示さなくなり、ここで落ちる。
    // iframe の読み込みも許可して、iframe を使う経路まで確かめる。
    configure(settings([`127.0.0.1:${port}`], ["self"]));
    toggleHits.clear();
    await checkInteraction({ url });
    for (const via of ["fetch", "img", "frame"]) assert.ok((toggleHits.get(via) ?? 0) >= 1, `${via}: ${JSON.stringify([...toggleHits])}`);
    // sendBeacon は POST なので、操作を試す間の書き込みの保留 (blockWrites) で凍結の前から止まる。
    // 凍結がこの経路を止めることは、このテストでは示せない。
    assert.equal(toggleHits.get("beacon") ?? 0, 0);

    configure({ ...settings([`127.0.0.1:${port}`], ["self"]), storageState: file });
    toggleHits.clear();
    const frozen = await checkInteraction({ url });
    assert.equal(toggleCount(), 0, JSON.stringify([...toggleHits]));
    assert.match(frozen.notes?.join("\n") ?? "", /通信をすべて止めました/);
  } finally {
    configure(original);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ログイン済みの状態: ファイルを読めないときは、起動時に知らせる", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "kikori-state-"));
  const broken = path.join(dir, "broken.json");
  writeFileSync(broken, "not json");
  const ja = { KIKORI_LANG: "ja" };
  assert.throws(() => parseArgs(["--storage-state", path.join(dir, "missing.json")], ja), /--storage-state のファイルを読めません/);
  assert.throws(() => parseArgs(["--storage-state", broken], ja), /--storage-state のファイルを読めません/);
  assert.throws(() => parseArgs([], { KIKORI_STORAGE_STATE: broken }), /Cannot read the --storage-state file/);
});

test("ログイン済みの状態: trace を残す設定と一緒に使うと、trace にログインの情報が入ることを知らせ、起動は続ける", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "kikori-state-"));
  const state = path.join(dir, "state.json");
  writeFileSync(state, JSON.stringify({ cookies: [], origins: [] }));
  const both = parseArgs(["--storage-state", state, "--keep-record", dir, "--keep-record-trace"], { KIKORI_LANG: "ja" });
  // 起動は止めない。設定はそのまま入る。
  assert.equal(both.settings.storageState, state);
  assert.equal(both.settings.keepRecordTrace, true);
  assert.equal(both.warnings.length, 1);
  assert.match(both.warnings[0]!, /Cookie や Authorization のヘッダー/);
  assert.match(both.warnings[0]!, /--keep-record-trace を外して/);
  assert.match(parseArgs([], { KIKORI_STORAGE_STATE: state, KIKORI_KEEP_RECORD: dir, KIKORI_KEEP_RECORD_TRACE: "1", KIKORI_LANG: "en" }).warnings[0]!, /cookies and Authorization headers/);
  // ログイン済みの状態がない、trace を残さない、記録を残さない、のどれかなら、知らせない。
  assert.deepEqual(parseArgs(["--keep-record", dir, "--keep-record-trace"], {}).warnings, []);
  assert.deepEqual(parseArgs(["--storage-state", state, "--keep-record", dir], {}).warnings, []);
  assert.deepEqual(parseArgs(["--storage-state", state, "--keep-record-trace"], {}).warnings, []);
});

test("宛先の制限: file: の URL を無効にできる", () => {
  configure({ lang: "ja", allowedHosts: null, allowedFrameHosts: [], fileRoot: null, allowFile: false, autoInstall: true, storageState: null, experimental: [] });
  const fixture = new URL("../../test/fixtures/good.html", import.meta.url).href;
  try {
    assert.throws(() => assertAllowedUrl(fixture), /受け付けない設定/);
  } finally {
    configure(original);
  }
  assert.equal(assertAllowedUrl(fixture).protocol, "file:");
});

test("起動時の設定に知らせがあるときは、サーバーの説明とツールの応答に、利用者へ伝える知らせが入る", async () => {
  const warnings = ["kikori の設定についての知らせ"];
  // 前のテストの設定や開発者の環境に頼らず、not-allowed.example を許可しない設定で始める。
  configure(settings(["127.0.0.1"]));
  setConfigNotices(warnings);
  try {
    const server = createMcpServer();
    const client = new Client({ name: "test", version: "0.0.0" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    assert.equal(client.getInstructions(), warnings[0]);
    // 失敗した呼び出しにも添える。設定を直すきっかけは、どの応答からでも得られるようにする。
    const failed = (await client.callTool({ name: "check_reflow", arguments: { url: "https://not-allowed.example/" } })) as { content: { type: string; text?: string }[]; isError?: boolean };
    assert.equal(failed.isError, true);
    assert.equal(failed.content.at(-1)?.text, warnings[0]);
    await client.close();
  } finally {
    setConfigNotices([]);
  }
  assert.deepEqual(configNotices(), []);

  // 知らせがないときは、何も添えない。
  const server = createMcpServer();
  const client = new Client({ name: "test", version: "0.0.0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  assert.equal(client.getInstructions(), undefined);
  const plain = (await client.callTool({ name: "check_reflow", arguments: { url: "https://not-allowed.example/" } })) as { content: { type: string; text?: string }[] };
  assert.equal(plain.content.length, 1);
  await client.close();
  configure(original);
});
