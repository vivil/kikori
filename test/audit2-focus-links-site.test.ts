import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { after, before, test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkLinkPurpose } from "../packages/core/src/web/checks/links.js";
import { comparePages, takeSnapshot, type PageSnapshot } from "../packages/core/src/web/checks/site.js";
import type { CheckResult, Finding } from "../packages/core/src/types.js";
import { acceptWebSocket } from "./helpers/websocket.js";

const fixtures = new URL("../../test/fixtures/", import.meta.url);
const of = (result: CheckResult, sc: string, selector?: string): Finding[] => result.findings.filter((f) => f.sc.id === sc && (selector === undefined || f.selector === selector));
const unexaminedIds = (result: CheckResult): string[] => [...new Set((result.unexamined ?? []).map((u) => u.id))].sort();
const sequenceOf = (result: CheckResult): string[] => (result.data?.sequence as { selector: string }[]).map((s) => s.selector);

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

const BEHIND = ["2.1.1", "2.1.2", "2.4.11", "2.4.12", "2.4.13", "2.4.3", "2.4.7", "3.2.1"];

// 1: 読み込んだときから開いているモーダルの中だけを巡ったときは、裏のページを見ていないと述べる。
test("2.4.7 ほか: showModal() で開いたままのダイアログの中を巡ったら、裏のページは見ていないと補足し、閉じ込めとはしない", async () => {
  const result = await checkKeyboardFocus({ url: `${origin}/a2-focus-dialog-behind.html` });
  assert.deepEqual(of(result, "2.1.2"), []);
  assert.deepEqual(unexaminedIds(result), BEHIND);
  assert.deepEqual(result.checked, []);
  for (const gap of result.unexamined ?? []) assert.match(gap.what, /#notice/);
  assert.ok(result.notes?.some((note) => note.includes("#notice") && note.includes("モーダル")), JSON.stringify(result.notes));
  // 裏のボタンには届いていない。届いていないものを、表示がないとは言わない。
  assert.ok(!sequenceOf(result).includes("#behind1"));
  assert.deepEqual(of(result, "2.4.7", "#behind1"), []);
});

test("2.4.7 ほか: aria-modal のダイアログを閉じるボタンで閉じられても、開いたままなら、裏のページは見ていないと補足する", async () => {
  const result = await checkKeyboardFocus({ url: `${origin}/a2-focus-aria-modal-behind.html` });
  assert.deepEqual(of(result, "2.1.2"), []);
  assert.deepEqual(sequenceOf(result), ["#mail", "#save", "#close"]);
  assert.deepEqual(unexaminedIds(result), BEHIND);
  assert.deepEqual(result.checked, []);
  assert.ok(result.notes?.some((note) => note.includes("#settings")), JSON.stringify(result.notes));
});

test("2.4.7: Esc キーでモーダルが閉じたら、そのままページの残りを調べ続ける", async () => {
  const result = await checkKeyboardFocus({ url: `${origin}/a2-focus-esc-closes-behind.html` });
  assert.deepEqual(of(result, "2.1.2"), []);
  const sequence = sequenceOf(result);
  assert.ok(sequence.includes("#behind1") && sequence.includes("#behind2"), JSON.stringify(sequence));
  assert.equal(of(result, "2.4.7", "#behind1")[0]?.severity, "fail");
  assert.equal(result.unexamined, undefined);
  assert.equal(result.data?.completedCycle, true);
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

// 3, 4: フレックスやグリッドの項目に包まれたリンクと、リンクだけが並ぶ行。
test("2.4.4: 自分のグリッドの項目に包まれた決まった文言のリンクも、ほかの項目に文字があれば要確認にする", async () => {
  const result = await checkLinkPurpose({ url: `${origin}/a2-link-grid-item.html` });
  const [finding] = of(result, "2.4.4", "#wrapped");
  assert.equal(finding?.severity, "review");
  assert.deepEqual(finding?.details?.uncertain, ["layout"]);
});

test("2.4.4: リンクだけが並ぶフレックスの行では、ほかのリンクの文字を文脈にしない", async () => {
  const result = await checkLinkPurpose({ url: `${origin}/a2-link-flex-links.html` });
  assert.equal(of(result, "2.4.4", "#only-links")[0]?.severity, "fail");
  // リンクでない文字の項目がある行は、これまでどおり要確認。
  const [withText] = of(result, "2.4.4", "#with-text");
  assert.equal(withText?.severity, "review");
  assert.deepEqual(withText?.details?.uncertain, ["layout"]);
});

// 5: ヘルプへの案内の順は、同じ領域のリンクどうしで比べる。
test("3.2.6: ほかのリンクがパンくずへ移っても、ヘッダーの中で動いていないヘルプへの案内は不適合にしない", async () => {
  const a = await takeSnapshot({ url: `${origin}/a2-site-help-a.html` });
  const b = await takeSnapshot({ url: `${origin}/a2-site-help-b.html` });
  assert.deepEqual(of(comparePages([a, b]), "3.2.6"), []);
  // ヘッダーからフッターへ移ったヘルプへの案内は、これまでどおり不適合。
  const c = await takeSnapshot({ url: `${origin}/a2-site-help-c.html` });
  const moved = of(comparePages([a, c]), "3.2.6");
  assert.equal(moved[0]?.severity, "fail");
  assert.deepEqual(moved[0]?.details?.moved, [`${origin}/a2-site-contact.html`]);
});

test("3.2.6: 領域の情報を持たない記録でも、名前のあるナビゲーションから領域を決めて比べる", () => {
  const link = (name: string): { name: string; href: string } => ({ name, href: `https://e.test/${name.toLowerCase()}` });
  const base = { title: "", hasSearch: true, hasSitemapLink: true, hasBreadcrumb: true, hasCurrentMarker: true, formFields: [], searchFields: [], formCount: 0, internalLinks: [] };
  const a: PageSnapshot = {
    ...base,
    url: "https://e.test/",
    title: "Home",
    navs: [{ key: "Main", named: true, selector: "nav", links: [link("Products"), link("Contact")] }],
    repeatedLinks: [link("Products"), link("Contact"), link("Privacy")],
    helpLinks: ["https://e.test/contact"],
  };
  const b: PageSnapshot = {
    ...base,
    url: "https://e.test/products/widget",
    title: "Widget",
    navs: [
      { key: "Main", named: true, selector: "nav", links: [link("Contact")] },
      { key: "Breadcrumb", named: true, selector: "nav.bc", links: [link("Products")] },
    ],
    repeatedLinks: [link("Contact"), link("Products"), link("Privacy")],
    helpLinks: ["https://e.test/contact"],
  };
  assert.deepEqual(of(comparePages([a, b]), "3.2.6"), []);
});
