import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { summarizeCriteria } from "../packages/core/src/summary.js";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkLinkPurpose } from "../packages/core/src/web/checks/links.js";
import { auditSite, comparePages, takeSnapshot, type PageSnapshot } from "../packages/core/src/web/checks/site.js";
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

const result = (check: string, fields: Partial<CheckResult>): CheckResult => ({ check, url: "https://e.test/", viewport: { width: 1280, height: 720 }, summary: { fail: 0, review: 0 }, findings: [], checked: [], ...fields });
const finding = (id: string, level: "A" | "AA" | "AAA", severity: "fail" | "review"): Finding => ({ sc: { id, name: id, level }, severity, selector: "html", message: "m" }) as Finding;

// H2
test("まとめ: あるページで該当しなくても、ほかのページが判断を求めていれば、該当しないとはしない", () => {
  const noForm = result("presentation", { url: "https://e.test/a", checked: ["1.4.8"], inapplicable: ["1.2.2", "1.2.3", "1.2.5", "3.3.2", "3.3.5"] });
  const withForm = result("presentation", { url: "https://e.test/b", checked: ["1.4.8"], needsJudgment: ["1.2.2", "1.2.3", "1.2.5", "3.3.2", "3.3.5"] });
  for (const order of [[noForm, withForm], [withForm, noForm]]) {
    const summary = summarizeCriteria(order, "AAA");
    for (const id of ["1.2.2", "1.2.3", "1.2.5", "3.3.2", "3.3.5"]) assert.equal(summary.criteria.find((c) => c.id === id)?.status, "needs_judgment", id);
  }
  // どのページにも対象がなければ、これまでどおり該当しない。
  const both = summarizeCriteria([noForm, { ...noForm, url: "https://e.test/c" }], "AAA");
  assert.equal(both.criteria.find((c) => c.id === "3.3.2")?.status, "inapplicable");
});

test("audit_site: 入力欄のあるページとないページを合わせても、3.3.2 と 3.3.5 を該当しないとしない", { timeout: 300_000 }, async () => {
  const site = await auditSite({ url: `${origin}/au-site-noform.html`, urls: [`${origin}/au-site-noform.html`, `${origin}/au-site-form.html`], level: "AAA", motion: false, media: false });
  assert.equal(site.pages.length, 2);
  for (const id of ["3.3.2", "3.3.5"]) assert.notEqual(site.criteria.find((c) => c.id === id)?.status, "inapplicable", id);
  assert.equal(site.criteria.find((c) => c.id === "3.3.5")?.status, "needs_judgment");
});

// M1, M2
test("まとめ: 該当しないという判断は、自動検査の要確認を黙って消さない", () => {
  const summary = summarizeCriteria([result("x", { checked: ["1.1.1"], findings: [finding("1.1.1", "A", "review")] })], "A", [{ id: "1.1.1", verdict: "inapplicable", reason: "r" }]);
  const row = summary.criteria.find((c) => c.id === "1.1.1");
  assert.equal(row?.status, "review");
  assert.match(row?.note ?? "", /要確認/);
});

test("まとめ: 根拠のない不適合の判断でも、自動検査の不適合があれば「要確認として扱う」とは書かない", () => {
  const summary = summarizeCriteria([result("x", { checked: ["2.4.4"], findings: [finding("2.4.4", "A", "fail")] })], "A", [{ id: "2.4.4", verdict: "fail", reason: "r" }]);
  const row = summary.criteria.find((c) => c.id === "2.4.4");
  assert.equal(row?.status, "fail");
  assert.ok(row?.note);
  assert.doesNotMatch(row?.note ?? "", /要確認として扱/);
  // 自動検査の不適合がなければ、これまでどおり要確認として扱う。
  const alone = summarizeCriteria([result("x", { checked: ["2.4.4"] })], "A", [{ id: "2.4.4", verdict: "fail", reason: "r" }]).criteria.find((c) => c.id === "2.4.4");
  assert.equal(alone?.status, "review");
  assert.match(alone?.note ?? "", /要確認として扱/);
});

// H5
test("3.2.3: 同じページにある同じ名前のナビゲーションどうしは比べず、ほかのページの同じ位置のものと比べる", async () => {
  const a = await takeSnapshot({ url: `${origin}/au-site-nav-a.html` });
  const b = await takeSnapshot({ url: `${origin}/au-site-nav-b.html` });
  assert.equal(a.navs.filter((nav) => nav.key === "Site").length, 2);
  const compared = comparePages([a, b]);
  assert.deepEqual(of(compared, "3.2.3"), []);
  assert.ok(compared.checked.includes("3.2.3"));
  // ヘッダーのナビゲーションの並びが本当に違えば、不適合にする。
  const c = await takeSnapshot({ url: `${origin}/au-site-nav-c.html` });
  const changed = of(comparePages([a, c]), "3.2.3");
  assert.deepEqual(changed.map((f) => `${f.severity} ${f.selector}`), [`fail ${c.navs[0]!.selector}`]);
});

test("3.2.3: 同じ名前のナビゲーションの数がページで違い、組み合わせを決めきれないときは要確認にする", () => {
  const link = (name: string) => ({ name, href: `https://e.test/${name}` });
  const page = (url: string, navs: { name: string; href: string }[][]): PageSnapshot =>
    ({ url, title: url, navs: navs.map((links, i) => ({ key: "Site", named: true, selector: `nav:nth-of-type(${i + 1})`, links })), repeatedLinks: [], internalLinks: [], helpLinks: [], hasSearch: false, hasSitemapLink: false, formFields: [], searchFields: [] }) as unknown as PageSnapshot;
  const compared = comparePages([
    page("https://e.test/1", [[link("a"), link("b"), link("x")], [link("a"), link("b"), link("y")]]),
    page("https://e.test/2", [[link("b"), link("a")]]),
  ]);
  assert.deepEqual(of(compared, "3.2.3").map((f) => `${f.severity} ${f.details?.doubt}`), ["review unmatched-navigation"]);
});

