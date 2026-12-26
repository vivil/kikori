import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { checkTextSpacing } from "../packages/core/src/web/checks/textSpacing.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import type { CheckResult } from "../packages/core/src/types.js";

/**
 * 「囲み方 × 検査」の表。同じ中身を、見えなくする囲みや操作できなくする囲みに入れ、囲みを light DOM に書いたときと、
 * 部品の shadow root の中に書いて slot で中身を受けたときの両方で、結果が変わらないことを確かめる。
 * 見えるか、切り取られるか、操作できるかの判定を直すときは、検査を 1 つずつ直す前に、ここに行か列を足す。
 *
 * - open: 何も隠さない囲み。ここで指摘が出ることを確かめないと、ほかの行が空なのは、検査が動いていないだけかもしれない。
 */
const ENCLOSURES = {
  open: "",
  inert: "inert",
  clippedToNothing: 'style="overflow:hidden;width:0;height:0"',
  // sr-only のクラスの書き方。1px の箱と clip で、画面から消す (WCAG の技術 C7)。
  clippedAway: 'style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:normal"',
  transparent: 'style="opacity:0"',
  notDisplayed: 'style="display:none"',
  invisible: 'style="visibility:hidden"',
} as const;
type Enclosure = keyof typeof ENCLOSURES;
const PLACES = {
  light: (attributes: string, content: string) => `<div ${attributes}>${content}</div>`,
  slotted: (attributes: string, content: string) => `<x-box><template shadowrootmode="open"><div ${attributes}><slot></slot></div></template>${content}</x-box>`,
  // slot を、もう 1 つの部品の slot に渡す。境界を 2 回越える。
  nested: (attributes: string, content: string) =>
    `<x-outer><template shadowrootmode="open"><x-box><template shadowrootmode="open"><div ${attributes}><slot></slot></div></template><slot></slot></x-box></template>${content}</x-outer>`,
} as const;
type Place = keyof typeof PLACES;

