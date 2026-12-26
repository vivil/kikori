import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { probeForms } from "../packages/core/src/web/forms.js";

/**
 * 部品 (カスタム要素) の shadow root の中に書いた操作部品と欄を、light DOM に書いたものと同じに扱うか。
 * 悪い例は同じ指摘になること、良い例は指摘が出ないか、機械で決めきれない要確認にとどまることを、対にして確かめる。
 */
const SMALL = "width:16px;height:16px;padding:0;border:0;font-size:8px";
const part = (id: string, inside: string, attributes = "", light = ""): string =>
  `<x-part id="${id}" ${attributes}><template shadowrootmode="open">${inside}</template>${light}</x-part>`;
const small = (id: string): string => `<button id="${id}" type="button" aria-label="${id}" style="${SMALL}"></button>`;
const TOUCH = '<button id="a" type="button" style="width:80px;height:20px;padding:0;border:0;display:block">Save<span style="position:absolute;top:50%;left:0;right:0;height:48px;transform:translateY(-50%)"></span></button>';
const PAGES: Record<string, string> = {
  // 悪い例。小さいボタンが隣り合う。light DOM と、1 つの部品の中と、隣り合う部品の中。
  light: small("a") + small("b"),
  inside: part("host", small("a") + small("b")),
  beside: part("one", small("a"), 'style="display:inline-block;font-size:0"') + part("two", small("b"), 'style="display:inline-block;font-size:0"'),
  // 良い例
  large: part("host", '<button id="a" type="button" style="width:120px;height:48px">Save</button>'),
  apart: part("host", `<p style="margin:0">${small("a")}</p><p style="margin:40px 0">${small("b")}</p>`),
  // 大きさは slot で受けた画像が決める。
  slotted: part("host", '<a id="a" href="/x"><slot></slot></a>', "", '<img alt="Home" width="48" height="48" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==">'),
  sentence: `<p>Read ${part("host", '<a id="a" href="/x">the terms</a>', 'style="display:inline"')} before you go on, and keep a copy.</p>`,
  // 欄を囲む枠のどこを押しても、中の欄に入れる部品。枠は 48px、欄は 20px。
  framed:
    part("host", '<div style="padding:14px;border:1px solid"><input id="a" aria-label="City" style="border:0;padding:0;height:18px;width:200px;appearance:none"></div>', 'style="display:block;width:240px"'),
  // 欄の枠の中に、消すボタンも並ぶ。
  clearable:
    part("host", '<div style="padding:14px;border:1px solid;display:flex"><input id="a" aria-label="City" value="x" style="border:0;padding:0;height:18px;width:200px;appearance:none"><button id="b" type="button" aria-label="Clear" style="width:48px;height:48px;border:0"></button></div>', 'style="display:block;width:280px"'),
  // 見た目より広く押せるように、透明な要素を中に置く (Material Web のボタンなど)。light DOM でも同じ。
  touch: part("host", TOUCH, 'style="display:inline-block;position:relative;margin:20px"'),
  touchLight: `<div style="position:relative;margin:20px;width:80px">${TOUCH}</div>`,
  // 角に重ねた件数の印は、押せる範囲を広げたことにしない。
  badge: small("a").replace("></button>", '><span style="position:absolute;width:10px;height:10px;top:-5px;left:10px;background:red"></span></button>').replace("style=\"", "style=\"position:relative;"),
  hidden: part("host", `<div style="display:none">${small("a")}${small("b")}</div>`),
  disabled: part("host", small("a").replace("<button", "<button disabled") + small("b").replace("<button", "<button disabled")),
  email: part("host", '<label>Email <input id="a" type="email" name="email"></label>'),
  emailGood: part("host", '<label>Email <input id="a" type="email" name="email" autocomplete="email"></label>'),
  form: part("host", '<form action="/send"><label>Name <input name="n" required></label><button>Send</button></form>'),
};

let server: Server;
let origin = "";
before(async () => {
  server = createServer((request, response) => {
    const body = PAGES[request.url!.slice(1)];
    response.writeHead(body === undefined ? 404 : 200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Parts</title><style>body{font:16px/1.5 sans-serif;margin:40px}</style></head><body><main><h1>Parts</h1><div>${body ?? ""}</div></main></body></html>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
after(() => server.close());

/** 2.5.5 と 2.5.8 の指摘を「達成基準 判定 id 理由」にして並べる */
const targets = async (name: string): Promise<string[]> => {
  const { findings } = await checkPresentation({ url: origin + name, motion: false });
  return findings
    .filter((each) => ["2.5.5", "2.5.8"].includes(each.sc.id))
    .map((each) => [each.sc.id, each.severity, /#([\w-]+)$/.exec(each.selector)?.[1] ?? each.selector, each.details?.doubt].filter(Boolean).join(" "))
    .sort();
};
const BAD = ["2.5.5 fail a", "2.5.5 fail b", "2.5.8 fail a", "2.5.8 fail b"];

for (const name of ["light", "inside", "beside"]) {
  test(`2.5.5 / 2.5.8: 隣り合う小さいボタンは、置き場所が ${name} でも不適合`, async () => assert.deepEqual(await targets(name), BAD));
}
for (const name of ["large", "touch", "touchLight", "slotted", "sentence", "hidden", "disabled"]) {
  test(`2.5.5 / 2.5.8: 良い例 ${name} には、指摘が出ない`, async () => assert.deepEqual(await targets(name), []));
}
test("2.5.8: 部品の中でも、間隔が足りれば指摘しない。44px に届かないことは 2.5.5 で伝える", async () => {
  assert.deepEqual(await targets("apart"), ["2.5.5 fail a", "2.5.5 fail b"]);
});
test("2.5.5: 部品の全体が基準に届くときは、不適合とせず要確認にする", async () => {
  assert.deepEqual(await targets("framed"), ["2.5.5 review a component"]);
  assert.deepEqual(await targets("clearable"), ["2.5.5 review a component"]);
});
test("2.5.5: 角に重ねた小さい印は、押せる範囲を広げたとみなさない", async () => {
  assert.deepEqual(await targets("badge"), ["2.5.5 fail a"]);
});
test("1.3.5: 部品の中の欄も、light DOM と同じに調べる", async () => {
  const of = async (name: string): Promise<string[]> => (await checkPresentation({ url: origin + name, motion: false })).findings.filter((each) => each.sc.id === "1.3.5").map((each) => each.severity);
  assert.equal((await of("email")).length, 1);
  assert.deepEqual(await of("emailGood"), []);
});
test("form-errors: 部品の中に置かれたフォームを、黙って捨てない", async () => {
  const report = await probeForms({ url: `${origin}form` });
  assert.deepEqual([report.forms.length, report.skipped, report.skippedCustom], [0, 1, 1]);
});
