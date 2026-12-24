import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { checkTextSpacing } from "../packages/core/src/web/checks/textSpacing.js";
import type { CheckResult } from "../packages/core/src/types.js";

/**
 * 重なりと間隔の判定で、良いページを不適合にしないことと、同じ形の悪いページを見逃さないことを、組にして確かめる。
 * 値は「重さ:理由」。理由は details.doubt。指摘がなければ空。
 */
let server: Server;
let base = "";
const pages = new Map<string, string>();
const serve = (name: string, css: string, body: string): string => {
  pages.set(`/${name}`, `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Page</title><style>body { font: 16px/1.5 sans-serif; color: #111; background: #fff } ${css}</style></head><body><h1>Page</h1>${body}</body></html>`);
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
const verdicts = (result: CheckResult, id: string, selector = ""): string[] =>
  result.findings.filter((each) => each.sc.id === id && each.selector.includes(selector)).map((each) => (each.severity === "fail" ? "fail" : `review:${String(each.details?.doubt)}`));

const FIELD = `.w { position: relative; width: 240px; margin: 40px } .w input { width: 100%; height: 40px; padding: 8px 36px 8px 10px; box-sizing: border-box; border: 1px solid #666 }
  .w input:focus { outline: 2px solid #005fcc; outline-offset: 2px } .w > :not(input) { position: absolute }`;
const COVERS: [name: string, css: string, body: string, expected: string[]][] = [
  ["label-on-border", ".w label { left: 10px; top: -8px; background: #fff; padding: 0 4px }", '<div class="w"><input id="q"><label for="q">Search query</label></div>', ["review:own-label"]],
  ["label-inside", ".w label { left: 10px; top: 8px }", '<div class="w"><input id="q"><label for="q">Search query</label></div>', ["review:own-label"]],
  ["label-by-reference", ".w span { left: 10px; top: 8px }", '<div class="w"><input id="q" aria-labelledby="n"><span id="n">Search query</span></div>', ["review:own-label"]],
  ["label-around", ".w span { left: 10px; top: -8px; background: #fff; padding: 0 4px }", '<label class="w" style="display: block"><input id="q"><span>Search query</span></label>', ["review:own-label"]],
  ["button-in-label", ".w button { left: 60px; top: 6px; width: 150px; height: 28px; background: #eee }", '<label class="w" style="display: block"><input id="q" aria-label="Search"><button>Clear all</button></label>', ["fail"]],
  ["button-in-padding", ".w button { right: 4px; top: 6px; width: 28px; height: 28px; background: #eee; border: 1px solid #999 }", '<div class="w"><input id="q" aria-label="Search"><button aria-label="Clear">x</button></div>', ["review:field-padding"]],
  ["button-over-content", ".w button { right: 4px; top: 6px; width: 90px; height: 28px; background: #eee }", '<div class="w"><input id="q" aria-label="Search"><button>Clear all</button></div>', ["fail"]],
  ["wide-wrapper", ".w div { inset: 0 0 0 100px; background: #fd8 } .w div button { position: absolute; right: 4px; top: 6px; width: 28px; height: 28px }", '<div class="w"><input id="q" aria-label="Search"><div><button aria-label="Clear">x</button></div></div>', ["fail"]],
  ["advert", ".w div { left: 100px; top: 0; width: 140px; height: 80px; background: #fd8 }", '<div class="w"><input id="q" aria-label="Search"><div>Our new offer</div></div>', ["fail"]],
  ["fixed-label", ".w label { position: fixed; left: 40px; top: 90px; width: 100px; height: 60px; background: #fff }", '<div class="w"><input id="q"><label for="q">Search query</label></div>', ["fail"]],
];
test("2.4.12: 欄と一体の部品の重なりは要確認、別の内容の重なりは不適合", async () => {
  for (const [name, css, body, expected] of COVERS) {
    const result = await checkKeyboardFocus({ url: serve(name, FIELD + css, body) });
    assert.deepEqual(verdicts(result, "2.4.12", "#q"), expected, name);
  }
});

const NOTE = ".b { font-size: 12px; line-height: 1.2; padding: 0 2px; border: 1px solid #666; background: #fff }";
const two = '<button class="b">[1]</button><button class="b">[2]</button>';
const TARGETS: [name: string, css: string, body: string, expected: string[]][] = [
  ["mid-sentence", NOTE, `<p>The forest grew quickly ${two} in those years.</p>`, ["review:inline", "review:inline"]],
  ["mid-sentence-wrapped", NOTE, `<p>The forest grew quickly <sup>${two}</sup> in those years.</p>`, ["review:inline", "review:inline"]],
  ["mid-sentence-ja", NOTE, `<p>森は急に${two}広がった。</p>`, ["review:inline", "review:inline"]],
  ["after-sentence", NOTE, `<p>The forest grew quickly.${two}</p>`, ["review:inline", "review:inline"]],
  ["after-question", NOTE, `<p>Need help?${two}</p>`, ["review:inline", "review:inline"]],
  ["after-question-ja", NOTE, `<p>パスワードを忘れましたか？${two}</p>`, ["review:inline", "review:inline"]],
  ["before-link", NOTE, `<p>詳しくは${two}および<a href="#a">ガイドラインを参照してください。</a></p>`, ["review:inline", "review:inline"]],
  ["beside-linked-title", NOTE, `<ul><li><a href="#a">What is WCAG?</a> ${two}</li></ul>`, ["fail", "fail"]],
  ["beside-item", NOTE, `<ul><li>Meeting notes from Monday ${two}</li></ul>`, ["fail", "fail"]],
  ["between-items", NOTE, `<p>Apple ${two} Pear ${two}</p>`, ["fail", "fail", "fail", "fail"]],
  ["next-line", NOTE, `<p>The forest grew quickly.<br>${two}</p>`, ["fail", "fail"]],
  ["wrapped-link", ".r { width: 300px; position: relative } .r button { position: absolute; left: 250px; top: 28px; width: 18px; height: 18px; padding: 0; border: 0 }", '<div class="r"><a href="#a">Read the complete annual report about the forest here</a><button aria-label="Close"></button></div>', []],
  ["wrapped-link-near", ".r { width: 300px; position: relative } .r button { position: absolute; left: 100px; top: 28px; width: 18px; height: 18px; padding: 0; border: 0 }", '<div class="r"><a href="#a">Read the complete annual report about the many old forest areas</a><button aria-label="Close"></button></div>', ["fail"]],
];
test("2.5.8: 文の中のボタンは要確認、項目の隣のボタンは不適合。折り返したリンクの空きは、隣とみなさない", async () => {
  await Promise.all(
    TARGETS.map(async ([name, css, body, expected]) => {
      const result = await checkPresentation({ url: serve(name, css, body), motion: false });
      assert.deepEqual(verdicts(result, "2.5.8"), expected, name);
    }),
  );
});

const heads = (style: string): string => `<div style="position: relative; height: 300px">${[20, 135, 250].map((left, i) => `<span style="position: absolute; top: 200px; left: ${left}px; white-space: nowrap; ${style}">Quarterly ${["revenue", "expense", "balance"][i]}</span>`).join("")}</div>`;
test("1.4.12: 斜めの文字の重なりは要確認、まっすぐな文字の重なりは不適合", async () => {
  const run = async (name: string, body: string): Promise<string[]> => verdicts(await checkTextSpacing({ url: serve(name, "", body) }), "1.4.12");
  assert.deepEqual(await run("slanted", heads("transform: rotate(-45deg); transform-origin: 0 100%")), ["review:rotated", "review:rotated"]);
  assert.deepEqual(await run("slanted-property", heads("rotate: -45deg; transform-origin: 0 100%")), ["review:rotated", "review:rotated"]);
  assert.deepEqual(await run("upside-down", heads("transform: rotate(180deg); font-size: 12px")), ["fail", "fail"]);
  assert.deepEqual(await run("straight", heads("font-size: 12px")), ["fail", "fail"]);
});
