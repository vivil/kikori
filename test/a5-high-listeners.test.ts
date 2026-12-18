import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { configure, getSettings } from "../src/config.js";
import type { CheckResult, Finding } from "../packages/core/src/types.js";

// イベントの処理を集めて、F54 と F59 を判定する部分の High の指摘 (H-02、H-06、H-07、H-10) を確かめる。
const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const original = getSettings();
const f54 = (result: CheckResult): Finding[] => result.findings.filter((f) => f.sc.id === "2.1.1" && f.details?.technique === "F54");
const f59 = (result: CheckResult): Finding[] => result.findings.filter((f) => f.sc.id === "4.1.2" && f.details?.technique === "F59");
const brief = (findings: Finding[]): string[] => findings.map((f) => `${f.selector}:${f.severity}`).sort();

/** 検査が押してはいけない要素を押したときに、ページが知らせてくる先 */
let server: Server;
let base: string;
const beacons: string[] = [];

before(async () => {
  configure({ ...original, lang: "ja" });
  server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/a5b-beacon") {
      beacons.push(url.search);
      response.writeHead(204).end();
      return;
    }
    if (url.pathname === "/a5b-shadow-drag.html") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(readFileSync(new URL("../../test/fixtures/a5b-shadow-drag.html", import.meta.url)));
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  configure(original);
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test("H-02: shadow root の中の処理を、同じ形の light DOM の要素に当てない (F59 と F54)", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a5b-shadow-map.html") });
  // 処理のない light DOM の要素には、何も言わない。
  assert.deepEqual(
    [...f59(result), ...f54(result)].filter((f) => ["#light-div", "#light-span", "#twin"].includes(f.selector)).map((f) => f.selector),
    [],
  );
  // shadow root の中の、ポインタ専用の処理しかないボタンは、その要素を名指して F54 にする。処理の種類も入る。
  const inShadow = f54(result).filter((f) => f.selector.includes(" >> "));
  // shadow root の直下で同じ名前の要素が並ぶときは、shadow root の子どうしで数える。入れ子の shadow root は、ホストごとにつなぐ。
  assert.deepEqual(brief(inShadow), ["#host2 >> span:fail", "#host3 >> #twin:fail", "#host4 >> span:nth-of-type(2):fail", "#host5 >> div >> span:fail"]);
  assert.deepEqual(inShadow.find((f) => f.selector === "#host2 >> span")?.details?.events, ["pointerdown"]);
  assert.deepEqual(inShadow.find((f) => f.selector === "#host3 >> #twin")?.details?.events, ["mousedown"]);
  assert.deepEqual(inShadow.find((f) => f.selector === "#host4 >> span:nth-of-type(2)")?.details?.events, ["pointerup"]);
  // 閉じた shadow root の中の処理は、たどれないので調べず、そう補足する。
  assert.ok(result.notes?.some((note) => note.includes("2.1.1 (F54)") && note.includes("閉じた Shadow DOM") && note.includes("1 個")), String(result.notes));
});

test("H-02: shadow root の中のつまみの代わりに、light DOM の要素を押さない (2.5.7)", async () => {
  beacons.length = 0;
  const result = await checkInteraction({ url: `${base}/a5b-shadow-drag.html` });
  assert.deepEqual(beacons, [], "light DOM の要素を押した");
  // light DOM の要素を名指す指摘はない。
  assert.deepEqual(result.findings.filter((f) => f.selector === "div > span" || f.selector.startsWith("#first")).map((f) => f.selector), []);
  // つまみを調べられなかったなら 2.5.7 を確かめたことにせず、調べたならつまみを名指す。
  const onThumb = result.findings.filter((f) => f.sc.id === "2.5.7" && f.selector.includes(" >> "));
  assert.ok(!result.checked.includes("2.5.7") || onThumb.length > 0, JSON.stringify({ checked: result.checked, findings: brief(result.findings) }));
});

test("H-06: slot に入れたタブは、shadow 側の祖先にキーの処理があれば、F54 の不適合ではなく要確認にする", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a5b-slotted.html") });
  const found = f54(result);
  assert.deepEqual(brief(found), ["#closed-tab:review", "#open-tab:review"]);
  assert.match(String(found.find((f) => f.selector === "#open-tab")?.details?.handledBy), / >> section$/);
  assert.match(String(found.find((f) => f.selector === "#closed-tab")?.details?.handledBy), /x-closed-tabs/);
});

test("H-07: F59 は計算された役割で判定し、暗黙の役割や ElementInternals の役割がある部品を不適合にしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a5b-implicit-roles.html") });
  const found = f59(result);
  // grid のセル (gridcell) と、ElementInternals で button の役割を持つカスタム要素は、役割がある。
  assert.deepEqual(found.filter((f) => f.selector === "#cell" || f.selector === "#internals").map((f) => f.selector), []);
  // 操作の部品ではない暗黙の役割 (listitem) は、「役割がない」とは言えないので要確認にする。
  const item = found.filter((f) => f.selector === "#item");
  assert.deepEqual(brief(item), ["#item:review"]);
  assert.equal(item[0]?.details?.role, "listitem");
  assert.doesNotMatch(item[0]?.message ?? "", /役割 \(role\) がありません/);
  // 役割のない div は、これまでどおり不適合にする。
  assert.deepEqual(brief(found.filter((f) => f.selector === "#plain")), ["#plain:fail"]);
});

test("H-10: 同じオリジンの iframe に処理があっても、主文書の F54 と F59 を調べ、フレームの中を読んでいないと補足する", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a5b-iframe-listener.html") });
  assert.deepEqual(brief(f54(result)), ["#pointer-only:fail"]);
  assert.deepEqual(brief(f59(result)), ["#no-role:fail"]);
  // フレームの中の要素は、主文書のものとして数えない。
  assert.equal([...f54(result), ...f59(result)].some((f) => f.selector === "#x"), false);
  assert.ok(result.notes?.some((note) => note.includes("2.1.1 (F54)") && note.includes("iframe")), String(result.notes));
  assert.ok(result.notes?.some((note) => note.includes("4.1.2 (F59)") && note.includes("iframe")), String(result.notes));
});
