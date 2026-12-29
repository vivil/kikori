import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { configure, getSettings } from "../src/config.js";
import { checkExtraReviews } from "../packages/core/src/web/checks/extraReviews.js";
import { checkFormErrors } from "../packages/core/src/web/checks/formErrors.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { takeEffects, trackCauses, trackEffects } from "../packages/core/src/web/causes.js";
import { withPage } from "../packages/core/src/web/page.js";
import { checkReflow } from "../packages/core/src/web/checks/reflow.js";
import { probeForms } from "../packages/core/src/web/forms.js";
import { findInteractionMotion } from "../packages/core/src/web/interaction-motion.js";
import { probeScriptLinks, type ScriptLink } from "../packages/core/src/web/scriptLinks.js";
import { regionOf, setRegion } from "../packages/core/src/web/regions.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { probeStates, withoutRegions, type StateReport } from "../packages/core/src/web/states.js";
import { probeTimeLimits } from "../packages/core/src/web/timing.js";
import type { CheckResult } from "../packages/core/src/types.js";

/**
 * 「変化の起こし方 × 検査」の表。同じ変化を、操作の処理の中で起こしたページと、操作と関係なく起こしたページを並べて、
 * 前者だけが操作のせいになることを確かめる。原因を取り違える問題を見つけたら、検査を 1 つずつ直す前に、ここに行か列を足す。
 *
 * - handler: 操作の処理の中で、すぐに起こす。
 * - delayed: 操作の処理が、タイマーで少し遅らせて起こす。
 * - fetched: 操作の処理が、読み込みを待ってから起こす。イベントとのつながりは、ページの中からは見えない。
 * - chance: 操作と関係のない処理が、たまたま操作の直後に起こす。1 回めに開いたページでだけ起きる。
 * - ticker: 操作と関係のないタイマーが、くり返し起こす。
 *
 * chance は、時計を合わせる代わりに、操作されたことを見張る短いタイマーで作る。機械の速さに左右されずに、操作の直後に重ねるため。
 * 開き直したページでは起こさないので、操作のせいではないと分かる。
 */
type Kind = "handler" | "delayed" | "fetched" | "chance";

