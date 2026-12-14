import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { collectEvidence } from "../packages/core/src/web/evidence.js";
import { MAX_CLICKED_LINKS, safeToOpen, scriptDestination } from "../packages/core/src/web/scriptLinks.js";

// スクリプトで移動するリンク (href のない role="link" など) の行き先が、判断材料に入ることを確かめる。

const fixtures = new URL("../../test/fixtures/script-links/", import.meta.url);
let server: Server;
let base: string;
/** サーバーに届いた要求のパス */
const requested: string[] = [];

before(async () => {
  server = createServer((req, res) => {
    const name = new URL(req.url ?? "/", "http://x").pathname.slice(1);
    requested.push(name);
    readFile(new URL(name, fixtures))
      .then((body) => res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body))
      .catch(() => res.writeHead(404).end());
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});

after(() => {
  server.close();
});

type Link = {
  selector: string;
  name: string;
  href: string | null;
  url: string | null;
  urlFrom?: string;
  fragment?: string;
  clickTried?: boolean;
  destination?: { title: string; mainContent: string; mainTextComparedWithOthers?: string };
};
const collect = async (name: string, criterion = "2.4.4"): Promise<{ links: Record<string, Link>; evidence: Record<string, unknown> }> => {
  const result = await collectEvidence({ url: `${base}${name}`, criteria: [criterion], screenshot: false });
  const evidence = result.items[0]!.evidence;
  return { links: Object.fromEntries((evidence.links as Link[]).map((link) => [link.selector, link])), evidence };
};

test("スクリプトのリンク: 属性の文字から、よくある形の行き先を読む", () => {
  const page = "https://example.com/dir/page.html?q=1";
  const read = (code: string): string | null => scriptDestination(code, page);
  assert.equal(read("location='/a/index.html'"), "https://example.com/a/index.html");
  assert.equal(read('location.href = "b.html"; return false;'), "https://example.com/dir/b.html");
  assert.equal(read("window.location='https://other.example/x'"), "https://other.example/x");
  assert.equal(read("document.location = `c.html`"), "https://example.com/dir/c.html");
  assert.equal(read("window.location.href='d.html'"), "https://example.com/dir/d.html");
  assert.equal(read("location.assign('e.html')"), "https://example.com/dir/e.html");
  assert.equal(read("window.location.replace( 'f.html' )"), "https://example.com/dir/f.html");
  assert.equal(read("window.open('g.html', '_blank')"), "https://example.com/dir/g.html");
  assert.equal(read("open('h.html')"), "https://example.com/dir/h.html");
  assert.equal(read("event.preventDefault(); if (ok) { location.href='i.html' }"), "https://example.com/dir/i.html");
  // 同じ文書の中への移動。
  assert.equal(read("document.location+='#desc'"), "https://example.com/dir/page.html?q=1#desc");
  assert.equal(read("location.hash='part'"), "https://example.com/dir/page.html?q=1#part");
  assert.equal(read("location.hash = '#part'"), "https://example.com/dir/page.html?q=1#part");
});

test("スクリプトのリンク: 文字列がそのまま書かれていない行き先は、読まない", () => {
  const read = (code: string): string | null => scriptDestination(code, "https://example.com/dir/page.html");
  // 連結、変数、関数の呼び出し、テンプレートの埋め込み。
  assert.equal(read("location='/items/' + id"), null);
  assert.equal(read("location.href = target"), null);
  assert.equal(read("go('/a.html')"), null);
  assert.equal(read("location = `/items/${id}`"), null);
  assert.equal(read("window.open(url)"), null);
  assert.equal(read("location.assign('/a/'.concat(id))"), null);
  // 比較は、代入ではない。
  assert.equal(read("if (location.href == '/a.html') done()"), null);
  // ほかのものの location や open は、ページの移動ではない。
  assert.equal(read("map.location='/a.html'"), null);
  assert.equal(read("xhr.open('/a.html')"), null);
  // 行き先が 1 つに決まらない。
  assert.equal(read("if (a) location='/a.html'; else location='/b.html'"), null);
  assert.equal(read("location='javascript:alert(1)'"), null);
  assert.equal(read(""), null);
  // 同じ行き先が 2 回書かれているのは、1 つに決まる。
  assert.equal(read("if (a) location='/a.html'; else location.assign('/a.html')"), "https://example.com/a.html");
});

test("スクリプトのリンク: 読めない移動が混じっている処理からは、行き先を読まない", () => {
  const read = (code: string): string | null => scriptDestination(code, "https://example.com/dir/page.html");
  // 読めた行き先のほかに、変数で決まる行き先がある。
  assert.equal(read("if (isMobile) location='/m/a'; else location=desktopUrl;"), null);
  assert.equal(read("location='/a'; window.open(other)"), null);
  assert.equal(read("location.href='/a'; location.assign(next)"), null);
  // 開いたウィンドウを、あとから別の場所へ移動させる。
  assert.equal(read("var w = window.open('/a','_blank'); w.location='/b'"), null);
  assert.equal(read("var w = window.open('/a'); w.location.href = other"), null);
  // 履歴の書き換え、フォームの送信、ほかの要素を押す処理が続く。
  assert.equal(read("location.hash='x'; history.pushState({}, '', next)"), null);
  assert.equal(read("window.open('/a'); document.forms[0].submit()"), null);
  // 文書の場所でないものは、行き先にしない。
  assert.equal(read("window.open('about:blank')"), null);
  assert.equal(read("location='mailto:someone@example.com'"), null);
  // 移動でない処理が続くだけなら、読む。
  assert.equal(read("track('contact'); location.href='/a'; return false;"), "https://example.com/a");
  assert.equal(read("if (location.pathname !== '/a') location.href='/a'"), "https://example.com/a");
});

test("スクリプトのリンク: ページ内の位置だけを変える形は、base 要素があっても、ページの URL を基準にする", async () => {
  const page = "https://example.com/dir/page.html";
  const read = (code: string): string | null => scriptDestination(code, "https://example.com/sub/", page);
  assert.equal(read("location.hash='one'"), `${page}#one`);
  assert.equal(read("document.location+='#two'"), `${page}#two`);
  // 別の文書への移動は、base 要素の URL を基準にする。
  assert.equal(read("location='a.html'"), "https://example.com/sub/a.html");
  requested.length = 0;
  const { links } = await collect("base-element.html");
  assert.equal(links["#a"]?.url, `${base}base-element.html`);
  assert.equal(links["#a"]?.fragment, "#one");
  assert.equal(links["#b"]?.url, `${base}base-element.html`);
  assert.equal(links["#b"]?.fragment, "#two");
  assert.equal(links["#c"]?.url, `${base}sub/target-a.html`);
  assert.deepEqual(requested.filter((name) => name.startsWith("sub")), []);
});

test("スクリプトのリンク: 読めない移動が混じる onclick は、押して行き先を確かめる", async () => {
  requested.length = 0;
  const { links } = await collect("onclick-unreadable.html");
  assert.equal(links["#a"]?.url, `${base}target-a.html`);
  assert.equal(links["#a"]?.urlFrom, "onclick");
  // 画面の幅で行き先が分かれる。読めた行き先ではなく、押したときに向かった先になる。
  assert.equal(links["#b"]?.url, `${base}target-b.html`);
  assert.equal(links["#b"]?.urlFrom, "click-probe");
  assert.match(links["#b"]!.destination!.mainContent, /Complaints office/);
  // 空のウィンドウを開いてから移動させるリンクの行き先は、about:blank ではなく、移動させた先になる。
  for (const selector of ["#c", "#d"]) {
    assert.equal(links[selector]?.url, `${base}hit-blank-${selector.slice(1)}`);
    assert.equal(links[selector]?.urlFrom, "click-probe");
  }
  // 押したときの移動は、サーバーに届いていない。届いたのは、内容を比べるための 1 回ずつだけ。
  assert.deepEqual(requested.filter((name) => name.startsWith("hit-")).sort(), ["hit-blank-c", "hit-blank-d"]);
});

test("スクリプトのリンク: onclick に書かれた行き先が同じなら、同じ url になり、行き先のページは開かない", async () => {
  for (const criterion of ["2.4.4", "2.4.9"]) {
    const { links, evidence } = await collect("onclick-same.html", criterion);
    for (const selector of ["#a", "#b", "#c"]) {
      assert.equal(links[selector]?.url, `${base}target-a.html`, selector);
      assert.equal(links[selector]?.urlFrom, "onclick", selector);
      assert.equal(links[selector]?.destination, undefined);
    }
    assert.equal(links["#a"]?.href, null);
    // javascript: の href は、そのまま返す。行き先は、その中の文字から読む。
    assert.equal(links["#d"]?.href, "javascript:location.replace('target-a.html')");
    assert.equal(links["#d"]?.url, `${base}target-a.html`);
    assert.equal(links["#d"]?.urlFrom, "href-script");
    assert.equal(evidence.openedDestinations, undefined);
    assert.match(String(evidence.scriptLinksNote), /urlFrom/);
    // href のあるリンクは、これまでと同じ。urlFrom は付かない。
    assert.equal(links["#e"]?.url, `${base}target-b.html`);
    assert.deepEqual(
      Object.keys(JSON.parse(JSON.stringify(links["#e"])) as object).filter((key) => ["urlFrom", "clickTried", "fragment", "scripts"].includes(key)),
      [],
    );
    // 行き先を読むための文字は、材料に入れない。
    assert.ok(!("scripts" in links["#a"]!));
    assert.deepEqual(Object.keys(JSON.parse(JSON.stringify(links["#a"])) as object).slice(0, 6), ["evidenceId", "selector", "name", "href", "url", "urlFrom"]);
  }
});

test("スクリプトのリンク: onclick に書かれた行き先が違えば、href のリンクと同じように行き先を読んで比べる", async () => {
  const { links, evidence } = await collect("onclick-different.html");
  assert.equal(links["#a"]?.url, `${base}target-a.html`);
  assert.equal(links["#b"]?.url, `${base}target-b.html`);
  assert.deepEqual([links["#a"]?.urlFrom, links["#b"]?.urlFrom], ["onclick", "onclick"]);
  assert.match(links["#a"]!.destination!.mainContent, /Sales office/);
  assert.match(links["#b"]!.destination!.mainContent, /Complaints office/);
  assert.equal(links["#a"]!.destination!.mainTextComparedWithOthers, "wording-differs");
  assert.deepEqual(evidence.openedDestinations, [`${base}target-a.html`, `${base}target-b.html`]);
  // 同じ文書の中への移動は、url がこのページになり、位置は fragment に入る。
  assert.equal(links["#c"]?.url, `${base}onclick-different.html`);
  assert.equal(links["#c"]?.fragment, "#notes");
  assert.equal(links["#c"]?.urlFrom, "onclick");
});

test("スクリプトのリンク: addEventListener で移動するリンクは、押して行き先を確かめる。材料を集めるページは変わらない", async () => {
  const others = ["1.1.1", "2.4.2", "2.4.6"];
  const url = `${base}listener-different.html`;
  const withoutProbe = await collectEvidence({ url, criteria: others, screenshot: false });
  requested.length = 0;
  const withProbe = await collectEvidence({ url, criteria: [...others, "2.4.4"], screenshot: false });
  const links = Object.fromEntries((withProbe.items.find((item) => item.id === "2.4.4")!.evidence.links as Link[]).map((link) => [link.selector, link]));
  assert.equal(links["#a"]?.url, `${base}target-a.html`);
  assert.equal(links["#b"]?.url, `${base}target-b.html`);
  assert.deepEqual([links["#a"]?.urlFrom, links["#b"]?.urlFrom], ["click-probe", "click-probe"]);
  // 行き先が分かったので、href のリンクと同じように、行き先の内容を比べる。
  assert.match(links["#a"]!.destination!.mainContent, /Sales office/);
  assert.match(links["#b"]!.destination!.mainContent, /Complaints office/);
  // 押すと文言とタイトルを書き換えるページだが、材料は、押していないページから集めている。
  assert.deepEqual([links["#a"]?.name, links["#b"]?.name], ["Details", "Details"]);
  // 同じ文言のリンクがほかにないリンクは、押さない。
  assert.equal(links["#c"]?.urlFrom, "not-found");
  assert.equal(links["#c"]?.clickTried, false);
  assert.equal(links["#c"]?.url, null);
  // ほかの達成基準の材料は、押して確かめなかったときと同じ。
  for (const id of others) {
    assert.deepEqual(withProbe.items.find((item) => item.id === id)?.evidence, withoutProbe.items.find((item) => item.id === id)?.evidence, id);
  }
});

test("スクリプトのリンク: 押して始まった移動は、要求を送る前に取り消す", async () => {
  requested.length = 0;
  const { links, evidence } = await collect("listener-same.html", "2.4.9");
  for (const selector of ["#a", "#b"]) {
    assert.equal(links[selector]?.url, `${base}target-a.html`);
    assert.equal(links[selector]?.urlFrom, "click-probe");
  }
  // 行き先が同じなので、行き先のページは開かない。押したときの移動も、サーバーには届いていない。
  assert.equal(evidence.openedDestinations, undefined);
  assert.deepEqual(requested.filter((name) => name.startsWith("target-")), []);
});

test("スクリプトのリンク: 押しても移動しないリンクは、行き先が見つからなかったと伝える", async () => {
  const { links, evidence } = await collect("listener-nothing.html");
  for (const selector of ["#a", "#b"]) {
    assert.equal(links[selector]?.url, null);
    assert.equal(links[selector]?.urlFrom, "not-found");
    assert.equal(links[selector]?.clickTried, true);
    assert.equal(links[selector]?.name, "More");
  }
  // 削除のような文言のリンクは、押さない。
  for (const selector of ["#c", "#d"]) {
    assert.equal(links[selector]?.urlFrom, "not-found");
    assert.equal(links[selector]?.clickTried, false);
  }
  assert.match(String(evidence.scriptLinksNote), /not-found/);
});

test("スクリプトのリンク: 新しいウィンドウを開くリンクは、開こうとした先を行き先にする", async () => {
  requested.length = 0;
  const { links } = await collect("listener-popup.html");
  assert.equal(links["#a"]?.url, `${base}target-a.html`);
  assert.equal(links["#b"]?.url, `${base}target-b.html`);
  assert.deepEqual([links["#a"]?.urlFrom, links["#b"]?.urlFrom], ["click-probe", "click-probe"]);
  assert.match(links["#b"]!.destination!.mainContent, /Complaints office/);
  // 行き先のページを読んだのは、内容を比べるための 1 回ずつだけ。押したときに開いたウィンドウは、読み込んでいない。
  assert.deepEqual(requested.filter((name) => name.startsWith("target-")).sort(), ["target-a.html", "target-b.html"]);
});

test("スクリプトのリンク: 同じ文書の中で移動するリンクも、押したあとの URL から行き先が分かる", async () => {
  const { links } = await collect("listener-same-document.html");
  assert.equal(links["#a"]?.url, `${base}target-a.html`);
  assert.equal(links["#a"]?.urlFrom, "click-probe");
  // 1 つめを押して URL が変わったあとも、ページを開き直して、2 つめを確かめる。
  assert.equal(links["#b"]?.url, `${base}listener-same-document.html`);
  assert.equal(links["#b"]?.fragment, "#part");
  assert.equal(links["#b"]?.urlFrom, "click-probe");
});

test("スクリプトのリンク: 押すリンクの数には上限がある", async () => {
  const { links } = await collect("listener-cap.html");
  const all = Object.values(links);
  assert.equal(all.length, 6);
  assert.equal(all.filter((link) => link.urlFrom === "click-probe").length, MAX_CLICKED_LINKS);
  const rest = all.filter((link) => link.urlFrom === "not-found");
  assert.equal(rest.length, 6 - MAX_CLICKED_LINKS);
  for (const link of rest) assert.equal(link.clickTried, false);
});

test("スクリプトのリンク: 行き先を確かめるページを開けなくても、材料は返る", async () => {
  // 2 回めの読み込みだけを失敗させる。材料を集めるページは読めて、押して確かめるページは読めない。
  let loads = 0;
  const flaky = createServer((req, res) => {
    loads++;
    if (loads > 1) return res.writeHead(500).end("error");
    readFile(new URL("listener-different.html", fixtures))
      .then((body) => res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body))
      .catch(() => res.writeHead(404).end());
  });
  await new Promise<void>((resolve) => flaky.listen(0, "127.0.0.1", resolve));
  try {
    const result = await collectEvidence({ url: `http://127.0.0.1:${(flaky.address() as AddressInfo).port}/page.html`, criteria: ["2.4.4"], screenshot: false });
    const links = result.items[0]!.evidence.links as Link[];
    assert.deepEqual(links.map((link) => link.urlFrom), ["not-found", "not-found", "not-found"]);
    assert.deepEqual(links.map((link) => link.url), [null, null, null]);
  } finally {
    flaky.close();
  }
});

