import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { lang, setLang } from "../packages/core/src/i18n.js";
import { collectEvidence } from "../packages/core/src/web/evidence.js";

// 判断材料が、ページの実際と食い違わないことを確かめる。
// 材料が「問題なし」に見える場合だけでなく、本当に問題のある相手方が、材料から見分けられることも確かめる。

let server: Server;
let origin: string;

const page = (body: string, title = "材料"): string => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
const gif = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
const img = (attributes: string): string => `<img src="${gif}" width="40" height="40" ${attributes}>`;
const svg = (attributes = ""): string => `<svg width="40" height="40" ${attributes}><circle cx="20" cy="20" r="18"></circle></svg>`;
/** ナビゲーションとパンくずだけが違う、同じ内容のページ */
const contact = (section: string): string =>
  page(
    `<nav><a href="/about">About</a> <a href="/careers">Careers</a></nav>
     <nav><p>You are here: ${section} / Contact</p></nav>
     <nav><h2>${section}</h2><ul><li><a href="#a">${section} news</a></li></ul></nav>
     <main><h1>Contact us</h1><p>Phone: (541) 754-3010</p></main>`,
    `${section} - Contact`,
  );
const filler = "The office is open on weekdays and closed on public holidays. ".repeat(8);

const pages: Record<string, string> = {
  "/exposure": page(`
    <img id="shown" src="${gif}" width="40" height="40" alt="Map of the park">
    <img id="empty" src="${gif}" width="40" height="40" alt="">
    <img id="none-role" src="${gif}" width="40" height="40" role="none" alt="Logo">
    <span aria-hidden="true"><img id="tucked" src="${gif}" width="40" height="40" alt="Opening hours"></span>
    <svg id="bare-svg" width="40" height="40"><circle cx="20" cy="20" r="18"></circle></svg>
    <svg id="named-svg" role="img" aria-label="Star" width="40" height="40"><circle cx="20" cy="20" r="18"></circle></svg>`),
  "/div-context": page(`
    <div><a id="wai" href="#wai-page">Read more</a> about the W3C WAI</div>
    <div id="wrapper">Latest news <a id="wrapped" href="#n">Read more</a><p>Another paragraph about something else.</p></div>
    <div><span><a id="bare" href="#b">Read more</a></span></div>`),
  "/window": page(`
    <p id="long">${"Earlier sentences that are far from the link. ".repeat(6)}Read the <a id="far" href="#x">annual report</a> for this year.${" Later sentences that are also far from the link.".repeat(6)}</p>
    <div role="listitem">Prices for 2026: <a id="in-item" href="#y">details</a></div>`),
  "/same": page(`<p><a id="a" href="/about/contact">Contact us</a> and <a id="b" href="/careers/contact">Contact us</a></p>`),
  "/about/contact": contact("About"),
  "/careers/contact": contact("Careers"),
  "/different": page(`<p><a id="a" href="/chat">Contact us</a> and <a id="b" href="/admissions">Contact us</a></p>`),
  "/chat": page(`<nav><a href="/about">About</a></nav><main><h1>Contact us</h1><p>Chat with our support staff about your order.</p></main>`, "Contact"),
  "/admissions": page(`<nav><a href="/about">About</a></nav><main><h1>Contact us</h1><p>Apply for admission to the autumn term here.</p></main>`, "Contact"),
  "/siblings": page(`<ul><li><a id="a" href="/dept/sales">Contact us</a></li><li><a id="b" href="/dept/complaints">Contact us</a></li></ul>`),
  "/dept/sales": page(`<main><h1>Contact us</h1><p>Sales department. Phone: (541) 754-3010</p></main>`, "Contact"),
  "/dept/complaints": page(`<main><h1>Contact us</h1><p>Complaints department. Phone: (541) 754-3011</p></main>`, "Contact"),
  "/no-main": page(`<ul><li><a id="a" href="/plain/one">Company</a></li><li><a id="b" href="/plain/two">Company</a></li></ul>`),
  "/plain/one": page(`<header><p>Site one</p></header><div role="navigation">Home / One</div><article><header><h1>Company</h1></header><p>We make tools.</p></article><aside>Related: one</aside><footer>Footer one</footer>`),
  "/plain/two": page(`<header><p>Site two</p></header><div role="navigation">Home / Two</div><article><header><h1>Company</h1></header><p>We make tools.</p></article><aside>Related: two</aside><div role="contentinfo">Footer two</div>`),
  "/blank": page(`<p><a id="a" href="/plain/one">Company</a> and <a id="b" href="/empty">Company</a></p>`),
  "/empty": page("", "Redirecting"),
  "/late": page(`<p><a id="a" href="/long/one">Terms</a> and <a id="b" href="/long/two">Terms</a></p>`),
  "/long/one": page(`<main><h1>Terms</h1><p>${filler}</p><p>Orders are shipped within two days.</p></main>`),
  "/long/two": page(`<main><h1>Terms</h1><p>${filler}</p><p>Refunds are paid within a month.</p></main>`),
  "/images": page(`
    <a id="labelled" href="#a" aria-label="SVG star">${svg('role="none"')}</a>
    <span id="name">Print this page</span><button id="by" aria-labelledby="name">${svg('aria-hidden="true"')}</button>
    <a id="titled" href="#b" title="Settings">${img('alt=""')}</a>
    <button id="from-image">${img('alt="Search"')}</button>
    <a id="with-text" href="#c">${img('alt=""')} Home</a>
    <div id="role-link" role="link" tabindex="0" aria-label="Open the menu">${svg()}</div>
    <a id="nameless" href="#d">${svg()}</a>
    <button id="nameless-button">${img('alt=""')}</button>
    <a id="hidden-text" href="#e"><span aria-hidden="true">x</span>${svg('role="none"')}</a>
    <span id="ref">${img('alt="Print"')}</span><button id="ref-button" aria-labelledby="ref">${svg()}</button>
    <a id="partly-visible" href="#f"><span style="visibility:hidden">Hidden <b style="visibility:visible">Shown</b></span>${img('alt=""')}</a>
    ${img('id="as-button" role="button" tabindex="0" alt="Search"')}
    ${img('id="bare-button" role="button" tabindex="0"')}
    <p>${img('id="alone" alt="A chart"')}</p>`),
  "/headings": page(`
    <h1 id="pictured">${img('alt="Opening hours"')}</h1><p>We are open Monday through Friday from 10 to 16. <a id="after-pictured" href="#y">more</a></p>
    <h2 id="no-alt">${img("")}</h2><p>Text after the heading without alt.</p>
    <h2 id="empty-alt">${img('alt=""')}</h2><p>Text after the heading with empty alt.</p>
    <h2 id="mixed">${img('alt="New"')} Prices<br>for 2026</h2><p>Text after the mixed heading. <a id="after-mixed" href="#z">more</a></p>
    <h2 id="decorated">${img('alt=""')} Staff</h2><p>Text after the decorated heading.</p>
    <h2 id="aria" aria-label="Opening hours">${img("")}</h2><p>Text after the labelled heading.</p>
    <div id="role" role="heading" aria-level="2">${svg('aria-label="Where to find us"')}</div><p>Text after the role heading.</p>
    <h2 id="hidden-image">${img('alt="Sale" aria-hidden="true"')}</h2><p>Text after the hidden image.</p>
    <h2 id="hidden-wrapper"><span aria-hidden="true">${img('alt="Sale"')}</span></h2><p>Text after the hidden wrapper.</p>
    <p><a id="after" href="#x">more</a></p>
    <form>
      <label for="q">${img('alt="Search the site"')}</label><input id="q" name="q">
      <label for="n">${img("")}</label><input id="n" name="n">
      <label for="t">Your name</label><input id="t" name="t">
      <label for="w"><span aria-hidden="true">${img('alt="Mail"')}</span></label><input id="w" name="w">
    </form>`),
  "/plain-headings": page(`<h1>Plain</h1><p>Text.</p><form><label for="t">Your name</label><input id="t"></form>`),
};

