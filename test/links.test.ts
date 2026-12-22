import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { readdirSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { setLang } from "../packages/core/src/i18n.js";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { checkLinkPurpose } from "../packages/core/src/web/checks/links.js";

let server: Server;
let origin: string;

const page = (body: string): string => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Links</title>
<style>#icon::before { content: "Report "; }</style></head><body>${body}</body></html>`;
// 1 × 1 の、読み込める GIF (naturalWidth が 1 になる)。
const gif = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

const pages: Record<string, string> = {
  "/cases": page(`
    <section><a id="bare-more" href="#a">More</a></section>
    <section><a id="bare-click" href="#b">Click Here</a></section>
    <section><a id="bare-read" href="#c">read more</a></section>
    <section><a id="bare-details" href="#d">details</a></section>
    <section><a id="spaced" href="#e">  here  </a></section>
    <section><div id="role-link" role="link" tabindex="0">More</div></section>
    <section><a id="present" href="#f" role="presentation">more</a></section>
    <section><p>料金の説明は<a id="para" href="#g">こちら</a>をご覧ください。</p></section>
    <section><div id="sentence-wrap">See the description of <a id="sentence-link" href="#h">more</a>.</div></section>
    <section><p>Annual report. <a id="other-sentence" href="#i">more</a></p></section>
    <section><p>This product consists of several web pages.</p><p><a id="split-link" href="#j">more</a></p></section>
    <section><h2>Annual report</h2><a id="heading-link" href="#k">more</a></section>
    <section><ul><li>年次報告書<ul><li><a id="list-link" href="#l">詳細</a></li></ul></li></ul></section>
    <section><p>Ulysses</p><ul><li><a id="list-bare-link" href="#m">more</a></li></ul></section>
    <section><nav><a href="#n">Home</a> <a id="nav-more" href="#o">more</a></nav></section>
    <section><table><tr><th colspan="2">報告書</th></tr><tr><td><a id="table-more" href="#p">more</a></td><td>1MB</td></tr></table></section>
    <section><table><tr><td headers="missing"><a id="bad-headers-link" href="#q">more</a></td></tr></table></section>
    <section><p id="desc">2024 年の報告書</p><a id="described" href="#r" aria-describedby="desc">more</a></section>
    <section><span id="lab">Annual report</span><a id="by" href="#s" aria-labelledby="lab">more</a></section>
    <section><a id="labelled" href="#t" aria-label="Annual report">more</a></section>
    <section><a id="icon" href="#u">more</a></section>
    <section><a id="img-more" href="#v"><img alt="more" src="${gif}"></a></section>
    <section><a id="img-ok" href="#w"><img alt="Annual report" src="${gif}"></a></section>
    <section><a id="img-text" href="#x"><img alt="more" src="${gif}"> Annual report</a></section>
    <section><a id="empty-alt" href="#y"><img alt="" src="${gif}">more</a></section>
    <section><a id="hidden" href="#z" hidden>more</a></section>
    <section><a id="as-button" href="#aa" role="button">more</a></section>
    <section><a id="nohref">more</a></section>
    <div inert><a id="inert" href="#ab">more</a></div>
    <div id="host"></div>
    <script>
      const root = document.getElementById("host").attachShadow({ mode: "open" });
      root.innerHTML = '<a href="#ac">more</a>';
    </script>`),
  "/english": page(`<a id="bare" href="#a">More</a>`),
  "/headings": page(`
    <a id="before" href="#a">more</a>
    <main>
      <div class="card"><h3>Annual report 2024</h3><p>Results for the year.</p><a id="card" href="#b">more</a></div>
      <div class="card"><h3>こちら</h3><a id="same-words" href="#c">こちら</a></div>
      <section><h2>Downloads</h2><p><a id="first" href="#d">here</a></p><p><a id="second" href="#e">details</a></p></section>
      <section><h2>Annual report 2025</h2><p><a id="same-dest-1" href="#x">more</a></p><p><a id="same-dest-2" href="#x">details</a></p></section>
      <section><div role="heading" aria-level="2">Press releases</div><a id="role-heading" href="#f">read more</a></section>
      <section><h2><a id="inside" href="#g">more</a></h2></section>
      <section><h2>Contact</h2><p>Write to us <a id="with-context" href="#h">here</a>.</p></section>
    </main>
    <footer><a id="footer" href="#i">more</a></footer>`),
  "/none": page(`<a href="https://example.com/" role="button">more</a><a>here</a><a href="#a" style="display:none">read more</a>`),
  "/dialog": page(`<dialog id="d"><p>Read <a id="in" href="#a">more</a> inside.</p></dialog><a id="out" href="#b">more</a><script>document.getElementById("d").showModal();</script>`),
  "/area": page(`<img src="${gif}" usemap="#map" width="10" height="10" alt=""><map name="map"><area id="area" href="#a" alt="more" shape="rect" coords="0,0,10,10"></map>`),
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
  setLang("ja");
  server.close();
});

const source = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