// H6
test("3.2.6: ページだけの補助ナビゲーションが同じリンクを先に繰り返しても、ヘルプの位置が変わったとはしない", async () => {
  const a = await takeSnapshot({ url: `${origin}/au-site-help-a.html` });
  const b = await takeSnapshot({ url: `${origin}/au-site-help-b.html` });
  assert.deepEqual(of(comparePages([a, b]), "3.2.6"), []);
  // ヘッダーからフッターへ本当に動いたヘルプへの案内は、これまでどおり不適合にする。
  const c = await takeSnapshot({ url: `${origin}/au-site-help-c.html` });
  const d = await takeSnapshot({ url: `${origin}/au-site-help-d.html` });
  const moved = of(comparePages([c, d]), "3.2.6");
  assert.deepEqual(moved.map((f) => f.severity), ["fail"]);
  assert.deepEqual(moved[0]?.details?.moved, [`${origin}/au-site-contact.html`]);
});

test("3.2.6: ヘルプへの案内そのものが繰り返し現れて、どれを比べるか決められないときは要確認にする", () => {
  const link = (name: string) => ({ name, href: `https://e.test/${name}` });
  const page = (url: string, repeated: string[]): PageSnapshot =>
    ({ url, title: url, navs: [], repeatedLinks: repeated.map(link), internalLinks: [], helpLinks: ["https://e.test/contact"], hasSearch: false, hasSitemapLink: false, formFields: [], searchFields: [] }) as unknown as PageSnapshot;
  const compared = comparePages([page("https://e.test/1", ["home", "about", "contact"]), page("https://e.test/2", ["home", "contact", "about", "contact"])]);
  assert.deepEqual(of(compared, "3.2.6").map((f) => `${f.severity} ${f.details?.doubt}`), ["review repeated-help-link"]);
});

// H4
test("2.4.7: 画面の外に出した入力欄は、ラベルの見た目で判断し、何も変わらない画面外のリンクだけを不適合にする", { timeout: 120_000 }, async () => {
  const focus = await checkKeyboardFocus({ url: fixture("au-focus-offscreen.html") });
  assert.deepEqual(of(focus, "2.4.7", "#subscribe"), []);
  assert.deepEqual(of(focus, "2.4.7", "#hidden-link").map((f) => f.severity), ["fail"]);
  assert.deepEqual(of(focus, "2.4.7", "#signal").map((f) => `${f.severity} ${f.details?.doubt}`), ["review changed-elsewhere"]);
});

// H7
test("3.2.1: 描き直しで同じ内容の複製にフォーカスが移っただけなら報告せず、別の部品へ移したときは不適合にする", { timeout: 120_000 }, async () => {
  const focus = await checkKeyboardFocus({ url: fixture("au-focus-rerender.html") });
  const jumps = of(focus, "3.2.1");
  assert.deepEqual(jumps.filter((f) => f.details?.trigger === "focus-jump" && f.details?.to !== "#other"), []);
  assert.deepEqual(jumps.filter((f) => f.details?.to === "#other").map((f) => `${f.severity} ${f.details?.removed}`), ["fail true"]);
});

// H8
test("2.4.4: inline-block の中のリンクは周りの文を文脈にし、フレックスの行は要確認、文字のない区画は不適合にする", async () => {
  const links = await checkLinkPurpose({ url: fixture("au-link-layout.html") });
  assert.deepEqual(of(links, "2.4.4", "#inline-block"), []);
  const flex = of(links, "2.4.4", "#flex");
  assert.deepEqual(flex.map((f) => f.severity), ["review"]);
  assert.ok((flex[0]?.details?.uncertain as string[]).includes("layout"));
  assert.deepEqual(of(links, "2.4.4", "#bare").map((f) => f.severity), ["fail"]);
  // 2.4.9 は文言だけを見るので、どれも不適合のまま。
  assert.equal(of(links, "2.4.9").filter((f) => f.severity === "fail").length, 3);
});

// H9
test("キーボード: Tab を押した回数で打ち切りを判断し、見ていない範囲と戻る向きを省いたことを伝える", { timeout: 120_000 }, async () => {
  const focus = await checkKeyboardFocus({ url: fixture("au-focus-cutshort.html"), maxSteps: 8 });
  assert.equal(focus.data?.completedCycle, false);
  assert.ok((focus.data?.focusableCount as number) < 8);
  assert.ok(focus.notes?.some((note) => /Tab キーを 8 回押しても/.test(note)), JSON.stringify(focus.notes));
  assert.ok(focus.notes?.some((note) => /^2\.4\.11 と 2\.4\.12: .*Shift\+Tab/.test(note) && /一巡/.test(note)), JSON.stringify(focus.notes));
  assert.deepEqual(focus.unexamined?.map((gap) => gap.id).sort(), ["2.1.1", "2.1.2", "2.4.11", "2.4.12", "2.4.13", "2.4.3", "2.4.7", "3.2.1"]);
  assert.deepEqual(focus.checked, []);
  const summary = summarizeCriteria([focus], "AAA");
  assert.match(summary.criteria.find((c) => c.id === "2.4.7")?.note ?? "", /maxSteps/);
});
