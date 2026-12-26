import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium, type Browser, type Page } from "playwright";
import { installPageTools } from "../packages/core/src/web/pageTools.js";

/**
 * 見えるか、切り取られるか、操作できるかの決まり (boxes.ts) を、ページの検査を通さずに確かめる。
 * どの決まりにも、当てはまる例と、当てはまらない例を並べる。検査を通した結果は、enclosure-table.test.ts で確かめる。
 */
let browser: Browser;
let page: Page;
before(async () => {
  browser = await chromium.launch();
  page = await browser.newPage();
});
after(() => browser.close());

const load = async (html: string): Promise<void> => {
  await page.setContent("<!doctype html><title>x</title><style>body{margin:0;font:16px/20px sans-serif}</style>");
  // setHTMLUnsafe は、宣言型の shadow root を組み立てる。
  await page.evaluate((source) => (document.body as unknown as { setHTMLUnsafe(html: string): void }).setHTMLUnsafe(source), html);
  await installPageTools(page);
};
const LIGHT = (attributes: string, content: string): string => `<div ${attributes}>${content}</div>`;
const SLOTTED = (attributes: string, content: string): string => `<x-box><template shadowrootmode="open"><div ${attributes}><slot></slot></div></template>${content}</x-box>`;
const PLACES = { light: LIGHT, slotted: SLOTTED };

const text = '<span id="t">Some words</span>';
/** [名前, 囲みの属性, 中身, 当てはまるか] */
type Case = [string, string, string, boolean];

const CLIPPED: Case[] = [
  ["fits in the box", 'style="overflow:hidden;width:200px;height:20px"', text, false],
  ["wider than the box", 'style="overflow:hidden;width:40px;height:20px;white-space:nowrap"', text, true],
  ["scrolls instead", 'style="overflow:auto;width:40px;height:20px;white-space:nowrap"', text, false],
  ["leaves the box, which does not clip", 'style="width:40px;white-space:nowrap"', text, false],
  ["1px box that hides its text", 'style="position:absolute;overflow:hidden;width:1px;height:1px"', text, false],
  ["own 1px box that hides its text", "", '<span id="t" style="position:absolute;overflow:hidden;width:1px;height:1px">Some words</span>', false],
  ["zero-height box that shows its text, inside a narrow one", 'style="overflow:hidden;width:40px;height:20px;white-space:nowrap"', `<div style="height:0">${text}</div>`, true],
  ["1px box that hides its text, inside a narrow one", 'style="position:relative;overflow:hidden;width:40px;height:20px;white-space:nowrap"', `<div style="position:absolute;overflow:hidden;width:1px;height:1px">${text}</div>`, false],
  ["positioned out of a static box", 'style="overflow:hidden;width:40px;height:20px"', '<span id="t" style="position:absolute;white-space:nowrap">Some words</span>', false],
  ["paint containment alone, which reflow reports on its own", 'style="contain:paint;width:40px;height:20px;white-space:nowrap"', text, false],
  ["paint containment on an empty box hides its text", 'style="contain:paint;width:0;height:0"', text, false],
  ["overflow-clip-margin leaves room outside the box", 'style="overflow:clip;overflow-clip-margin:100px;width:40px;height:20px;white-space:nowrap"', text, false],
  ["positioned inside a containing block", 'style="position:relative;overflow:hidden;width:40px;height:20px"', '<span id="t" style="position:absolute;white-space:nowrap">Some words</span>', true],
];
const HIDDEN: Case[] = [
  ["ordinary box", 'style="overflow:hidden;width:200px;height:40px"', text, false],
  ["empty clipping box", 'style="overflow:hidden;width:0;height:0"', text, true],
  ["empty box that does not clip", 'style="width:0;height:0"', text, false],
  ["empty box with paint containment", 'style="contain:paint;width:0;height:0"', text, true],
  ["fixed, and held by a transformed empty box", 'style="transform:translateX(0);overflow:hidden;width:0;height:0"', '<span id="t" style="position:fixed">Some words</span>', true],
  ["clip to nothing", 'style="position:absolute;clip:rect(0,0,0,0)"', text, true],
  ["clip without positioning has no effect", 'style="clip:rect(0,0,0,0)"', text, false],
  ["clip-path inset to nothing", 'style="clip-path:inset(50%)"', text, true],
  ["clip-path inset that leaves the middle", 'style="clip-path:inset(10%)"', text, false],
  ["positioned out of an empty static box", 'style="overflow:hidden;width:0;height:0"', '<span id="t" style="position:absolute">Some words</span>', false],
  ["positioned, but clip-path still cuts it", 'style="clip-path:inset(50%);height:40px"', '<span id="t" style="position:absolute">Some words</span>', true],
];
const INERT: Case[] = [
  ["plain", "", text, false],
  ["inert", "inert", text, true],
  ["aria-hidden only", 'aria-hidden="true"', text, false],
];
const VISIBLE: Case[] = [
  ["plain", "", text, true],
  ["transparent", 'style="opacity:0"', text, false],
  ["nearly transparent", 'style="opacity:.1"', text, true],
  ["not displayed", 'style="display:none"', text, false],
  ["invisible", 'style="visibility:hidden"', text, false],
  ["made visible again", 'style="visibility:hidden"', '<span id="t" style="visibility:visible">Some words</span>', true],
  ["no box of its own, inside a transparent one", 'style="opacity:0"', '<span id="t" style="display:contents">Some words</span>', false],
  ["no box of its own", "", '<span id="t" style="display:contents">Some words</span>', true],
];

