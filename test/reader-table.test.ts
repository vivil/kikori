import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { configure, getSettings } from "../src/config.js";
import { checkExtraReviews } from "../packages/core/src/web/checks/extraReviews.js";
import { checkFormErrors } from "../packages/core/src/web/checks/formErrors.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkLinkPurpose } from "../packages/core/src/web/checks/links.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { checkReflow } from "../packages/core/src/web/checks/reflow.js";
import { comparePages, takeSnapshot } from "../packages/core/src/web/checks/site.js";
import { collectEvidence } from "../packages/core/src/web/evidence.js";
import { probeStates } from "../packages/core/src/web/states.js";
import type { CheckResult } from "../packages/core/src/types.js";

/**
 * 「文字の書き方 × 検査」の表。同じ画面、同じ名前になるページを、文字の書き方だけ変えて作り、結果が light DOM のときと同じになることを確かめる。
 * 文字や名前を読み違える問題を見つけたら、検査を 1 つずつ直す前に、ここに行か列を足す。
 *
 * - light: そのまま書く。ほかの列の手本になる。
 * - drawn: 部品 (カスタム要素) が、開いた shadow root の中に描く。
 * - nested: 部品の slot に、別の部品を入れて描く。
 * - slotted: 要素は shadow root の中にあり、文字だけが slot で外から入る。
 * - named: 部品の名前のない slot に、文字をそのまま入れる。
 * - whole: 要素も文字も、1 つの shadow root の中にある。
 */
type Kind = "light" | "drawn" | "nested" | "named" | "slotted" | "whole";
const TEXT_KINDS: Kind[] = ["drawn", "nested", "named"];
const ALL_KINDS: Kind[] = ["drawn", "nested", "named", "slotted", "whole"];

interface Writer {
  /** 文字を、その書き方で書く。wrap の中でだけ使う。 */
  t(text: string): string;
  /** 部品にする範囲。slotted と whole では、ここが shadow root の中になる。 */
  wrap(html: string): string;
}
const root = (tag: string, inner: string, light = ""): string => `<${tag}><template shadowrootmode="open">${inner}</template>${light}</${tag}>`;
function writer(kind: Kind): Writer {
  let slots: string[] = [];
  let count = 0;
  return {
    t(text) {
      if (text === "") return "";
      if (kind === "drawn") return root("x-text", `<style>span { color: inherit; }</style><span>${text}</span>`);
      if (kind === "nested") return root("x-outer", "<span><slot></slot></span>", root("x-inner", `<span>${text}</span>`));
      if (kind === "named") return root("x-label", "<span><slot></slot></span>", text);
      if (kind !== "slotted") return text;
      const name = `s${++count}`;
      slots.push(`<span slot="${name}">${text}</span>`);
      return `<slot name="${name}"></slot>`;
    },
    wrap(html) {
      if (kind !== "slotted" && kind !== "whole") return `<div>${html}</div>`;
      const light = slots.join("");
      slots = [];
      return root("div", html, light);
    },
  };
}

