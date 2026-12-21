import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer as createTcpServer, type AddressInfo } from "node:net";
import { after, afterEach, before, test } from "node:test";
import { chromium, type Browser } from "playwright";
import WebSocket from "ws";
import type { CheckResult } from "../../core/src/types.js";
import { auditPage } from "../../core/src/web/checks/audit.js";
import { checkAxe } from "../../core/src/web/checks/axe.js";
import { checkKeyboardFocus } from "../../core/src/web/checks/focus.js";
import { checkReflow } from "../../core/src/web/checks/reflow.js";
import { auditSite } from "../../core/src/web/checks/site.js";
import { captureScreenshot, collectEvidence } from "../../core/src/web/evidence.js";
import { assertAllowedUrl, withPage } from "../../core/src/web/page.js";
import { configure, getSettings, parseArgs } from "../src/config.js";
import { openDeviceBrowser, parseBars, parseDisplay, parseReverseList, reversePorts, unreversePorts, viewportOf, type Adb, type Probe } from "../src/device/android.js";
import { startProxy } from "../src/device/proxy.js";
import { isLoopbackHost, setDeviceOpenerForTest, useDevice } from "../src/platform.js";

// 端末の代わりに、リモートデバッグのポートを開けた Chromium を使う。利用者のタブと Cookie を用意しておき、
// プロキシを通すとそれが見えないこと、検査のあとも残っていることを確かめる。

useDevice();

const PACKAGE = "com.example.browser";
const original = getSettings();
let server: Server;
let port: number;
let other: Server;
let otherPort: number;
let chrome: Browser;
let debugPort: number;
/** プロキシを通さない接続。利用者のタブと Cookie の状態を確かめるために使う。 */
let direct: Browser;

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const probe = createTcpServer();
    probe.listen(0, "127.0.0.1", () => {
      const { port: free } = probe.address() as AddressInfo;
      probe.close(() => resolve(free));
    });
  });

/**
 * リモートデバッグのポートを開けた Chromium を起動する。空いているポートを探してからブラウザが使うまでの間に、
 * ほかのプロセスがそのポートを取ることがある。そのときは、つないだ先が自分の起動したブラウザでないので、
 * 目印のページがポートの一覧に出るかで見分け、ポートを替えて起動し直す。
 */
async function launchWithDebugPort(): Promise<{ browser: Browser; port: number }> {
  for (let attempt = 1; ; attempt++) {
    const port = await freePort();
    const browser = await chromium.launch({ args: [`--remote-debugging-port=${port}`] });
    const marker = `about:blank#kikori-debug-${port}-${attempt}`;
    const page = await browser.newPage();
    await page.goto(marker);
    const listed = await fetch(`http://127.0.0.1:${port}/json/list`)
      .then((response) => response.json() as Promise<{ url: string }[]>)
      .then((targets) => targets.some((target) => target.url === marker))
      .catch(() => false);
    await page.close();
    if (listed) return { browser, port };
    await browser.close();
    if (attempt >= 5) throw new Error("リモートデバッグのポートを開けた Chromium を起動できない");
  }
}

before(async () => {
  const html = (body: string): string => `<!doctype html><html lang="ja"><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>ページ</title></head><body>${body}</body></html>`;
  server = createServer((req, res) => {
    if (req.url === "/sw.js") {
      res.writeHead(200, { "content-type": "text/javascript" });
      res.end("self.addEventListener('fetch', () => {});");
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(req.url === "/user" ? html("<h1>利用者が開いているページ</h1>") : html(`<h1>検査するページ</h1><p><img id="no-alt" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" width="20" height="20"></p>`));
  });
  other = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "access-control-allow-origin": "*" });
    res.end(html("<h1>許可していないホスト</h1>"));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
  otherPort = (other.address() as AddressInfo).port;
  ({ browser: chrome, port: debugPort } = await launchWithDebugPort());
  direct = await chromium.connectOverCDP(`http://127.0.0.1:${debugPort}`);
  const user = direct.contexts()[0]!;
  await user.addCookies([{ name: "session", value: "secret", url: `http://127.0.0.1:${port}/` }]);
  const tab = await user.newPage();
  await tab.goto(`http://127.0.0.1:${port}/user`);
});

after(async () => {
  setDeviceOpenerForTest(null);
  configure(original);
  await direct?.close();
  await chrome?.close();
  server?.close();
  other?.close();
});

