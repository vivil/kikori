import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { after, before, test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { acceptWebSocket } from "./helpers/websocket.js";

const fixtures = new URL("../../test/fixtures/", import.meta.url);

let server: Server;
let origin: string;
/** WebSocket で届いた文字のメッセージ */
const socketMessages: string[] = [];
const accepted = new Set<Duplex>();

/** WebSocket の受け手。文字のメッセージを記録する。 */
function acceptSocket(key: string, socket: Duplex): void {
  acceptWebSocket(key, socket, (text) => socketMessages.push(text));
  accepted.add(socket);
}

before(async () => {
  server = createServer(async (req, res) => {
    try {
      const body = await readFile(new URL(`.${new URL(req.url ?? "/", "http://x").pathname}`, fixtures));
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  server.on("upgrade", (req, socket) => {
    if (req.url === "/socket") return acceptSocket(String(req.headers["sec-websocket-key"]), socket);
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  for (const socket of accepted) socket.destroy();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

// 2: キーを押す前に、ページの WebSocket を閉じる。
test("WebSocket: checkKeyboardFocus は、キーを押す前に、ページの WebSocket を閉じる", async () => {
  socketMessages.length = 0;
  await checkKeyboardFocus({ url: `${origin}/au-net-socket-probe.html` });
  await new Promise((resolve) => setTimeout(resolve, 300));
  // ページの WebSocket はつながっていた (つながっていなければ、下の「何も届かない」は何も確かめていない)。
  assert.ok(socketMessages.includes("open"), JSON.stringify(socketMessages));
  assert.deepEqual(socketMessages.filter((message) => message !== "open"), []);
});
