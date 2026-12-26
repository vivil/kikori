import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium, type Browser, type Page } from "playwright";
import { installBoxes } from "../packages/core/src/web/boxes.js";
import { installDom } from "../packages/core/src/web/dom.js";
import { installHelpers } from "../packages/core/src/web/helpers.js";
import { installReaders } from "../packages/core/src/web/readers.js";
import { installSecretRules } from "../packages/core/src/web/secrets.js";

/**
 * accessibleName が返す名前を、Chromium が支援技術に渡す名前と比べる。
 * 検査では Chromium の名前を使わない (要素ごとに問い合わせが要り、Android では確かめていないため)。ここでだけ、答え合わせに使う。
 */
let browser: Browser;
let page: Page;
before(async () => {
  browser = await chromium.launch();
  page = await browser.newPage();
});
after(() => browser.close());

const shadow = (inner: string, light = ""): string => `<x-part><template shadowrootmode="open">${inner}</template>${light}</x-part>`;
const CASES: [string, string][] = [
  ["text", '<button id="t">Save</button>'],
  ["text in an open shadow root", `<button id="t">${shadow("<span>Save</span>")}</button>`],
  ["text slotted into a component", `<button id="t">${shadow("<b><slot></slot></b>", "Save")}</button>`],
  ["light text that no slot takes", `<button id="t">${shadow("<b>Shown</b>", "Lost")}</button>`],
  ["fallback text of a slot", `<button id="t">${shadow("<slot>Fallback</slot>")}</button>`],
  ["aria-label", '<button id="t" aria-label="Close">x</button>'],
  ["blank aria-label", '<button id="t" aria-label="  ">Close</button>'],
  ["aria-labelledby in order", '<i id="a">One</i><i id="b">Two</i><button id="t" aria-labelledby="b a">x</button>'],
  ["aria-labelledby to nothing", '<button id="t" aria-labelledby="none">Save</button>'],
  ["aria-labelledby to hidden text", '<i id="a" hidden>Hidden <b>label</b></i><button id="t" aria-labelledby="a">x</button>'],
  ["aria-labelledby to a component", `<div id="a">${shadow("<span>Billing</span>")}</div><button id="t" aria-labelledby="a">x</button>`],
  ["aria-labelledby to an image", '<img id="a" alt="Logo" src="data:,"><button id="t" aria-labelledby="a">x</button>'],
  ["label with an image", '<label for="t">Phrase <img alt="Lock" src="data:,"></label><input id="t">'],
  ["image inside", '<a id="t" href="/"><img alt="Home" src="data:,"></a>'],
  ["image and text", '<a id="t" href="/"><img alt="Map" src="data:,"> of Tokyo</a>'],
  ["svg title", '<button id="t"><svg width="9" height="9"><title>Search</title></svg></button>'],
  ["aria-hidden part", '<button id="t"><span aria-hidden="true">*</span>Add</button>'],
  ["hidden part", '<button id="t">Add<span hidden> to cart</span></button>'],
  ["invisible part", '<button id="t">Add<span style="visibility: hidden"> to cart</span></button>'],
  ["label on a child", '<a id="t" href="/"><span aria-label="Forty">40</span> items</a>'],
  ["inline and block children", '<a id="t" href="/"><b>Re</b>ad<div>more</div></a>'],
  ["generated words", '<style>#t::after { content: " now" }</style><a id="t" href="/">Buy</a>'],
  ["title only", '<a id="t" href="/" title="Home"></a>'],
  ["label element", '<label for="t">Name</label><input id="t">'],
  ["label around the field", '<label>Name <input id="t"></label>'],
  ["two labels", '<label for="t">First</label><label for="t">Second</label><input id="t">'],
  ["label drawn by a component", `<label for="t">${shadow("<span>City</span>")}</label><input id="t">`],
  ["placeholder", '<input id="t" placeholder="City">'],
  ["title before placeholder", '<input id="t" title="Town" placeholder="City">'],
  ["submit value", '<input id="t" type="submit" value="Send">'],
  ["submit without a value", '<input id="t" type="submit">'],
  ["image button", '<input id="t" type="image" alt="Go" src="data:,">'],
  ["fieldset legend", '<fieldset id="t"><legend>Address</legend><input></fieldset>'],
  ["navigation does not take its content", '<nav id="t"><a href="/">Home</a></nav>'],
  ["checkbox role takes its content", '<div id="t" role="checkbox" aria-checked="false" tabindex="0">Agree</div>'],
  ["inert script text", '<button id="t">Go<script>var x = 1;</script></button>'],
];

