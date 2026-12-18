import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createSocket, type Socket as UdpSocket } from "node:dgram";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { chromium, type Browser, type LaunchOptions, type Page } from "playwright";
import { checkExtraReviews } from "../packages/core/src/web/checks/extraReviews.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { findInteractionMotion } from "../packages/core/src/web/interaction-motion.js";
import { freezeNetwork, withPage } from "../packages/core/src/web/page.js";
import { getWebSettings, LOOPBACK_HOSTS, setWebSettings } from "../packages/core/src/web/settings.js";
import { probeTimeLimits } from "../packages/core/src/web/timing.js";
import { LAUNCH_ARGS } from "../src/desktop.js";

// --allow-host の制限と通信の凍結は、Playwright の route を通らない要求にも効く。
// 127.0.0.1 は開いてよいホスト (既定の LOOPBACK_HOSTS)、127.0.0.2 は許可していないホストとして使う。
const fixture = (name: string): string => readFileSync(new URL(`../../test/fixtures/${name}`, import.meta.url), "utf8");
const original = getWebSettings();
let allowed: Server;
let other: Server;
let udp: UdpSocket;
let base: string;
let away: string;
/** 許可していないホストに届いたもの (HTTP の要求、WebSocket、UDP) */
const reachedAway: string[] = [];
/** 開いてよいホストに届いた要求 */
const reachedHere: string[] = [];
/** 開いてよいホストに、WebSocket で届いた文字のメッセージ */
const socketMessages: string[] = [];

const scripts: Record<string, (search: URLSearchParams) => string> = {
  "/au-worker.js": (search) => `fetch(${JSON.stringify(search.get("u"))}).catch(() => 0);`,
  "/au-shared-post.js": () => "onconnect = (event) => { event.ports[0].onmessage = () => fetch('/sink', { method: 'POST', body: 'x' }).catch(() => 0); };",
  "/au-worker-later.js": () => "onmessage = () => { try { new WebSocket('ws://' + location.host + '/later-ws'); } catch {} fetch('/later-get').catch(() => 0); };",
};

/** 受け入れた WebSocket。終わりに閉じる。 */
const accepted = new Set<import("node:stream").Duplex>();