test("テストとフィクスチャに埋め込んだ GIF は、壊れた画像ではなく、読み込める画像になっている", async () => {
  // 画像を読めないと、ブラウザは代わりに代替テキストと壊れた画像の印を描く。画像についてのテストが、壊れた画像を試すことになる。
  // 次のフィクスチャは、壊れた GIF のまま残している (このフィクスチャを直す指摘はまだない)。
  const knownBroken = new Set(["md3-moving.html", "md3-site-ok.html", "rv-link-labelledby.html", "script-links/listener-different.html"]);
  const root = new URL("../../test/", import.meta.url);
  const found = new Map<string, string>();
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.(ts|html)$/.test(entry.name)) continue;
    const file = new URL(`${entry.parentPath.slice(root.pathname.length)}/${entry.name}`.replace(/^\//, ""), root);
    const name = file.pathname.slice(new URL("fixtures/", root).pathname.length);
    if (knownBroken.has(name)) continue;
    for (const [uri] of readFileSync(file, "utf8").matchAll(/data:image\/gif;base64,[A-Za-z0-9+/=]+/g)) found.set(uri, file.pathname.slice(root.pathname.length));
  }
  assert.ok(found.has(gif), "このファイルの GIF が見つからない");
  const browser = await chromium.launch();
  try {
    const opened = await browser.newPage();
    for (const [uri, file] of found) {
      const width = await opened.evaluate((src) => new Promise<number>((resolve) => {
        const image = new Image();
        image.onload = () => resolve(image.naturalWidth);
        image.onerror = () => resolve(0);
        image.src = src;
      }), uri);
      assert.ok(width > 0, `${file}: ${uri}`);
    }
  } finally {
    await browser.close();
  }
});

test("決まった文言の一覧は、判断材料と同じ", () => {
  const pattern = /const GENERIC = (\/\^.*\$\/i);/;
  const links = pattern.exec(source("packages/core/src/web/checks/links.ts"))?.[1];
  const evidence = pattern.exec(source("packages/core/src/web/evidence.ts"))?.[1];
  // どちらかで見つからなければ、undefined どうしを比べて通ってしまう。
  assert.ok(links, "links.ts に GENERIC が見つからない");
  assert.ok(evidence, "evidence.ts に GENERIC が見つからない");
  assert.equal(links, evidence);
});

test("決まった文言のリンクは、文脈が無いとき不適合にし、文脈があるときは 2.4.9 だけを不適合にする", async () => {
  const result = await checkLinkPurpose({ url: `${origin}/cases` });
  assert.equal(result.check, "link_purpose");
  assert.deepEqual(result.checked, ["2.4.4", "2.4.9"]);
  assert.equal(result.data?.applicable, true);
  const kinds = (selector: string): string[] =>
    result.findings
      .filter((finding) => finding.selector === selector)
      .map((finding) => `${finding.sc.id}:${finding.severity}`)
      .sort();
  const both = ["2.4.4:fail", "2.4.9:fail"];
  const alone = ["2.4.9:fail"];
  for (const selector of ["#bare-more", "#bare-click", "#bare-read", "#bare-details", "#spaced", "#role-link", "#present", "#split-link", "#list-bare-link", "#nav-more", "#img-more", "#empty-alt"]) {
    assert.deepEqual(kinds(selector), both, selector);
  }
  // 見出しの範囲は、その見出しの区分の中に限る。後ろの区分にある文脈のないリンクは、この見出しの下に数えない。
  // 見出しの下のリンクはこれだけなので、見出しとあわせて目的を示す達成方法 (H80) があり、2.4.4 は要確認にする。
  assert.deepEqual(kinds("#heading-link"), ["2.4.4:review", "2.4.9:fail"]);
  assert.equal(result.findings.find((finding) => finding.selector === "#heading-link" && finding.sc.id === "2.4.4")?.details?.heading, "Annual report");
  for (const selector of ["#para", "#sentence-link", "#other-sentence", "#list-link", "#table-more", "#described"]) {
    assert.deepEqual(kinds(selector), alone, selector);
  }
  assert.deepEqual(kinds("#bad-headers-link"), ["2.4.4:review", "2.4.9:fail"]);
  assert.deepEqual(kinds("#icon"), ["2.4.4:review", "2.4.9:review"]);
  for (const selector of ["#by", "#labelled", "#img-ok", "#img-text", "#hidden", "#as-button", "#nohref", "#inert"]) {
    assert.deepEqual(kinds(selector), [], selector);
  }
  const shadow = result.findings.filter((finding) => (finding.details?.uncertain as string[] | undefined)?.includes("shadow"));
  assert.deepEqual(
    shadow.map((finding) => `${finding.sc.id}:${finding.severity}`).sort(),
    ["2.4.4:review", "2.4.9:review"],
  );
  const known = new Set([
    "#bare-more", "#bare-click", "#bare-read", "#bare-details", "#spaced", "#role-link", "#present", "#split-link", "#heading-link", "#list-bare-link", "#nav-more", "#img-more", "#empty-alt",
    "#para", "#sentence-link", "#other-sentence", "#list-link", "#table-more", "#described", "#bad-headers-link", "#icon",
  ]);
  const unexpected = result.findings.filter((finding) => !known.has(finding.selector) && !(finding.details?.uncertain as string[] | undefined)?.includes("shadow"));
  assert.deepEqual(unexpected.map((finding) => finding.selector), []);
  assert.match(result.findings.find((finding) => finding.selector === "#bare-more" && finding.sc.id === "2.4.4")?.message ?? "", /文脈がありません/);
  assert.match(result.findings.find((finding) => finding.selector === "#para" && finding.sc.id === "2.4.9")?.message ?? "", /文言だけで/);
});

