import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { checkTextSpacing } from "../packages/core/src/web/checks/textSpacing.js";
import type { CheckResult } from "../packages/core/src/types.js";

/**
 * 良いページと、少しだけ違う悪いページの対。良いページは不適合にせず、悪いページは見逃さない。
 * expected は「判定 id 理由」。指摘がなければ空にする。
 */
type Row = { name: string; body: string; expected: string[] };

let server: Server;
let origin: string;
const bodies = new Map<string, string>();
before(async () => {
  server = createServer((request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Shop - Lamps</title><style>body{font:16px/1.5 sans-serif;margin:40px;color:#111;background:#fff}</style></head><body><main><h1>Lamps</h1>${bodies.get(request.url ?? "") ?? "<p>Details</p>"}</main></body></html>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

const pairs = (sc: string, run: (url: string) => Promise<CheckResult>, rows: Row[]): void => {
  for (const { name, body, expected } of rows) {
    test(`${sc}: ${name}`, async () => {
      const path = `/${encodeURIComponent(`${sc} ${name}`)}`;
      bodies.set(path, body);
      const { findings } = await run(origin + path);
      const found = findings.filter((each) => each.sc.id === sc).map((each) => [each.severity, /#([\w-]+)$/.exec(each.selector)?.[1] ?? each.selector, each.details?.doubt].filter(Boolean).join(" "));
      assert.deepEqual(found.sort(), expected);
    });
  }
};

const at = (left: number, top: number, width: number, height: number, more = ""): string => `position:absolute;box-sizing:border-box;margin:0;left:${left}px;top:${top}px;width:${width}px;height:${height}px;${more}`;
const box = (inside: string): string => `<form><div style="position:relative;width:700px;height:260px">${inside}</div></form>`;
const help = (left: number, top: number): string => `<button type="button" id="help" aria-label="Help" style="${at(left, top, 16, 16, "padding:0;border:0;background:#333")}"></button>`;
const label = (style: string, text = "Name"): string => `<label for="field" style="${style}">${text}</label>`;
const field = (style: string): string => `<input id="field" style="${style}">`;
const SMALL_PAIR = `${label(at(0, 0, 32, 16, "font:14px/16px sans-serif"), "OK")}<input type="checkbox" id="field" style="${at(0, 24, 16, 16, "appearance:none;border:1px solid")}">`;
const WRAPPED = '<div style="width:300px"><label style="line-height:24px"><input type="checkbox" id="field"> I want to get the news of the shop every week</label></div>';
const big = (style: string, inside = "Big"): string => `<a id="big" href="/big" style="display:block;${style}">${inside}</a>`;

pairs("2.5.8", (url) => checkPresentation({ url, motion: false }), [
  { name: "good: a small button in the gap between a label and its field", body: box(label(at(0, 0, 44, 20)) + help(50, 2) + field(at(72, 0, 200, 30))), expected: [] },
  { name: "bad: the same button 2px from the field", body: box(label(at(0, 0, 44, 20)) + help(54, 2) + field(at(72, 0, 200, 30))), expected: ["fail help"] },
  { name: "good: a small button to the right of a label above its field", body: box(label(at(0, 0, 44, 20)) + help(60, 0) + field(at(0, 40, 300, 36))), expected: [] },
  { name: "good: a small button 5px above a short label", body: box(help(14, 0) + label(at(0, 21, 44, 18)) + field(at(0, 50, 300, 36))), expected: [] },
  { name: "bad: a label and a checkbox that are both small, beside a small button", body: box(SMALL_PAIR + help(21, 24)), expected: ["fail help", "review field split-label"] },
  { name: "bad: a label and a checkbox that are both small, beside a large link", body: box(SMALL_PAIR + big(at(24, 0, 60, 60))), expected: ["review field split-label"] },
  { name: "good: a label and a checkbox that are both small, with nothing near", body: box(SMALL_PAIR + help(61, 24)), expected: [] },
  { name: "good: a small button beside the short last line of a wrapped label", body: box(WRAPPED + help(200, 28)), expected: [] },
  { name: "bad: a small button close to the first line of a wrapped label", body: box(WRAPPED + help(200, 18)), expected: ["fail help"] },
  { name: "good: a wrapped label that holds a link", body: '<form><div style="width:180px"><label><input type="checkbox"> I have read and I agree to the <a href="/t">terms of use</a> of this shop and want to get its news</label></div></form>', expected: [] },
  { name: "bad: beside the blank part of an inline label that holds a block, which can be pressed", body: box(`${label("display:inline", '<span style="display:block;width:200px;height:40px">Name</span>')}<input id="field" style="width:200px;height:36px">${help(400, 12)}`), expected: ["fail help"] },
  { name: "good: a small button outside the round corner of a link", body: box(big(at(0, 0, 140, 140, "border-radius:50%")) + help(128, -2)), expected: [] },
  { name: "bad: a small button at the side of a round link", body: box(big(at(0, 0, 140, 140, "border-radius:50%")) + help(142, 62)), expected: ["fail help"] },
  { name: "bad: a round link whose square image can be pressed at the corner", body: box(big(at(0, 0, 140, 140, "border-radius:50%"), '<svg width="140" height="140" aria-label="Big" role="img"><rect width="140" height="140"/></svg>') + help(128, -2)), expected: ["fail help"] },
  { name: "unsure: a small button near the box around a rotated link", body: box(big(at(100, 60, 200, 30, "transform:rotate(-35deg)")) + help(100, 30)), expected: ["review help neighbour-shape"] },
  { name: "bad: a small button beside a link turned by 90 degrees", body: box(big(at(100, 60, 200, 30, "transform:rotate(90deg)")) + help(217, 60)), expected: ["fail help"] },
  { name: "unsure: a small button near the corner of a link cut to a circle", body: box(big(at(0, 0, 140, 140, "clip-path:circle(50%)")) + help(128, -2)), expected: ["review help neighbour-shape"] },
]);

const part = (inside: string): string => `<x-part><template shadowrootmode="open">${inside}</template></x-part>`;
const card = (inside: string, handler = "onclick"): string => `<div id="card" tabindex="0" ${handler}="void 0" style="padding:16px;border:1px solid"><h2>Desk lamp</h2>${inside}</div>`;
const LINK = '<a href="/lamp">Details</a>';
const INSIDE = ["review card control-inside"];

pairs("4.1.2", (url) => checkKeyboardFocus({ url }), [
  { name: "a clickable card around a link", body: card(LINK), expected: INSIDE },
  { name: "a clickable card around a component's link", body: card(part(LINK)), expected: INSIDE },
  { name: "a clickable card around a button that does something else", body: card('<button type="button" onclick="event.stopPropagation()">Favourite</button>'), expected: INSIDE },
  { name: "a clickable card around an element with role=link", body: card('<span role="link" tabindex="0">Details</span>'), expected: INSIDE },
  { name: "bad: a clickable card with no control inside", body: card("<p>In stock</p>"), expected: ["fail card"] },
  { name: "bad: a clickable card around a progress bar, which is not a control", body: card('<div role="progressbar" aria-label="Stock" aria-valuenow="3"></div>'), expected: ["fail card"] },
  { name: "good: a group of buttons moved through with the arrow keys", body: card('<button type="button">A</button><button type="button">B</button>', "onkeydown"), expected: [] },
  { name: "good: a section that wraps links and handles clicks", body: `<section tabindex="0" onclick="void 0"><h2>Lamps</h2>${LINK}</section>`, expected: [] },
]);
pairs("2.1.1", (url) => checkKeyboardFocus({ url }), [
  { name: "good: a clickable box around a component's link", body: `<div id="box" onclick="void 0">${part(LINK)}</div>`, expected: [] },
  { name: "bad: a clickable box with no control inside", body: '<div id="box" onclick="void 0">Details</div>', expected: ["review box"] },
]);

const link = (css: string): string => `<style>${css}</style><a id="link" href="/lamp">Details</a>`;
const PULSE = "@keyframes pulse{50%{background:#000;color:#fff}}";
pairs("2.4.7", (url) => checkKeyboardFocus({ url }), [
  { name: "a component's link that pulses while it has focus", body: part(link(`a:focus{outline:none;animation:pulse 1s infinite}${PULSE}`)), expected: ["review link endless-animation"] },
  { name: "bad: a component's link that pulses all the time and shows no focus", body: part(link(`a{animation:pulse 1s infinite}a:focus{outline:none}${PULSE}`)), expected: ["fail link"] },
]);

const LAMP = '<div id="lamp" style="position:fixed;right:0;bottom:0;width:220px;height:60px"></div>';
const lit = (css: string): string => `<style>a:focus{outline:1px solid #767676}${css}</style><p><a id="one" href="/1">First lamp of all</a></p><p><a id="two" href="/2">Second lamp of all</a></p>${LAMP}`;
// 1 つ目のリンクからフォーカスが外れている間は、離れた所が点いている。2 つ目では、フォーカスがあるときだけ点く。
const SWITCHED = `<script>
  const paint = (on) => { lamp.style.background = on ? "#000" : "#fff"; };
  one.onfocus = () => paint(false); one.onblur = () => paint(true);
  two.onfocus = () => paint(true); two.onblur = () => paint(false);
</script>`;
pairs("2.4.13", (url) => checkKeyboardFocus({ url }), [
  { name: "good: a distant indicator that was already lit when the element before was compared", body: lit("") + SWITCHED, expected: [] },
  { name: "bad: thin outlines only", body: lit(""), expected: ["fail one", "fail two"] },
  { name: "a thin outline with a ring that pulses while the link has focus", body: link("a:focus{outline:1px solid #767676;animation:ring 1s infinite}@keyframes ring{50%{box-shadow:0 0 0 4px #000}}"), expected: ["review link endless-animation"] },
  { name: "bad: a thin outline with a ring that pulses all the time inside", body: link("a{animation:ring 1s infinite}a:focus{outline:1px solid #767676}@keyframes ring{50%{letter-spacing:0}}"), expected: ["fail link"] },
]);

pairs("1.4.12", (url) => checkTextSpacing({ url }), [
  { name: "good: a component's text that keeps moving", body: part('<style>@keyframes move{to{transform:translateX(-300px)}}span{display:inline-block;animation:move 2s linear infinite}</style><div style="overflow:hidden;width:400px"><span>News of the shop today</span></div>'), expected: [] },
]);