/** WebSocket の最小限の受け手。文字のメッセージを記録する。 */
function acceptSocket(req: { headers: Record<string, string | string[] | undefined> }, socket: import("node:stream").Duplex): void {
  const accept = createHash("sha1").update(`${String(req.headers["sec-websocket-key"])}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.on("data", (data: Buffer) => {
    for (let at = 0; at + 6 <= data.length; ) {
      const opcode = data[at]! & 0x0f;
      const length = data[at + 1]! & 0x7f;
      if (length >= 126) break;
      const mask = data.subarray(at + 2, at + 6);
      const payload = Buffer.from(data.subarray(at + 6, at + 6 + length).map((byte, index) => byte ^ mask[index % 4]!));
      if (opcode === 1) socketMessages.push(payload.toString("utf8"));
      at += 6 + length;
    }
  });
  socket.on("error", () => undefined);
  accepted.add(socket);
}

before(async () => {
  other = createServer((req, res) => {
    reachedAway.push(`${req.method} ${req.url}`);
    res.writeHead(200, { "content-type": "text/plain", "access-control-allow-origin": "*" }).end("ok");
  });
  other.on("upgrade", (req, socket) => {
    reachedAway.push(`UPGRADE ${req.url}`);
    socket.destroy();
  });
  await new Promise<void>((resolve) => other.listen(0, "127.0.0.2", resolve));
  const port = (other.address() as AddressInfo).port;
  away = `http://127.0.0.2:${port}`;
  udp = createSocket("udp4");
  udp.on("message", () => reachedAway.push("UDP"));
  await new Promise<void>((resolve) => udp.bind(port, "127.0.0.2", resolve));
  const fill = (html: string): string =>
    html.replaceAll("__OTHER_HOST__", `127.0.0.2:${port}`).replaceAll("__OTHER__", away);
  allowed = createServer((req, res) => {
    reachedHere.push(`${req.method} ${req.url}`);
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname === "/hop-image") return void res.writeHead(302, { location: `${away}/image` }).end();
    const script = scripts[url.pathname];
    if (script) return void res.writeHead(200, { "content-type": "text/javascript" }).end(script(url.searchParams));
    if (/^\/au-net-[a-z-]+\.html$/.test(url.pathname)) return void res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(fill(fixture(url.pathname.slice(1))));
    res.writeHead(404, { "content-type": "text/plain" }).end("missing");
  });
  allowed.on("upgrade", (req, socket) => {
    reachedHere.push(`UPGRADE ${req.url}`);
    if (req.url === "/socket") return acceptSocket(req, socket);
    socket.destroy();
  });
  await new Promise<void>((resolve) => allowed.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(allowed.address() as AddressInfo).port}`;
  setWebSettings({ ...original, allowedHosts: [...LOOPBACK_HOSTS], allowedFrameHosts: ["self"], storageState: null, experimental: [] });
});

after(async () => {
  setWebSettings(original);
  for (const socket of accepted) socket.destroy();
  allowed.closeAllConnections();
  other.closeAllConnections();
  await new Promise((resolve) => allowed.close(resolve));
  await new Promise((resolve) => other.close(resolve));
  await new Promise<void>((resolve) => udp.close(() => resolve()));
});

/** worker の最初のスクリプトが動き終わり、メッセージを受け取れるようになるのを待つ。 */
async function workerListening(page: Page, script: string): Promise<void> {
  const worker =
    page.workers().find((each) => each.url().endsWith(script)) ??
    (await page.waitForEvent("worker", (each) => each.url().endsWith(script)));
  await worker.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const check = (): void => void (typeof (globalThis as { onmessage?: unknown }).onmessage === "function" ? resolve() : setTimeout(check, 10));
        check();
      }),
  );
}

/** ページを開いて少し待ち、許可していないホストに届いたものを返す。結果は返ってくる。 */
async function reachedFrom(page: string): Promise<{ reached: string[]; notes: string[] }> {
  reachedAway.length = 0;
  const result = await withPage({ url: `${base}/${page}`, viewport: { width: 800, height: 600 } }, async (opened) => {
    await opened.waitForTimeout(2000);
    return { check: "network", notes: [] as string[] };
  });
  await new Promise((resolve) => setTimeout(resolve, 300));
  return { reached: [...reachedAway], notes: result.notes };
}

test("--allow-host: SharedWorker の要求も、許可していないホストへは届かない", async () => {
  assert.deepEqual((await reachedFrom("au-net-shared-worker.html")).reached, []);
});

/** RTCPeerConnection を取り除かないページで STUN を試し、許可していないホストに届いた UDP の数を返す。 */
async function stunIn(browser: Browser): Promise<number> {
  reachedAway.length = 0;
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(`${base}/au-net-webrtc.html`);
    await page.waitForTimeout(2000);
  } finally {
    await context.close();
  }
  await new Promise((resolve) => setTimeout(resolve, 300));
  return reachedAway.filter((each) => each === "UDP").length;
}

test("--allow-host: WebRTC の STUN (UDP) は、ページから RTCPeerConnection を取り除き、ブラウザの起動時の指定でも止める", async () => {
  // 指定のないブラウザでは STUN が届くことを、先に確かめる。届かなければ、下の確認は何も確かめていない。
  const plain = await chromium.launch();
  try {
    assert.ok((await stunIn(plain)) > 0, "the plain browser sent no STUN");
  } finally {
    await plain.close();
  }
  // 検査で開くページからは、RTCPeerConnection を取り除く。
  // 取り除けなかったときの守りとして、検査で起動したブラウザそのものが、取り除いていないページからも STUN を送らないことを確かめる。
  const { removed, udp } = await withPage({ url: `${base}/au-net-webrtc.html`, viewport: { width: 800, height: 600 } }, async (page) => {
    const removed = await page.evaluate(() => {
      const scope = window as unknown as Record<string, unknown>;
      return [typeof scope.RTCPeerConnection, typeof scope.webkitRTCPeerConnection];
    });
    return { removed, udp: await stunIn(page.context().browser()!) };
  });
  assert.deepEqual(removed, ["undefined", "undefined"]);
  assert.equal(udp, 0);
});

test("検査用のブラウザは、LAUNCH_ARGS の指定で起動する", async () => {
  const launches: (LaunchOptions | undefined)[] = [];
  const launch = chromium.launch;
  chromium.launch = (options?: LaunchOptions) => {
    launches.push(options);
    return launch.call(chromium, options);
  };
  try {
    await withPage({ url: `${base}/au-net-redirect-image.html`, viewport: { width: 800, height: 600 } }, async () => ({ check: "network" }));
  } finally {
    chromium.launch = launch;
  }
  assert.equal(launches.length, 1);
  assert.deepEqual(launches[0]?.args, LAUNCH_ARGS);
  // LAUNCH_ARGS そのものから指定が抜けても気づけるよう、指定の中身も確かめる。
  assert.ok(LAUNCH_ARGS.includes("--force-webrtc-ip-handling-policy=disable_non_proxied_udp"), JSON.stringify(LAUNCH_ARGS));
  assert.ok(LAUNCH_ARGS.includes("--disable-quic"), JSON.stringify(LAUNCH_ARGS));
});

test("--allow-host: 画像の転送が許可していないホストへ向かうときは、送らずに止め、結果は返して補足に書く", async () => {
  const { reached, notes } = await reachedFrom("au-net-redirect-image.html");
  assert.deepEqual(reached, []);
  assert.ok(
    notes.some((note) => note.includes(new URL(away).host) && note.includes("--allow-host")),
    JSON.stringify(notes),
  );
});

test("ページから SharedWorker、RTCPeerConnection、WebTransport を取り除く", async () => {
  const seen = await withPage({ url: `${base}/au-net-redirect-image.html`, viewport: { width: 800, height: 600 } }, (page) =>
    page.evaluate(() => {
      const scope = window as unknown as Record<string, unknown>;
      return [typeof scope.SharedWorker, typeof scope.RTCPeerConnection, typeof scope.webkitRTCPeerConnection, typeof scope.WebTransport];
    }),
  );
  assert.deepEqual(seen, ["undefined", "undefined", "undefined", "undefined"]);
});

// SharedWorker は、検査で開くページから取り除くので (上のテスト)、ここでは確かめられない。worker だけを確かめる。
test("通信の凍結: 凍結のあとは、worker の要求も、worker が新しく開く WebSocket も、開いてよいホストへ届かない", async () => {
  await withPage({ url: `${base}/au-net-frozen.html`, viewport: { width: 800, height: 600 } }, async (page) => {
    // ページの SharedWorker は取り除かれていて、作られない。
    assert.equal(await page.evaluate(() => (window as unknown as { shared: unknown }).shared), null);
    // 凍結の前からある worker で確かめるため、worker が読み込み終わるのを待つ。
    await workerListening(page, "/au-worker-later.js");
    reachedHere.length = 0;
    await freezeNetwork(page);
    await page.evaluate(() => (window as unknown as { write(): void }).write());
    await page.waitForTimeout(1500);
    return { check: "network" };
  });
  assert.deepEqual(reachedHere, []);
});

test("通信の凍結: freezeNetwork を待てば、ページの WebSocket は閉じている", async () => {
  await withPage({ url: `${base}/au-net-socket-probe.html`, viewport: { width: 800, height: 600 } }, async (page) => {
    await page.waitForFunction(() => (window as unknown as { socket: WebSocket }).socket.readyState === 1);
    await freezeNetwork(page);
    const state = await page.evaluate(() => (window as unknown as { socket: WebSocket }).socket.readyState);
    assert.ok(state >= 2, `readyState ${state}`);
    return { check: "network" };
  });
});

for (const [name, run] of [
  ["checkInteraction", () => checkInteraction({ url: `${base}/au-net-socket-probe.html` })],
  ["checkExtraReviews", () => checkExtraReviews({ url: `${base}/au-net-socket-probe.html` })],
  ["findInteractionMotion", () => findInteractionMotion({ url: `${base}/au-net-socket-probe.html`, viewport: { width: 1280, height: 720 } })],
  ["probeTimeLimits", () => probeTimeLimits({ url: `${base}/au-net-socket-probe.html` })],
] as const) {
  test(`WebSocket: ${name} は、キーやホバーを試す前に、ページの WebSocket を閉じる`, async () => {
    socketMessages.length = 0;
    await (run as () => Promise<unknown>)();
    assert.deepEqual(socketMessages, []);
  });
}