before(async () => {
  server = createServer((req, res) => {
    const body = pages[new URL(req.url ?? "/", "http://x").pathname];
    if (body === undefined) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
  server.close();
});

type Destination = {
  title: string;
  heading: string;
  mainContent: string;
  mainContentFrom: string;
  mainContentTruncated?: true;
  mainTextComparedWithOthers?: string;
  mainContentFromFirstDifference?: string;
};
type Link = { selector: string; name: string; destination?: Destination };
const destinations = async (path: string, criterion = "2.4.4"): Promise<Record<string, Destination | undefined>> => {
  const result = await collectEvidence({ url: `${origin}${path}`, criteria: [criterion], screenshot: false });
  const links = result.items[0]!.evidence.links as Link[];
  return Object.fromEntries(links.map((link) => [link.selector, link.destination]));
};

test("判断材料: ナビゲーションやパンくずだけが違う行き先は、主な内容の文字が同じだと伝える", async () => {
  const found = await destinations("/same");
  for (const selector of ["#a", "#b"]) {
    assert.equal(found[selector]?.mainTextComparedWithOthers, "identical");
    assert.equal(found[selector]?.mainContentFrom, "main");
    assert.equal(found[selector]?.mainContent, "Contact us Phone: (541) 754-3010");
  }
  // タイトルは違う。違いは違いとして、そのまま渡す。
  assert.deepEqual([found["#a"]?.title, found["#b"]?.title], ["About - Contact", "Careers - Contact"]);
});

test("判断材料: main のない行き先は、ヘッダー、ナビゲーション、フッター、補足を除いた本文を比べる", async () => {
  const found = await destinations("/no-main", "2.4.9");
  for (const selector of ["#a", "#b"]) {
    assert.equal(found[selector]?.mainContentFrom, "body-without-header-nav-footer-aside");
    assert.equal(found[selector]?.mainTextComparedWithOthers, "identical");
    // article の中の header は、ページのヘッダーではないので残す。
    assert.equal(found[selector]?.mainContent, "Company We make tools.");
  }
});

test("判断材料: 本当に行き先の違う同じ文言のリンクは、抜粋から違いを読み取れる", async () => {
  for (const criterion of ["2.4.4", "2.4.9"]) {
    const result = await collectEvidence({ url: `${origin}/different`, criteria: [criterion], screenshot: false });
    const item = result.items[0]!;
    const [first, second] = (item.evidence.links as Link[]).map((link) => link.destination!);
    // 見出しもタイトルも同じ。違いは、主な内容の抜粋に現れる。
    assert.deepEqual([first!.heading, second!.heading], ["Contact us", "Contact us"]);
    assert.match(first!.mainContent, /Chat with our support staff/);
    assert.match(second!.mainContent, /Apply for admission/);
    assert.equal(first!.mainTextComparedWithOthers, "wording-differs");
    assert.equal(second!.mainTextComparedWithOthers, "wording-differs");
    // 文字が違うことを、内容が違うという真偽値にしない。
    for (const destination of [first!, second!]) {
      assert.equal("sameContentAsOthers" in destination, false);
      assert.equal((Object.values(destination) as unknown[]).includes(false), false);
    }
    // 文字の違いだけでは不適合にしないことと、決められないときの答えを、問いに書く。
    assert.match(item.failWhen ?? "", /wording-differs/);
    assert.match(item.failWhen ?? "", /利用者が得る情報が同じ/);
    assert.match(item.unsureWhen ?? "", /mainContent/);
    assert.match((item.evidence as { note: string }).note, /wording-differs/);
  }
});

test("判断材料: 同じ種類のページで事実だけが違う行き先は、不適合として見分けられる", async () => {
  for (const criterion of ["2.4.4", "2.4.9"]) {
    const result = await collectEvidence({ url: `${origin}/siblings`, criteria: [criterion], screenshot: false });
    const item = result.items[0]!;
    const [first, second] = (item.evidence.links as Link[]).map((link) => link.destination!);
    // タイトルも見出しも同じ。部署と電話番号の違いは、抜粋に現れる。
    assert.deepEqual([first!.title, second!.title, first!.heading, second!.heading], ["Contact", "Contact", "Contact us", "Contact us"]);
    assert.equal(first!.mainContent, "Contact us Sales department. Phone: (541) 754-3010");
    assert.equal(second!.mainContent, "Contact us Complaints department. Phone: (541) 754-3011");
    // 問いは、同じ種類のページでも、事実が違えば不適合だと伝える。
    assert.match(item.failWhen ?? "", /事実が違う場合 \(電話番号、住所、部署/);
    assert.match(item.failWhen ?? "", /知らせだけを表示して内容のないページ/);
    assert.doesNotMatch(item.failWhen ?? "", /それだけでは不適合の理由にしない/);
  }
});

test("判断材料: 冒頭が同じで後ろが違う行き先は、違いが始まる辺りも渡す", async () => {
  const found = await destinations("/late");
  assert.equal(found["#a"]?.mainTextComparedWithOthers, "wording-differs");
  assert.equal(found["#a"]?.mainContentTruncated, true);
  // 冒頭の抜粋は同じになる。
  assert.equal(found["#a"]?.mainContent, found["#b"]?.mainContent);
  assert.match(found["#a"]?.mainContentFromFirstDifference ?? "", /Orders are shipped within two days/);
  assert.match(found["#b"]?.mainContentFromFirstDifference ?? "", /Refunds are paid within a month/);
  // 文字のない行き先と、文字のある行き先も、文字が違うものとして伝える。
  const blank = await destinations("/blank");
  assert.deepEqual([blank["#b"]?.mainContent, blank["#b"]?.mainTextComparedWithOthers, blank["#a"]?.mainTextComparedWithOthers], ["", "wording-differs", "wording-differs"]);
  // 冒頭の抜粋に違いが現れるときは、足さない。
  const early = await destinations("/different");
  assert.equal("mainContentFromFirstDifference" in early["#a"]!, false);
});

test("判断材料: 画像を含むリンクやボタンは、文字がなくても、付いている名前を伝える", async () => {
  const result = await collectEvidence({ url: `${origin}/images`, criteria: ["1.1.1"], screenshot: false });
  const item = result.items[0]!;
  type Image = { selector: string; name: string | null; ignoredByAssistiveTech: boolean; linkOrButton: string | null; linkOrButtonNameFrom?: string };
  const images = item.evidence.images as Image[];
  const inside = (selector: string): Image => images.find((image) => image.selector.startsWith(selector))!;
  const named = (selector: string): [string | null, string | undefined] => [inside(selector).linkOrButton, inside(selector).linkOrButtonNameFrom];
  assert.deepEqual(named("#labelled"), ["SVG star", "aria-label"]);
  assert.equal(inside("#labelled").ignoredByAssistiveTech, true);
  assert.deepEqual(named("#by"), ["Print this page", "aria-labelledby"]);
  assert.deepEqual(named("#titled"), ["Settings", "title"]);
  assert.deepEqual(named("#from-image"), ["Search", "image-alternative"]);
  assert.deepEqual(named("#with-text"), ["Home", "text"]);
  assert.deepEqual(named("#role-link"), ["Open the menu", "aria-label"]);
  // 名前がまったくないリンクとボタンは、そのことが材料に残る。支援技術から隠された文字は、名前にならない。
  for (const selector of ["#nameless ", "#nameless-button", "#hidden-text"]) {
    assert.deepEqual(named(selector), ["(名前なし)", undefined]);
    assert.equal(inside(selector).name, null);
  }
  // 名前の参照先が画像だけのときは、その画像の代替テキストが名前になる。
  assert.deepEqual(named("#ref-button"), ["Print", "aria-labelledby"]);
  // visibility: hidden の中で visibility: visible に戻した文字は、名前になる。隠れたままの文字はならない。
  assert.deepEqual(named("#partly-visible"), ["Shown", "text"]);
  // 画像そのものがボタンのときは、画像の代替テキストが部品の名前になる。
  assert.deepEqual(named("#as-button"), ["Search", "image-alternative"]);
  assert.equal(inside("#as-button").name, "Search");
  assert.deepEqual(named("#bare-button"), ["(名前なし)", undefined]);
  // リンクにもボタンにも入っていない画像。
  assert.deepEqual(named("#alone"), [null, undefined]);
  assert.match(item.failWhen ?? "", /linkOrButtonNameFrom/);
  assert.match(item.failWhen ?? "", /\(名前なし\)/);
});

test("判断材料: 見出しとラベルの文字に、中の画像の代替テキストを含める", async () => {
  const result = await collectEvidence({ url: `${origin}/headings`, criteria: ["2.4.6", "2.4.4"], screenshot: false });
  const item = result.items.find((each) => each.id === "2.4.6")!;
  type Heading = { evidenceId: string; selector: string; text: string; following: string; nameFromAria?: string; imagesInside?: number; imagesWithoutTextAlternative?: number };
  // 材料の 1 件ごとに付く ID は、ここでは比べない。
  const headings = Object.fromEntries((item.evidence.headings as Heading[]).map(({ evidenceId: _id, selector, following: _following, ...rest }) => [selector, rest]));
  assert.deepEqual(headings["#pictured"], { level: "1", text: "Opening hours", imagesInside: 1 });
  // 代替テキストのない画像だけの見出しは、文字が空のままで、画像に代替がないことが分かる。
  assert.deepEqual(headings["#no-alt"], { level: "2", text: "", imagesInside: 1, imagesWithoutTextAlternative: 1 });
  // alt が空の画像と、支援技術から隠された画像は、何も足さない。
  assert.deepEqual(headings["#empty-alt"], { level: "2", text: "", imagesInside: 1, imagesWithoutTextAlternative: 1 });
  assert.deepEqual(headings["#hidden-image"], { level: "2", text: "", imagesInside: 1, imagesWithoutTextAlternative: 1 });
  assert.deepEqual(headings["#hidden-wrapper"], { level: "2", text: "", imagesInside: 1, imagesWithoutTextAlternative: 1 });
  assert.deepEqual(headings["#decorated"], { level: "2", text: "Staff", imagesInside: 1, imagesWithoutTextAlternative: 1 });
  assert.deepEqual(headings["#mixed"], { level: "2", text: "New Prices for 2026", imagesInside: 1 });
  assert.deepEqual(headings["#aria"], { level: "2", text: "", nameFromAria: "Opening hours", imagesInside: 1, imagesWithoutTextAlternative: 1 });
  assert.deepEqual(headings["#role"], { level: "2", text: "Where to find us", imagesInside: 1 });
  assert.match((item.evidence as { note: string }).note, /imagesWithoutTextAlternative/);

  type Label = { selector: string; label: string; visibleLabel?: string; imagesInside?: number; imagesWithoutTextAlternative?: number };
  const labels = Object.fromEntries((item.evidence.labels as Label[]).map((label) => [label.selector, label]));
  assert.equal(labels["#q"]?.label, "Search the site");
  // 画像は画面に見えているので、見えている部分が欠けたラベルとしては扱わない。
  assert.equal("visibleLabel" in labels["#q"]!, false);
  assert.equal(labels["#q"]?.imagesInside, 1);
  assert.deepEqual([labels["#n"]?.label, labels["#n"]?.imagesWithoutTextAlternative], ["", 1]);
  // 支援技術から隠された入れ物の中の画像は、ラベルの文字にならない。
  assert.deepEqual([labels["#w"]?.label, labels["#w"]?.imagesWithoutTextAlternative], ["", 1]);
  assert.deepEqual([labels["#t"]?.label, "imagesInside" in labels["#t"]!], ["Your name", false]);

  // リンクの前の見出しも、同じ文字で伝える。画像の代替テキストだけの見出しと、画像と文字が混じる見出しで確かめる。
  const links = result.items.find((each) => each.id === "2.4.4")!.evidence.links as { selector: string; headingBefore: string | null }[];
  const headingBefore = (selector: string): string | null | undefined => links.find((each) => each.selector === selector)?.headingBefore;
  assert.equal(headingBefore("#after-pictured"), "Opening hours");
  assert.equal(headingBefore("#after-mixed"), "New Prices for 2026");
  // 支援技術から隠された画像だけの見出しは、空の文字になる。
  assert.equal(headingBefore("#after"), "");

  // 画像のない見出しとラベルだけのページでは、材料の形は変わらない。
  const plain = await collectEvidence({ url: `${origin}/plain-headings`, criteria: ["2.4.6"], screenshot: false });
  assert.deepEqual(Object.keys(plain.items[0]!.evidence), ["headings", "headingsTotal", "headingsTruncated", "labels", "labelsTotal", "labelsTruncated"]);
  assert.deepEqual((plain.items[0]!.evidence.headings as Heading[]).map(({ evidenceId: _id, selector: _selector, following: _following, ...rest }) => rest), [{ level: "1", text: "Plain" }]);
});

test("判断材料: 画像が支援技術に届いているかを exposure で伝え、隠れた画像の代替テキストは name に入れない", async () => {
  const result = await collectEvidence({ url: `${origin}/exposure`, criteria: ["1.1.1"], screenshot: false });
  const item = result.items[0]!;
  type Image = { selector: string; exposure: string; name: string | null; unexposedName?: string };
  const images = Object.fromEntries((item.evidence.images as Image[]).map((image) => [image.selector, image]));
  assert.deepEqual([images["#shown"]!.exposure, images["#shown"]!.name], ["exposed", "Map of the park"]);
  assert.equal(images["#empty"]!.exposure, "decorative-by-author");
  assert.equal(images["#none-role"]!.exposure, "decorative-by-author");
  assert.deepEqual([images["#tucked"]!.exposure, images["#tucked"]!.name, images["#tucked"]!.unexposedName], ["hidden", null, "Opening hours"]);
  assert.equal(images["#bare-svg"]!.exposure, "unnamed-svg-canvas");
  assert.deepEqual([images["#named-svg"]!.exposure, images["#named-svg"]!.name], ["exposed", "Star"]);
  assert.match(item.failWhen ?? "", /exposure/);
});

test("判断材料: リンクの context は、リンクの前後の窓で切り、listitem の役割を持つ要素も入れ物として読む", async () => {
  const result = await collectEvidence({ url: `${origin}/window`, criteria: ["2.4.4"], screenshot: false });
  type Link = { selector: string; context?: string | null };
  const links = Object.fromEntries((result.items[0]!.evidence.links as Link[]).map((link) => [link.selector, link]));
  const far = links["#far"]!.context ?? "";
  assert.match(far, /Read the annual report for this year/);
  assert.ok(far.startsWith("…") && far.endsWith("…"), far);
  assert.ok(far.length < 200, String(far.length));
  assert.match(links["#in-item"]!.context ?? "", /Prices for 2026/);
  assert.match(result.items[0]!.failWhen ?? "", /href/);
});

test("判断材料: 段落の要素がないときは、文字を持つ末端の div をリンクの入れ物として読む", async () => {
  const result = await collectEvidence({ url: `${origin}/div-context`, criteria: ["2.4.4"], screenshot: false });
  type Link = { selector: string; context?: string | null };
  const links = Object.fromEntries((result.items[0]!.evidence.links as Link[]).map((link) => [link.selector, link]));
  assert.equal(links["#wai"]!.context, "Read more about the W3C WAI");
  // 中に別の段落を含む囲みは、入れ物にしない。別の段落の文字が文脈に入るため。
  assert.equal(links["#wrapped"]!.context ?? null, null);
  // リンクのほかに文字のない囲みも、入れ物にしない。
  assert.equal(links["#bare"]!.context ?? null, null);
});

test("文字の画像: 見える文字で同じ情報を示しているときの扱いを、1.4.5 と 1.4.9 で分けて伝える", async () => {
  const current = lang();
  try {
    for (const [next, met, notExcepted, purpose] of [
      ["ja", /見える文字でも示されているか \(示されていれば、.*1\.4\.5 は不適合にしない/, /1\.4\.5 と違い、.*例外にならない/, /並べ替えたり別の語に替えたりしても役割が変わらない/],
      ["en", /shown as visible text on the page, apart from the image \(if so, 1\.4\.5 does not fail/, /Unlike 1\.4\.5, it is not an exception/, /rearranged or replaced without changing their purpose/],
    ] as const) {
      setLang(next);
      const result = await collectEvidence({ url: `${origin}/exposure`, criteria: ["1.4.5", "1.4.9"], screenshot: false });
      const [aa, aaa] = ["1.4.5", "1.4.9"].map((id) => result.items.find((item) => item.id === id)!);
      assert.match(aa!.failWhen, met);
      assert.match(aaa!.failWhen, notExcepted);
      // 飾りかどうかは、alt の有無ではなく、WCAG の「純粋な装飾」の定義で決める。
      for (const item of [aa!, aaa!]) assert.match(item.failWhen, purpose);
    }
  } finally {
    setLang(current);
  }
});