const page = (body: string, style = ""): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Enclosures</title><style>body{font:16px/1.5 sans-serif;color:#111;background:#fff}${style}</style></head><body><main><h1>Enclosures</h1><p><button type="button">First</button></p>${body}<p><button type="button">Last</button></p></main></body></html>`;

const TINY = "width:12px;height:12px;padding:0;border:0;margin:0";
interface Row {
  name: string;
  content: string;
  style?: string;
  run(url: string): Promise<CheckResult>;
  /** 中身についての指摘だけを取り出す。 */
  about: RegExp;
  sc: string[];
  /**
   * 指摘が消えるはずの囲み。inert は操作だけを止め、文字は見えたままなので、文字の検査では消えない。
   * 切り取って画面から消した部品には、Tab キーでも支援技術でも届くので、キーボードと名前の検査では消えない。
   */
  silent: Enclosure[];
}
const HIDING: Enclosure[] = ["clippedToNothing", "clippedAway", "transparent", "notDisplayed", "invisible"];
const ROWS: Row[] = [
  {
    name: "2.1.1 pointer-only button",
    content: '<button id="target" type="button" onmousedown="window.pressed=1">Drag</button>',
    run: (url) => checkKeyboardFocus({ url }),
    about: /target/,
    sc: ["2.1.1"],
    silent: ["inert", "transparent", "notDisplayed", "invisible"],
  },
  {
    name: "4.1.2 operable element without a role",
    content: '<div id="target" tabindex="0" onclick="window.pressed=1">Open</div>',
    run: (url) => checkKeyboardFocus({ url }),
    about: /target/,
    sc: ["4.1.2"],
    silent: ["inert", "transparent", "notDisplayed", "invisible"],
  },
  {
    name: "2.5.8 small targets",
    content: `<button id="target" type="button" style="${TINY}" aria-label="a"></button><button id="target2" type="button" style="${TINY}" aria-label="b"></button>`,
    run: (url) => checkPresentation({ url }),
    about: /target/,
    sc: ["2.5.8", "2.5.5"],
    silent: ["inert", ...HIDING],
  },
  {
    name: "1.4.12 text cut by a fixed height",
    content: '<div style="overflow:hidden;width:90px;height:44px"><p id="target" style="margin:0;line-height:20px">Some words here to read</p></div>',
    run: (url) => checkTextSpacing({ url }),
    about: /target/,
    sc: ["1.4.12"],
    silent: HIDING,
  },
  {
    name: "2.3.3 motion on hover",
    content: '<a id="target" href="#x">Move</a>',
    style: "#target{display:inline-block;transition:transform .6s}#target:hover{transform:scale(1.3)}",
    run: (url) => checkInteraction({ url }),
    about: /target/,
    sc: ["2.3.3"],
    silent: ["inert", ...HIDING],
  },
];

let server: Server;
let base = "";
const pages = new Map<string, string>();
// 操作で始まる動きの検査 (2.3.3) は実験的な機能なので、このファイルの間だけ有効にする。
const settings = getWebSettings();
before(async () => {
  setWebSettings({ ...settings, experimental: [...settings.experimental, "interaction-motion"] });
  server = createServer((request, response) => {
    const html = pages.get(request.url ?? "/");
    response.writeHead(html ? 200 : 404, { "content-type": "text/html; charset=utf-8" }).end(html ?? "");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  setWebSettings(settings);
  server.closeAllConnections();
  server.close();
});

for (const row of ROWS)
  for (const place of Object.keys(PLACES) as Place[])
    // 2 回またぐ書き方は、1 回またげるものなら同じ道を通る。検査ごとに 1 つの囲みで確かめる。
    for (const enclosure of ["open", ...(place === "nested" ? row.silent.slice(0, 1) : row.silent)] as Enclosure[])
      test(`${row.name}: ${enclosure} enclosure, ${place}`, async () => {
        const path = `/${ROWS.indexOf(row)}-${place}-${enclosure}`;
        pages.set(path, page(PLACES[place](ENCLOSURES[enclosure], row.content), row.style));
        const result = await row.run(`${base}${path}`);
        const found = result.findings.filter((finding) => row.sc.includes(finding.sc.id) && row.about.test(finding.selector ?? "")).map((finding) => `${finding.sc.id} ${finding.severity}`);
        if (enclosure === "open") assert.ok(found.length > 0, `the ${row.sc[0]} problem must be found when nothing hides it`);
        else assert.deepEqual(found, []);
      });

/** 画面に固定した覆いの濃さで、フォーカスした部品を隠しているかが変わる。透けて見える覆いは、不適合にしない。 */
const COVERS: { name: string; style: string; fails: boolean }[] = [
  { name: "solid background", style: "background:#fff", fails: true },
  { name: "see-through background", style: "background:rgba(255,255,255,.3)", fails: false },
  { name: "solid background, see-through as a whole", style: "background:#fff;opacity:.3", fails: false },
  { name: "no background", style: "", fails: false },
];
for (const place of ["light", "slotted"] as const)
  for (const { name, style, fails } of COVERS)
    test(`2.4.11 focused button under a fixed cover: ${name}, ${place}`, async () => {
      const path = `/cover-${place}-${COVERS.findIndex((cover) => cover.name === name)}`;
      const attributes = `style="position:fixed;left:0;top:200px;width:100%;height:120px;${style}"`;
      pages.set(path, page(`<button id="target" type="button" style="position:absolute;left:40px;top:240px">Covered</button>${PLACES[place](attributes, "<span>.</span>")}`));
      const { findings } = await checkKeyboardFocus({ url: `${base}${path}` });
      const found = findings.filter((finding) => finding.sc.id === "2.4.11" && finding.selector === "#target").map((finding) => finding.severity);
      assert.equal(found.includes("fail"), fails, JSON.stringify(found));
    });
