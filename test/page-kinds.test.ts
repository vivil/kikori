import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { type Server, createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { checkAxe } from "../packages/core/src/web/checks/axe.js";
import { checkStates } from "../packages/core/src/web/checks/states.js";
import { collectEvidence } from "../packages/core/src/web/evidence.js";
import { CheckTimeoutError, ErrorPageError, NotHtmlPageError, allowingErrorPages, withPage } from "../packages/core/src/web/page.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import type { StatesReport } from "../packages/core/src/web/states.js";
import { acceptWebSocket } from "./helpers/websocket.js";

const fixtureUrl = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const fixture = (name: string): Buffer => readFileSync(new URL(`../../test/fixtures/${name}`, import.meta.url));
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

const original = getWebSettings();
let server: Server;
let base: string;
/** WebSocket でサーバーに届いた文字のメッセージ */
const socketMessages: string[] = [];
/** 受け入れた WebSocket の数。ページの WebSocket がつながったことを確かめる。 */
let upgrades = 0;

before(async () => {
  const files: Record<string, [type: string, body: Buffer]> = {
    "/move": ["text/html; charset=utf-8", fixture("rv-page-move-missing.html")],
    "/note.txt": ["text/plain; charset=utf-8", fixture("rv-page-note.txt")],
    "/data.json": ["application/json", fixture("rv-page-data.json")],
    "/pixel.png": ["image/png", PNG],
    "/busy": ["text/html; charset=utf-8", fixture("rv-page-busy.html")],
    "/live": ["text/html; charset=utf-8", fixture("rv-states-socket.html")],
  };
  server = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0]!;
    const found = files[path];
    if (found) return void res.writeHead(200, { "content-type": found[0] }).end(found[1]);
    res.writeHead(404, { "content-type": "text/html; charset=utf-8" }).end(fixture("rv-page-missing.html"));
  });
  // WebSocket の受け手。ページから届いた文字のメッセージを記録する。
  server.on("upgrade", (req, socket) => {
    if (req.url !== "/socket") return void socket.destroy();
    upgrades++;
    acceptWebSocket(String(req.headers["sec-websocket-key"]), socket, (text) => socketMessages.push(text));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  setWebSettings({ ...original, allowedHosts: [new URL(base).host], experimental: ["states"] });
});

after(async () => {
  setWebSettings(original);
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

type StatesData = Pick<StatesReport, "states" | "skipped">;

test("操作のあと: 押す前に WebSocket を閉じ、押した操作がサーバーへ知らせを送らない", async () => {
  socketMessages.length = 0;
  upgrades = 0;
  const result = await checkStates({ url: `${base}/live` });
  const data = result.data as StatesData;
  const opened = data.states.find((state) => state.selector.includes("#open"));
  assert.ok(opened, "#open を押していない");
  assert.equal(opened.outcome, "opened");
  // 知らせは Node を通して届くので、少し待ってから確かめる。
  await new Promise((resolve) => setTimeout(resolve, 300));
  // ページの WebSocket はつながっていた。つながっていなければ、下の「何も届かない」は何も確かめていない。
  assert.ok(upgrades > 0, "ページの WebSocket がつながっていない");
  assert.deepEqual(socketMessages, []);
});

test("判断材料: 求められたのに材料を返せない達成基準を、理由とともに返す", async () => {
  setWebSettings({ ...original, allowedHosts: [new URL(base).host], experimental: [] });
  try {
    const result = await collectEvidence({ url: fixtureUrl("rv-page-redirect.html"), criteria: ["9.9.9", "4.1.2", "1.2.2", "2.4.2"], screenshot: false });
    assert.deepEqual(result.items.map((item) => item.id), ["2.4.2"]);
    assert.deepEqual(
      result.skipped?.map(({ id, reason }) => ({ id, reason })),
      [
        { id: "9.9.9", reason: "unknown" },
        { id: "4.1.2", reason: "not-judgeable" },
        { id: "1.2.2", reason: "needs-experimental-media" },
      ],
    );
    assert.ok(result.skipped?.every((one) => one.message.length > 0));
  } finally {
    setWebSettings({ ...original, allowedHosts: [new URL(base).host], experimental: ["states"] });
  }
});

test("エラーのページ: 読み込みのあとにスクリプトで移った先が 404 なら、最初から 404 のときと同じく検査しない", async () => {
  await assert.rejects(
    () => checkAxe({ url: `${base}/move` }),
    (error: unknown) => error instanceof ErrorPageError && error.status === 404 && error.url === `${base}/missing`,
  );
  // 求められたときは、エラーのページだと分かるように検査する。
  const result = await allowingErrorPages(true, () => checkAxe({ url: `${base}/move` }));
  assert.match((result.notes ?? []).join("\n"), /HTTP 404 で返されました/);
});

for (const [path, type] of [
  ["/note.txt", "text/plain"],
  ["/data.json", "application/json"],
  ["/pixel.png", "image/png"],
] as const) {
  test(`HTML ではない文書: ${type} の文書を、ブラウザが包んだ HTML として検査しない`, async () => {
    await assert.rejects(
      () => checkAxe({ url: `${base}${path}` }),
      (error: unknown) => error instanceof NotHtmlPageError && error.contentType === type && error.message.includes(type),
    );
  });
}

test("時間の上限: メインスレッドが止まったページでも、検査は上限の時間で打ち切り、そのことを伝える", async () => {
  const started = Date.now();
  await assert.rejects(
    () => withPage({ url: `${base}/busy`, viewport: { width: 1280, height: 720 }, check: "axe", deadlineMs: 3000 }, async (page) => {
      await page.waitForTimeout(500);
      return page.evaluate(() => document.title);
    }),
    (error: unknown) => error instanceof CheckTimeoutError && /3 秒/.test(error.message),
  );
  assert.ok(Date.now() - started < 20_000, `打ち切るまでに ${Date.now() - started} ミリ秒かかった`);
});