test("スクリプトのリンク: 押したときの処理が返らなくても、材料は返る", async () => {
  requested.length = 0;
  const started = Date.now();
  const { links } = await collect("handler-hangs.html");
  assert.ok(Date.now() - started < 30_000, `${Date.now() - started} ms`);
  assert.deepEqual([links["#a"]?.urlFrom, links["#b"]?.urlFrom], ["not-found", "not-found"]);
  // 1 つめで待つのをやめて、2 つめは押していない。
  assert.deepEqual([links["#a"]?.clickTried, links["#b"]?.clickTried], [true, false]);
  assert.ok(!requested.includes("hit-hang-b"));
});

test("スクリプトのリンク: 前に押したリンクがページを変えても、押さないと決めたリンクは押さない", async () => {
  requested.length = 0;
  const { links } = await collect("dom-shift.html");
  const all = Object.values(links);
  assert.deepEqual(all.map((link) => link.name), ["Hide", "Hide", "Delete account"]);
  assert.deepEqual(all.map((link) => link.clickTried), [true, true, false]);
  assert.deepEqual(requested.filter((name) => name.startsWith("hit-")), []);
});

test("スクリプトのリンク: 押すページの要素が、材料を集めたときと違う文言なら、押さない", async () => {
  // 2 回めの読み込みでは、同じ位置に別の文言のリンクがある。
  const page = (first: string): string =>
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Script links</title></head><body><h1>Script links</h1><p><span role="link" tabindex="0">${first}</span> <span role="link" tabindex="0">More</span></p><script>for (const el of document.querySelectorAll("[role=link]")) el.addEventListener("click", () => { new Image().src = "/hit-" + encodeURIComponent(el.textContent); });</script></body></html>`;
  let loads = 0;
  const hits: string[] = [];
  const changing = createServer((req, res) => {
    if (req.url?.startsWith("/hit-")) {
      hits.push(req.url);
      return res.writeHead(204).end();
    }
    loads++;
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page(loads > 1 ? "Delete account" : "More"));
  });
  await new Promise<void>((resolve) => changing.listen(0, "127.0.0.1", resolve));
  try {
    const result = await collectEvidence({ url: `http://127.0.0.1:${(changing.address() as AddressInfo).port}/page.html`, criteria: ["2.4.4"], screenshot: false });
    const links = result.items[0]!.evidence.links as Link[];
    assert.deepEqual(links.map((link) => link.name), ["More", "More"]);
    // 1 つめは、文言が変わっていたので押していない。2 つめは、同じ文言のままなので押した。
    assert.deepEqual(links.map((link) => link.clickTried), [false, true]);
    assert.deepEqual(hits, ["/hit-More"]);
  } finally {
    changing.close();
  }
});

