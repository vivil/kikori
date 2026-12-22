import assert from "node:assert/strict";
import { createSocket, type Socket as UdpSocket } from "node:dgram";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import type { Page } from "playwright";
import { freezeNetwork, withPage } from "../packages/core/src/web/page.js";
import { probeScriptLinks, type ScriptLink } from "../packages/core/src/web/scriptLinks.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { acceptWebSocket } from "./helpers/websocket.js";

// 通信の凍結のあとは、凍結の前からある worker も、開いてよいホストへさえ WebTransport (QUIC、UDP) を開けない。
// worker が開く WebSocket と WebTransport が --allow-host にない宛先へ届きうることは、README に書いた制限で、ここでは試さない。
const fixture = (name: string): string => readFileSync(new URL(`../../test/fixtures/${name}`, import.meta.url), "utf8");
const original = getWebSettings();
let server: Server;
let base: string;
/** 開いてよいホスト (127.0.0.1) で UDP を受ける */
let here: UdpSocket;
const reachedHere: number[] = [];
/** 開いてよいホストに、WebSocket で届いた文字のメッセージ */
const socketMessages: string[] = [];
const accepted = new Set<import("node:stream").Duplex>();

/** WebTransport を開く式。証明書は確かめられないが、そこまでに UDP の datagram は送られる。 */
const openTransport = (target: string): string =>
  `try { new WebTransport(${target}, { serverCertificateHashes: [{ algorithm: "sha-256", value: new Uint8Array(32).fill(1) }] }).ready.catch(() => 0); } catch {}`;

const scripts: Record<string, () => string> = {
  "/a2-wt-later.js": () => `onmessage = (event) => { ${openTransport("event.data")} };`,
};

before(async () => {
  here = createSocket("udp4");
  here.on("message", (message) => reachedHere.push(message.length));
  await new Promise<void>((resolve, reject) => {
    here.once("error", reject);
    here.bind(0, "127.0.0.1", resolve);
  });
  server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const script = scripts[url.pathname];
    if (script) return void res.writeHead(200, { "content-type": "text/javascript" }).end(script());
    if (/^\/a2-net-[a-z-]+\.html$/.test(url.pathname))
      return void res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(fixture(url.pathname.slice(1)));
    res.writeHead(404, { "content-type": "text/plain" }).end("missing");
  });
  server.on("upgrade", (req, socket) => {
    if (req.url !== "/socket") return void socket.destroy();
    acceptWebSocket(String(req.headers["sec-websocket-key"]), socket, (text) => socketMessages.push(text));
    accepted.add(socket);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  setWebSettings({ ...original, allowedHosts: [new URL(base).host, `127.0.0.1:${here.address().port}`], allowedFrameHosts: ["self"], storageState: null, experimental: [] });
});

after(async () => {
  setWebSettings(original);
  for (const socket of accepted) socket.destroy();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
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

/** worker に WebTransport を開かせ、待ったあとに、開いてよいホストに届いた UDP の datagram の数を返す。 */
async function transportFromWorker(freeze: boolean): Promise<number> {
  await withPage({ url: `${base}/a2-net-worker-later.html`, viewport }, async (page) => {
    // 凍結の前からある worker で確かめるため、worker が読み込み終わるのを待つ。
    await workerListening(page, "/a2-wt-later.js");
    if (freeze) await freezeNetwork(page);
    reachedHere.length = 0;
    await page.evaluate((target) => (window as unknown as { worker: Worker }).worker.postMessage(target), `https://127.0.0.1:${here.address().port}/frozen`);
    await page.waitForTimeout(3000);
    return { check: "network" };
  });
  await settle();
  return reachedHere.length;
}

test("通信の凍結: 凍結の前からある worker は、凍結のあと、開いてよいホストへも WebTransport を開けない", async () => {
  // 凍結しなければ、同じ待ち時間のうちに datagram が届く。届かなければ、下の確認は何も確かめていない。
  assert.ok((await transportFromWorker(false)) > 0, "凍結しないときに datagram が届かない");
  assert.equal(await transportFromWorker(true), 0);
});

test("collect_evidence: リンクを押して行き先を確かめる前に、ページの WebSocket を閉じる", async () => {
  socketMessages.length = 0;
  const link = (id: string): ScriptLink => ({ selector: `#${id}`, name: "More", ignoredByAssistiveTech: false, url: null, urlFrom: "not-found" });
  const links = [link("first"), link("second")];
  await probeScriptLinks({ url: `${base}/a2-net-socket-link.html` }, links);
  // 押したことを確かめる。押していなければ、このテストは何も確かめていない。
  assert.ok(links.every((each) => each.clickTried), JSON.stringify(links));
  await settle();
  // ページの WebSocket はつながっていた。つながっていなければ、下の「何も届かない」は何も確かめていない。
  assert.ok(socketMessages.includes("open"), JSON.stringify(socketMessages));
  assert.deepEqual(socketMessages.filter((message) => message !== "open"), []);
});