let server: Server;
let base = "";
/** GET と HEAD のほかに届いた要求と、/read への要求 */
const writes: string[] = [];
const pages = new Map<string, { html: string; loads: number }>();
/** ページを登録し、その URL を返す。ページの中の __LOAD__ は、そのページを何回めに開いたかの数になる。 */
const serve = (name: string, body: string, title = "Cause table"): string => {
  pages.set(`/${name}`, {
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body style="font: 16px/1.5 sans-serif; color: #111; background: #fff"><script>const LOAD = __LOAD__;</script>${body}</body></html>`,
    loads: 0,
  });
  return `${base}/${name}`;
};
before(async () => {
  configure({ ...getSettings(), experimental: ["form-errors", "extra-reviews"] });
  server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? "/", "http://x");
    const page = pages.get(pathname);
    if ((request.method !== "GET" && request.method !== "HEAD") || pathname === "/read") writes.push(`${request.method} ${pathname}`);
    if (page) page.loads++;
    response.writeHead(200, { "content-type": pathname === "/data" ? "text/plain" : "text/html; charset=utf-8" });
    response.end(page ? page.html.replace("__LOAD__", String(page.loads)) : "<!doctype html><title>Other</title><p>Other page</p>");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  configure({ ...getSettings(), experimental: [] });
  server.closeAllConnections();
  server.close();
});

const of = (result: CheckResult, ...ids: string[]): string[] => result.findings.filter((f) => ids.includes(f.sc.id)).map((f) => `${f.sc.id} ${f.severity} ${f.selector}`).sort();
const unique = (list: string[]): string[] => [...new Set(list)];

/** フォーカスを受けた #two に act() を起こすスクリプト。 */
const onFocus = (kind: Kind, act: string): string =>
  `<script>const two = document.getElementById("two"); const act = () => { ${act} };
  ${
    kind === "handler"
      ? `two.addEventListener("focus", act);`
      : kind === "delayed"
        ? `two.addEventListener("focus", () => setTimeout(act, 250));`
        : kind === "fetched"
          ? `two.addEventListener("focus", async () => { await fetch("/data"); act(); });`
          : `let done = LOAD > 1; setInterval(() => { if (!done && document.activeElement === two) { done = true; act(); } }, 1);`
  }</script>`;
const three = `<p><button id="one">One</button></p><p id="slot"><button id="two">Two</button></p><p><button id="three">Three</button></p>`;

const KINDS: Kind[] = ["handler", "delayed", "fetched", "chance"];

/** 3.2.1 のうち、フォーカスの移動についての指摘。 */
const jumps = async (url: string): Promise<string[]> => unique(of(await checkKeyboardFocus({ url }), "3.2.1"));

test("3.2.1: a dialog that opens and takes focus", async (t) => {
  for (const kind of KINDS) {
    await t.test(kind, async () => {
      const url = serve(`dialog-${kind}`, `${three}<dialog id="d"><button id="ok">Close</button></dialog>${onFocus(kind, `const d = document.getElementById("d"); if (!d.open) d.showModal();`)}`);
      const found = await jumps(url);
      if (kind === "chance") assert.deepEqual(found.filter((each) => each.includes("fail")), []);
      else assert.deepEqual(found, ["3.2.1 fail #two"]);
    });
  }
  await t.test("chance: a script moves focus, then opens the dialog", async () => {
    // フォーカスを受けた要素の処理ではなく、フォーカスを当てたスクリプトの次の行が、ダイアログを開く。
    const url = serve("dialog-next-line", `${three}<dialog id="d"><button id="ok">Close</button></dialog>${onFocus("chance", `document.getElementById("three").focus(); document.getElementById("d").showModal();`)}`);
    assert.deepEqual((await jumps(url)).filter((each) => each.includes("fail")), []);
  });
  await t.test("the delayed handler of the previous element", async () => {
    const url = serve("dialog-previous", `${three}<dialog id="d"><button id="ok">Close</button></dialog><script>document.getElementById("one").addEventListener("focus", () => setTimeout(() => { const d = document.getElementById("d"); if (!d.open) d.showModal(); }, 700));</script>`);
    assert.deepEqual(await jumps(url), ["3.2.1 fail #one"]);
  });
  await t.test("the delayed handler of the last element", async () => {
    const url = serve("dialog-last", `<p><button id="one">One</button></p><p><button id="two">Two</button></p><dialog id="d"><button id="ok">Close</button></dialog><script>document.getElementById("two").addEventListener("focus", () => setTimeout(() => { const d = document.getElementById("d"); if (!d.open) d.showModal(); }, 900));</script>`);
    assert.deepEqual(await jumps(url), ["3.2.1 fail #two"]);
  });
});

test("3.2.1: a control that is replaced by another one", async (t) => {
  for (const kind of KINDS) {
    await t.test(kind, async () => {
      const url = serve(`replace-${kind}`, `${three}${onFocus(kind, `if (!two.isConnected) return; const n = document.createElement("a"); n.href = "#x"; n.id = "other"; n.textContent = "Something else entirely"; two.replaceWith(n); n.focus();`)}`);
      const found = await jumps(url);
      if (kind === "chance") assert.deepEqual(found.filter((each) => each.includes("fail")), []);
      else assert.deepEqual(found, ["3.2.1 fail #two"]);
    });
  }
});

test("F55: an element that gives focus up", async (t) => {
  const drops = async (url: string): Promise<string[]> => unique(of(await checkKeyboardFocus({ url }), "2.1.1", "2.4.7", "3.2.1").filter((each) => each.includes("fail")));
  const FAILS = ["2.1.1 fail #two", "2.4.7 fail #two", "3.2.1 fail #two"];
  for (const kind of ["handler", "delayed", "fetched"] as const) {
    await t.test(kind, async () => assert.deepEqual(await drops(serve(`drop-${kind}`, `${three}${onFocus(kind, "two.blur();")}`)), FAILS));
  }
  await t.test("chance: the page becomes inert", async () => {
    const url = serve("drop-inert", `<main id="m">${three}</main>${onFocus("chance", `document.getElementById("m").inert = true;`)}`);
    assert.deepEqual(await drops(url), []);
  });
});

test("2.4.7: a missing indicator, and focus that is taken away while it is measured", async (t) => {
  const visible = async (url: string): Promise<string[]> => unique(of(await checkKeyboardFocus({ url }), "2.4.7"));
  await t.test("no indicator", async () => assert.deepEqual(await visible(serve("ring-none", `<style>#two { outline: none }</style>${three}`)), ["2.4.7 fail #two"]));
  // 検査は、フォーカスのある画面とない画面を撮り比べる。フォーカスを外されたのを合図に、フォーカスを受けられなくする。
  const steal = (act: string): string => `<script>const two = document.getElementById("two"); let seen = false, done = LOAD > 1; setInterval(() => { if (document.activeElement === two) seen = true; else if (seen && !done) { done = true; ${act} } }, 1);</script>`;
  await t.test("chance: a modal dialog opens", async () => {
    // フォーカスを受けてから、画面を撮る前に、背後が操作できなくなる。
    const url = serve("ring-modal", `<main id="m">${three}</main><script>const two = document.getElementById("two"); let count = 0, done = LOAD > 1; const inspect = two.getBoundingClientRect.bind(two); two.getBoundingClientRect = () => { if (!done && document.activeElement === two && ++count === 1) { done = true; setTimeout(() => { document.getElementById("m").inert = true; }, 0); } return inspect(); };</script>`);
    assert.deepEqual((await visible(url)).filter((each) => each.includes("fail")), []);
  });
  await t.test("chance: the page becomes inert after the first shots", async () => {
    const url = serve("ring-inert", `<main id="m">${three}</main>${steal(`document.getElementById("m").inert = true;`)}`);
    assert.deepEqual((await visible(url)).filter((each) => each.includes("fail")), []);
  });
  const ticker = (style: string): string => `<div id="tick" style="${style}; background: #00f"></div><script>let n = 0; setInterval(() => { document.getElementById("tick").style.background = "hsl(" + (++n * 47) % 360 + " 90% 50%)"; }, 25);</script>`;
  await t.test("ticker: a ring drawn beside a moving part", async () => {
    const url = serve("ring-near", `<style>#far:focus { outline: none } #far:focus ~ #mark { background: #000 }</style><button id="far" style="position: absolute; left: 0; top: 0; width: 100px; height: 30px">Far</button><div id="mark" style="position: absolute; left: 400px; top: 300px; width: 14px; height: 14px"></div>${ticker("position: absolute; left: 416px; top: 300px; width: 30px; height: 30px")}`);
    assert.deepEqual((await visible(url)).filter((each) => each.includes("fail")), []);
  });
  await t.test("ticker: no ring at all", async () => {
    const url = serve("ring-far-none", `<style>#far:focus { outline: none }</style><button id="far" style="position: absolute; left: 0; top: 0; width: 100px; height: 30px">Far</button>${ticker("position: absolute; left: 416px; top: 300px; width: 30px; height: 30px")}`);
    assert.deepEqual(await visible(url), ["2.4.7 fail #far"]);
  });
  await t.test("an endless animation is the indicator", async () => {
    const url = serve("ring-endless", `<style>@keyframes pulse { from { background: #fff } to { background: #06c } } #two { outline: none; background: #eee } #two:focus { animation: pulse 0.5s infinite alternate }</style>${three}`);
    assert.deepEqual((await visible(url)).filter((each) => each.includes("fail")), []);
  });
  await t.test("ticker: a part inside the control changes after the load", async () => {
    // 読み込みのときの見張りより遅く動き出すので、動きのないページに見える。表示のない部品を、表示があることにしない。
    const url = serve("ring-late-tick", `<style>#two { outline: none } #tick { display: inline-block; width: 20px; height: 20px }</style><p><button id="two">Two <span id="tick"></span></button></p><script>let n = 0; const two = document.getElementById("two"); two.addEventListener("focus", () => 0); setInterval(() => { if (document.activeElement === two || n > 0) document.getElementById("tick").style.background = ++n % 2 ? "#f00" : "#00f"; }, 7);</script>`);
    assert.deepEqual(await visible(url), ["2.4.7 review #two"]);
  });
});

test("2.4.11: moving back under a header that keeps changing", async () => {
  const url = serve(
    "header-ticker",
    `<style>body { margin: 0 } header { position: fixed; top: 0; left: 0; right: 0; height: 220px } #news { height: 220px } main { padding: 240px 16px 32px } li { margin: 0 0 120px }</style><header><div id="news"></div></header><main><ul>${[..."abcdefghi"].map((id) => `<li><a href="#x-${id}" id="${id}">Item ${id}</a></li>`).join("")}</ul></main><script>let n = 0; setInterval(() => { document.getElementById("news").style.background = "hsl(" + (++n * 47) % 360 + " 90% 50%)"; }, 25);</script>`,
  );
  const found = (await checkKeyboardFocus({ url })).findings.filter((f) => f.sc.id === "2.4.11" && f.details?.["direction"] === "backward");
  assert.ok(found.length > 0);
  assert.deepEqual(unique(found.map((f) => f.severity)), ["fail"]);
});

test("3.2.1: the title and the URL while focus moves", async (t) => {
  const named = async (url: string): Promise<string[]> =>
    unique((await checkKeyboardFocus({ url })).findings.filter((f) => f.sc.id === "3.2.1").map((f) => `${String(f.details?.["trigger"])} ${f.selector}`));
  for (const kind of ["handler", "delayed"] as const) {
    await t.test(`title, ${kind}`, async () => assert.deepEqual(await named(serve(`title-${kind}`, `${three}${onFocus(kind, `document.title = "Section two";`)}`)), ["focus-title #two"]));
    await t.test(`URL, ${kind}`, async () => assert.deepEqual(await named(serve(`url-${kind}`, `${three}${onFocus(kind, `history.replaceState(null, "", "?two");`)}`)), ["focus-url #two"]));
  }
  await t.test("ticker", async () => {
    const url = serve("title-ticker", `${three}<script>let n = 0; setInterval(() => { document.title = "Left: " + ++n; history.replaceState(null, "", "?n=" + n); }, 20);</script>`);
    assert.deepEqual(await named(url), []);
  });
});

test("1.4.13: content that hides by itself", async (t) => {
  const hover = async (url: string): Promise<string[]> => unique(of(await checkInteraction({ url }), "1.4.13").filter((each) => each.includes("fail")));
  const html = `<p style="margin: 40px 40px 0"><a id="two" href="#x" style="display: inline-block; padding: 8px">Offer</a></p><p id="tip" style="margin: 0 40px; width: 200px; height: 40px" hidden>Free delivery today</p>`;
  await t.test("handler", async () => {
    const url = serve("hover-handler", `${html}<script>const tip = document.getElementById("tip"), two = document.getElementById("two"); let t; const hide = (ms, soft) => { clearTimeout(t); t = setTimeout(() => { if (!soft || !tip.matches(":hover")) tip.hidden = true; }, ms); }; two.addEventListener("mouseenter", () => { tip.hidden = false; hide(1200); }); two.addEventListener("mouseleave", () => hide(80, true)); tip.addEventListener("mouseenter", () => hide(1200));</script>`);
    assert.deepEqual(await hover(url), ["1.4.13 fail #two"]);
  });
  await t.test("ticker", async () => {
    // 0.95 秒見えて 0.65 秒消えるのを、ポインタと関係なくくり返す。「外すと消え、載せ直すと現れる」の確認に長さが合う。
    // 最初に現れる時刻だけを、ポインタが載ったときに合わせる。ずれると、たいてい別の理由で除かれて、確かめたいところまで進まないため。
    const url = serve("hover-ticker", `${html}<script>const tip = document.getElementById("tip"), two = document.getElementById("two"); const go = () => { tip.hidden = false; setTimeout(() => { tip.hidden = true; setTimeout(go, 650); }, 950); }; const wait = setInterval(() => { if (two.matches(":hover")) { clearInterval(wait); setTimeout(go, 100); } }, 1);</script>`);
    assert.deepEqual(await hover(url), []);
  });
  await t.test("dodging notice", async () => {
    // ポインタが載ると逃げて、0.45 秒後にひとりでに戻る通知。部品へのホバーが見せたものではない。
    const url = serve("hover-dodge", `${html}<script>const tip = document.getElementById("tip"), two = document.getElementById("two"); tip.addEventListener("mouseenter", () => { tip.hidden = true; setTimeout(() => { tip.hidden = false; }, 450); }); const wait = setInterval(() => { if (two.matches(":hover")) { clearInterval(wait); setTimeout(() => { tip.hidden = false; }, 100); } }, 1);</script>`);
    assert.deepEqual(await hover(url), []);
  });
});

test("2.1.1: hover content that focus shows as late as hover does", async () => {
  const url = serve(
    "hover-focus-late",
    `<p style="margin: 40px"><a id="two" href="#x">Menu</a></p><div id="tip" style="margin: 0 40px" hidden><a href="#a">First</a></div><script>const tip = document.getElementById("tip"), two = document.getElementById("two"); let t; const show = () => { clearTimeout(t); t = setTimeout(() => { tip.hidden = false; }, 215); }; const hide = () => { clearTimeout(t); tip.hidden = true; }; two.addEventListener("mouseenter", show); two.addEventListener("focus", show); two.addEventListener("mouseleave", hide); two.addEventListener("blur", hide);</script>`,
  );
  assert.deepEqual(of(await checkInteraction({ url }), "2.1.1"), []);
});

test("2.5.7: a drag target beside a part that moves by itself", async (t) => {
  const drag = `const h = document.getElementById("two"); let on = null; h.addEventListener("pointerdown", (e) => { on = [e.clientX - (parseFloat(h.style.left) || 0), e.clientY - (parseFloat(h.style.top) || 0)]; h.setPointerCapture(e.pointerId); }); h.addEventListener("pointermove", (e) => { if (on) { h.style.left = e.clientX - on[0] + "px"; h.style.top = e.clientY - on[1] + "px"; } }); h.addEventListener("pointerup", () => { on = null; });`;
  const html = `<div style="position: relative; height: 300px; margin: 100px"><div id="two" style="position: absolute; width: 60px; height: 60px; background: #ccc; cursor: grab; touch-action: none">Drag</div><div id="tick" style="position: absolute; left: 300px; width: 20px; height: 20px; background: #00f"></div></div>`;
  for (const [name, script] of [["still", ""], ["ticker", `let n = 0; setInterval(() => { document.getElementById("tick").style.top = (++n % 10) * 20 + "px"; }, 15);`]] as const) {
    await t.test(name, async () => assert.deepEqual(of(await checkInteraction({ url: serve(`drag-${name}`, `${html}<script>${drag}${script}</script>`) }), "2.5.7"), ["2.5.7 review #two"]));
  }
});

test("2.1.4: a page that changes while keys are pressed", async (t) => {
  const keys = async (url: string): Promise<unknown> => {
    const result = await checkInteraction({ url });
    return { keys: result.findings.filter((f) => f.sc.id === "2.1.4").map((f) => f.details?.["keys"]) };
  };
  const log = `<p id="log">Ready</p>`;
  await t.test("handler", async () => assert.deepEqual(await keys(serve("key-handler", `${log}<script>addEventListener("keydown", (e) => { if (e.key === "j") document.getElementById("log").textContent = "Next " + performance.now(); });</script>`)), { keys: [["j"]] }));
  await t.test("delayed", async () => assert.deepEqual(await keys(serve("key-delayed", `${log}<script>addEventListener("keydown", (e) => { if (e.key === "j") setTimeout(() => { document.getElementById("log").textContent = "Next " + performance.now(); }, 120); });</script>`)), { keys: [["j"]] }));
  await t.test("handler that writes inside a component", async () => assert.deepEqual(await keys(serve("key-shadow", `<x-log><template shadowrootmode="open"><p>Ready</p></template></x-log><script>addEventListener("keydown", (e) => { if (e.key === "j") document.querySelector("x-log").shadowRoot.querySelector("p").textContent = "Next " + performance.now(); });</script>`)), { keys: [["j"]] }));
  await t.test("handler beside a clock, in the page and inside a component", async () => {
    const press = `addEventListener("keydown", (e) => { if (e.key === "j") document.getElementById("log").textContent = "Next " + performance.now(); });`;
    const clock = (where: string): string => `let n = 0; setInterval(() => { ${where}.textContent = String(++n); }, 80);`;
    assert.deepEqual(await keys(serve("key-clock", `${log}<p id="t">0</p><script>${press}${clock(`document.getElementById("t")`)}</script>`)), { keys: [["j"]] });
    const part = `<x-clock><template shadowrootmode="open"><span>0</span></template></x-clock>`;
    const inside = clock(`document.querySelector("x-clock").shadowRoot.querySelector("span")`);
    assert.deepEqual(await keys(serve("key-shadow-clock", `${log}${part}<script>${press}${inside}</script>`)), { keys: [["j"]] });
    assert.deepEqual(await keys(serve("key-only-clock", `${log}${part}<script>${inside}</script>`)), { keys: [] });
  });
  await t.test("chance", async () => {
    // キーの処理ではないところが、あるキーの直後に 1 回だけ書き換える。
    const url = serve("key-chance", `${log}<script>let hit = false, done = false; addEventListener("keydown", (e) => { if (e.key === "j") hit = true; }); setInterval(() => { if (hit && !done) { done = true; document.getElementById("log").textContent = "News"; } }, 1);</script>`);
    assert.deepEqual(await keys(url), { keys: [] });
  });
});

/** 同じ値の書き直し。part は、値を持つ部分を返す式。 */
const REWRITES: [name: string, act: (part: string) => string][] = [
  ["attribute", (part) => `${part}.className = "a";`],
  ["text", (part) => `${part}.textContent = "Open today";`],
  ["text node", (part) => `${part}.firstChild.data = "Open today";`],
];
const PLACES: [name: string, html: string, part: string][] = [
  ["page", `<p id="v" class="a">Open today</p>`, `document.getElementById("v")`],
  ["component", `<x-v><template shadowrootmode="open"><p class="a">Open today</p></template></x-v>`, `document.querySelector("x-v").shadowRoot.querySelector("p")`],
];
const BESIDE = `<p>Some words to read beside it.</p>`;

test("the same value written again is not a change", async (t) => {
  for (const [place, html, part] of PLACES) {
    // 書き直し方の違いは場所によらないので、部品の中では 1 つだけ確かめる。
    for (const [name, act] of place === "page" ? REWRITES : REWRITES.slice(0, 1)) {
      const id = `same-${place}-${name.replace(" ", "-")}`;
      await t.test(`2.1.4: ${name}, ${place}`, async () => {
        const every = `addEventListener("keydown", (e) => { ${act(part)}`;
        const quiet = await checkInteraction({ url: serve(`${id}-key`, `${html}<script>${every} });</script>`) });
        assert.deepEqual([of(quiet, "2.1.4"), quiet.checked.includes("2.1.4")], [[], true]);
        // 本物のショートカットは、同じ値を書き直す処理と並んでいても見つける。大文字も試す。
        const real = await checkInteraction({ url: serve(`${id}-real`, `${html}<script>${every} if (e.key === "j" || e.key === "G") ${part}.textContent = "Next " + performance.now(); });</script>`) });
        assert.deepEqual(real.findings.find((f) => f.sc.id === "2.1.4")?.details?.["keys"], ["j", "G"]);
      });
      await t.test(`2.1.4: ${name} by a timer, ${place}`, async () => {
        const result = await checkInteraction({ url: serve(`${id}-timer`, `${html}<script>setInterval(() => { ${act(part)} }, 80);</script>`) });
        assert.ok(result.checked.includes("2.1.4"), JSON.stringify(result.notes));
      });
    }
    await t.test(`2.2.2 and symbol keys, ${place}`, async () => {
      const review = async (name: string, script: string): Promise<string[]> => (await checkExtraReviews({ url: serve(`same-${place}-${name}`, `${html}${BESIDE}<script>${script}</script>`) })).findings.map((f) => `${f.sc.id} ${JSON.stringify(f.details?.["keys"] ?? "")}`);
      assert.deepEqual(await review("symbol", `addEventListener("keydown", () => { ${part}.className = "a"; });`), []);
      assert.deepEqual(await review("symbol-real", `addEventListener("keydown", (e) => { if (e.key === "+") ${part}.className = "b" + performance.now(); });`), [`2.1.4 ["+"]`]);
      assert.deepEqual(await review("new-element", `setInterval(() => { ${part}.innerHTML = "<span>Open today</span>"; }, 300);`), []);
      if (place !== "page") return;
      assert.deepEqual(await review("words", `setInterval(() => { ${part}.textContent = "Open today"; }, 300);`), []);
      const motion = async (name: string, script: string): Promise<string[]> => of(await checkPresentation({ url: serve(`same-${place}-${name}`, `${html}${BESIDE}<script>${script}</script>`) }), "2.2.2").map((each) => each.slice(0, 12));
      assert.deepEqual(await motion("switch", `setInterval(() => { ${part}.innerHTML = "<span>Open today</span>"; }, 700);`), []);
      assert.deepEqual(await motion("switch-real", `const T = ["Open today", "Free parking"]; let n = 0; setInterval(() => { ${part}.innerHTML = "<span>" + T[++n % 2] + "</span>"; }, 700);`), ["2.2.2 review"]);
      // 画像が替われば、文字が同じでも変化に数える。
      const image = (attributes: string): string => `<b>Offer</b> <img width="40" height="40" ${attributes}>`;
      const images = (attributes: string): string => `let n = 0; setInterval(() => { ${part}.innerHTML = \`${image(attributes)}\`; n++; }, 300);`;
      assert.deepEqual(await review("image", images(`alt="Sale" src="/a.png"`)), []);
      assert.deepEqual(await review("image-query", images('alt="" src="/image?url=${n % 2}"')), [`2.2.2 ""`]);
      // 初期設定の検査は、文字だけを比べる。同じ画像を別の URL で入れ直すページがあり、見た目の変化は、撮り比べで見つけるため。
      assert.deepEqual(await motion("image-hash", images('alt="Sale" src="/a.png#${n}"').replace("300", "700")), []);
      assert.deepEqual(await review("words-real", `let n = 0; setInterval(() => { ${part}.innerHTML = "<span>Open " + ++n + "</span>"; }, 300);`), [`2.2.2 ""`]);
    });
  }
});

test("the record of changes: only what the caller asked for, without the same values", async () => {
  const url = serve("same-records", `<div id="v" class="a">Open today</div>`);
  const seen = await withPage({ url, viewport: { width: 800, height: 600 }, check: "test" }, async (page) => {
    await trackCauses(page);
    return page.evaluate(async () => {
      const v = document.getElementById("v")!;
      let records = 0;
      const step = async (act: () => void): Promise<number> => {
        records = 0;
        act();
        await new Promise((resolve) => setTimeout(resolve, 0));
        return records;
      };
      const watch = window.__kikoriCauses!.watchChanges;
      const all = watch(document, { childList: true, attributes: true, characterData: true }, (each) => (records += each.length));
      const kept = [
        await step(() => v.setAttribute("class", "a")),
        await step(() => v.setAttribute("class", "b")),
        await step(() => (v.textContent = "Open today")),
        await step(() => (v.innerHTML = "<b>Open today</b>")),
        await step(() => (v.innerHTML = "<b>Open today</b>")),
        await step(() => (v.innerHTML = "")),
      ];
      all.stop();
      // 文字の変化を頼んでいなければ、届けない。
      v.textContent = "Open today";
      const some = watch(document, { childList: true, attributes: true }, (each) => (records += each.length));
      const unasked = await step(() => ((v.firstChild as Text).data = "Closed"));
      some.stop();
      // 見る属性の名前だけを頼んでも、同じ値の書き直しは除き、書き直した回数は別に覚える。
      const named = watch(document, { attributeFilter: ["class"] }, (each) => (records += each.length));
      const filtered = [await step(() => v.setAttribute("class", "b")), await step(() => v.setAttribute("class", "c"))];
      named.stop();
      return { kept, unasked, filtered, rewritten: [named.rewritten.caused.size, named.rewritten.uncaused.get(v)] };
    });
  });
  assert.deepEqual(seen, { kept: [0, 1, 0, 1, 1, 1], unasked: 0, filtered: [0, 1], rewritten: [0, 1] });
});

test("3.3.1: errors shown while typing, and texts that say nothing about an error", async (t) => {
  const form = (note: string, tied = true): string => `<style>.err { border: 2px solid #c00 }</style><form id="f" novalidate><label for="e">Email</label><input id="e" type="email" required${tied ? ' aria-describedby="n"' : ""}><p id="n">${note}</p><button>Send</button></form>`;
  const script = (typing: string, sending: string): string => `<script>const e = document.getElementById("e"), n = document.getElementById("n"), TEXT = "Please enter a valid email address"; e.addEventListener("input", () => { ${typing} }); document.getElementById("f").addEventListener("submit", (event) => { event.preventDefault(); e.setAttribute("aria-invalid", "true"); e.className = "err"; ${sending} });</script>`;
  const messages = async (name: string, html: string): Promise<string[]> => (await checkFormErrors({ url: serve(name, html) })).findings.filter((f) => f.sc.id === "3.3.1").map((f) => `${(f.details as { attempt: string }).attempt} ${f.message}`);
  const shows = `n.textContent = TEXT;`;
  await t.test("shown while typing and written again on submit", async () => assert.deepEqual(await messages("form-again", form("") + script(shows, shows)), []));
  await t.test("shown while typing and left as it is on submit", async () => assert.deepEqual(await messages("form-kept", form("") + script(shows, `if (n.textContent !== TEXT) ${shows}`)), []));
  // 形式の合わない値を入れた試行で、欄に結び付いたエラーの文章として読んだもの。指摘は、空の試行と合わせて 1 件にまとめるので、記録を見る。
  const linked = async (name: string, html: string): Promise<string[]> => (await probeForms({ url: serve(name, html) })).forms[0]!.attempts.find((each) => each.attempt === "invalid")!.fields.map((each) => each.linkedMessage);
  // 指摘と、そのときの試行。欄に結び付けずに欄の名前で示すエラーと、伝わらないエラー (4.1.3) も見る。
  const all = async (name: string, html: string): Promise<string[]> => (await checkFormErrors({ url: serve(name, html) })).findings.map((f) => `${f.sc.id} ${(f.details as { attempt: string }).attempt}`);
  const wrong = (typing: string, sending: string): string => `<script>const e = document.getElementById("e"), n = document.getElementById("n"), TEXT = "Please enter a valid email address", bad = () => e.value !== "" && !e.validity.valid; e.addEventListener("input", () => { ${typing} }); document.getElementById("f").addEventListener("submit", (event) => { event.preventDefault(); if (bad()) { e.setAttribute("aria-invalid", "true"); e.className = "err"; ${sending} } });</script>`;
  const optional = (note: string, tied = true): string => form(note, tied).replace(" required", "");
  const alert = (html: string): string => html.replace('<p id="n">', '<p id="n" role="alert">');
  const typed = `if (bad()) ${shows}`;
  await t.test("an error tied by its words only, shown while typing and written again on submit", async () => {
    assert.deepEqual(await all("form-alert", alert(optional("", false)) + wrong(typed, shows)), []);
    assert.deepEqual(await all("form-colour", alert(optional("", false)) + wrong("", "")), ["3.3.1 invalid"]);
  });
  await t.test("an error that is not announced is still reported when it was shown while typing", async () => {
    assert.deepEqual(await all("form-silent", optional("") + wrong(typed, shows)), ["4.1.3 invalid"]);
    // 送信のときに書き直さない作りでも、伝わらないことは同じ。
    assert.deepEqual(await all("form-silent-kept", optional("") + wrong(typed, "")), ["4.1.3 invalid"]);
    assert.deepEqual(await all("form-announced-kept", alert(optional("")) + wrong(typed, "")), []);
    assert.deepEqual(await all("form-announced", alert(optional("")) + wrong(typed, shows)), []);
  });
  await t.test("an error written again on submit through a message channel", async () => {
    // React のように、イベントとのつながりが分からない形で書き直す。
    const channel = (page: string): string => page.replace("<script>", `<script>const channel = new MessageChannel(); channel.port1.onmessage = () => { ${shows} }; `);
    assert.deepEqual(await all("form-channel", channel(alert(optional("", false)) + wrong(typed, "channel.port2.postMessage(1);"))), []);
    assert.deepEqual(await all("form-channel-silent", channel(optional("") + wrong(typed, "channel.port2.postMessage(1);"))), ["4.1.3 invalid"]);
  });
  await t.test("a hint shown on focus is not an error", async () => {
    const hint = optional("Example: name@example.com").replace('<p id="n">', '<p id="n" hidden>');
    assert.deepEqual(await all("form-hint", hint + wrong("", "") + `<script>e.addEventListener("focus", () => { n.hidden = false; });</script>`), ["3.3.1 invalid"]);
  });
  await t.test("a note that repeats the value is not an error", async () => assert.deepEqual(await all("form-echo", optional("Send to: (none)") + wrong(`n.textContent = "Send to: " + e.value;`, "")), ["3.3.1 invalid"]));
  await t.test("a count of characters is not an error", async () => {
    const page = (typing: string): string => form("0 / 50") + script(typing, "");
    assert.deepEqual(await linked("form-count", page(`n.textContent = e.value.length + " / 50";`)), [""]);
    assert.deepEqual(await linked("form-count-error", page(shows)), ["Please enter a valid email address"]);
  });
  await t.test("a note on a field without an error is not an error", async () => {
    const extra = `<label>Name <input id="w" aria-describedby="g"></label><p id="g"></p>`;
    const page = `${form("").replace("<button>", `${extra}<button>`)}${script(shows, "")}<script>document.getElementById("w").addEventListener("input", () => { document.getElementById("g").textContent = "Looks good"; });</script>`;
    assert.deepEqual(await linked("form-good", page), ["Please enter a valid email address", ""]);
  });
  await t.test("a note written again on submit is not an error", async () => {
    const found = await messages("form-note", form("We reply in two days", false) + script("", `n.textContent = "We reply in two days";`));
    assert.equal(found.length, 1);
    assert.match(found[0]!, /文章がどこにも現れませんでした/);
  });
});

test("3.2.2: what a field is blamed for", async (t) => {
  const fields = `<h1 id="h">Prices</h1><p><label>One <select id="one"><option>A<option>B</select></label></p><p><label>Two <select id="two"><option>A<option>B</select></label></p>`;
  const input = async (url: string): Promise<string[]> => of(await checkInteraction({ url }), "3.2.2", "3.2.1");
  await t.test("handler", async () => assert.deepEqual(await input(serve("scene-handler", `${fields}<script>let n = 0; document.getElementById("two").addEventListener("change", () => { document.getElementById("h").textContent = "Prices of " + ++n; });</script>`)), ["3.2.2 review #two"]));
  await t.test("delayed", async () => assert.deepEqual(await input(serve("scene-delayed", `${fields}<script>let n = 0; document.getElementById("one").addEventListener("change", () => setTimeout(() => { document.getElementById("h").textContent = "Prices of " + ++n; }, 600));</script>`)), ["3.2.2 review #one"]));
  await t.test("ticker", async () => assert.deepEqual(await input(serve("scene-ticker", `${fields}<script>let n = 0; setInterval(() => { document.getElementById("h").textContent = "Offer " + ++n; document.title = "(" + n + ") Shop"; history.replaceState(null, "", "?n=" + n); }, 90);</script>`)), []));
  await t.test("handler that writes a heading inside a component", async () =>
    assert.deepEqual(await input(serve("scene-shadow", `<x-h><template shadowrootmode="open"><h1>Prices</h1></template></x-h>${fields.replace('<h1 id="h">Prices</h1>', "")}<script>let n = 0; document.getElementById("two").addEventListener("change", () => { document.querySelector("x-h").shadowRoot.querySelector("h1").textContent = "Prices of " + ++n; });</script>`)), ["3.2.2 review #two"]));
  await t.test("ticker in a heading inside a component", async () =>
    assert.deepEqual(await input(serve("scene-shadow-ticker", `<x-h><template shadowrootmode="open"><h1>Prices</h1></template></x-h>${fields.replace('<h1 id="h">Prices</h1>', "")}<script>let n = 0; setInterval(() => { document.querySelector("x-h").shadowRoot.querySelector("h1").textContent = "Offer " + ++n; }, 90);</script>`)), []));
  const plain = fields.replace('<h1 id="h">Prices</h1>', "");
  const part = `<x-h><template shadowrootmode="open"><h1>Prices</h1></template></x-h>`;
  await t.test("handler that writes the first of two headings, before a component with another", async () =>
    assert.deepEqual(await input(serve("scene-first-handler", `${fields}${part}<script>let n = 0; document.getElementById("two").addEventListener("change", () => { document.getElementById("h").textContent = "Prices of " + ++n; });</script>`)), ["3.2.2 review #two"]));
  await t.test("ticker in the first of two headings, before a component with another", async () =>
    assert.deepEqual(await input(serve("scene-first-page-ticker", `${fields}${part}<script>let n = 0; setInterval(() => { document.getElementById("h").textContent = "Offer " + ++n; }, 90);</script>`)), []));
  await t.test("ticker in the first of two headings, inside a component", async () =>
    assert.deepEqual(await input(serve("scene-first-ticker", `${part}${fields}<script>let n = 0; setInterval(() => { document.querySelector("x-h").shadowRoot.querySelector("h1").textContent = "Offer " + ++n; }, 90);</script>`)), []));
  await t.test("ticker in a heading inside a component that is added late", async () =>
    assert.deepEqual(await input(serve("scene-late-ticker", `${plain}<script>setTimeout(() => { const x = document.createElement("x-h"), s = x.attachShadow({ mode: "open" }); s.innerHTML = "<h1>Prices</h1>"; document.body.prepend(x); let n = 0; setInterval(() => { s.querySelector("h1").textContent = "Offer " + ++n; }, 90); }, 50);</script>`)), []));
  await t.test("a heading inside a component that a timer takes away and puts back", async () =>
    assert.deepEqual(await input(serve("scene-away", `<div id="slot">${part}</div>${plain}<script>const slot = document.getElementById("slot"), x = slot.firstElementChild; setInterval(() => { if (x.isConnected) x.remove(); else slot.append(x); }, 150);</script>`)), []));
  await t.test("a window opened late by the handler", async () =>
    assert.deepEqual(await input(serve("window-delayed", `${fields}<script>document.getElementById("one").addEventListener("change", () => setTimeout(() => window.open("/other"), 300));</script>`)), ["3.2.2 review #one"]));
});

test("the record of changes: a component that is taken away and put back", async () => {
  const url = serve("changes", `<div id="slot"><x-a><template shadowrootmode="open"><p>0</p></template></x-a></div>`);
  const seen = await withPage({ url, viewport: { width: 800, height: 600 }, check: "test" }, async (page) => {
    await trackCauses(page);
    return {
      steps: await page.evaluate(async () => {
        const starts: Node[] = [];
        let records = 0;
        const log = window.__kikoriCauses!.watchChanges(document, { childList: true, characterData: true }, (all) => (records += all.length), (root) => starts.push(root));
        const part = document.querySelector("x-a")!;
        const step = async (act: () => void): Promise<number[]> => {
          records = 0;
          act();
          await new Promise((resolve) => setTimeout(resolve, 0));
          return [log.roots.size, starts.length, records];
        };
        const write = (): void => void (part.shadowRoot!.querySelector("p")!.firstChild!.nodeValue = String(Math.random()));
        return [await step(write), await step(() => part.remove()), await step(() => document.getElementById("slot")!.append(part)), await step(write)];
      }),
    };
  });
  // 見ている木の数、見始めた回数、届いた記録の数。
  assert.deepEqual(seen.steps, [[2, 2, 1], [1, 2, 1], [2, 2, 1], [2, 2, 1]]);
});

test("the record of effects: a change elsewhere is not a change of the heading", async () => {
  const url = serve("effects", `<h1>Prices</h1><p id="p">0</p>`);
  const { kinds } = await withPage({ url, viewport: { width: 800, height: 600 }, check: "test" }, async (page) => {
    await trackCauses(page);
    await trackEffects(page);
    const change = async (selector: string): Promise<string[]> => {
      await page.evaluate((s) => void (document.querySelector(s)!.textContent = "Changed"), selector);
      return (await takeEffects(page, "heading")).map((each) => each.kind);
    };
    return { kinds: [await change("#p"), await change("h1")] };
  });
  assert.deepEqual(kinds, [[], ["heading"]]);
});

test("states: leaving out content that came by itself", () => {
  const finding = (region: number | null): StateReport["findings"][number] => setRegion({ sc: { id: "4.1.2" }, severity: "review", selector: `#f${region}`, message: "" } as unknown as StateReport["findings"][number], region);
  const revealed = [0, 1].map((i) => ({ selector: `#r${i}`, role: "div", text: "" }));
  const state = (over: Partial<StateReport>): StateReport => ({ selector: "#two", name: "", kind: "expanded", outcome: "opened", stateChanged: false, revealed, requests: [], findings: [finding(0), finding(1)], ...over }) as StateReport;
  const doubts = { dialog: 1, movedElsewhere: false };
  const dialog = { selector: "#d" } as StateReport["dialog"];
  const short = (each: StateReport): unknown => [each.outcome, each.revealed.map((r) => r.selector), each.findings.map((f) => f.selector), each.dialog?.selector, each.revealedTotal];
  assert.deepEqual(short(withoutRegions(state({ dialog }), new Set([1]), doubts)), ["opened", ["#r0"], ["#f0"], undefined, undefined]);
  assert.deepEqual(short(withoutRegions(state({ dialog }), new Set([0]), doubts)), ["opened", ["#r1"], ["#f1"], "#d", undefined]);
  // どの内容のものか分からない指摘があれば、何も除かない。
  const unknown = state({ findings: [finding(0), finding(null)] });
  assert.equal(regionOf(unknown.findings[1]!), null);
  assert.equal(withoutRegions(unknown, new Set([1]), doubts), unknown);
  // すべて除くとき。状態が変わっていれば何も除かない。変わっていなければ開いていない。原因の分からない移動があれば移動とみなす。
  const all = new Set([0, 1]);
  assert.deepEqual(short(withoutRegions(state({}), all, doubts)), ["no-change", [], [], undefined, undefined]);
  assert.deepEqual(short(withoutRegions(state({}), all, { ...doubts, movedElsewhere: true })), ["navigated", [], [], undefined, undefined]);
  assert.deepEqual(short(withoutRegions(state({ stateChanged: true }), all, doubts)), ["opened", ["#r0", "#r1"], ["#f0", "#f1"], undefined, undefined]);
  // 上限より多く現れていれば、調べなかった内容が残る。
  assert.deepEqual(short(withoutRegions(state({ revealedTotal: 4 }), all, doubts)), ["opened", [], [], undefined, 2]);
});

test("3.3.1: text that changes after sending", async (t) => {
  const html = `<p id="clock">00</p><form novalidate><label for="n">Name</label> <input id="n" name="n"><button id="go">Send</button></form><p id="far"></p>`;
  const appeared = async (url: string): Promise<unknown> => {
    const report = await probeForms({ url });
    const attempt = report.forms[0]?.attempts[0];
    return { outcome: attempt?.outcome, texts: attempt?.appeared.map((each) => each.text) };
  };
  const submit = (act: string): string => `document.querySelector("form").addEventListener("submit", (e) => { e.preventDefault(); document.getElementById("n").setAttribute("aria-invalid", "true"); ${act} });`;
  const error = `document.getElementById("far").textContent = "Enter your name";`;
  await t.test("handler", async () => assert.deepEqual(await appeared(serve("form-handler", `${html}<script>${submit(error)}</script>`)), { outcome: "handled-by-script", texts: ["Enter your name"] }));
  await t.test("delayed", async () => assert.deepEqual(await appeared(serve("form-delayed", `${html}<script>${submit(`setTimeout(() => { ${error} }, 200);`)}</script>`)), { outcome: "handled-by-script", texts: ["Enter your name"] }));
  await t.test("ticker", async () => {
    const url = serve("form-ticker", `${html}<script>${submit("")} let n = 0; setInterval(() => { document.getElementById("clock").textContent = String(++n); }, 200);</script>`);
    assert.deepEqual(await appeared(url), { outcome: "handled-by-script", texts: [] });
    const result = await checkFormErrors({ url });
    assert.equal(result.checked?.includes("4.1.3"), false);
  });
  await t.test("a new element far from the form", async () =>
    assert.deepEqual(await appeared(serve("form-append", `${html}<script>${submit(`const p = document.createElement("p"); p.textContent = "Enter your name"; document.body.append(p);`)}</script>`)), { outcome: "handled-by-script", texts: ["Enter your name"] }));
  await t.test("an error in a component that is added late", async () =>
    assert.deepEqual(await appeared(serve("form-late-part", `${html}<script>${submit(`const x = document.createElement("x-e"); x.attachShadow({ mode: "open" }).innerHTML = "<p id=e></p>"; document.body.append(x); setTimeout(() => { x.shadowRoot.getElementById("e").textContent = "Enter your name"; }, 100);`)}</script>`)), { outcome: "handled-by-script", texts: ["Enter your name"] }));
  await t.test("a clock inside the form", async () =>
    assert.deepEqual(await appeared(serve("form-clock", `${html.replace("</form>", '<p id="in">0</p></form>')}<script>${submit("")} let n = 0; setInterval(() => { document.getElementById("in").textContent = "Clock " + ++n; }, 60);</script>`)), { outcome: "handled-by-script", texts: [] }));
  await t.test("chance", async () => {
    const url = serve("form-chance", `${html}<script>${submit("window.sent = true;")} setInterval(() => { if (window.sent) { window.sent = false; document.getElementById("clock").textContent = "New offer"; } }, 1);</script>`);
    assert.deepEqual(await appeared(url), { outcome: "handled-by-script", texts: [] });
  });
  await t.test("the page moves by itself", async () => {
    const url = serve("form-moves", `${html}<script>document.getElementById("go").addEventListener("click", (e) => { e.preventDefault(); window.sent = true; document.getElementById("n").setAttribute("aria-invalid", "true"); ${error} }); setInterval(() => { if (window.sent) { window.sent = false; location.href = "/other"; } }, 1);</script>`);
    assert.deepEqual(await appeared(url), { outcome: "handled-by-script", texts: ["Enter your name"] });
  });
});

test("states: what pressing a control opened", async (t) => {
  const html = `<p><button id="two" aria-expanded="false">Details</button></p><div id="panel" hidden style="height: 40px">Panel text</div><div id="ad" hidden style="height: 40px">Timed offer</div>`;
  const opened = async (url: string): Promise<unknown> => {
    const [state] = (await probeStates({ url, level: "AA", wcag: "2.2" })).states;
    return { outcome: state?.outcome, revealed: state?.revealed.map((each) => each.selector) };
  };
  const open = `two.setAttribute("aria-expanded", "true"); document.getElementById("panel").hidden = false;`;
  const click = (act: string): string => `<script>const two = document.getElementById("two"); two.addEventListener("click", async () => { ${act} });`;
  const right = { outcome: "opened", revealed: ["#panel"] };
  const chance = (act: string): string => `let hit = false; two.addEventListener("click", () => { hit = true; }); const timer = setInterval(() => { if (hit) { clearInterval(timer); ${act} } }, 1);`;
  await t.test("handler", async () => assert.deepEqual(await opened(serve("open-handler", `${html}${click(open)}</script>`)), right));
  await t.test("delayed", async () => assert.deepEqual(await opened(serve("open-delayed", `${html}${click(`setTimeout(() => { ${open} }, 600);`)}</script>`)), right));
  await t.test("fetched", async () => assert.deepEqual(await opened(serve("open-fetched", `${html}${click(`await fetch("/data"); await new Promise((r) => setTimeout(r, 400)); ${open}`)}</script>`)), right));
  await t.test("ticker", async () => assert.deepEqual(await opened(serve("open-ticker", `${html}${click(open)} setInterval(() => { const ad = document.getElementById("ad"); ad.hidden = !ad.hidden; }, 130);</script>`)), right));
  await t.test("slow ticker", async () => assert.deepEqual(await opened(serve("open-slow-ticker", `${html}${click(open)} setInterval(() => { const ad = document.getElementById("ad"); ad.hidden = !ad.hidden; }, 600);</script>`)), right));
  // 次の行の広告は、押したこととは別に、消えては現れる。
  const bad = (id: string): string => `<div id="${id}" tabindex="0" onclick="window.x = 1">Undo</div>`;
  // ページは、計画、押す、押さずに見張る、の順に開かれる。押す回 (2 回め) では、必ず押した直後に現れるようにする。押さない回では、始めから出入りする。
  const turns = (set: string): string => `<script>{ const set = (on) => { ${set} }; let at = LOAD % 2 ? 0 : Infinity; document.getElementById("two").addEventListener("click", () => { if (at) at = performance.now(); }); setInterval(() => { if (at === Infinity) return; set((performance.now() - at) % 900 < 600); }, 5); }</script>`;
  const offer = `<script>document.getElementById("ad").innerHTML = '${bad("bad-ad")}';</script>${turns(`document.getElementById("ad").hidden = !on;`)}`;
  const full = async (url: string): Promise<unknown> => {
    const [state] = (await probeStates({ url, level: "AA", wcag: "2.2" })).states;
    return { outcome: state?.outcome, revealed: state?.revealed.map((each) => each.selector), findings: state?.findings.map((f) => `${f.sc.id} ${f.severity} ${f.selector}`) };
  };
  const clean = { outcome: "opened", revealed: ["#panel"], findings: [] };
  const noAd = html.replace('<div id="ad" hidden style="height: 40px">Timed offer</div>', "");
  const viaChannel = (act: string): string => `const c = new MessageChannel(); c.port1.onmessage = () => { ${act} }; c.port2.postMessage(1);`;
  await t.test("an offer that comes and goes", async () => assert.deepEqual(await full(serve("open-offer", `${html}${click(open)}</script>${offer}`)), clean));
  await t.test("the offer, and a press that also changes the body", async () => assert.deepEqual(await full(serve("open-offer-body", `${html}${click(`document.body.classList.add("menu-open"); ${open}`)}</script>${offer}`)), clean));
  await t.test("the offer, and a press that hides the page behind its dialog", async () =>
    assert.deepEqual(await full(serve("open-offer-behind", `<div id="app"><p><button id="two" aria-expanded="false">Details</button></p><div id="ad" hidden style="height: 40px">Timed offer</div></div><div id="panel" role="dialog" aria-label="Details" hidden style="height: 40px">Panel text</div>${click(`${open} for (const name of ["aria-hidden", "data-aria-hidden", "inert"]) document.getElementById("app").setAttribute(name, "true");`)}</script>${offer}`)), clean));
  await t.test("the offer, and a press that adds its panel to the body", async () =>
    assert.deepEqual(await full(serve("open-offer-portal", `<p><button id="two" aria-expanded="false">Details</button></p><div id="ad" hidden style="height: 40px"></div>${click(`const p = document.createElement("div"); p.id = "panel"; p.style.height = "40px"; p.textContent = "Panel text"; document.body.append(p);`)}</script>${offer}`)), clean));
  await t.test("the offer, and a failing panel shown through a message channel", async () => assert.deepEqual(await full(serve("open-offer-late", `${html.replace("Panel text", bad("bad"))}${click(viaChannel(open))}</script>${offer}`)), { ...clean, findings: ["4.1.2 fail #bad"] }));
  await t.test("an offer that is made anew each time, with another number", async () =>
    assert.deepEqual(await full(serve("open-offer-anew", `${noAd}${click(open)}</script>${turns(`const ad = document.getElementById("ad"); if (on && !ad) document.body.insertAdjacentHTML("beforeend", '<div id="ad" style="height: 40px">${bad("bad-ad")} ' + (window.n = (window.n ?? 0) + 1) + ' left</div>'); if (!on) ad?.remove();`)}`)), clean));
  await t.test("two offers that take turns", async () =>
    assert.deepEqual(await full(serve("open-offers", `${html}<div id="ad2" hidden style="height: 40px">Second offer</div>${click(open)}</script>${turns(`document.getElementById("ad").hidden = !on; document.getElementById("ad2").hidden = on;`)}`)), clean));
  await t.test("an offer inside a component, with failures that axe finds", async () =>
    assert.deepEqual(await full(serve("open-offer-shadow", `${html}<x-ad><template shadowrootmode="open"><div id="in" hidden style="height: 40px">Offer ${bad("bad-in")}<button style="width: 40px; height: 40px"></button></div></template></x-ad>${click(open)}</script>${turns(`document.querySelector("x-ad").shadowRoot.getElementById("in").hidden = !on;`)}`)), clean));
  await t.test("an offer that is a dialog", async () => {
    const url = serve("open-offer-dialog", `${noAd}<div id="ad" role="dialog" aria-label="Offer" hidden style="height: 40px">Offer</div>${click(open)}</script>${turns(`document.getElementById("ad").hidden = !on;`)}`);
    const [state] = (await probeStates({ url, level: "AA", wcag: "2.2" })).states;
    assert.deepEqual([state?.revealed.map((each) => each.selector), state?.dialog], [["#panel"], undefined]);
  });
  // 押して現れ、すぐに自分から閉じる通知。押したこととのつながりが見えなくても、中の不適合を見落とさない。
  const toast = `<p><button id="two" aria-expanded="false">Details</button></p><p id="clock">0</p><div id="panel" hidden style="height: 40px">${bad("bad")}</div><script>let n = 0; setInterval(() => { document.getElementById("clock").textContent = String(++n); document.body.dataset.n = String(n); }, 100); const show = () => { const p = document.getElementById("panel"); p.hidden = false; setTimeout(() => { p.hidden = true; }, 2500); };</script>`;
  const caught = { outcome: "opened", revealed: ["#panel"], findings: ["4.1.2 fail #bad"] };
  for (const [name, act] of [
    ["directly", "show();"],
    ["through a message channel", "const c = new MessageChannel(); c.port1.onmessage = show; c.port2.postMessage(1);"],
    ["through postMessage", `addEventListener("message", show, { once: true }); postMessage(1, "*");`],
    ["through a broadcast channel", `const a = window.a = new BroadcastChannel("k"), b = window.b = new BroadcastChannel("k"); b.onmessage = show; a.postMessage(1);`],
    ["through a worker", `const w = window.w = new Worker(URL.createObjectURL(new Blob(["postMessage(1)"]))); w.onmessage = show;`],
    ["when an animation ends", `two.animate([{ opacity: 0.9 }, { opacity: 1 }], 50).onfinish = show;`],
    ["when an observer notices", `new IntersectionObserver((seen, o) => { o.disconnect(); show(); }).observe(two);`],
  ] as const) await t.test(`a notice shown ${name} that closes by itself`, async () => assert.deepEqual(await full(serve(`open-toast-${name.replaceAll(" ", "-")}`, `${toast}${click(act)}</script>`)), caught));
  await t.test("a panel that a sibling's attribute shows, inside a part that a timer changes", async () =>
    assert.deepEqual(await full(serve("open-sibling", `<style>#panel { display: none; height: 40px } #two[aria-expanded="true"] + #panel { display: block }</style><section id="wrap"><button id="two" aria-expanded="false">Details</button><div id="panel">${bad("bad")}</div></section>${click(`two.setAttribute("aria-expanded", "true"); setTimeout(() => two.setAttribute("aria-expanded", "false"), 2500);`)} let n = 0; setInterval(() => { document.getElementById("wrap").dataset.t = String(++n); }, 100);</script>`)), caught));
  await t.test("a popover that closes by itself, inside a part that a timer changes", async () =>
    assert.deepEqual(await full(serve("open-popover", `<section id="wrap"><button id="two" popovertarget="panel">Details</button><div id="panel" popover style="height: 40px">${bad("bad")}</div></section><script>const pop = document.getElementById("panel"); pop.addEventListener("toggle", (e) => { if (e.newState === "open") setTimeout(() => pop.hidePopover(), 2500); }); let n = 0; setInterval(() => { document.getElementById("wrap").dataset.t = String(++n); }, 100);</script>`)), caught));
  for (const [name, box] of [["its place", "Fixed text"], ["the same empty box", ""]] as const) await t.test(`a notice that is removed, and another part that comes to ${name}`, async () =>
    assert.deepEqual(await full(serve(`open-moved-${box.length}`, `<p><button id="two" aria-expanded="false">Details</button></p><p id="clock">0</p><main><p>${box}</p></main>${click(`const c = new MessageChannel(); c.port1.onmessage = () => { const n = document.createElement("div"); n.style.height = "40px"; n.innerHTML = '${bad("bad")}'; document.querySelector("main p").after(n); setTimeout(() => n.remove(), 2500); setTimeout(() => { document.querySelector("main p").insertAdjacentHTML("afterend", '<div style="height: 40px">Other news</div>'); }, 2700); }; c.port2.postMessage(1);`)} let n = 0; setInterval(() => { document.getElementById("clock").textContent = String(++n); }, 100);</script>`)), { ...caught, revealed: [box ? "body > main > div" : "body > main"] }));
  // 押して始まる出入り。押さなければ起きないので、つながりが見えなくても、開いた内容に数える。
  const clock = `<p id="clock">0</p><script>let n = 0; setInterval(() => { document.getElementById("clock").textContent = String(++n); document.body.dataset.n = String(n); }, 100);</script>`;
  const card = (text: string): string => `<div style="width: 90px; height: 50px">${text}${bad("bad")}</div>`;
  for (const [name, body, act] of [
    ["a panel that blinks", `<div id="panel" hidden style="height: 40px">${bad("bad")}</div>`, `const p = document.getElementById("panel"), start = performance.now(); p.hidden = false; setInterval(() => { p.hidden = (performance.now() - start) % 2700 > 2500; }, 20);`],
    ["a panel that a parent's class shows and that blinks", `<style>#panel { display: none; height: 40px } .open #panel { display: block }</style><div id="wrap">News<div id="panel">${bad("bad")}</div></div>`, `document.getElementById("wrap").classList.add("open"); const start = performance.now(); setInterval(() => { document.getElementById("panel").style.visibility = (performance.now() - start) % 2700 < 2500 ? "visible" : "hidden"; }, 20);`],
    ["the same notice twice with another number", `<div id="panel"></div>`, viaChannel(`const p = document.getElementById("panel"); p.innerHTML = '${card("Step 1 saved")}'; setTimeout(() => { p.innerHTML = ""; }, 2500); setTimeout(() => { p.innerHTML = '${card("Step 2 saved")}'; }, 2700);`)],
    ["two slides that take turns", `<div id="panel"></div>`, viaChannel(`let i = 0; const p = document.getElementById("panel"), show = () => { p.innerHTML = '${card("Slide #")}'.replace("#", String(++i % 2)); }; show(); setInterval(() => { p.innerHTML = ""; setTimeout(show, 100); }, 2500);`)],
  ] as const) await t.test(`the press starts ${name}`, async () => assert.deepEqual(await full(serve(`open-starts-${name.replaceAll(/\W/g, "-")}`, `<p><button id="two" aria-expanded="false">Details</button></p>${body}${clock}${click(act)}</script>`)), caught));
  // 押さない回では、同じ場所に別のものが出入りしている。押して現れたものまで、除かない。
  const image = `<img width="40" height="40" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==">`;
  for (const [name, idle, act, finding] of [
    ["the same part, which the handler itself shows", bad("bad"), open, "4.1.2 fail #bad"],
    ["the same place with other words", "Offer", viaChannel(`document.getElementById("panel").innerHTML = '${bad("bad")}'; ${open}`), "4.1.2 fail #bad"],
    ["the same place without words", "", viaChannel(`document.getElementById("panel").innerHTML = '${image}'; ${open}`), "1.1.1 fail img"],
  ] as const) await t.test(`a page that shows and hides by itself ${name}`, async () =>
    assert.deepEqual(await full(serve(`open-shared-${name.length}`, `<p><button id="two" aria-expanded="false">Details</button></p><div id="panel" hidden style="height: 40px">${idle}</div>${clock}${click(act)}</script><script>if (LOAD % 2) setInterval(() => { const p = document.getElementById("panel"); p.hidden = !p.hidden; }, 300);</script>`)), { ...caught, findings: [finding] }));
  await t.test("a page that shows and hides by itself a panel that the press shows with aria-hidden", async () =>
    assert.deepEqual(await full(serve("open-aria-hidden", `<style>#wrap[aria-hidden="true"] #panel { display: none }</style><p><button id="two" aria-expanded="false">Details</button></p><div id="wrap" aria-hidden="true">News<div id="panel" style="height: 40px">${bad("bad")}</div></div><p id="clock">0</p><script>setInterval(() => { document.getElementById("clock").textContent = String(performance.now()); }, 100); if (LOAD % 2) setInterval(() => { const w = document.getElementById("wrap"); w.setAttribute("aria-hidden", w.getAttribute("aria-hidden") === "true" ? "false" : "true"); }, 300);</script>${click(`document.getElementById("wrap").setAttribute("aria-hidden", "false");`)}</script>`)), caught));
  await t.test("a page that adds and removes by itself a panel that the press adds to the body", async () =>
    assert.deepEqual(await full(serve("open-added", `<p><button id="two" aria-expanded="false">Details</button></p>${clock}<script>const put = () => document.body.insertAdjacentHTML("beforeend", '<div id="panel" style="height: 40px">${bad("bad")}</div>'); if (LOAD % 2) setInterval(() => { const p = document.getElementById("panel"); if (p) p.remove(); else put(); }, 300);</script>${click("put();")}</script>`)), caught));
  // 自動で切り替わるタブを押して選んだとき。押さないページでも同じ内容が出入りするが、押した結果なので、中の不適合を消さない。
  const tabs = (controls: boolean, rest: string, show: string, press = "show(2);"): string => `<div id="tabs"><div role="tablist"><button id="one" role="tab" aria-selected="true">Basic</button> <button id="two" role="tab" aria-selected="false"${controls ? ' aria-controls="panel"' : ""}>Pro</button></div><div id="first" style="height: 40px">Basic plan</div><div id="panel" hidden style="height: 40px">Pro plan ${bad("bad")}</div></div>${rest}<script>{ let now = 1; const by = (id) => document.getElementById(id), show = (n) => { now = n; by("one").setAttribute("aria-selected", String(n === 1)); by("two").setAttribute("aria-selected", String(n === 2)); ${show} }; const timer = setInterval(() => show(3 - now), 600); by("two").addEventListener("click", () => { clearInterval(timer); ${press} }); }</script>`;
  const swap = `by("first").hidden = n !== 1; by("panel").hidden = n !== 2;`;
  const byClass = `by("tabs").className = "s" + n;`;
  const classes = `<style>#tabs #panel, #tabs.s2 #first { display: none } #tabs.s2 #panel { display: block }</style>`;
  const beside = `<p><button id="other" aria-expanded="false">FAQ</button></p><div id="info" hidden style="height: 40px">Answer</div><script>document.getElementById("other").addEventListener("click", () => { document.getElementById("other").setAttribute("aria-expanded", "true"); document.getElementById("info").hidden = false; });</script>`;
  for (const [name, page, open] of [
    ["directly, beside another control and an offer", tabs(false, `${beside}<div id="ad" hidden style="height: 40px">Offer ${bad("bad-ad")}</div><script>setInterval(() => { const ad = document.getElementById("ad"); ad.hidden = !ad.hidden; }, 550);</script>`, swap), false],
    ["with a class of the part around it, beside a clock", tabs(false, clock + classes, byClass).replace('id="panel" hidden', 'id="panel"'), false],
    ["through a message channel, beside a clock", tabs(false, clock, swap, viaChannel("show(2);")), false],
    ["through a message channel, to a panel that it names", tabs(true, clock, swap, viaChannel("show(2);")).replace(`by("two").setAttribute("aria-selected", String(n === 2));`, `if (n === 2 && !LOAD) by("two").title = "";`), true],
  ] as const) await t.test(`a tab that also changes by itself, chosen ${name}`, async () => {
    const states = (await probeStates({ url: serve(`open-tabs-${name.replaceAll(/\W/g, "-")}`, page), level: "AA", wcag: "2.2" })).states;
    const tab = states.find((each) => each.selector === "#two");
    assert.deepEqual({ outcome: tab?.outcome, revealed: tab?.revealed.map((each) => each.selector), findings: tab?.findings.map((f) => `${f.sc.id} ${f.severity} ${f.selector}`) }, caught);
    assert.equal(tab?.stateChanged, !open);
  });
  // aria-controls がなく、ひとりでに切り替わるときは aria-selected が変わらないタブ。
  for (const [name, panel, press] of [
    ["a tab panel, with its state changed by the press only", ' role="tabpanel"', `document.getElementById("two").setAttribute("aria-selected", "true"); show();`],
    ["a tab panel, with a state that never changes", ' role="tabpanel"', "show();"],
    ["a panel without a role, with its state changed by the press only", "", `document.getElementById("two").setAttribute("aria-selected", "true"); show();`],
  ] as const) await t.test(`a page that switches by itself ${name}`, async () => {
    const url = serve(`open-tab-${name.replaceAll(/\W/g, "-")}`, `<div role="tablist"><button role="tab" aria-selected="true">One</button> <button id="two" role="tab" aria-selected="false">Two</button></div><div id="panel"${panel} hidden style="height: 40px">Second ${bad("bad")}</div>${clock}<script>{ const p = document.getElementById("panel"), show = () => { p.hidden = false; }; if (LOAD % 2) setInterval(() => { p.hidden = !p.hidden; }, 300); document.getElementById("two").addEventListener("click", () => { ${viaChannel(press)} }); }</script>`);
    assert.deepEqual(await full(url), caught);
  });
  await t.test("an offer, and a control that is not there while the page is watched", async () =>
    assert.deepEqual(await full(serve("open-control-gone", `${html}${click(open)} if (LOAD === 3) two.remove();</script><script>{ const ad = document.getElementById("ad"); if (LOAD % 2) setInterval(() => { ad.hidden = !ad.hidden; }, 300); else document.getElementById("two")?.addEventListener("click", () => { ${viaChannel(`ad.hidden = false;`)} }); }</script>${clock}`)), { ...clean, revealed: ["#panel", "#ad"] }));
  await t.test("two dialogs that appear with no visible link to the press", async () => {
    const box = (id: string): string => `<div id="${id}" role="dialog" aria-label="${id}" hidden style="height: 40px">${id}</div>`;
    const url = serve("open-two-late-dialogs", `<p><button id="two" aria-expanded="false">Details</button></p>${box("first")}${box("second")}${clock}${click(viaChannel(`for (const id of ["first", "second"]) document.getElementById(id).hidden = false;`))}</script>`);
    assert.equal((await probeStates({ url, level: "AA", wcag: "2.2" })).states[0]?.dialog?.selector, "#first");
  });
  await t.test("an offer inside the part that the press changed stays, because either could have shown it", async () =>
    assert.deepEqual(await full(serve("open-offer-inside", `<div id="wrap">Shop ${html}</div>${click(`document.getElementById("wrap").classList.add("open"); ${open}`)}</script>${offer.replace("% 900 < 600", "% 2700 < 2500")}`)), { outcome: "opened", revealed: ["#panel", "#ad"], findings: ["4.1.2 fail #bad-ad"] }));
  await t.test("an offer, and a control that opens only the first time", async () =>
    assert.deepEqual(await full(serve("open-once", `${html.replace("Panel text", bad("bad"))}${click(`if (LOAD < 3) { ${open} }`)}</script>${offer}`)), caught));
  await t.test("an offer beside a control that does nothing", async () => assert.deepEqual(await full(serve("open-offer-nothing", `${html}${click("")}</script>${offer}`)), { outcome: "no-change", revealed: [], findings: [] }));
  await t.test("an offer dialog that comes before the dialog that the press opened", async () => {
    const url = serve("open-two-dialogs", `<p><button id="two" aria-expanded="false">Details</button></p><div id="ad" role="dialog" aria-label="Offer" hidden style="height: 40px">Offer</div><div id="panel" role="dialog" aria-label="Details" hidden style="height: 40px">Text</div>${click(open)}</script>${turns(`document.getElementById("ad").hidden = !on;`)}`);
    const [state] = (await probeStates({ url, level: "AA", wcag: "2.2" })).states;
    assert.deepEqual([state?.revealed.map((each) => each.selector), state?.dialog?.selector], [["#panel"], "#panel"]);
  });
  await t.test("an offer with a switch in it", async () => {
    const part = (id: string): string => `<div role="switch" aria-checked="false" aria-label="${id}" tabindex="0" id="${id}" style="width: 60px; height: 24px" onclick="this.classList.toggle('on')">Mail</div>`;
    const url = serve("open-offer-switch", `<p><button id="two" aria-expanded="false">Details</button></p><div id="panel" hidden style="height: 60px">Panel ${part("in-panel")}</div><div id="ad" hidden style="height: 120px">Offer ${part("in-ad")}</div>${click(open)}</script>${turns(`document.getElementById("ad").hidden = !on;`).replace("% 900 < 600", "% 2400 < 2200")}`);
    const [state] = (await probeStates({ url, level: "AA", wcag: "2.2" })).states;
    assert.deepEqual([state?.revealed.map((each) => each.selector), state?.findings.map((f) => f.selector), state?.switches?.map((each) => each.selector)], [["#panel"], ["#in-panel"], ["#in-panel"]]);
  });
  // 押さずに見張る間も、ページのタイマーは動く。サーバーのデータを変えさせず、別の場所へも移らせない。
  const writing = `<script>if (LOAD === 3) setTimeout(() => { fetch("/save", { method: "POST", body: "x" }).catch(() => {}); navigator.sendBeacon("/beacon", "x"); }, 700);</script>`;
  await t.test("a page that sends data and moves away while it is watched", async () => {
    writes.length = 0;
    assert.deepEqual(await full(serve("open-writes", `${html}${click(open)}</script>${offer}${writing}<script>if (LOAD === 3) setTimeout(() => { location.href = "/other"; }, 400);</script>`)), clean);
    assert.deepEqual(writes, []);
  });
  await t.test("a page that sends data while it is watched, with a login state", async () => {
    writes.length = 0;
    const before = getWebSettings();
    const file = join(mkdtempSync(join(tmpdir(), "kikori-")), "state.json");
    writeFileSync(file, JSON.stringify({ cookies: [{ name: "sid", value: "x", domain: "127.0.0.1", path: "/", expires: -1, httpOnly: false, secure: false, sameSite: "Lax" }], origins: [] }));
    setWebSettings({ ...before, storageState: file });
    try {
      assert.deepEqual(await full(serve("open-writes-login", `${html}${click(open)}</script>${offer}${writing}<script>setTimeout(() => { fetch("/read").catch(() => {}); }, 700);</script>`)), clean);
    } finally {
      setWebSettings(before);
    }
    assert.deepEqual(writes, []);
  });
  await t.test("a loading sign that the page also showed once by itself", async () =>
    assert.deepEqual(await full(serve("open-loading", `<p><button id="two" aria-expanded="false">Details</button></p><div id="panel" style="height: 40px">Loading ${bad("bad")}</div>${clock}${click(viaChannel(`document.getElementById("panel").hidden = false;`))} setTimeout(() => { document.getElementById("panel").hidden = true; }, LOAD % 2 ? 900 : 0);</script>`)), caught));
  await t.test("ticker beside a control that does nothing", async () => assert.deepEqual(await opened(serve("open-ticker-beside-a-control-that-does-nothing", `${html}${click("")} setInterval(() => { const ad = document.getElementById("ad"); ad.hidden = !ad.hidden; }, 130);</script>`)), { outcome: "no-change", revealed: [] }));
  await t.test("the page moves by itself", async () => assert.deepEqual(await opened(serve("open-moves", `${html}${click(open)} ${chance(`location.href = "/other";`)}</script>`)), right));
});

test("2.4.4: where a script link goes", async (t) => {
  const html = `<p><span id="a" role="link" tabindex="0">More</span></p><p><span id="b" role="link" tabindex="0">More</span></p>`;
  const link = (id: string): ScriptLink => ({ selector: `#${id}`, name: "More", url: null, urlFrom: "not-found", clickTried: false }) as unknown as ScriptLink;
  const goes = async (url: string): Promise<(string | null)[]> => {
    const links = [link("a"), link("b")];
    await probeScriptLinks({ url }, links);
    return links.map((each) => (each.url ? each.url.replace(base, "") : null));
  };
  const go = (act: (to: string) => string): string => `<script>for (const id of ["a", "b"]) document.getElementById(id).addEventListener("click", async () => { ${act("/${id}").replaceAll('"/${id}"', "`/${id}`")} });`;
  await t.test("handler", async () => assert.deepEqual(await goes(serve("link-handler", `${html}${go((to) => `location.href = "${to}";`)}</script>`)), ["/a", "/b"]));
  await t.test("delayed", async () => assert.deepEqual(await goes(serve("link-delayed", `${html}${go((to) => `setTimeout(() => { location.href = "${to}"; }, 800);`)}</script>`)), ["/a", "/b"]));
  await t.test("fetched", async () => assert.deepEqual(await goes(serve("link-fetched", `${html}${go((to) => `await fetch("/data"); location.href = "${to}";`)}</script>`)), ["/a", "/b"]));
  await t.test("history", async () => assert.deepEqual(await goes(serve("link-history", `${html}${go((to) => `history.pushState(null, "", "${to}");`)}</script>`)), ["/a", "/b"]));
  await t.test("ticker", async () => assert.deepEqual(await goes(serve("link-ticker", `${html}<script>let n = 0; setInterval(() => history.replaceState(null, "", "?slide=" + ++n), 150);</script>`)), [null, null]));
  await t.test("the page moves by itself", async () => assert.deepEqual(await goes(serve("link-moves", `${html}<script>setInterval(() => { location.href = "/expired"; }, 150);</script>`)), [null, null]));
});

test("1.4.10 and 1.4.4: text that a carousel hides", async (t) => {
  const lost = async (url: string): Promise<string[]> => of(await checkReflow({ url }), "1.4.10", "1.4.4");
  await t.test("narrow", async () => assert.deepEqual(await lost(serve("reflow-narrow", `<style>@media (max-width: 1000px) { #a { display: none } }</style><p id="a">Free delivery on every order</p><p>Prices</p>`)), ["1.4.10 review #a", "1.4.4 review #a"]));
  await t.test("ticker", async () => {
    const url = serve("reflow-ticker", `<p id="a">Free delivery on every order</p><p id="b" hidden>New printers are here</p><p>Prices</p><script>addEventListener("resize", () => { window.moved = true; }); setInterval(() => { if (window.moved) { document.getElementById("a").hidden = true; document.getElementById("b").hidden = false; } }, 1);</script>`);
    assert.deepEqual(await lost(url), []);
  });
});

test("2.3.3: elements that a timer keeps creating while the pointer moves", async (t) => {
  const style = `<style>@media all { @keyframes fall { from { transform: translateY(0) } to { transform: translateY(80px) } } #sky span { position: absolute; width: 10px; height: 10px; background: #06c; animation: fall 0.4s } #two:hover { animation: fall 0.4s } }</style>`;
  const moving = async (url: string): Promise<string[]> => unique((await findInteractionMotion({ url, viewport: { width: 1280, height: 720 } })).filter((each) => each.trigger === "hover").map((each) => each.selector));
  await t.test("handler", async () => assert.deepEqual(await moving(serve("motion-handler", `${style}<button id="two">Two</button>`)), ["#two"]));
  await t.test("ticker", async () => {
    const url = serve("motion-ticker", `${style}<div id="sky" style="position: relative; height: 200px"></div><button id="three">Three</button><script>setInterval(() => { const s = document.createElement("span"); document.getElementById("sky").append(s); setTimeout(() => s.remove(), 400); }, 60);</script>`);
    assert.deepEqual(await moving(url), []);
  });
});

test("2.2.1: a dialog that opens on a timer is dated by when it opened", async () => {
  const url = serve("time-dialog", `<p>Page</p><script>setTimeout(() => alert("Your session is about to end"), 25000);</script>`);
  assert.deepEqual((await probeTimeLimits({ url })).events.map((each) => [each.kind, each.withinSeconds]), [["dialog", 30]]);
});

test("2.2.2: text and slides that change by themselves inside a component", { timeout: 120_000 }, async (t) => {
  const part = (inner: string): string => `<h1>News</h1><p>Other text stays.</p><x-part></x-part><script>customElements.define("x-part", class extends HTMLElement { connectedCallback() { const s = this.attachShadow({ mode: "open" }); ${inner} } });</script>`;
  await t.test("ticker", async () => {
    const result = await checkExtraReviews({ url: serve("part-ticker", part(`s.innerHTML = "<p id=msg>Headline 1</p>"; let i = 1; setInterval(() => { s.getElementById("msg").textContent = "Headline " + ++i; }, 800);`)) });
    assert.deepEqual(of(result, "2.2.2"), ["2.2.2 review body > x-part >> #msg"]);
    assert.equal((result.data as { symbolKeysTried: number }).symbolKeysTried, 0);
  });
  await t.test("ticker in a component that is added late", async () => {
    const url = serve("part-late", `<h1>News</h1><p>Other text stays.</p><script>setTimeout(() => { const x = document.createElement("x-late"), s = x.attachShadow({ mode: "open" }); s.innerHTML = "<p id=msg>Headline 1</p>"; document.body.append(x); let i = 1; setInterval(() => { s.getElementById("msg").textContent = "Headline " + ++i; }, 800); }, 2500);</script>`);
    assert.deepEqual(of(await checkExtraReviews({ url }), "2.2.2"), ["2.2.2 review body > x-late >> #msg"]);
  });
  await t.test("carousel", async () => {
    const slides = (act: string): string => part(`s.innerHTML = "<div id=slides><div>Slide 1</div><div hidden>Slide 2</div><div hidden>Slide 3</div></div>"; const all = s.querySelectorAll("#slides > div"); let i = 0; ${act}`);
    const found = async (url: string): Promise<string[]> => of(await checkPresentation({ url }), "2.2.2");
    const moving = await found(serve("part-carousel", slides(`setInterval(() => { all[i].hidden = true; i = (i + 1) % 3; all[i].hidden = false; }, 2200);`)));
    // 機械が遅いと、切り替わりが撮り比べの間に重なり、その 1 枚を指すことがある。どちらでも、この部分の指摘が 1 件だけ出る。
    assert.equal(moving.length, 1);
    assert.match(moving[0]!, /^2\.2\.2 review body > x-part >> #slides( |$)/);
    assert.deepEqual(await found(serve("part-still", slides(""))), []);
  });
  await t.test("slides directly under the shadow root", async () => {
    const url = serve("part-bare", part(`s.innerHTML = "<div>Slide 1</div><div hidden>Slide 2</div>"; const all = s.querySelectorAll("div"); let i = 0; setInterval(() => { all[i].hidden = true; i = 1 - i; all[i].hidden = false; }, 2200);`));
    assert.equal(of(await checkPresentation({ url }), "2.2.2").length, 1);
  });
});
