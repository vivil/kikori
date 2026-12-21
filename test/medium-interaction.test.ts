import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { after, before, test } from "node:test";
import { checkExtraReviews } from "../packages/core/src/web/checks/extraReviews.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import type { CheckResult, Finding } from "../packages/core/src/types.js";

const fixtures = new URL("../../test/fixtures/", import.meta.url);
const of = (result: CheckResult, sc: string, selector?: string): Finding[] => result.findings.filter((f) => f.sc.id === sc && (selector === undefined || f.selector === selector));
const notes = (result: CheckResult): string => (result.notes ?? []).join("\n");

let server: Server;
let base: string;
/** WebSocket で届いた文字のメッセージ */
const socketMessages: string[] = [];
/** 受け入れた WebSocket。終わりに閉じる。 */
const accepted = new Set<Duplex>();

/** WebSocket の最小限の受け手。文字のメッセージを記録する。 */
function acceptSocket(key: string, socket: Duplex): void {
  const accept = createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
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
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  for (const socket of accepted) socket.destroy();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

// 1: WebSocket は、ページを操作する直前に閉じる。読むだけの調べものの間は開いたままにする。
test("WebSocket: check_interaction は、切断の知らせを 4.1.3 の候補に数えず、操作の前には閉じている", async () => {
  socketMessages.length = 0;
  const result = await checkInteraction({ url: `${base}/md4-socket-notice.html` });
  // 切断で現れた知らせは、読むだけの調べものの間にはまだない。
  assert.deepEqual(of(result, "4.1.3").map((f) => f.selector), []);
  // 貼り付けの処理、キー、ホバーは、どれもサーバーへ届かない。
  assert.deepEqual(socketMessages, []);
  // 閉じたことで現れた知らせを、キーへの反応と取り違えない。
  assert.deepEqual(of(result, "2.1.4"), []);
});

test("WebSocket: extra_reviews は、切断のあとの秒読みを 2.2.2 の要確認にせず、記号のキーの前には閉じている", async () => {
  socketMessages.length = 0;
  const result = await checkExtraReviews({ url: `${base}/md4-socket-countdown.html` });
  assert.deepEqual(of(result, "2.2.2"), []);
  // 閉じたあとで書き換わり続けるので、記号のキーは試さず、そのことを補足に書く。
  assert.deepEqual(of(result, "2.1.4"), []);
  assert.match(notes(result), /WebSocket を閉じたあと/);
  assert.deepEqual(socketMessages, []);
});

test("WebSocket: extra_reviews は、閉じたあと落ち着いたページでは記号のキーを試し、閉じたことによる変化をキーのせいにしない", async () => {
  socketMessages.length = 0;
  const result = await checkExtraReviews({ url: `${base}/md4-socket-quiet.html` });
  assert.deepEqual(of(result, "2.2.2"), []);
  assert.deepEqual(of(result, "2.1.4"), []);
  assert.doesNotMatch(notes(result), /記号のキー/);
  assert.deepEqual(socketMessages, []);
});

// 3: 新しいウィンドウは、フォーカスの処理の中で開いたときだけ、3.2.1 の不適合にする。
test("3.2.1: フォーカスの処理の中で開いたウィンドウは不適合、タイマーで開いたウィンドウは要確認", async () => {
  const result = await checkInteraction({ url: `${base}/md4-window-focus.html` });
  assert.deepEqual(of(result, "3.2.1", "#direct").map((f) => f.severity), ["fail"]);
  const later = of(result, "3.2.1", "#later");
  assert.deepEqual(later.map((f) => f.severity), ["review"]);
  assert.equal(later[0]!.details?.trigger, "unknown");
  // 値を変えた処理が開いたとも言わない。
  assert.deepEqual(of(result, "3.2.2", "#later"), []);
});

// 4: 入力欄を試したあとは、値を元に戻す。次の欄は、元の状態のページで試す。
test("3.2.2: 前の欄に入れた値を残さず、次の欄の変化をその欄のせいにしない (文字の欄)", async () => {
  const result = await checkInteraction({ url: `${base}/md4-restore-text.html` });
  // このページの移動は、キーワード欄に値が入っているときにだけ起きる。
  // 欄を 1 つずつ試す方法では、その状態を作らないので、このテストでは 3.2.2 を確かめたとは言わない。
  // ここで固定するのは「前の欄の値が残っていたら起きるはずの移動が、起きていない」ことだけ。
  assert.deepEqual(of(result, "3.2.2"), []);
});

test("3.2.2: チェックボックスとラジオボタンを元に戻してから、次の欄を試す", async () => {
  const result = await checkInteraction({ url: `${base}/md4-restore-toggle.html` });
  assert.deepEqual(of(result, "3.2.2", "#coupon"), []);
  assert.deepEqual(of(result, "3.2.2", "#note"), []);
});

// 2: 上限で切ったときは、補足に書く。入力欄を試しきれなかったときは、3.2.2 を確かめたことにしない。
test("上限: 要確認を上限で切ったときは補足に書き、試していない入力欄が残れば 3.2.2 を確かめたことにしない", async () => {
  const result = await checkInteraction({ url: `${base}/md4-caps.html` });
  const text = notes(result);
  assert.equal(of(result, "4.1.3").length, 15);
  assert.match(text, /4\.1\.3: .*15 件を超えた/);
  assert.equal(of(result, "3.2.5").filter((f) => f.selector.includes("out-")).length, 15);
  assert.match(text, /3\.2\.5: .*15 件を超えた/);
  assert.equal(of(result, "3.3.8").length, 15);
  assert.match(text, /3\.3\.8 と 3\.3\.9: .*15 件を超えた/);
  assert.equal(of(result, "2.5.1").length, 15);
  assert.match(text, /2\.5\.1: .*15 件を超えた/);
  assert.match(text, /入力欄は、種類ごとに先頭の 10 個だけを試しました。残りの 2 個/);
  assert.ok(!result.checked?.includes("3.2.2"));
});