test("英語の文面には、ページの文言以外の日本語を混ぜない", async () => {
  setLang("en");
  try {
    const result = await checkLinkPurpose({ url: `${origin}/english` });
    assert.deepEqual(
      result.findings.map((finding) => [finding.sc.id, finding.severity, finding.selector]),
      [
        ["2.4.4", "fail", "#bare"],
        ["2.4.9", "fail", "#bare"],
      ],
    );
    const text = result.findings.map((finding) => finding.message).join("\n");
    assert.match(text, /generic phrase/);
    assert.match(text, /No context was found/);
    assert.match(text, /link text alone/);
    assert.equal(/[ぁ-んァ-ヶ一-龠]/.test(text), false);
  } finally {
    setLang("ja");
  }
});

test("直前の見出しがそのリンクだけの目的を補いうるときは、2.4.4 を不適合にせず要確認にする", async () => {
  const result = await checkLinkPurpose({ url: `${origin}/headings` });
  const kinds = (selector: string): string[] =>
    result.findings
      .filter((finding) => finding.selector === selector)
      .map((finding) => `${finding.sc.id}:${finding.severity}`)
      .sort();
  // 見出しの下にある、ただ一つの決まった文言のリンク。見出しは文脈に数えないが、見出しとあわせて目的を示す達成方法 (H80) がある。
  assert.deepEqual(kinds("#card"), ["2.4.4:review", "2.4.9:fail"]);
  assert.deepEqual(kinds("#role-heading"), ["2.4.4:review", "2.4.9:fail"]);
  const card = result.findings.find((finding) => finding.selector === "#card" && finding.sc.id === "2.4.4")!;
  assert.match(card.message, /直前の見出し「Annual report 2024」/);
  assert.equal(card.details?.heading, "Annual report 2024");
  // 見出しより前、見出しがリンクと同じ文言だけ、同じ見出しの下にいくつもある (行き先は別)、見出しの中にある、別の領域にある。どれも不適合のまま。
  for (const selector of ["#before", "#same-words", "#first", "#second", "#inside", "#footer"]) {
    assert.deepEqual(kinds(selector), ["2.4.4:fail", "2.4.9:fail"], selector);
  }
  // 同じ見出しの下にいくつあっても、行き先がフラグメントまで含めて完全に同じなら、見出しで目的が分かるかもしれないので要確認にする。
  assert.deepEqual(kinds("#same-dest-1"), ["2.4.4:review", "2.4.9:fail"]);
  assert.deepEqual(kinds("#same-dest-2"), ["2.4.4:review", "2.4.9:fail"]);
  // 文に文脈があれば、見出しは見ない。
  assert.deepEqual(kinds("#with-context"), ["2.4.9:fail"]);
  assert.equal(result.findings.find((finding) => finding.selector === "#with-context")?.details?.heading, undefined);

  setLang("en");
  try {
    const english = await checkLinkPurpose({ url: `${origin}/headings` });
    const message = english.findings.find((finding) => finding.selector === "#card" && finding.sc.id === "2.4.4")!.message;
    assert.match(message, /Check whether the preceding heading "Annual report 2024" makes the purpose clear/);
  } finally {
    setLang("ja");
  }
});

test("リンクが無ければ該当せず、隠したリンクや別の役割は数えない", async () => {
  const result = await checkLinkPurpose({ url: `${origin}/none` });
  assert.equal(result.data?.applicable, false);
  assert.deepEqual(result.findings, []);
});

test("開いているダイアログの外にあるリンクは、アクセシビリティツリーに無いので出さない", async () => {
  const result = await checkLinkPurpose({ url: `${origin}/dialog` });
  assert.deepEqual(
    result.findings.map((finding) => [finding.selector, finding.sc.id, finding.severity]),
    [["#in", "2.4.9", "fail"]],
  );
});

test("画像マップの area も、名前が決まった文言なら不適合にする", async () => {
  const result = await checkLinkPurpose({ url: `${origin}/area` });
  assert.deepEqual(
    result.findings.map((finding) => [finding.selector, finding.sc.id, finding.severity]).sort(),
    [
      ["#area", "2.4.4", "fail"],
      ["#area", "2.4.9", "fail"],
    ],
  );
});

test("監査では、文脈の無い決まった文言を 2.4.4 の不適合にする", async () => {
  const result = await auditPage({ url: `${origin}/english` });
  assert.equal(result.criteria.find((criterion) => criterion.id === "2.4.4")?.status, "fail");
  assert.equal(result.conformance.verdict, "nonconformant");
});
