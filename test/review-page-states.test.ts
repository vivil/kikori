import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { checkAxe } from "../packages/core/src/web/checks/axe.js";
import { checkStates } from "../packages/core/src/web/checks/states.js";
import { collectEvidence } from "../packages/core/src/web/evidence.js";
import { probeForms } from "../packages/core/src/web/forms.js";
import { judgeMedia, probeMedia, type MediaInfo } from "../packages/core/src/web/media.js";
import { allowingErrorPages, CheckTimeoutError, ErrorPageError, NotHtmlPageError, withPage } from "../packages/core/src/web/page.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import type { StatesReport } from "../packages/core/src/web/states.js";

const fixtureUrl = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const fixture = (name: string): Buffer => readFileSync(new URL(`../../test/fixtures/${name}`, import.meta.url));
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

const original = getWebSettings();
let server: Server;
let base: string;
/** WebSocket でサーバーに届いた文字のメッセージ */
const socketMessages: string[] = [];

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
  // WebSocket の最小限のサーバー。ページから届いた文字のメッセージを記録する。
  server.on("upgrade", (req, socket) => {
    const accept = createHash("sha1").update(`${req.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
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

test("操作のあと: 入力のボタンの value や label 要素の名前でも、削除を思わせる部品は押さない", async () => {
  const result = await checkStates({ url: fixtureUrl("rv-states-names.html") });
  const data = result.data as StatesData;
  const pressed = data.states.map((state) => state.selector);
  assert.ok(!pressed.some((selector) => selector.includes("#delete")), "value が Delete account のボタンを押した");
  assert.ok(!pressed.some((selector) => selector.includes("#purge")), "label が Remove all data のボタンを押した");
  assert.ok(data.skipped["risky-name"] >= 2);
});

test("操作のあと: form 属性でフォームに結び付いた送信ボタンは、フォームの外にあっても押さない", async () => {
  const result = await checkStates({ url: fixtureUrl("rv-states-names.html") });
  const data = result.data as StatesData;
  assert.ok(!data.states.some((state) => state.selector.includes("#outside")), "フォームを送る #outside を押した");
  assert.ok(data.skipped.submit >= 1);
});

test("操作のあと: ネイティブのチェックボックスの切り替えスイッチは、checked で状態を読み、要確認にしない", async () => {
  const result = await checkStates({ url: fixtureUrl("rv-states-names.html") });
  const data = result.data as StatesData;
  const settings = data.states.find((state) => state.selector.includes("#settings"));
  assert.ok(settings, "#settings を押していない");
  assert.equal(settings.outcome, "opened");
  const toggle = settings.switches?.find((one) => one.selector.includes("#dark"));
  assert.ok(toggle, "スイッチ #dark を押していない");
  assert.deepEqual([toggle.name, toggle.attribute, toggle.before, toggle.after], ["Dark mode", "checked", "false", "true"]);
  assert.ok(!result.findings.some((finding) => finding.sc.id === "4.1.2" && finding.selector.includes("#dark")), "状態が伝わっているスイッチを要確認にした");
});

test("操作のあと: 押す前に WebSocket を閉じ、押した操作がサーバーへ知らせを送らない", async () => {
  socketMessages.length = 0;
  const result = await checkStates({ url: `${base}/live` });
  const data = result.data as StatesData;
  const opened = data.states.find((state) => state.selector.includes("#open"));
  assert.ok(opened, "#open を押していない");
  assert.equal(opened.outcome, "opened");
  assert.deepEqual(socketMessages, []);
});

test("フォーム: form 属性で結び付いた、フォームの外の欄と送信ボタンも、フォームのものとして試す", async () => {
  const report = await probeForms({ url: fixtureUrl("rv-forms-owner.html") });
  assert.equal(report.skipped, 0);
  assert.deepEqual(report.forms.map((form) => form.selector), ["#contact", "#search"]);
  const contact = report.forms[0]!;
  assert.equal(contact.submitLabel, "Send");
  const first = contact.attempts[0];
  assert.ok(first, "#contact を試していない");
  assert.equal(first.outcome, "native-validation");
  assert.ok(first.fields.some((field) => field.selector.includes("#email") && field.invalid));
  assert.equal(report.forms[1]!.submitLabel, "Search");
});

test("メディア: 上限を超えて調べなかったメディアがあれば、動画の達成基準を該当しないとは言わない", async () => {
  const report = await withPage({ url: fixtureUrl("rv-media-many.html"), viewport: { width: 1280, height: 720 } }, (page) => probeMedia(page));
  assert.equal(report.media.length, 10);
  assert.equal(report.skipped, 1);
  const verdict = judgeMedia(report);
  for (const id of ["1.2.2", "1.2.3", "1.2.5", "1.2.8"]) assert.ok(!verdict.inapplicable.includes(id), `${id} を該当しないとした`);
  assert.match(verdict.notes.join("\n"), /1 個の動画と音声は調べていません/);
});

test("メディア: 調べなかったメディアがなければ、これまでどおり該当しない達成基準を挙げる", () => {
  const audio = { selector: "#a", tag: "audio", kind: "audio-only", durationSeconds: 10, live: false, hasAudioTrack: true, audioSilent: false, autoplay: false, muted: false, loop: false, controls: true, tracks: [], alternatives: [], textAfter: "", textBefore: "" } satisfies MediaInfo;
  const verdict = judgeMedia({ media: [audio], embeds: [], otherFrames: 0, streams: [] });
  assert.ok(verdict.inapplicable.includes("1.2.2"));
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

test("判断材料: すべて返せるときは、skipped を付けない", async () => {
  const result = await collectEvidence({ url: fixtureUrl("rv-page-redirect.html"), criteria: ["2.4.2"], screenshot: false });
  assert.equal(result.skipped, undefined);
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