test("スクリプトのリンク: 空のまま開いて、あとから移動させるウィンドウは、開かせずに行き先だけを記録する", async () => {
  requested.length = 0;
  const { links } = await collect("popup-late.html");
  for (const selector of ["#a", "#b"]) {
    assert.equal(links[selector]?.url, `${base}hit-popup-${selector.slice(1)}`);
    assert.equal(links[selector]?.urlFrom, "click-probe");
  }
  // 押したときの移動は、サーバーに届いていない。届いたのは、内容を比べるための 1 回ずつだけ。
  assert.deepEqual(requested.filter((name) => name.startsWith("hit-")).sort(), ["hit-popup-a", "hit-popup-b"]);
});

test("スクリプトのリンク: フォームの送信で開いたウィンドウは、リンクの行き先にしない", async () => {
  requested.length = 0;
  const { links, evidence } = await collect("popup-post.html");
  for (const selector of ["#a", "#b"]) {
    assert.equal(links[selector]?.url, null);
    assert.equal(links[selector]?.urlFrom, "not-found");
    assert.equal(links[selector]?.clickTried, true);
  }
  assert.equal(evidence.openedDestinations, undefined);
  assert.deepEqual(requested.filter((name) => name.startsWith("hit-")), []);
});

test("スクリプトのリンク: スクリプトから得た行き先のうち、操作になりかねない URL は開かない", async () => {
  assert.equal(safeToOpen("https://example.com/cart/add?item=a"), false);
  assert.equal(safeToOpen("https://example.com/account?action=delete"), false);
  assert.equal(safeToOpen("https://example.com/logout"), false);
  assert.equal(safeToOpen("https://example.com/address/tokyo.html"), true);
  assert.equal(safeToOpen("https://example.com/articles?id=3"), true);
  assert.equal(safeToOpen("not a url"), false);
  requested.length = 0;
  const { links, evidence } = await collect("action-url.html");
  // 行き先は分かるが、開いていないので、destination はない。
  assert.equal(links["#a"]?.url, `${base}cart/add?item=a`);
  assert.equal(links["#b"]?.url, `${base}cart/add?item=b`);
  assert.deepEqual([links["#a"]?.urlFrom, links["#b"]?.urlFrom], ["click-probe", "click-probe"]);
  assert.equal(links["#c"]?.url, `${base}account/delete?id=1`);
  assert.deepEqual([links["#c"]?.urlFrom, links["#d"]?.urlFrom], ["onclick", "onclick"]);
  for (const selector of ["#a", "#b", "#c", "#d"]) assert.equal(links[selector]?.destination, undefined, selector);
  assert.equal(evidence.openedDestinations, undefined);
  assert.deepEqual(requested.filter((name) => name.startsWith("cart") || name.startsWith("account")), []);
  assert.match(String(evidence.scriptLinksNote), /開くと操作になりかねない url/);
});

test("スクリプトのリンク: 行き先の分かっているリンクで不適合が分かるなら、行き先の見つからないリンクがあっても unsure にしない", async () => {
  for (const criterion of ["2.4.4", "2.4.9"]) {
    const result = await collectEvidence({ url: `${base}three-links.html`, criteria: [criterion], screenshot: false });
    const item = result.items[0]!;
    const links = Object.fromEntries((item.evidence.links as Link[]).map((link) => [link.selector, link]));
    assert.match(links["#a"]!.destination!.mainContent, /Sales office/);
    assert.match(links["#b"]!.destination!.mainContent, /Complaints office/);
    assert.equal(links["#c"]?.urlFrom, "not-found");
    assert.match(item.unsureWhen ?? "", /行き先の分かっているものを先に比べる。それらの行き先が利用者に同じものを与えないと分かれば、不適合にする。/);
    assert.doesNotMatch(item.unsureWhen ?? "", /不適合ではなく unsure にする/);
  }
});