const TEXT_HIDDEN: Case[] = [
  ["empty clipping box", 'style="overflow:hidden;width:0;height:0"', text, true],
  ["overflow-clip-margin shows the text outside an empty box", 'style="overflow:clip;overflow-clip-margin:40px;width:1px;height:1px;white-space:nowrap"', text, false],
  ["overflow-clip-margin has no effect on hidden", 'style="overflow:hidden;overflow-clip-margin:40px;width:1px;height:1px;white-space:nowrap"', text, true],
];

const RULES: [string, Case[], () => boolean][] = [
  ["isClipped", CLIPPED, () => {
    const el = window.__kikori.find("#t")!;
    const range = document.createRange();
    range.selectNodeContents(el);
    return window.__kikori.isClipped(el, range.getBoundingClientRect());
  }],
  ["hiddenByClip", HIDDEN, () => window.__kikori.hiddenByClip(window.__kikori.find("#t")!)],
  ["textHiddenByClip", TEXT_HIDDEN, () => window.__kikori.textHiddenByClip(window.__kikori.find("#t")!)],
  ["isInert", INERT, () => window.__kikori.isInert(window.__kikori.find("#t")!)],
  ["isVisible", VISIBLE, () => window.__kikori.isVisible(window.__kikori.find("#t")!)],
];
for (const [rule, cases, read] of RULES)
  for (const [place, wrap] of Object.entries(PLACES))
    for (const [name, attributes, content, expected] of cases)
      test(`${rule}, ${place}: ${name}`, async () => {
        await load(wrap(attributes, content));
        assert.equal(await page.evaluate(read), expected);
      });

const COVERS: [string, string, boolean][] = [
  ["solid background", "background:#fff", true],
  ["half solid background", "background:rgba(255,255,255,.5)", true],
  ["see-through background", "background:rgba(255,255,255,.4)", false],
  ["see-through background in another notation", "background:color(srgb 1 1 1 / .4)", false],
  ["no background", "", false],
  ["solid, but see-through as a whole", "background:#fff;opacity:.4", false],
  ["background image", "background-image:linear-gradient(#fff,#fff)", true],
];
for (const [place, wrap] of Object.entries(PLACES))
  for (const [name, style, expected] of COVERS)
    test(`paintsOver, ${place}: ${name}`, async () => {
      await load(`<button id="b">Under</button>${wrap(`style="position:fixed;inset:0;${style}"`, text)}`);
      assert.equal(await page.evaluate(() => window.__kikori.paintsOver(window.__kikori.find("#t")!, document.getElementById("b")!)), expected);
    });

test("visiblePart keeps what the ancestors leave, and scrolling reaches the rest", async () => {
  const part = async (attributes: string, place: keyof typeof PLACES): Promise<number[] | null> => {
    await load(PLACES[place](attributes, '<b id="t" style="display:block;width:100px;height:30px">x</b>'));
    return page.evaluate(() => {
      const el = document.getElementById("t")!;
      const rect = window.__kikori.visiblePart(el, el.getBoundingClientRect());
      return rect && [rect.width, rect.height];
    });
  };
  for (const place of ["light", "slotted"] as const) {
    assert.deepEqual(await part("", place), [100, 30]);
    assert.deepEqual(await part('style="overflow:hidden;width:60px"', place), [60, 30]);
    assert.deepEqual(await part('style="overflow:hidden;width:60px;box-sizing:border-box;border:5px solid"', place), [50, 30]);
    assert.deepEqual(await part('style="overflow:auto;width:60px;height:10px"', place), [100, 30]);
    assert.deepEqual(await part('style="contain:paint;width:60px"', place), [60, 30]);
    assert.deepEqual(await part('style="overflow:clip;overflow-clip-margin:10px;width:60px;height:10px"', place), [70, 20]);
    assert.equal(await part('style="overflow:hidden;width:60px;height:0"', place), null);
  }
});