test("names match what Chromium exposes", async (t) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Accessibility.enable");
  for (const [title, html] of CASES) {
    await t.test(title, async () => {
      await page.setContent("<!doctype html><title>x</title>");
      // setHTMLUnsafe は、宣言型の shadow root を組み立てる。
      await page.evaluate((source) => (document.body as unknown as { setHTMLUnsafe(html: string): void }).setHTMLUnsafe(source), html);
      await page.evaluate(installSecretRules);
      await page.evaluate(installDom);
      await page.evaluate(installBoxes);
      await page.evaluate(installHelpers);
      await page.evaluate(installReaders);
      const { result } = await cdp.send("Runtime.evaluate", { expression: 'document.getElementById("t")' });
      const { nodes } = await cdp.send("Accessibility.getPartialAXTree", { objectId: result.objectId!, fetchRelatives: false });
      const expected = String(nodes[0]?.name?.value ?? "").replace(/\s+/g, " ").trim();
      if (!title.startsWith("navigation")) assert.notEqual(expected, "", "Chromium gave no name to compare with");
      assert.equal(await page.evaluate(() => window.__kikori.nameOf(document.getElementById("t")!)), expected);
    });
  }
});

test("names tell why they are uncertain, and never carry a secret", async () => {
  const read = async (html: string, values = true): Promise<{ name: string; from: string; doubts: string[] }> => {
    await page.setContent("<!doctype html><title>x</title>");
    await page.evaluate((source) => (document.body as unknown as { setHTMLUnsafe(html: string): void }).setHTMLUnsafe(source), html);
    await page.evaluate(installSecretRules);
    await page.evaluate(installDom);
    await page.evaluate(installBoxes);
    await page.evaluate(installHelpers);
    await page.evaluate(installReaders);
    return page.evaluate((withValues) => window.__kikori.accessibleName(document.getElementById("t")!, { values: withValues }), values);
  };
  assert.deepEqual(await read('<a id="t" href="/">More</a>'), { name: "More", from: "text", doubts: [] });
  assert.deepEqual((await read('<style>#t::after { content: " info" }</style><a id="t" href="/">More</a>')).doubts, ["generated"]);
  assert.deepEqual((await read('<style>#t::after { content: " →" }</style><a id="t" href="/">More</a>')).doubts, []);
  assert.deepEqual((await read(`<a id="t" href="/">${shadow("<span>More</span>")}</a>`)).doubts, ["shadow"]);
  assert.deepEqual((await read('<a id="t" href="/">More<i title="Prices"></i></a>')).doubts, ["title"]);
  assert.deepEqual((await read('<b id="a" hidden>More</b><a id="t" href="/" aria-labelledby="a">x</a>')).doubts, ["hidden"]);
  const field = (type: string): string => `<label id="a">Extend by <input type="${type}" value="4321"> days</label><button id="t" aria-labelledby="a">x</button>`;
  assert.deepEqual(await read(field("text")), { name: "Extend by 4321 days", from: "aria-labelledby", doubts: ["embedded"] });
  // 参照先の欄に aria-label があれば、それを使う。Chromium は欄の値を名前にするので、確かでないと伝える。
  assert.deepEqual(await read('<textarea id="a" aria-label="Note">draft</textarea><button id="t" aria-labelledby="a">x</button>'), { name: "Note", from: "aria-labelledby", doubts: ["embedded"] });
  // 値は、求めたときだけ読む。パスワードの値は、求めても読まない。
  assert.equal((await read(field("text"), false)).name, "Extend by days");
  assert.equal((await read(field("password"))).name, "Extend by days");
});