/**
 * 偽の adb が受けた、筋の通らない forward と reverse の呼び出し。検査は adb の失敗を握りつぶすことがあるので、
 * 偽の adb が投げるだけでは気づけない。テストごとに、ここが空であることを確かめる。
 */
const unexpectedAdbCalls: string[] = [];
afterEach(() => {
  const unexpected = unexpectedAdbCalls.splice(0);
  assert.deepEqual(unexpected, []);
});

/** 実機の出力をまねた adb。フォワードの先は、上で起動した Chromium にする。 */
function fakeAdb(overrides: Record<string, string> = {}): { adb: Adb; calls: string[] } {
  const calls: string[] = [];
  /** forward tcp:0 で返したポートと、reverse でつないだポートの、つないだ数。外すのは、つないだものだけ。 */
  const forwarded = new Map<number, number>();
  const reversed = new Map<number, number>();
  const add = (open: Map<number, number>, port: number): void => void open.set(port, (open.get(port) ?? 0) + 1);
  const remove = (open: Map<number, number>, port: number): boolean => {
    const count = open.get(port) ?? 0;
    if (count === 0) return false;
    open.set(port, count - 1);
    return true;
  };
  const answers: Record<string, string> = {
    "get-state": "device\n",
    "shell dumpsys power": "  mWakefulness=Awake\n",
    "shell dumpsys trust": ' User "所有者" (id=0, flags=0x4c13) (current): trustState=UNTRUSTED, trustManaged=0, deviceLocked=0\n',
    [`shell pm path ${PACKAGE}`]: "package:/data/app/base.apk\n",
    [`shell pidof ${PACKAGE}`]: "4242\n",
    [`shell cmd package resolve-activity --brief -c android.intent.category.LAUNCHER ${PACKAGE}`]: `priority=0 preferredOrder=0\n${PACKAGE}/.Main\n`,
    [`shell am start -W -n ${PACKAGE}/.Main`]: "Status: ok\n",
    "shell cat /proc/net/unix": "0000000000000000: 00000002 00000000 00010000 0001 01 41755602 @chrome_devtools_remote\n0000000000000000: 00000002 00000000 00010000 0001 01 47400834 @stetho_com.example.other_devtools_remote\n",
    "forward tcp:0 localabstract:chrome_devtools_remote": `${debugPort}\n`,
    "forward tcp:0 localabstract:other_devtools_remote": "40001\n",
    "shell wm size": "Physical size: 1248x1972\n",
    "shell wm density": "Physical density: 420\n",
    "shell dumpsys window": WINDOW_DUMP,
    "shell getprop ro.product.model": "SM-F971Q\n",
    "reverse --list": "",
    ...overrides,
  };
  const adb: Adb = async (args) => {
    const key = args.join(" ");
    calls.push(key);
    const unexpected = (): never => {
      unexpectedAdbCalls.push(key);
      throw new Error(`unexpected adb call: ${key}`);
    };
    const removeForward = /^forward --remove tcp:(\d+)$/.exec(key);
    if (removeForward) {
      if (!remove(forwarded, Number(removeForward[1]))) unexpected();
      return "";
    }
    const addReverse = /^reverse tcp:(\d+) tcp:(\d+)$/.exec(key);
    if (addReverse) {
      if (addReverse[1] !== addReverse[2]) unexpected();
      add(reversed, Number(addReverse[1]));
      return "";
    }
    const removeReverse = /^reverse --remove tcp:(\d+)$/.exec(key);
    if (removeReverse) {
      if (!remove(reversed, Number(removeReverse[1]))) unexpected();
      return "";
    }
    if (key === "shell input keyevent KEYCODE_WAKEUP") return "";
    if (!(key in answers)) {
      // 知らない forward と reverse は、筋の通らない呼び出しとして数える。ほかのコマンドは、これまでどおり投げるだけ。
      if (/^(forward|reverse) /.test(key)) return unexpected();
      throw new Error(`unexpected adb call: ${key}`);
    }
    if (key.startsWith("forward tcp:0 ")) add(forwarded, Number(answers[key]!.trim()));
    return answers[key]!;
  };
  return { adb, calls };
}
/** Chromium のポートだけを、指定したブラウザのものとして答える。 */
const fakeProbe: Probe = async (p) => (p === debugPort ? { packageName: PACKAGE, version: "Chrome/158.0.8127.42", endpoint: await browserEndpoint() } : { packageName: "com.example.other", version: "x", endpoint: "ws://127.0.0.1:1/devtools/browser" });
/** Chromium の CDP の URL */
const browserEndpoint = async (): Promise<string> => ((await (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json()) as { webSocketDebuggerUrl: string }).webSocketDebuggerUrl;

// 折りたたみの実機の dumpsys window から抜き出した行。画面が 2 つあるので、別の画面のバーも混じる。
const WINDOW_DUMP = `
        InsetsSource id=a87d0001 type=navigationBars frame=[0,1846][1248,1972] visible=true flags= sideHint=BOTTOM
        InsetsSource id=22d20000 type=statusBars frame=[0,0][1248,110] visible=true flags= sideHint=TOP
        InsetsSource id=54460001 type=navigationBars frame=[0,0][0,0] visible=false flags=INVALID sideHint=NONE
        InsetsSource id=99990001 type=statusBars frame=[0,0][2448,105] visible=true flags= sideHint=TOP
`;

test("端末: 画面の大きさとシステムのバーからビューポートを求める", () => {
  const display = parseDisplay("Physical size: 1248x1972\n", "Physical density: 420\n");
  assert.deepEqual(display, { width: 1248, height: 1972, scale: 2.625 });
  // ステータスバー 110px とナビゲーションバー 126px。幅の合わない別の画面のバーは数えない。
  assert.equal(parseBars(WINDOW_DUMP, display), 236);
  assert.deepEqual(viewportOf(display, 236), { width: 475, height: 605 });
  // Override の値があればそちらを使う。バーを読み取れないときは 24dp と 48dp とみなす。
  const overridden = parseDisplay("Physical size: 1080x2400\nOverride size: 720x1600\n", "Physical density: 440\nOverride density: 320\n");
  assert.deepEqual(overridden, { width: 720, height: 1600, scale: 2 });
  assert.equal(parseBars("", overridden), 144);
  assert.throws(() => parseDisplay("", ""));
});

test("端末: 端末自身を指すホストを、表記によらず見分ける", () => {
  const host = (url: string): string => new URL(url).hostname;
  for (const url of ["http://localhost/", "http://app.localhost/", "http://127.0.0.1/", "http://127.0.0.2/", "http://127.1/", "http://0x7f.0.0.1/", "http://2130706433/", "http://0.0.0.0/", "http://[::1]/", "http://[::]/", "http://[::ffff:127.0.0.1]/", "http://[::127.0.0.1]/"]) {
    assert.ok(isLoopbackHost(host(url)), url);
  }
  for (const url of ["http://example.com/", "http://192.168.0.2/", "http://128.0.0.1/", "http://[2001:db8::1]/", "http://[::ffff:192.168.0.2]/", "http://localhost.example.com/"]) {
    assert.ok(!isLoopbackHost(host(url)), url);
  }
});

test("端末: 起動時のオプションでブラウザと端末を選び、書式の合わない値は断る", () => {
  assert.equal(parseArgs(["--browser", "com.chrome.beta"], {}).settings.browser, "com.chrome.beta");
  const fromEnv = parseArgs([], { KIKORI_ANDROID_BROWSER: "com.android.chrome", KIKORI_ANDROID_SERIAL: "R58M000" }).settings;
  assert.deepEqual([fromEnv.browser, fromEnv.serial], ["com.android.chrome", "R58M000"]);
  assert.equal(parseArgs(["--browser", "com.chrome.beta", "--serial", "emulator-5554", "--allow-host", "example.com"], {}).settings.allowedHosts?.[0], "example.com");
  // ログイン済みの状態で trace を残す設定には、trace にログインの情報が入ることを知らせる。起動は続ける。
  const stateDir = mkdtempSync(path.join(tmpdir(), "kikori-mobile-state-"));
  const state = path.join(stateDir, "state.json");
  writeFileSync(state, JSON.stringify({ cookies: [], origins: [] }));
  const traced = parseArgs(["--browser", "com.chrome.beta", "--storage-state", state, "--keep-record", stateDir, "--keep-record-trace"], { KIKORI_LANG: "en" });
  assert.equal(traced.settings.keepRecordTrace, true);
  assert.match(traced.warnings.join("\n"), /cookies and Authorization headers/);
  assert.deepEqual(parseArgs(["--browser", "com.chrome.beta", "--keep-record", stateDir, "--keep-record-trace"], {}).warnings, []);
  // ブラウザは必ず人が選ぶ。指定がなければ起動しない。
  assert.throws(() => parseArgs([], {}), /--browser/);
  assert.equal(parseArgs(["--help"], {}).help, true);
  // 断る理由まで確かめる。ほかの理由の誤りでは通さない。
  const badPackage = (name: string): RegExp => new RegExp(`(ブラウザのパッケージ名として解釈できません|Not a valid browser package name): ${name.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")} `);
  assert.throws(() => parseArgs(["--browser", "chrome; rm -rf /"], {}), badPackage("chrome; rm -rf /"));
  assert.throws(() => parseArgs(["--browser", "chrome"], {}), badPackage("chrome"));
  assert.throws(() => parseArgs(["--browser", "com.chrome.beta", "--serial", "x y"], {}), /(端末のシリアル番号として解釈できません|Not a valid device serial): x y$/);
  rmSync(stateDir, { recursive: true, force: true });
});

test("端末: 画面が消えているとき、ロック中、ブラウザがないときは、何もせずにエラーにする", async () => {
  const off = fakeAdb({ "shell dumpsys power": "  mWakefulness=Dozing\n" });
  await assert.rejects(openDeviceBrowser(PACKAGE, off.adb, [], fakeProbe), /画面が消えています/);
  const locked = fakeAdb({ "shell dumpsys trust": ' User "所有者" (id=0) (current): trustState=UNTRUSTED, deviceLocked=1\n' });
  await assert.rejects(openDeviceBrowser(PACKAGE, locked.adb, [], fakeProbe), /ロックされています/);
  const missing = fakeAdb({ [`shell pm path ${PACKAGE}`]: "" });
  await assert.rejects(openDeviceBrowser(PACKAGE, missing.adb, [], fakeProbe), /入っていません/);
  // どれもブラウザを起動する前に止まり、端末を操作するコマンドも送らない。
  for (const { calls } of [off, locked, missing]) assert.ok(!calls.some((call) => /am start|input|forward/.test(call)));
});

test("端末: 指定したブラウザのソケットだけにつなぎ、見つからなければフォワードを残さない", async () => {
  // ソケットはあるが、どれも別のアプリのもの。Firefox のように CDP のソケットがないブラウザでも同じになる。
  // ほかのアプリのソケット (stetho_、webview_) には問い合わせない。
  const { adb, calls } = fakeAdb({
    "shell cat /proc/net/unix": "0000: 00000002 00000000 00010000 0001 01 4 @other_devtools_remote\n0000: 00000002 00000000 00010000 0001 01 5 @stetho_com.example.app_devtools_remote\n0000: 00000002 00000000 00010000 0001 01 6 @webview_devtools_remote_1234\n",
  });
  await assert.rejects(openDeviceBrowser(PACKAGE, adb, [], fakeProbe), /Chromium 系のブラウザ/);
  const added = calls.filter((call) => call.startsWith("forward tcp:0")).length;
  assert.ok(added > 0);
  assert.equal(calls.filter((call) => call === "forward --remove tcp:40001").length, added);
  assert.ok(!calls.some((call) => /stetho_|webview_/.test(call)));

  // 名前の末尾の pid が、指定したブラウザのプロセスのものでないソケットには、問い合わせない。
  const foreign = fakeAdb({ "shell cat /proc/net/unix": "0000: 00000002 00000000 00010000 0001 01 4 @chrome_devtools_remote_9999\n" });
  await assert.rejects(openDeviceBrowser(PACKAGE, foreign.adb, [], fakeProbe), /リモートデバッグの接続が見つかりません/);
  assert.ok(!foreign.calls.some((call) => call.startsWith("forward tcp:0")));

  // 指定したブラウザを名乗るソケットが複数あれば、つながずに、フォワードも残さない。
  const twins = fakeAdb({
    "shell cat /proc/net/unix": "0000: 00000002 00000000 00010000 0001 01 4 @chrome_devtools_remote\n0000: 00000002 00000000 00010000 0001 01 5 @chrome_devtools_remote_4242\n",
    "forward tcp:0 localabstract:chrome_devtools_remote_4242": `${debugPort}\n`,
  });
  await assert.rejects(openDeviceBrowser(PACKAGE, twins.adb, [], fakeProbe), /名乗るリモートデバッグのソケットが複数あります/);
  assert.equal(twins.calls.filter((call) => call === `forward --remove tcp:${debugPort}`).length, 2);
});

test("端末: 並行して走る検査は adb reverse を共有し、最後の検査が終わったときだけ外す", async () => {
  // audit_page の中の検査の足し外しは adb の呼び出しからは区別できないので、数え方そのものを確かめる。
  const { adb, calls } = fakeAdb();
  const reverses = (): string[] => calls.filter((call) => /^reverse (--remove )?tcp:/.test(call));
  await reversePorts(adb, [4100]);
  await reversePorts(adb, [4100]);
  assert.deepEqual(reverses(), ["reverse tcp:4100 tcp:4100"]);
  // 先に終わった検査は外さない。まだ走っている検査がつないだまま使う。
  await unreversePorts(adb, [4100]);
  assert.deepEqual(reverses(), ["reverse tcp:4100 tcp:4100"]);
  await unreversePorts(adb, [4100]);
  assert.deepEqual(reverses(), ["reverse tcp:4100 tcp:4100", "reverse --remove tcp:4100"]);
});

test("端末: 検査の前からつながれていた adb reverse は、つなぎ直しも外しもしない", async () => {
  assert.deepEqual([...parseReverseList("UsbFfs tcp:3000 tcp:3000\nUsbFfs tcp:8080 tcp:9090\nUsbFfs localabstract:x tcp:1\n")], [3000, 8080]);
  assert.deepEqual([...parseReverseList("")], []);

  // 利用者が 3000 番をつないでいる。検査は 3000 番と 3001 番を使う。
  const { adb, calls } = fakeAdb({ "reverse --list": "UsbFfs tcp:3000 tcp:3000\n" });
  const device = await openDeviceBrowser(PACKAGE, adb, [3000, 3001], fakeProbe);
  assert.deepEqual(device.loopbackPorts, [3000, 3001]);
  await device.close();
  const reverses = calls.filter((call) => /^reverse (--remove )?tcp:/.test(call));
  assert.deepEqual(reverses, ["reverse tcp:3001 tcp:3001", "reverse --remove tcp:3001"]);
});

test("端末: プロキシを通すと利用者のタブと Cookie が見えず、ブラウザも閉じない", async () => {
  const proxy = await startProxy(await browserEndpoint());
  try {
    const browser = await chromium.connectOverCDP(proxy.url);
    // プロキシを通さなければ利用者のタブが見えるが、通すと 1 つも見えない。
    assert.ok(direct.contexts()[0]!.pages().length >= 1);
    assert.equal(browser.contexts().flatMap((context) => context.pages()).length, 0);
    // 既定のコンテキストの Cookie は読めない。
    await assert.rejects(browser.contexts()[0]!.cookies(), /Not allowed by the kikori proxy/);
    // 既定のコンテキストにタブを作ることもできない。
    await assert.rejects(browser.contexts()[0]!.newPage(), /Not allowed by the kikori proxy/);

    // 検査が作ったコンテキストは使える。利用者の Cookie は入っていない。
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${port}/`);
    assert.equal(await page.evaluate(() => document.cookie), "");
    assert.deepEqual(await context.cookies(), []);
    // 検査が使う newCDPSession は通る。そのセッションからも、タブの一覧は取れない。
    const session = await context.newCDPSession(page);
    await session.send("DOM.enable");
    await assert.rejects(session.send("Target.getTargets"), /Not allowed by the kikori proxy/);
    await assert.rejects(session.send("Target.createTarget", { url: "about:blank" }), /Not allowed by the kikori proxy/);
    await session.detach();
    assert.equal(await page.evaluate(() => 1 + 1), 2);

    // 検査の間に利用者が開いたタブは、止まらずに読み込まれる。検査からは見えない。
    await fetch(`http://127.0.0.1:${debugPort}/json/new?http://127.0.0.1:${port}/user`, { method: "PUT" });
    await assert.doesNotReject(async () => {
      for (let i = 0; i < 40; i++) {
        const tabs = direct.contexts()[0]!.pages().filter((tab) => tab.url().endsWith("/user"));
        if (tabs.length >= 2 && (await tabs[1]!.evaluate(() => document.readyState)) === "complete") return;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error("the user's new tab did not finish loading");
    });
    assert.equal(context.pages().length, 1);
    assert.equal(browser.contexts().flatMap((each) => each.pages()).length, 1);

    // 検査のページが開いたポップアップは、同じコンテキストのページとして扱える。
    const [popup] = await Promise.all([context.waitForEvent("page"), page.evaluate(() => void window.open("about:blank"))]);
    assert.equal(context.pages().length, 2);
    await popup.close();
    await context.close();
    // browser.close() ではブラウザは閉じない。
    await browser.close();
  } finally {
    await proxy.close();
  }
  assert.ok(chrome.isConnected());
  const user = direct.contexts()[0]!;
  assert.ok(user.pages().some((tab) => tab.url().endsWith("/user")));
  assert.deepEqual((await user.cookies()).map((cookie) => cookie.name), ["session"]);
  // 検査が作ったコンテキストは残っていない。
  assert.equal(direct.contexts().length, 1);
});

test("端末: プロキシは、トークンのない接続、ブラウザからの接続、2 本目の接続を断る", async () => {
  const proxy = await startProxy(await browserEndpoint());
  const attempt = (url: string, headers: Record<string, string> = {}): Promise<string> =>
    new Promise((resolve) => {
      const socket = new WebSocket(url, { headers });
      socket.once("open", () => resolve("open"));
      socket.once("error", () => resolve("refused"));
      socket.once("unexpected-response", () => resolve("refused"));
    });
  try {
    const { origin } = new URL(proxy.url.replace("ws:", "http:"));
    const base = origin.replace("http:", "ws:");
    // トークンのない URL と、違うトークンの URL。
    assert.equal(await attempt(`${base}/devtools/browser`), "refused");
    assert.equal(await attempt(`${base}/devtools/browser/${"0".repeat(32)}`), "refused");
    // ブラウザで開いたページからの接続には Origin が付く。
    assert.equal(await attempt(proxy.url, { Origin: "https://example.com" }), "refused");
    // 正しい URL の 1 本目は通り、2 本目は断る。
    assert.equal(await attempt(proxy.url), "open");
    assert.equal(await attempt(proxy.url), "refused");
  } finally {
    await proxy.close();
  }
});

test("端末: プロキシは、ページのセッションからでも、ブラウザ全体に及ぶコマンドを通さない", async () => {
  const proxy = await startProxy(await browserEndpoint());
  const socket = new WebSocket(proxy.url);
  await new Promise((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
  let next = 0;
  const waiting = new Map<number, (message: { result?: Record<string, string>; error?: { message: string } }) => void>();
  socket.on("message", (raw) => {
    const message = JSON.parse(String(raw)) as { id?: number; result?: Record<string, string>; error?: { message: string } };
    if (message.id !== undefined) waiting.get(message.id)?.(message);
  });
  const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<{ result?: Record<string, string>; error?: { message: string } }> =>
    new Promise((resolve) => {
      const id = ++next;
      waiting.set(id, resolve);
      socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  try {
    // ブラウザ全体へのコマンドは、許可リストにないものと、browserContextId を省いたものを断る。
    assert.match((await send("Target.getTargets")).error?.message ?? "", /Not allowed by the kikori proxy/);
    assert.match((await send("Target.createTarget", { url: "about:blank" })).error?.message ?? "", /browserContextId is missing/);
    assert.match((await send("Storage.getCookies")).error?.message ?? "", /browserContextId is missing/);
    // ブラウザ全体のセッションは作れるが、そこからのコマンドにも同じ制限がかかる。
    const root = (await send("Target.attachToBrowserTarget")).result!.sessionId!;
    assert.match((await send("Target.getTargets", {}, root)).error?.message ?? "", /Not allowed by the kikori proxy/);
    assert.match((await send("Target.createTarget", { url: "about:blank" }, root)).error?.message ?? "", /browserContextId is missing/);
    assert.match((await send("Storage.getCookies", {}, root)).error?.message ?? "", /browserContextId is missing/);
    assert.deepEqual((await send("Target.getBrowserContexts", {}, root)).result, { browserContextIds: [] });
    // Browser.close は、何もせずに成功を返す。
    assert.deepEqual((await send("Browser.close")).result, {});
    assert.ok(chrome.isConnected());

    // 検査が作ったコンテキストのページにアタッチする。
    const contextId = (await send("Target.createBrowserContext", { disposeOnDetach: true })).result!.browserContextId!;
    const targetId = (await send("Target.createTarget", { url: "about:blank", browserContextId: contextId })).result!.targetId!;
    const sessionId = (await send("Target.attachToTarget", { targetId, flatten: true })).result!.sessionId!;
    // ページの中で働くコマンドは通る。
    assert.ok((await send("Runtime.evaluate", { expression: "1 + 1" }, sessionId)).result);
    // ページのセッションからでも、タブの一覧の取得や、既定のコンテキストへのタブの作成はできない。
    for (const [method, params] of [["Target.getTargets", {}], ["Target.createTarget", { url: "about:blank" }], ["Target.attachToBrowserTarget", {}], ["Browser.getVersion", {}], ["Browser.close", {}]] as const) {
      assert.match((await send(method, params, sessionId)).error?.message ?? "", /Not allowed by the kikori proxy/, method);
    }
    // Cookie のコマンドは、ページのセッションからでも、検査のコンテキストを指定したときだけ通る。
    // 省くと既定のコンテキスト、つまり利用者の Cookie が対象になる。
    for (const method of ["Storage.getCookies", "Storage.setCookies", "Storage.clearCookies"]) {
      assert.match((await send(method, { cookies: [] }, sessionId)).error?.message ?? "", /browserContextId is missing/, method);
    }
    assert.match((await send("Storage.getCookies", { browserContextId: "not-a-context" }, sessionId)).error?.message ?? "", /does not belong to this check/);
    // 検査のコンテキストを指定したものは、プロキシでは断らない。
    assert.doesNotMatch((await send("Storage.getCookies", { browserContextId: contextId }, sessionId)).error?.message ?? "", /kikori proxy/);
    // 検査のものでない sessionId のコマンドは断る。
    assert.match((await send("Runtime.evaluate", { expression: "1" }, "not-a-session")).error?.message ?? "", /does not belong to this check/);
  } finally {
    socket.close();
    await proxy.close();
  }
  assert.ok(chrome.isConnected());
  assert.equal(direct.contexts().length, 1);
});

test("端末: 検査は端末の画面に合わせて開き、ホストの制限もそのまま働く", async () => {
  const { adb, calls } = fakeAdb();
  setDeviceOpenerForTest((packageName, loopbackPorts) => openDeviceBrowser(packageName, adb, loopbackPorts, fakeProbe));
  configure({ ...original, lang: "ja", allowedHosts: [`127.0.0.1:${port}`], browser: PACKAGE });
  try {
    // file: の URL は、端末のブラウザでは開けない。
    assert.throws(() => assertAllowedUrl("file:///tmp/page.html"), /端末のブラウザでは/);

    const url = `http://127.0.0.1:${port}/`;
    const seen = await withPage({ url, viewport: { width: 1280, height: 720 } }, async (page) => ({
      size: await page.evaluate(() => ({ width: innerWidth, height: innerHeight, ratio: devicePixelRatio, coarse: matchMedia("(pointer: coarse)").matches })),
      // 許可していないホストへの通信は止まる。
      fetch: await page.evaluate((target) => fetch(target).then(() => "loaded", () => "blocked"), `http://127.0.0.1:${otherPort}/`),
      // Service Worker は登録されない。
      workers: await page.evaluate(async () => {
        await navigator.serviceWorker.register("/sw.js").catch(() => undefined);
        return (await navigator.serviceWorker.getRegistrations()).length;
      }),
      cookie: await page.evaluate(() => document.cookie),
    }));
    // 検査が指定した 1280×720 ではなく、端末の画面に合わせたビューポートとデバイスピクセル比で開く。
    assert.deepEqual(seen.size, { width: 475, height: 605, ratio: 2.625, coarse: true });
    assert.equal(seen.fetch, "blocked");
    assert.equal(seen.workers, 0);
    assert.equal(seen.cookie, "");

    // 既存の検査がそのまま動き、結果に端末で検査したことを書く。
    const result: CheckResult = await checkAxe({ url });
    assert.ok(result.findings.some((finding) => finding.sc.id === "1.1.1" && finding.selector === "#no-alt"));
    assert.ok(result.notes?.some((note) => /端末 \(SM-F971Q\) の com\.example\.browser/.test(note) && /475×605/.test(note)));
    // 結果の viewport は、検査が指定した値ではなく実際の値にする。
    assert.deepEqual(result.viewport, { width: 475, height: 605 });

    // PC の画面を前提にした検査は、理由を添えて断る。
    await assert.rejects(checkReflow({ url }), /check_reflow は、このブラウザでの検査には対応していません/);
    await assert.rejects(checkKeyboardFocus({ url }), /check_keyboard_focus は、このブラウザでの検査には対応していません/);

    // localhost の URL では、検査の間だけ adb reverse でつなぎ、終わったら外す。フォワードも残さない。
    // 断った検査は、端末につなぐ前に止まる。
    assert.equal(calls.filter((call) => call === `reverse tcp:${port} tcp:${port}`).length, 2);
    assert.equal(calls.filter((call) => call === `reverse --remove tcp:${port}`).length, 2);
    assert.equal(calls.filter((call) => call === `forward --remove tcp:${debugPort}`).length, 2);

    // audit_site は、端末ではまだ断る。
    await assert.rejects(auditSite({ url }), /audit_site は、このブラウザでの検査には対応していません/);

    // 端末では、画像はビューポートだけを撮る。
    const evidence = await collectEvidence({ url });
    assert.match(evidence.screenshots[0]!.description, /^表示領域 \(幅 475px、高さ 605px\)/);
    const shot = await captureScreenshot({ url, fullPage: true, selector: "#no-alt" });
    assert.match(shot.description, /#no-alt までスクロールした表示領域 \(幅 475px\)/);

    // audit_page は、PC の画面を前提にした検査を飛ばし、そのことを結果に書く。
    // adb reverse の足し外しの数え方は、下で確かめる。
    const start = calls.length;
    const audit = await auditPage({ url });
    assert.deepEqual(audit.results.map((each) => each.check), ["axe", "text_spacing", "presentation", "interaction", "link_purpose"]);
    assert.ok(audit.results.flatMap((each) => each.notes ?? []).some((note) => /check_reflow、check_keyboard_focus を実行していません/.test(note)));
    // 飛ばした検査の達成基準を「問題なし」にしない。
    for (const id of ["1.4.10", "2.4.7"]) assert.notEqual(audit.criteria.find((row) => row.id === id)?.status, "no_issue_found", id);
    // 並行して走る検査は、1 つの adb reverse を共有する。足すと外すが、このポートだけで、交互に並ぶ。
    const reverses = calls.slice(start).filter((call) => /^reverse (--remove )?tcp:/.test(call));
    const pairs = reverses.length / 2;
    assert.ok(pairs >= 1, reverses.join(" | "));
    assert.deepEqual(reverses, Array.from({ length: pairs }, () => [`reverse tcp:${port} tcp:${port}`, `reverse --remove tcp:${port}`]).flat());
    // 検査ごとに足し直してはいない (共有している)。
    assert.ok(pairs < audit.results.length, `${pairs} pairs for ${audit.results.length} checks`);

    // 127.0.0.1 をポートを問わず許可していても、端末では、このコンピューターにつないだポート以外には通信させない。
    // 端末の localhost は端末自身を指すので、ほかのポートは端末の上のサービスに届いてしまう。
    configure({ ...original, lang: "ja", allowedHosts: ["127.0.0.1"], browser: PACKAGE });
    const loopback = await withPage({ url, viewport: { width: 1280, height: 720 } }, (page) =>
      page.evaluate((target) => fetch(target).then(() => "loaded", () => "blocked"), `http://127.0.0.1:${otherPort}/`),
    );
    assert.equal(loopback, "blocked");
    configure({ ...original, lang: "ja", allowedHosts: [`127.0.0.1:${port}`], browser: PACKAGE });

    // 許可していないホストは、端末でも開かない。
    await assert.rejects(withPage({ url: `http://127.0.0.1:${otherPort}/`, viewport: { width: 1280, height: 720 } }, async () => null), /開いてよいホストに含まれていません/);
  } finally {
    setDeviceOpenerForTest(null);
    configure(original);
  }
  // 利用者のタブと Cookie は、検査のあとも残っている。
  const user = direct.contexts()[0]!;
  assert.ok(user.pages().some((tab) => tab.url().endsWith("/user")));
  assert.deepEqual((await user.cookies()).map((cookie) => cookie.name), ["session"]);
  assert.equal(direct.contexts().length, 1);
});
