import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { checkLinkPurpose } from "../packages/core/src/web/checks/links.js";
import { checkReflow } from "../packages/core/src/web/checks/reflow.js";
import { comparePages, takeSnapshot } from "../packages/core/src/web/checks/site.js";
import { checkTextSpacing } from "../packages/core/src/web/checks/textSpacing.js";
import type { CheckResult } from "../packages/core/src/types.js";

/**
 * 良いページを不適合にしないことと、似た形の悪いページを見逃さないことを、組にして確かめる。
 * 値は「重さ:理由」。理由は details.doubt。指摘がなければ空。
 */
let server: Server;
let base = "";
const pages = new Map<string, string>();
const serve = (name: string, css: string, body: string): string => {
  pages.set(`/${name}`, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Page</title><style>body { font: 16px/1.5 sans-serif; color: #111; background: #fff } ${css}</style></head><body>${body}</body></html>`);
  return `${base}/${name}`;
};
before(async () => {
  server = createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(pages.get(new URL(request.url ?? "/", "http://x").pathname) ?? "");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});
/** 1.4.13 の理由は details.reason にあるので、doubt は undefined になる。 */
const verdicts = (result: CheckResult, id: string): string[] =>
  [...new Set(result.findings.filter((each) => each.sc.id === id).map((each) => (each.severity === "fail" ? "fail" : `review:${String(each.details?.doubt)}`)))];
type Row = [name: string, css: string, body: string, expected: string[]];
const run = (title: string, id: string, check: (options: { url: string }) => Promise<CheckResult>, rows: Row[]): void => {
  for (const [name, css, body, expected] of rows) {
    test(`${id}: ${title} (${name})`, async () => {
      const result = await check({ url: serve(`${id}-${name}`, css, body) });
      assert.deepEqual(verdicts(result, id), expected);
    });
  }
};

const LONG = "<p>This is ordinary body text in normal flow that wraps across several lines and can be scrolled past the bar at the bottom of the screen without any trouble.</p>".repeat(8);
const BAR = "body { margin: 0; font: 16px/1.2 sans-serif; padding-bottom: 140px } main { padding: 16px; max-width: 600px } p { margin: 0 0 8px } footer { left: 0; right: 0; bottom: 0; height: 100px; background: #222; color: #fff } footer p { max-width: 300px }";
const NOTICE = "<footer><p>We use cookies to keep the site working and to remember your language choice across pages.</p></footer>";
run("画面に固定した部分と本文の重なり", "1.4.12", checkTextSpacing, [
  ["fixed-footer", `${BAR} footer { position: fixed }`, `<main>${LONG}</main>${NOTICE}`, ["review:fixed-layer"]],
  ["inside-one-bar", "footer { position: fixed; left: 0; bottom: 0; width: 300px; height: 90px; line-height: 1 } footer p { position: absolute; margin: 0; left: 0; top: 0 } footer p + p { top: 34px }", "<footer><p>We use cookies to keep the site working for you.</p><p>Read the policy to learn more about them.</p></footer>", ["fail"]],
]);

const BOX = "body { margin: 24px; font: 16px/1.2 sans-serif; max-width: 520px } .box { height: 150px; overflow-y: auto; padding: 12px; margin-bottom: 16px } .box p { margin: 0 0 8px }";
const TERMS = ["Acceptance of terms and scope of service for all registered users.", "Account responsibilities and security requirements for passwords.", "Privacy practices and data retention policies for stored records.", "Billing cycle, renewal notices, and cancellation procedures."].map((each) => `<p>${each}</p>`).join("");
const AGREE = "<p>By continuing, you confirm that you have read the terms above and agree to proceed with registration.</p>";
const PILE = ".pile { position: relative; height: 60px; line-height: 1 } .pile p { position: absolute; margin: 0; left: 0; top: 0; width: 300px } .pile p + p { top: 34px }";
const PILED = '<div class="pile"><p>We use cookies to keep the site working for you.</p><p>Read the policy to learn more about them.</p></div>';
run("スクロールする箱の外へ出た文字は重ならない", "1.4.12", checkTextSpacing, [
  ["scroll-down", BOX, `<div class="box" tabindex="0">${TERMS}</div>${AGREE}`, []],
  ["scroll-long", BOX, `<div class="box" tabindex="0">${TERMS.repeat(4)}</div>${AGREE}`, []],
  ["scroll-aside", `${BOX} .row { display: flex; gap: 16px } .code { width: 300px; overflow-x: auto; white-space: nowrap } .row > p { width: 180px }`, '<div class="row"><div class="code" tabindex="0"><p>npm install --save-dev example-pkg</p></div><p>Copy this command into the terminal to begin.</p></div>', []],
  ["scroll-shadow", "", `<x-t><template shadowrootmode="open"><style>${BOX}</style><div class="box" tabindex="0"><slot></slot></div></template>${TERMS}</x-t>${AGREE}`, []],
  ["cut-off", `${BOX} .box { overflow: hidden }`, `<div class="box">${TERMS}</div>${AGREE}`, ["fail"]],
  ["fixed-height", `${BOX} .box { overflow: visible }`, `<div class="box">${TERMS}</div>${AGREE}`, ["fail"]],
  ["inside-scroller", `${BOX} ${PILE}`, `<div class="box" tabindex="0">${PILED}</div>`, ["fail"]],
  ["below-the-fold", `${BOX} ${PILE}`, `<div class="box" tabindex="0"><div style="height: 300px"></div>${PILED}</div>`, ["fail"]],
  ["absolute-outside-scroller", `${BOX} .box p { position: absolute; margin: 0; left: 24px; top: 24px; width: 200px } .next { position: absolute; margin: 0; left: 24px; top: 86px }`, `<div class="box" tabindex="0"><p>We use cookies to keep the site working for you and others.</p></div><p class="next">Read the policy to learn more.</p>`, ["fail"]],
]);

const BARS = ".w { display: inline-block; padding: 8px } a { display: inline-block } .bar { display: block; height: 20px; width: 100%; background: #005fcc; color: #fff; opacity: 0 } a:hover + .bar { opacity: 1 }";
const bar = (attributes: string, content = ""): string => `<div class="w"><a href="/other">Products</a><span class="bar" ${attributes}>${content}</span></div>`;
run("ホバーで現れる飾りは内容ではない", "1.4.13", checkInteraction, [
  ["empty-bar", BARS, bar(""), []],
  ["hidden-icon", BARS, bar('aria-hidden="true"', '<svg width="16" height="16"><rect width="16" height="16"/></svg>'), []],
  ["text", BARS, bar("", "New this week"), ["fail"]],
  ["hidden-text", BARS, bar('aria-hidden="true"', "New this week"), ["fail"]],
  ["arrow", BARS, bar('aria-hidden="true"', "→"), []],
  ["arrow-not-hidden", BARS, bar("", "→"), []],
  ["named-symbol", BARS, bar('role="img" aria-label="New"', "★"), ["fail"]],
  ["icon-word", BARS, bar('aria-hidden="true"', "arrow_forward"), ["review:undefined"]],
  ["icon-word-inside", BARS, bar("", '<i aria-hidden="true">arrow_forward</i>'), ["review:undefined"]],
  ["icon-word-hyphen", BARS, bar('aria-hidden="true"', "arrow-right"), ["review:undefined"]],
  ["icon-word-generated", `${BARS} .bar::before { content: "arrow_forward" }`, bar('aria-hidden="true"'), ["review:undefined"]],
  ["generated-not-hidden", `${BARS} .bar::before { content: "arrow_forward" }`, bar(""), ["fail"]],
  ["generated-hidden-text", `${BARS} .bar::before { content: "New this week" }`, bar('aria-hidden="true"'), ["fail"]],
  ["word-not-hidden", BARS, bar("", "new"), ["fail"]],
  ["icon-word-that-fades", ".b { position: relative; padding: 12px 40px } .s { position: absolute; right: 6px; top: 6px; opacity: 0; pointer-events: none } .b:hover .s { animation: pop 900ms forwards } @keyframes pop { 0% { opacity: 0 } 30% { opacity: 1 } 100% { opacity: 0 } }", '<button type="button" class="b">Explore<span class="s" aria-hidden="true">star</span></button>', ["review:undefined"]],
  ["generated-text", `${BARS} .bar::before { content: "New this week" }`, bar(""), ["fail"]],
  ["image", BARS, bar("", '<svg role="img" aria-label="New" width="16" height="16"><rect width="16" height="16"/></svg>'), ["fail"]],
  ["background-image", `${BARS} .bar { background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E") }`, bar(""), ["fail"]],
]);

const picture = (alt: string, more = ""): string => `<img ${more} width="40" height="20" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='40' height='20'/%3E" alt="${alt}">`;
run("画像の代替テキストは文脈になる", "2.4.4", checkLinkPurpose, [
  ["paragraph", "", `<p>${picture("Annual report")} <a href="/a">Read more</a></p>`, []],
  ["list-item", "", `<ul><li>${picture("Privacy policy")} <a href="/a">Read more</a></li></ul>`, []],
  ["described-by", "", `<div id="d">${picture("Terms of service")}</div><a href="/a" aria-describedby="d">Read more</a>`, []],
  ["empty-alt", "", `<p>${picture("")} <a href="/a">Read more</a></p>`, ["fail"]],
  ["hidden-image", "", `<p>${picture("Annual report", 'aria-hidden="true"')} <a href="/a">Read more</a></p>`, ["fail"]],
  ["undrawn-image", "", `<p>${picture("Annual report", 'style="display: none"')} <a href="/a">Read more</a></p>`, ["fail"]],
]);

const HIDDEN = ".sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%) }";
run("キーボードで届く部品と届かない部品", "2.1.1", checkKeyboardFocus, [
  ["label-of-field", HIDDEN, '<input id="f" type="file" class="sr"><label for="f" role="button">Upload</label>', ["review:labelled-control"]],
  ["label-of-unreachable-field", HIDDEN, '<input id="f" type="file" class="sr" tabindex="-1"><label for="f" role="button">Upload</label>', ["fail"]],
  ["label-of-undrawn-field", "", '<input id="f" type="file" style="display: none"><label for="f" role="button">Upload</label>', ["fail"]],
  ["closed-shadow", "", '<x-b role="button" aria-label="Save">Save</x-b><script>customElements.define("x-b", class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: "closed", delegatesFocus: true }).innerHTML = "<button><slot></slot></button>"; } });</script>', []],
  ["svg-link", "", '<svg width="120" height="40" xmlns:xlink="http://www.w3.org/1999/xlink"><a xlink:href="/d" role="link"><text x="10" y="25">Open</text></a></svg>', []],
  ["disabled-group", "", '<div role="group" aria-disabled="true"><span role="button">Archive</span></div>', ["review:disabled-ancestor"]],
  ["enabled-group", "", '<div role="group"><span role="button">Archive</span></div>', ["fail"]],
  ["slotted-inert", "", '<x-i><template shadowrootmode="open"><div inert><slot></slot></div></template><span role="button">Inside</span></x-i>', []],
  ["popover-property", "", '<button id="b" type="button">Menu</button><div id="p" popover>Items</div><script>b.popoverTargetElement = p; b.addEventListener("pointerdown", () => {});</script>', []],
  ["command-property", "", '<button id="b" type="button" command="show-modal">Menu</button><dialog id="p">Items</dialog><script>b.commandForElement = p; b.addEventListener("pointerdown", () => {});</script>', []],
  ["pointer-only", "", '<button id="b" type="button">Menu</button><div id="p">Items</div><script>b.addEventListener("pointerdown", () => {});</script>', ["fail"]],
]);

test("1.4.10: shadow root の pre に入れたコードは、2 次元の例外として要確認にする", async () => {
  const code = '<span style="display: inline-block; width: 600px; white-space: nowrap">const veryLongLineOfCode = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";</span>';
  const of = async (name: string, tag: string): Promise<string[]> =>
    (await checkReflow({ url: serve(name, "body { margin: 0 }", `<x-c><template shadowrootmode="open"><${tag} style="margin: 0"><slot></slot></${tag}></template>${code}</x-c>`) })).findings.filter((each) => each.sc.id === "1.4.10").map((each) => each.severity);
  assert.ok(!(await of("pre", "pre")).includes("fail"));
  assert.ok((await of("div", "div")).includes("fail"));
});

test("3.2.6: 名前のないナビゲーションが 2 つ以上あるときの順の違いは、要確認にする", async () => {
  const contact = '<a href="/contact">Contact us</a>';
  const products = '<a href="/products">Products</a>';
  const compare = async (name: string, first: string, second: string): Promise<string[]> => {
    const [a, b] = [await takeSnapshot({ url: serve(`${name}-1`, "", first) }), await takeSnapshot({ url: serve(`${name}-2`, "", second) })];
    return verdicts(comparePages([a, b]), "3.2.6");
  };
  const footer = (links: string): string => `<main><h1>Page</h1></main><div><nav>${links}</nav></div>`;
  assert.deepEqual(await compare("crumbs", footer(`${contact} ${products}`), `<nav><a href="/">Home</a> ${products}</nav>${footer(contact)}`), ["review:unnamed-navs"]);
  assert.deepEqual(await compare("one-nav", footer(`${contact} ${products}`), footer(`${products} ${contact}`)), ["fail"]);
});
