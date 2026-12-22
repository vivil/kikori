import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { readAxeResults, checkAxe } from "../packages/core/src/web/checks/axe.js";
import { checkExtraReviews } from "../packages/core/src/web/checks/extraReviews.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { checkLinkPurpose } from "../packages/core/src/web/checks/links.js";
import { comparePages, takeSnapshot, type PageSnapshot } from "../packages/core/src/web/checks/site.js";
import { probeTimeLimits } from "../packages/core/src/web/timing.js";
import type { CheckResult, Finding } from "../packages/core/src/types.js";

const fixtures = new URL("../../test/fixtures/", import.meta.url);
const fixture = (name: string): string => new URL(name, fixtures).href;
const of = (result: CheckResult, sc: string, selector?: string): Finding[] => result.findings.filter((f) => f.sc.id === sc && (selector === undefined || f.selector === selector));

let server: Server;
let origin: string;
before(async () => {
  // サイトの比較は同じオリジンのページで行うので、フィクスチャを HTTP で配信する。
  server = createServer(async (req, res) => {
    try {
      const body = await readFile(new URL(`.${new URL(req.url ?? "/", "http://x").pathname}`, fixtures));
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

test("1.4.11: 要確認の欄が先に多くあっても、後ろの確かな不適合を落とさず、上限で切ったことを補足に書く", async () => {
  const result = await checkInteraction({ url: fixture("rv-int-boundary-cap.html") });
  assert.deepEqual(of(result, "1.4.11", "#late").map((f) => f.severity), ["fail"]);
  const reviews = of(result, "1.4.11").filter((f) => f.severity === "review");
  assert.equal(reviews.length, 15);
  assert.match((result.notes ?? []).join("\n"), /1\.4\.11.*16 件/);
});

test("3.3.8: 貼り付けを取り消すだけの欄は、不適合ではなく要確認にし、取り消したことを詳細に書く", async () => {
  const result = await checkInteraction({ url: fixture("rv-int-paste.html") });
  const found = of(result, "3.3.8", "#pw");
  assert.deepEqual(found.map((f) => f.severity), ["review"]);
  assert.equal(found[0]?.details?.pasteIntercepted, true);
  assert.ok(result.checked.includes("3.3.8"));
});

test("3.2.2: 欄に結び付いた説明がなくても、値を変えると移る欄は、不適合ではなく要確認にする", async () => {
  const result = await checkInteraction({ url: fixture("rv-int-onchange.html") });
  const found = of(result, "3.2.2", "#lang");
  assert.deepEqual(found.map((f) => f.severity), ["review"]);
  assert.equal(found[0]?.details?.description, undefined);
  assert.match(found[0]!.message, /近く/);
});

test("1.4.13: 同時に現れた別の要素ではなく、部品のそばに現れた内容へポインタを動かす", async () => {
  const result = await checkInteraction({ url: fixture("rv-int-hover-nearest.html") });
  // ホバーで現れた内容を見つけている。見つけていなければ、下の「指摘がない」は何も確かめていない。
  assert.equal(result.data?.hoverContentFound, 1);
  assert.deepEqual(of(result, "1.4.13").map((f) => `${f.severity} ${f.details?.content}`), []);
  assert.ok(result.checked.includes("1.4.13"));
});

test("1.4.13: ホバーで現れる内容を上限で試すのをやめたら、補足を書き、1.4.13 を確かめたことにしない", async () => {
  const result = await checkInteraction({ url: fixture("rv-int-hover-many.html") });
  assert.equal(result.data?.hoverContentFound, 10);
  assert.ok(!result.checked.includes("1.4.13"));
  assert.match((result.notes ?? []).join("\n"), /ホバーで現れる内容が 10 個見つかり、先頭の 8 個/);
});

test("axe: 試験的なルールの違反は、不適合ではなく要確認にする", async () => {
  const result = await checkAxe({ url: fixture("rv-axe-experimental.html") });
  const experimental = result.findings.filter((f) => ["table-fake-caption", "td-has-header", "css-orientation-lock", "p-as-heading"].includes(String(f.details?.rule)));
  assert.ok(experimental.some((f) => f.details?.rule === "table-fake-caption"));
  assert.ok(experimental.some((f) => f.details?.rule === "css-orientation-lock"));
  assert.deepEqual([...new Set(experimental.map((f) => f.severity))], ["review"]);
  assert.equal(experimental.find((f) => f.details?.rule === "css-orientation-lock")?.details?.experimental, true);

  // ルールの一覧になくても、axe のタグが experimental なら要確認にする。
  const rule = { id: "some-new-rule", tags: ["wcag2a", "wcag131", "experimental"], help: "help", helpUrl: "", nodes: [{ target: ["#x"], html: "<p id=x>" }] };
  const run = readAxeResults({ violations: [rule], incomplete: [], passes: [], inapplicable: [] }, "AA", "2.2");
  assert.deepEqual(run.findings.map((f) => f.severity), ["review"]);
});

test("2.4.4 / 2.4.9: aria-labelledby の参照先は、aria-label、代替テキスト、隠れた子孫を名前の計算どおりに扱う", async () => {
  const result = await checkLinkPurpose({ url: fixture("rv-link-labelledby.html") });
  const at = (selector: string): string[] => result.findings.filter((f) => f.selector === selector).map((f) => `${f.sc.id} ${f.severity} ${f.details?.name}`).sort();
  assert.deepEqual(at("#by-label"), []);
  assert.deepEqual(at("#by-alt"), []);
  assert.deepEqual(at("#by-hidden-part"), ["2.4.4 fail Read more", "2.4.9 fail Read more"]);
  // 参照先に入力欄があると、その値が名前に入る。kikori は計算しないので、要確認にする。
  assert.deepEqual(at("#by-control"), ["2.4.4 review Read more", "2.4.9 review Read more"]);
  assert.deepEqual(result.findings.find((f) => f.selector === "#by-control")?.details?.uncertain, ["labelledby"]);
});

test("2.4.4 / 2.4.9: 要確認のリンクが上限を埋めても、後ろの不適合のリンクを報告する", async () => {
  const result = await checkLinkPurpose({ url: fixture("rv-link-cap.html") });
  assert.deepEqual(of(result, "2.4.4", "#last").map((f) => f.severity), ["fail"]);
  assert.equal(new Set(result.findings.filter((f) => f.severity === "review").map((f) => f.selector)).size, 30);
  assert.match((result.notes ?? []).join("\n"), /要確認.*31 件/);
});

test("3.2.3: ページ送りのナビゲーションは、並び順を比べず、不適合にしない", () => {
  const blog = "https://e.test/blog/";
  const link = (n: number, name?: string) => ({ name: name ?? String(n), href: `${blog}page/${n}` });
  const main = { key: "Main", selector: "nav", links: [{ name: "Home", href: "https://e.test/" }, { name: "Blog", href: blog }] };
  const page = (url: string, pages: { name: string; href: string }[]): PageSnapshot => ({
    url,
    title: url,
    navs: [main, { key: "Pagination", selector: "nav.p", links: pages }],
    repeatedLinks: [],
    internalLinks: [],
    helpLinks: [],
    hasSearch: false,
    hasSitemapLink: false,
    formFields: [],
    searchFields: [],
  } as unknown as PageSnapshot);
  const compared = comparePages([
    page(`${blog}page/1`, [link(2), link(3), link(4), link(5), link(10), link(2, "Next")]),
    page(`${blog}page/5`, [link(4, "Previous"), link(1), link(3), link(4), link(6), link(7), link(10), link(6, "Next")]),
  ]);
  assert.deepEqual(of(compared, "3.2.3"), []);
  assert.ok(compared.checked.includes("3.2.3"));
});

test("3.2.3: 名前のないナビゲーションは、位置ではなくリンクの重なりで組み合わせ、aria-labelledby の名前を先に使う", async () => {
  const p1 = await takeSnapshot({ url: `${origin}/rv-site-p1.html` });
  const p5 = await takeSnapshot({ url: `${origin}/rv-site-p5.html` });
  // aria-labelledby の id をすべて読み、aria-label より先に使う。
  assert.ok(p1.navs.some((nav) => nav.key === "Blog archive"));
  assert.ok(p5.navs.some((nav) => nav.key === "Blog archive"));
  const compared = comparePages([p1, p5]);
  assert.deepEqual(of(compared, "3.2.3").map((f) => `${f.severity} ${f.selector}`), []);
  assert.ok(compared.checked.includes("3.2.3"));

  // 主なナビゲーションの並びが本当に違うときは、これまでどおり不適合にする。
  const swapped = { ...p5, url: `${p5.url}?swapped`, navs: p5.navs.map((nav, index) => (index === 1 ? { ...nav, links: [...nav.links].reverse() } : nav)) };
  assert.deepEqual(of(comparePages([p1, swapped]), "3.2.3").map((f) => f.severity), ["fail"]);
});

test("3.2.3: 名前のないナビゲーションを確かに組み合わせられないときは、要確認にする", () => {
  const link = (name: string) => ({ name, href: `https://e.test/${name}` });
  const page = (url: string, navs: { name: string; href: string }[][]): PageSnapshot =>
    ({ url, title: url, navs: navs.map((links, i) => ({ key: `nav ${i + 1}`, named: false, selector: `nav:nth-of-type(${i + 1})`, links })), repeatedLinks: [], internalLinks: [], helpLinks: [], hasSearch: false, hasSitemapLink: false, formFields: [], searchFields: [] }) as unknown as PageSnapshot;
  // 1 ページ目の 2 つのナビゲーションは、2 ページ目のものと同じだけ重なる。どちらと比べるべきか決められない。
  const compared = comparePages([
    page("https://e.test/1", [[link("a"), link("b"), link("x")], [link("a"), link("b"), link("y")]]),
    page("https://e.test/2", [[link("b"), link("a")]]),
  ]);
  assert.deepEqual(of(compared, "3.2.3").map((f) => f.severity), ["review"]);
});

test("時間制限: 同じライブリージョンに後から出た別の知らせも記録する", async () => {
  const report = await probeTimeLimits({ url: fixture("rv-int-live-region.html") });
  assert.deepEqual(
    report.events.map((event) => `${event.kind} ${event.selector} ${event.detail}`),
    ["notice #notice あと 5 分でセッションの有効期限が切れます。", "notice #notice セッションの有効期限が切れました。もう一度ログインしてください。"],
  );
});

test("extra-reviews: 上限で切った指摘には、切ったことを補足に書く", async () => {
  const result = await checkExtraReviews({ url: fixture("rv-int-extra-caps.html") });
  const notes = (result.notes ?? []).join("\n");
  assert.equal(of(result, "1.3.1").length, 5);
  assert.match(notes, /見出しセル.*先頭の 5 件/);
  assert.equal(of(result, "2.1.1").length, 5);
  assert.match(notes, /tabindex が負の iframe.*6 個あり、先頭の 5 個/);
  assert.equal(of(result, "4.1.2").length, 5);
  assert.match(notes, /中身の違う iframe の組が 6 組あり、先頭の 5 組/);
  assert.equal(of(result, "2.2.2").length, 5);
  assert.match(notes, /書き換わった文字.*先頭の 5 か所/);
});
