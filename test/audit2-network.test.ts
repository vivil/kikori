import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createSocket, type Socket as UdpSocket } from "node:dgram";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import type { Page } from "playwright";
import { freezeNetwork, withPage } from "../packages/core/src/web/page.js";
import { probeScriptLinks, type ScriptLink } from "../packages/core/src/web/scriptLinks.js";
import { getWebSettings, LOOPBACK_HOSTS, setWebSettings } from "../packages/core/src/web/settings.js";

// worker の WebTransport (QUIC、UDP) も、--allow-host の制限と通信の凍結を守る。
// 127.0.0.1 は開いてよいホスト (既定の LOOPBACK_HOSTS)、127.0.0.2 は許可していないホストとして使う。
const fixture = (name: string): string => readFileSync(new URL(`../../test/fixtures/${name}`, import.meta.url), "utf8");
const original = getWebSettings();
let server: Server;
/** 許可していないホスト (127.0.0.2) の HTTP と WebSocket の受け手 */
let other: Server;
const reachedOther: string[] = [];
let base: string;
/** 許可していないホスト (127.0.0.2) で UDP を受ける */
let away: UdpSocket;
/** 開いてよいホスト (127.0.0.1) で UDP を受ける */
let here: UdpSocket;
const reachedAway: number[] = [];
const reachedHere: number[] = [];
/** 開いてよいホストに、WebSocket で届いた文字のメッセージ */
const socketMessages: string[] = [];
const accepted = new Set<import("node:stream").Duplex>();

/** WebTransport を開く式。証明書は確かめられないが、そこまでに UDP の datagram は送られる。 */
const openTransport = (target: string): string =>
  `try { new WebTransport(${target}, { serverCertificateHashes: [{ algorithm: "sha-256", value: new Uint8Array(32).fill(1) }] }).ready.catch(() => 0); } catch {}`;

const scripts: Record<string, (search: URLSearchParams) => string> = {
  "/a2-wt.js": (search) => openTransport(JSON.stringify(search.get("u"))),
  "/a2-ws.js": (search) => `try { new WebSocket(${JSON.stringify(search.get("u"))}); } catch {}`,
  "/a2-wt-later.js": () => `onmessage = (event) => { ${openTransport("event.data")} };`,
};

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

async function bindUdp(host: string, hits: number[]): Promise<UdpSocket> {
  const socket = createSocket("udp4");
  socket.on("message", (message) => hits.push(message.length));
  await new Promise<void>((resolve) => socket.bind(0, host, resolve));
  return socket;
}

before(async () => {
  away = await bindUdp("127.0.0.2", reachedAway);
  here = await bindUdp("127.0.0.1", reachedHere);
  const awayHost = `127.0.0.2:${away.address().port}`;
  other = createServer((req, res) => {
    reachedOther.push(`${req.method} ${req.url}`);
    res.writeHead(200, { "content-type": "text/html" }).end("<p>other</p>");
  });
  other.on("upgrade", (req, socket) => {
    reachedOther.push(`UPGRADE ${req.url}`);
    socket.destroy();
  });
  await new Promise<void>((resolve) => other.listen(0, "127.0.0.2", resolve));
  const otherOrigin = `http://127.0.0.2:${(other.address() as AddressInfo).port}`;
  server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const script = scripts[url.pathname];
    if (script) return void res.writeHead(200, { "content-type": "text/javascript" }).end(script(url.searchParams));
    if (/^\/a2-net-[a-z-]+\.html$/.test(url.pathname))
      return void res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(fixture(url.pathname.slice(1)).replaceAll("__OTHER_HOST__", awayHost).replaceAll("__OTHER__", otherOrigin).replaceAll("__FRAME_ORIGIN__", `http://localhost:${(server.address() as AddressInfo).port}`));
    res.writeHead(404, { "content-type": "text/plain" }).end("missing");
  });
  server.on("upgrade", (req, socket) => {
    if (req.url === "/socket") return acceptSocket(req, socket);
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  setWebSettings({ ...original, allowedHosts: [...LOOPBACK_HOSTS], allowedFrameHosts: ["self"], storageState: null, experimental: [] });
});

after(async () => {
  setWebSettings(original);
  for (const socket of accepted) socket.destroy();
  server.closeAllConnections();
  other.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await new Promise((resolve) => other.close(resolve));
  await new Promise<void>((resolve) => away.close(() => resolve()));
  await new Promise<void>((resolve) => here.close(() => resolve()));
});

const viewport = { width: 800, height: 600 };
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 300));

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

test("通信の凍結: 凍結の前からある worker は、凍結のあと、開いてよいホストへも WebTransport を開けない", async () => {
  await withPage({ url: `${base}/a2-net-worker-later.html`, viewport }, async (page) => {
    // 凍結の前からある worker で確かめるため、worker が読み込み終わるのを待つ。
    await workerListening(page, "/a2-wt-later.js");
    await freezeNetwork(page);
    reachedHere.length = 0;
    await page.evaluate((target) => (window as unknown as { worker: Worker }).worker.postMessage(target), `https://127.0.0.1:${here.address().port}/frozen`);
    await page.waitForTimeout(3000);
    return { check: "network" };
  });
  await settle();
  assert.deepEqual(reachedHere, []);
});

test("collect_evidence: リンクを押して行き先を確かめる前に、ページの WebSocket を閉じる", async () => {
  socketMessages.length = 0;
  const link = (id: string): ScriptLink => ({ selector: `#${id}`, name: "More", ignoredByAssistiveTech: false, url: null, urlFrom: "not-found" });
  const links = [link("first"), link("second")];
  await probeScriptLinks({ url: `${base}/a2-net-socket-link.html` }, links);
  // 押したことを確かめる。押していなければ、このテストは何も確かめていない。
  assert.ok(links.every((each) => each.clickTried), JSON.stringify(links));
  await settle();
  assert.deepEqual(socketMessages, []);
});
