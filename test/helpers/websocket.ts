import { createHash } from "node:crypto";
import type { Duplex } from "node:stream";

/**
 * テスト用の WebSocket の受け手。ハンドシェイクに答え、ページから届いた文字のメッセージを onText に渡す。
 * TCP のかたまりをまたぐ枠も、126 バイト以上の長さ (16 ビットと 64 ビットの長さ) の枠も読む。
 * 読めない枠は黙って捨てずに、onText へ "<unparsed>" を渡す。「何も届かない」のアサーションが、
 * 読めなかったせいで通ることがないようにするため。
 */
export function acceptWebSocket(key: string, socket: Duplex, onText: (text: string) => void): void {
  const accept = createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  let pending = Buffer.alloc(0);
  socket.on("data", (data: Buffer) => {
    pending = Buffer.concat([pending, data]);
    for (;;) {
      if (pending.length < 2) return;
      const opcode = pending[0]! & 0x0f;
      const masked = (pending[1]! & 0x80) !== 0;
      let length = pending[1]! & 0x7f;
      let at = 2;
      if (length === 126) {
        if (pending.length < at + 2) return;
        length = pending.readUInt16BE(at);
        at += 2;
      } else if (length === 127) {
        if (pending.length < at + 8) return;
        const big = pending.readBigUInt64BE(at);
        if (big > BigInt(Number.MAX_SAFE_INTEGER)) {
          onText("<unparsed>");
          pending = Buffer.alloc(0);
          return;
        }
        length = Number(big);
        at += 8;
      }
      const mask = masked ? pending.subarray(at, at + 4) : undefined;
      if (masked) at += 4;
      if (pending.length < at + length) return;
      const payload = Buffer.from(pending.subarray(at, at + length));
      if (mask) for (let index = 0; index < payload.length; index++) payload[index] = payload[index]! ^ mask[index % 4]!;
      pending = pending.subarray(at + length);
      if (opcode === 1) onText(payload.toString("utf8"));
    }
  });
  socket.on("error", () => undefined);
}