const LONG = "The company sold more printers than in any other year, and most of the growth came from schools that replaced old machines.";
const SAFE = "font: 16px/1.5 sans-serif; color: #111; background: #fff";
const page = (body: string, title = "Reader table"): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title></head><body style="${SAFE}">${body}</body></html>`;

let server: Server;
let base = "";
const pages = new Map<string, string>();
/** ページを登録し、その URL を返す。 */
const serve = (name: string, html: string): string => {
  pages.set(`/${name}`, html);
  return `${base}/${name}`;
};
before(async () => {
  configure({ ...getSettings(), experimental: ["form-errors", "extra-reviews", "media", "ja-reading"] });
  server = createServer((request, response) => {
    const html = pages.get(new URL(request.url ?? "/", "http://x").pathname);
    response.writeHead(html ? 200 : 404, { "content-type": "text/html; charset=utf-8" }).end(html ?? page("<p>Other page</p>", "Other"));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  configure({ ...getSettings(), experimental: [] });
  server.closeAllConnections();
  server.close();
});

/** 場所を表す値を除く。shadow root の中では、同じ部品でもセレクタが変わる。 */
const PLACE = new Set(["selector", "selectors", "evidenceId", "screenshot", "firstSelector", "url", "table", "top", "left", "width", "height", "size", "sizeRatio", "distance", "href", "inControl", "form", "neighbour", "equivalent", "dialog", "loop", "closer"]);
const withoutPlace = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(withoutPlace)
    : value !== null && typeof value === "object"
      ? Object.fromEntries(Object.entries(value).filter(([key]) => !PLACE.has(key)).map(([key, each]) => [key, withoutPlace(each)]))
      : value;
/** 達成基準ごとの、重みと迷いの理由 */
const verdicts = (result: CheckResult, ...ids: string[]): string[] =>
  result.findings
    .filter((finding) => ids.includes(finding.sc.id))
    .map((finding) => [finding.sc.id, finding.severity, ...(finding.details?.doubt ? [String(finding.details.doubt)] : [])].join(" "))
    .sort();

interface Row {
  title: string;
  /** 同じ画面になるページ。text が false のときは、t の文字を書かない。文字を読んでいることの裏付けに使う。 */
  html(write: Writer): string;
  read(url: string): Promise<unknown>;
  /** light DOM での結果。書かなければ、列どうしの比較だけをする。 */
  expected?: unknown;
  kinds?: Kind[];
}
const run = async (row: Row, name: string, kind: Kind, silent = false): Promise<unknown> => {
  const write = writer(kind);
  const html = row.html(silent ? { t: () => "", wrap: (inner) => `<div>${inner}</div>` } : write);
  return withoutPlace(await row.read(serve(`${name}-${kind}${silent ? "-silent" : ""}`, page(html))));
};
const rows = (list: Row[]): void => {
  for (const [index, row] of list.entries()) {
    const name = `p${index}-${row.title.replace(/[^a-z0-9]+/gi, "-")}`;
    test(row.title, async (t) => {
      const light = await run(row, name, "light");
      if (row.expected !== undefined) {
        assert.deepEqual(light, row.expected, "light DOM");
        // 文字がなければ結果が変わるページだけが、文字を読んでいることの裏付けになる。
        assert.notDeepEqual(await run(row, name, "light", true), light, "the text does not matter on this page");
      }
      for (const kind of row.kinds ?? ALL_KINDS) await t.test(kind, async () => assert.deepEqual(await run(row, name, kind), light));
    });
  }
};

const evidenceOf = (...criteria: string[]) => async (url: string): Promise<unknown> => (await collectEvidence({ url, criteria, screenshot: false })).items.map(({ id, evidence }) => ({ id, evidence }));

const small = "width: 16px; height: 16px; padding: 0; border: 0; font-size: 8px; overflow: hidden; background: #ddd";
const large = "width: 120px; height: 48px";
const far = "margin: 70px 0";

rows([
  // ---- 不適合を左右する文字 ----
  {
    title: "1.4.11: a visible label far from a faint field",
    html: ({ t, wrap }) => `${wrap(`<label for="q" style="display: block; width: 200px">${t("Search the archive")}</label>`)}<div style="height: 500px"></div><input id="q" style="margin-left: 500px; width: 200px; height: 30px; border: 1px solid #eee; background: #fff">`,
    read: async (url) => verdicts(await checkInteraction({ url }), "1.4.11"),
    expected: ["1.4.11 review"],
    kinds: TEXT_KINDS,
  },
  {
    title: "2.5.8 and 2.5.5: a small button with a larger one that does the same",
    html: ({ t, wrap }) => `<section style="${far}"><button type="button" aria-label="Save" style="${small}"></button><button type="button" aria-label="Alpha" style="${small}"></button></section>${wrap(`<section style="${far}"><button type="button" style="${large}">${t("Save")}</button></section>`)}`,
    read: async (url) => verdicts(await checkPresentation({ url, motion: false }), "2.5.8", "2.5.5"),
    expected: ["2.5.5 fail", "2.5.5 review equivalent", "2.5.8 fail", "2.5.8 review equivalent"],
  },
  {
    title: "2.4.4: the sentence around a generic link",
    html: ({ t, wrap }) => wrap(`<p>${t("The annual report for printers is ready.")}</p><p>${t("For the price of printers in schools, ")}<a href="/a">Read more</a></p>`),
    read: async (url) => verdicts(await checkLinkPurpose({ url }), "2.4.4").map((each) => each.replace(/ (review|fail).*/, "")),
    kinds: TEXT_KINDS,
  },
  // ---- 押さない、開かないための名前 ----
  {
    title: "states: a button with a risky name is not pressed",
    html: ({ t, wrap }) => wrap(`<button type="button" aria-expanded="false" onclick="this.setAttribute('aria-expanded', 'true')">${t("Delete account")}</button><button type="button" aria-expanded="false" onclick="this.setAttribute('aria-expanded', 'true')">${t("Show details")}</button>`),
    read: async (url) => {
      const report = await probeStates({ url, level: "AA", wcag: "2.2" });
      return { pressed: report.states.map((state) => state.name), skipped: report.skipped };
    },
  },
  {
    title: "site: names of links, navigation and ways to find pages",
    html: ({ t, wrap }) => wrap(`<header><nav aria-labelledby="n"><h2 id="n">${t("Main menu")}</h2><a href="/a">${t("Products")}</a> <a href="/out">${t("Log out")}</a></nav><form role="search"><label>${t("Search")} <input type="search" name="q"></label></form></header><main><h1>Site</h1><p>${t(LONG)}</p></main><footer><a href="/map">${t("Sitemap")}</a> <a href="/c">${t("Contact")}</a></footer>`),
    read: async (url) => {
      const { navs, repeatedLinks, actionLinks, helpLinks, hasSearch, hasSitemapLink, inputCount } = await takeSnapshot({ url });
      return { navs: navs.map(({ key, named, links }) => ({ key, named, links: links.length })), names: repeatedLinks.map((link) => `${link.region} ${link.name}`), risky: actionLinks?.length, help: helpLinks.length, hasSearch, hasSitemapLink, inputCount };
    },
    expected: { navs: [{ key: "Main menu", named: true, links: 2 }], names: ["nav:Main menu Products", "nav:Main menu Log out", "footer Sitemap", "footer Contact"], risky: 1, help: 1, hasSearch: true, hasSitemapLink: true, inputCount: 1 },
  },
  // ---- 要確認と、判断に回す達成基準 ----
  {
    title: "3.3.2 and 1.3.5: visible labels of fields",
    html: ({ t, wrap }) => `<form>${wrap(`<label for="mail" style="display: block; margin-bottom: 400px">${t("Email address")}</label>`)}<input id="mail" name="f1" placeholder="a@example.com"></form>`,
    read: async (url) => {
      const result = await checkPresentation({ url, motion: false });
      return { verdicts: verdicts(result, "3.3.2", "1.3.5"), hint: result.findings.filter((finding) => finding.sc.id === "1.3.5").map((finding) => finding.message.replace(/#\S+/g, "")) };
    },
    kinds: TEXT_KINDS,
  },
  {
    title: "3.3.2: text beside a field",
    html: ({ t, wrap }) => `<form>${wrap(`<span>${t("Order number")}</span> <input placeholder="123">`)}<div style="height: 300px"></div><input placeholder="456"></form>`,
    read: async (url) => verdicts(await checkPresentation({ url, motion: false }), "3.3.2"),
    expected: ["3.3.2 review"],
  },
  {
    title: "presentation: criteria left to judgment",
    html: ({ t, wrap }) => wrap(`<h1>${t("Your account")}</h1><p>${t(LONG)}</p><p style="font-size: 26px; font-weight: bold">${t("Closing the account")}</p><p>${t(`${LONG} The HTTP log is kept.`)}</p><button type="button">${t("Delete account")}</button>`),
    read: async (url) => (await checkPresentation({ url, motion: false })).needsJudgment,
  },
  {
    title: "1.3.3: an instruction that names its target",
    html: ({ t, wrap }) => wrap(`<button type="button">${t("Submit order")}</button><p>${t("Press the round button on the right, Submit order, to finish.")}</p><p>${t("Press the square button on the left to go back.")}</p>`),
    read: async (url) => verdicts(await checkPresentation({ url, motion: false }), "1.3.3"),
    expected: ["1.3.3 review"],
  },
  {
    title: "3.2.5: a link that says it opens a new window",
    html: ({ t, wrap }) => `${wrap(`<p><a href="/a" target="_blank">${t("Prices (opens in a new tab)")}</a></p>`)}<p><a href="/b" target="_blank">Contracts</a></p>`,
    // 知らせのないリンクの 1 件だけが残る。
    read: async (url) => verdicts(await checkInteraction({ url }), "3.2.5"),
    kinds: ALL_KINDS,
  },
  {
    title: "2.5.1: names of the buttons beside a gesture area",
    html: ({ t, wrap }) => `<section><div id="map" style="touch-action: none; width: 200px; height: 100px; background: #ddd">Map</div>${wrap(`<button type="button">${t("Zoom in")}</button>`)}</section><script>for (const type of ["pointerdown", "pointermove"]) document.getElementById("map").addEventListener(type, () => {});</script>`,
    read: async (url) => (await checkInteraction({ url })).findings.filter((finding) => finding.sc.id === "2.5.1").map((finding) => finding.details),
  },
  {
    title: "2.1.2: a dialog closed by a button with a name",
    html: ({ t, wrap }) =>
      `<button id="before" type="button">Before</button><div id="d" role="dialog" aria-modal="true" aria-label="Notice"><button id="one" type="button">One</button>${wrap(`<button class="end" type="button">${t("Close")}</button>`)}</div>
       <script>const all = () => { const out = []; const visit = (n) => { for (const el of n.querySelectorAll("*")) { if (el.matches("#d button, .end")) out.push(el); if (el.shadowRoot) visit(el.shadowRoot); } }; visit(document); return out; };
       const active = () => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a; };
       addEventListener("keydown", (e) => { if (e.key !== "Tab") return; const list = all(); const at = list.indexOf(active()); if (at < 0) return; e.preventDefault(); list[(at + (e.shiftKey ? list.length - 1 : 1)) % list.length].focus(); }); document.getElementById("one").focus();</script>`,
    read: async (url) => (await checkKeyboardFocus({ url })).findings.filter((finding) => finding.sc.id === "2.1.2").map((finding) => ({ severity: finding.severity, closerName: finding.details?.closerName, dialog: finding.details?.dialog !== undefined })),
  },
  {
    title: "1.4.10: text that moves elsewhere on a narrow screen",
    html: ({ t, wrap }) => `<style>@media (max-width: 500px) { .wide { display: none } } @media (min-width: 501px) { .narrow { display: none } }</style><p class="wide">Free delivery on every order</p>${wrap(`<div><style>@media (min-width: 501px) { .narrow { display: none } }</style><p class="narrow">${t("Free delivery on every order")}</p></div>`)}<p>${LONG}</p>`,
    read: async (url) => verdicts(await checkReflow({ url }), "1.4.10"),
    expected: [],
  },
  {
    title: "2.2.2: changing text beside other text",
    html: ({ t, wrap }) => `${wrap(`<h1>${t("Prices")}</h1><p>${t(LONG)}</p>`)}<p id="now">0</p><script>let n = 0; setInterval(() => { document.getElementById("now").textContent = "Tick " + ++n; }, 400);</script>`,
    read: async (url) => verdicts(await checkExtraReviews({ url }), "2.2.2"),
    expected: ["2.2.2 review"],
  },
  {
    title: "1.3.1: header cells of an ARIA table",
    html: ({ t, wrap }) => `<div role="table" aria-label="Prices"><div role="row"><span role="columnheader">Name</span></div>${wrap(`<div role="row"><span role="cell">${t("Printer")}</span></div>`)}</div>`,
    read: async (url) => verdicts(await checkExtraReviews({ url }), "1.3.1"),
    kinds: ALL_KINDS,
  },
  {
    title: "3.3.1: an error message that appears after sending",
    html: ({ t, wrap }) =>
      `<form novalidate><label for="n">Name</label> <input id="n" name="n" aria-describedby="e">${wrap(`<div id="e" role="alert"><span id="m" hidden>${t("Enter your name")}</span></div>`)}<button>Send</button></form>
       <script>document.querySelector("form").addEventListener("submit", (e) => { e.preventDefault(); document.getElementById("m").hidden = false; document.getElementById("n").setAttribute("aria-invalid", "true"); });</script>`,
    read: async (url) => {
      const result = await checkFormErrors({ url });
      return { verdicts: verdicts(result, "3.3.1", "4.1.3"), needs: result.needsJudgment, checked: result.checked };
    },
    kinds: TEXT_KINDS,
  },
  {
    title: "3.3.1: an error that a component writes in its own shadow root",
    html: ({ t, wrap }) => `<form novalidate><label for="n">${t("Name")}</label> <input id="n" name="n">${wrap("<p>Fill in the form.</p>")}<x-error id="e" role="alert"></x-error><button>Send</button></form>
       <script>const host = document.getElementById("e"); const shadow = host.attachShadow({ mode: "open" });
       document.querySelector("form").addEventListener("submit", (e) => { e.preventDefault(); shadow.innerHTML = "<p>Name is required</p>"; document.getElementById("n").setAttribute("aria-invalid", "true"); });</script>`,
    read: async (url) => {
      const result = await checkFormErrors({ url });
      return { verdicts: verdicts(result, "3.3.1", "4.1.3"), needs: result.needsJudgment?.includes("3.3.1") };
    },
    kinds: TEXT_KINDS,
  },
  // ---- 判断の材料。セレクタと位置のほかは、すべて同じになる ----
  {
    title: "evidence: links and their context",
    html: ({ t, wrap }) =>
      wrap(`<main><h1>${t("Annual report")}</h1><p>${t(LONG)}</p><h2>${t("Printers")}</h2><p>${t("The price of printers in schools: ")}<a href="/a">${t("Read more")}</a></p>
      <ul><li>${t("Printers for schools")}<ul><li><a href="/b">${t("More")}</a></li></ul></li></ul>
      <table><tr><th>${t("Model")}</th><th>${t("Manual")}</th></tr><tr><th>${t("Alpha")}</th><td><a href="/c">${t("More")}</a></td></tr></table>
      <p id="d">${t("About the delivery")}</p><a href="/d" aria-describedby="d">${t("Details")}</a></main>`),
    read: evidenceOf("2.4.4", "2.4.9"),
  },
  {
    title: "evidence: headings, sections and order",
    html: ({ t, wrap }) =>
      wrap(`<main><h1>${t("Annual report")}</h1><p>${t(LONG)}</p><h2>${t("Printers")}</h2><p>${t(`${LONG} The API (application programming interface) is new.`)}</p>
      <div style="font-size: 26px; font-weight: bold">${t("Looks like a heading")}</div><p>${t(LONG)}</p>
      <dl><dt>${t("API")}</dt><dd>${t("A way for programs to talk to each other")}</dd></dl><p><a href="/glossary">${t("Glossary")}</a> <a href="/s">${t("Summary in plain language")}</a></p></main>`),
    read: evidenceOf("1.3.1", "1.3.2", "2.4.2", "2.4.6", "2.4.10", "3.1.1", "3.1.3", "3.1.4", "3.1.5"),
  },
  {
    title: "evidence: images, icons and landmarks",
    html: ({ t, wrap }) => {
      const icon = '<svg width="16" height="16"><rect width="16" height="16"></rect></svg>';
      return wrap(`<nav aria-labelledby="n"><h2 id="n">${t("Main menu")}</h2><a href="/">${icon} ${t("Home")}</a></nav><main><h1>${t("Shop")}</h1><button type="button">${icon}${t("Search")}</button><p>${t(LONG)}</p></main><p>${t("Outside of every landmark")}</p>`);
    },
    read: evidenceOf("1.1.1", "1.3.6"),
  },
  {
    title: "evidence: fields, labels and help",
    html: ({ t, wrap }) =>
      wrap(`<form><p>${t("All fields are required.")}</p><fieldset><legend>${t("Delivery")}</legend><label for="z">${t("Postal code")}</label> <input id="z" name="z" aria-describedby="h"> <span id="h">${t("Five digits")}</span></fieldset>
      <label for="c">${t("City")}</label> <input id="c" name="c" aria-invalid="true" aria-errormessage="m"><span id="m">${t("Enter a city")}</span><button>${t("Send")}</button> <a href="/help">${t("Help with this form")}</a></form>`),
    // forms は、送信を試した記録。shadow root の中のフォームは試さないので、読み方の比較から除く。
    read: async (url) => (await collectEvidence({ url, criteria: ["2.4.6", "3.3.1", "3.3.2", "3.3.3", "3.3.5"], screenshot: false })).items.map(({ id, evidence }) => ({ id, evidence: { ...(evidence as object), forms: undefined } })),
  },
  {
    title: "evidence: sensory instructions and text beside media",
    // 動画は、どの書き方でも light DOM に置く。動画の集め方は、文字の読み方とは別の話である。
    html: ({ t, wrap }) =>
      `<main>${wrap(`<h1>${t("Museum")}</h1><p>${t(LONG)}</p><button type="button">${t("Pause the music")}</button><p>${t("Use the round button on the right.")}</p>`)}
      <section><video src="/movie.mp4" controls width="200" height="100"></video>${wrap(`<h2>${t("Transcript")}</h2><p>${t(LONG)}</p><a href="/t">${t("Text version")}</a>`)}</section></main>`,
    read: evidenceOf("1.2.1", "1.3.3", "3.1.1"),
  },
  {
    title: "evidence: parts in another language",
    html: ({ t, wrap }) => wrap(`<main><h1>${t("Museum")}</h1><p>${t(LONG)}</p><p lang="ja">${t("今日は一日中、市場で新しい野菜を売っています。")}</p></main>`),
    read: evidenceOf("3.1.1", "3.1.2", "3.1.6"),
    // slot に入った要素の言語は、slot のまわりではなく、もとの木の親で決まる (HTML)。同じページにならないので、slotted は比べない。
    kinds: [...TEXT_KINDS, "whole"],
  },
]);

/** 2 つのページで、同じリンクが違う順に並ぶ、名前の違うナビゲーション。名前が読めなければ、同じものの順が変わったように見える。 */
test("3.2.3: navigations with different names are not the same mechanism", async (t) => {
  const links = (order: number[]): string => order.map((n) => `<a href="/l${n}">Page ${n}</a>`).join(" ");
  const judge = async (kind: Kind, names: [string, string]): Promise<string[]> => {
    const snapshots = [];
    for (const [index, order] of [[1, 2, 3, 4, 5], [5, 3, 1, 4, 2]].entries()) {
      const { t: write, wrap } = writer(kind);
      const html = wrap(`<nav aria-labelledby="n"><h2 id="n">${write(names[index]!)}</h2>${links(order)}</nav><main><h1>Page</h1></main>`);
      snapshots.push(await takeSnapshot({ url: serve(`nav-${kind}-${index}-${names[index]!.length}`, page(html, `Page ${index}`)) }));
    }
    return verdicts(comparePages(snapshots), "3.2.3");
  };
  assert.deepEqual(await judge("light", ["Main menu", "Main menu"]), ["3.2.3 fail"]);
  for (const kind of ["light", ...ALL_KINDS] as Kind[]) {
    await t.test(kind, async () => {
      assert.deepEqual(await judge(kind, ["Main menu", "Popular now"]), []);
      assert.deepEqual(await judge(kind, ["Main menu", "Main menu"]), ["3.2.3 fail"]);
    });
  }
});
