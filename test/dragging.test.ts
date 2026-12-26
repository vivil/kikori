import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import type { Finding } from "../packages/core/src/types.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

// 押したときに動く処理を数えるために、ページからの知らせを HTTP で受ける。
const root = fileURLToPath(new URL("../../test/fixtures/", import.meta.url));
let server: Server;
let base: string;
/** ページの処理が動いたことを知らせる要求 */
const beacons: string[] = [];

before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname === "/beacon") {
      beacons.push(url.search.slice(1));
      res.writeHead(204).end();
      return;
    }
    if (url.pathname !== "/drag-pointer-press.html") {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(readFileSync(root + "drag-pointer-press.html"));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
  server.close();
});

const dragging = (findings: Finding[]): Finding[] => findings.filter((f) => f.sc.id === "2.5.7");
type Alternative = { selector: string; relation: string };
const alternatives = (finding: Finding | undefined): Alternative[] => (finding?.details?.["alternatives"] as Alternative[] | undefined) ?? [];

test("2.5.7: 押したまま動かすとポインタに付いて動く要素を、ドラッグ操作として要確認にする", async () => {
  const result = await checkInteraction({ url: fixture("drag-pointer-bad.html") });
  const found = dragging(result.findings);
  // pointerdown と pointermove で作ったスライダー。ページの下のほうにあり、ページはなめらかにスクロールする指定を持つ。
  const thumb = found.find((f) => f.selector === "#thumb");
  assert.equal(thumb?.severity, "review");
  assert.deepEqual(thumb?.details?.["events"], ["pointerdown"]);
  assert.equal(thumb?.details?.["moved"], "#thumb");
  // mousedown を要素で、mousemove を document で受ける作り。持ち手を含むパネルが動く。
  const handle = found.find((f) => f.selector === "#handle");
  assert.equal(handle?.severity, "review");
  assert.equal(handle?.details?.["moved"], "#handle");
  assert.equal(found.length, 2);
  // 代わりの手段がないとは言い切れないので、不適合にはしない。そばに部品がないことは伝える。
  assert.ok(found.every((f) => f.severity === "review"));
  assert.deepEqual(alternatives(thumb), []);
  assert.match(thumb!.message, /そばに、代わりになりそうなボタンや入力欄は見つかりませんでした/);
  assert.ok(result.checked.includes("2.5.7"));
  const audit = await auditPage({ url: fixture("drag-pointer-bad.html"), motion: false });
  assert.equal(audit.criteria.find((c) => c.id === "2.5.7")?.status, "review");
});

test("2.5.7: 40 px では動かず、さらに遠くへ動かすとポインタに付いて動く要素も、ドラッグ操作として要確認にする", async () => {
  const result = await checkInteraction({ url: fixture("drag-far-reorder.html") });
  const found = dragging(result.findings);
  assert.ok(found.length > 0);
  assert.ok(found.every((f) => f.severity === "review"));
  assert.ok(found.some((f) => f.selector === "#first" || f.details?.["moved"] === "#first"));
});

test("2.5.7: そばにボタンがあれば、代わりの手段の候補として指摘に書く", async () => {
  const result = await checkInteraction({ url: fixture("drag-pointer-alt.html") });
  const found = dragging(result.findings);
  const thumb = found.find((f) => f.selector === "#thumb");
  assert.equal(thumb?.severity, "review");
  // aria-controls でスライダーを指すボタン。
  assert.deepEqual(alternatives(thumb), [
    { selector: "#down", text: "Lower", relation: "aria-controls" },
    { selector: "#up", text: "Higher", relation: "aria-controls" },
  ]);
  assert.match(thumb!.message, /#down、#up/);
  assert.match(thumb!.message, /G219/);
  // draggable 属性の要素でも、中にあるボタンを候補として書く。
  const item = found.find((f) => f.selector === "#item");
  assert.equal(item?.severity, "review");
  assert.deepEqual(alternatives(item).map((a) => [a.selector, a.relation]), [["#item-up", "nearby"], ["#item-down", "nearby"]]);
  assert.equal(found.length, 2);
});

test("2.5.7: ブラウザのスライダーと、ポインタに付いて動かない要素は、指摘にしない", async () => {
  const result = await checkInteraction({ url: fixture("drag-pointer-ok.html") });
  assert.deepEqual(dragging(result.findings), []);
  assert.ok(result.checked.includes("2.5.7"));
  const audit = await auditPage({ url: fixture("drag-pointer-ok.html"), motion: false });
  assert.equal(audit.criteria.find((c) => c.id === "2.5.7")?.status, "no_issue_found");
});

test("2.5.7: ボタンは押さず、動かなかった要素は外で離して、ページの処理を動かさない", async () => {
  beacons.length = 0;
  const result = await checkInteraction({ url: `${base}/drag-pointer-press.html` });
  // 押した時点で開くメニュー、離した時点で削除するボタン、離した時点で動く要素は、どれも実行されない。
  assert.deepEqual(beacons, []);
  // カーソルの形と touch-action がドラッグを示すボタンは、試す。
  const found = dragging(result.findings);
  assert.deepEqual(found.map((f) => [f.selector, f.severity, f.details?.["moved"]]), [["#grip", "review", "#grip"]]);
  // 試さなかった部品は補足に、押せなかった要素は確かめていない範囲に書く。
  assert.ok((result.notes ?? []).some((note) => /ボタンやリンクなど 2 個/.test(note)));
  assert.ok((result.unexamined ?? []).some((each) => each.id === "2.5.7" && /1 個は、別の要素に隠れている/.test(each.what)));
  // 押せなかった要素はドラッグで操作するかもしれないので、2.5.7 は確かめたことにしない。
  assert.ok(!result.checked.includes("2.5.7"));
});
