import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { checkLinkPurpose } from "../packages/core/src/web/checks/links.js";
import { comparePages, takeSnapshot } from "../packages/core/src/web/checks/site.js";
import { checkStates } from "../packages/core/src/web/checks/states.js";
import { findConsequentialActions, type ConsequentialAction } from "../packages/core/src/web/consequential.js";
import { collectEvidence } from "../packages/core/src/web/evidence.js";
import { probeForms } from "../packages/core/src/web/forms.js";
import { withPage } from "../packages/core/src/web/page.js";
import { probeSensory, type SensoryReport } from "../packages/core/src/web/sensory.js";
import { collectSiteUrls } from "../packages/core/src/web/siteScope.js";
import { probeWriting, type WritingReport } from "../packages/core/src/web/writing.js";
import type { CheckResult, Finding } from "../packages/core/src/types.js";

// 他の組が作業の途中で見つけた Low の指摘 (明滅の縮小、3.2.6 のヘルプの見分け方、空の aria-label、名前の順、
// display: contents の祖先と文字の切れ、記号だけの生成コンテンツ、Tab の走査が止まったときの 3.2.1) を直したことを確かめる。

const fixtures = new URL("../../test/fixtures/", import.meta.url);
const fixture = (name: string): string => new URL(name, fixtures).href;
const of = (result: CheckResult, sc: string, selector?: string): Finding[] => result.findings.filter((f) => f.sc.id === sc && (selector === undefined || f.selector === selector));
const unexaminedIds = (result: CheckResult): string[] => [...new Set((result.unexamined ?? []).map((gap) => gap.id))].sort();

let server: Server;
let origin: string;
/** サーバーが待ち受けを始めたら解決する。before どうしは同時に走りうるので、あとの before はこれを待つ。 */
let markListening!: () => void;
const listening = new Promise<void>((resolve) => (markListening = resolve));
before(async () => {
  server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    try {
      const body = await readFile(new URL(`.${url.pathname}`, fixtures));
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(body);
    } catch {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(`<!doctype html><html lang="en"><title>${url.pathname}</title><main><h1>${url.pathname}</h1></main></html>`);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  markListening();
});
after(() => server.close());

// L6-1
test("2.3.1: 縮めたコマで測った明滅は、縮めた倍率を details に入れ、不適合とせず、その理由を伝える", { timeout: 120_000 }, async () => {
  // 1600 × 900 の画面いっぱいの要素は、画素の上限を超えるので、縦横とも 2 画素を 1 画素にまとめて測る。
  const result = await checkInteraction({ url: fixture("lo6-flash-reduced.html"), width: 1600, height: 900 });
  const flash = of(result, "2.3.1", "#strobe");
  assert.equal(flash.length, 1, JSON.stringify(result.findings.filter((f) => f.sc.id === "2.3.1")));
  assert.equal(flash[0]!.severity, "review");
  assert.equal(flash[0]!.details?.reducedBy, 2);
  assert.match(flash[0]!.message, /縦横とも 2 倍に縮めて測りました/);
  assert.doesNotMatch(flash[0]!.message, /閾値のあたり/);
});

// L6-2, L6-3
test("3.2.6: ヘルプの語は、リンクの名前と URL のパスとクエリで見る。ホスト名では見ない。電話とメールのリンクは連絡先に数える", async () => {
  const snapshot = await takeSnapshot({ url: `${origin}/lo6-site-host.html` });
  assert.deepEqual([...snapshot.helpLinks].sort(), ["https://support.example.com/faq", "mailto:office@example.com", "tel:+81-3-0000-0000"]);
  // 電話とメールのリンクも、繰り返し現れるリンクとして並びの比較に入る。
  const hrefs = snapshot.repeatedLinks.map((link) => link.href);
  assert.ok(hrefs.includes("tel:+81-3-0000-0000") && hrefs.includes("mailto:office@example.com"), JSON.stringify(hrefs));
});

test("3.2.6: 電話番号のリンクがページによって別の位置に並ぶと、不適合にする", async () => {
  const pages = [await takeSnapshot({ url: `${origin}/lo6-site-tel-a.html` }), await takeSnapshot({ url: `${origin}/lo6-site-tel-b.html` })];
  const result = comparePages(pages);
  assert.ok(result.checked?.includes("3.2.6"), JSON.stringify(result.checked));
  const help = of(result, "3.2.6");
  assert.equal(help.length, 1, JSON.stringify(help));
  assert.equal(help[0]!.severity, "fail");
  assert.deepEqual(help[0]!.details?.moved, ["tel:+81-3-0000-0000"]);
  // 電話のリンクは、3.2.4 の名前の比較には入れない。
  assert.deepEqual(of(result, "3.2.4"), []);
});

// L6-4
test("空や空白だけの aria-label は、リンクの名前にならない。中の文字が名前になる (2.4.4)", { timeout: 120_000 }, async () => {
  const result = await checkLinkPurpose({ url: `${origin}/lo6-empty-label.html` });
  for (const selector of ["#blank-more", "#child-more"]) {
    const found = of(result, "2.4.4", selector);
    assert.equal(found.length, 1, `${selector}: ${JSON.stringify(result.findings.map((f) => [f.sc.id, f.selector]))}`);
    assert.equal(found[0]!.details?.name, "more");
  }
});

// 次の 4 つのテストは、同じページを 1 回だけ開いて調べた結果を使う。どのテストが先に走るかに頼らないよう、
// 調べるのは before で行う。調べるのに失敗したときは、before の失敗として 1 回だけ報告される。
let seen: { described: string; actions: ConsequentialAction[]; sensory: SensoryReport; writing: WritingReport } | null = null;
before(
  async () => {
    await listening;
    seen = await withPage({ url: `${origin}/lo6-empty-label.html`, viewport: { width: 1280, height: 720 } }, async (page) => {
      const described = await page.evaluate(() => window.__kikori.describe(document.getElementById("describe")!).text);
      const actions = await page.evaluate(findConsequentialActions);
      const sensory = await page.evaluate(probeSensory);
      const writing = await probeWriting(page);
      return { described, actions, sensory, writing };
    });
  },
  { timeout: 120_000 },
);
const seenOnPage = async (): Promise<NonNullable<typeof seen>> => {
  assert.ok(seen, "lo6-empty-label.html を調べていない");
  return seen;
};

test("空の aria-label は、要素の説明 (describe) の文字にならない", { timeout: 120_000 }, async () => {
  assert.equal((await seenOnPage()).described, "Shown text");
});

test("空の aria-label は、重大な操作 (3.3.4) の名前にならない", { timeout: 120_000 }, async () => {
  const { actions } = await seenOnPage();
  assert.ok(actions.some((action) => action.name === "Delete account"), JSON.stringify(actions));
});

test("空白だけの aria-label は、感覚の手がかり (1.3.3) の名前にならない", { timeout: 120_000 }, async () => {
  const { sensory } = await seenOnPage();
  assert.ok(sensory.namedTargets.some((target) => target.name === "Start"), JSON.stringify(sensory.namedTargets));
});

test("空の aria-label は、図 (3.1.5) の名前にならない。alt を使う", { timeout: 120_000 }, async () => {
  const { writing } = await seenOnPage();
  assert.ok(writing.supplements.illustrations.some((each) => each.name === "Sales by region"), JSON.stringify(writing.supplements.illustrations));
});

test("空白だけの aria-label は、サイトの URL を集めるときの名前にならない。退会のリンクに印を付ける", { timeout: 120_000 }, async () => {
  const collected = await collectSiteUrls({ url: `${origin}/lo6-empty-label.html`, sources: ["links"], depth: 1 });
  const logout = collected.candidates.find((candidate) => candidate.url.endsWith("/lo6-session.html"));
  assert.equal(logout?.caution, true, JSON.stringify(logout));
});

test("空白だけの aria-label は、操作のあとの検査で押す部品の名前にならない。削除を思わせる名前の部品は押さない", { timeout: 180_000 }, async () => {
  const result = await checkStates({ url: `${origin}/lo6-empty-label.html` });
  const data = result.data as { states: { selector: string }[]; skipped: Record<string, number> };
  assert.ok(!data.states.some((state) => state.selector.includes("#risky")), JSON.stringify(data.states.map((state) => state.selector)));
  assert.ok(data.skipped["risky-name"]! >= 1, JSON.stringify(data.skipped));
});

// L6-5
test("フォームの名前は、aria-labelledby を aria-label より先に使う。参照先がなければ aria-label を使う", { timeout: 180_000 }, async () => {
  const report = await probeForms({ url: `${origin}/lo6-form-name.html` });
  const names = Object.fromEntries(report.forms.map((form) => [form.selector, form.name]));
  assert.equal(names["#both"], "Newsletter sign-up");
  assert.equal(names["#missing"], "Feedback");
});

// L6-6
test("display: contents の祖先は、文字の切れを調べるときに飛ばす。その外の overflow で切れた文字を拾う", async () => {
  const clipped = await withPage({ url: `${origin}/lo6-contents-clip.html`, viewport: { width: 1280, height: 720 } }, async (page) => {
    await page.evaluate(() => window.__kikori.collectText(100));
    const measured = await page.evaluate(() => window.__kikori.measureText());
    const ids = await page.evaluate(() => window.__kikori.textElements.map((el) => el.id));
    return Object.fromEntries(ids.map((id, i) => [id, measured[i]!.clipped]));
  });
  assert.equal(clipped["cut"], true);
  assert.equal(clipped["fits"], false);
});

// L6-7
test("記号だけの生成コンテンツは、決まった文言のリンクを具体的にしない。材料でも、リンクの検査と同じく決まった文言とみなす", { timeout: 120_000 }, async () => {
  const evidence = await collectEvidence({ url: `${origin}/lo6-link-arrow.html`, criteria: ["2.4.4"], screenshot: false });
  type Link = { selector: string; name: string; generic?: boolean };
  const links = Object.fromEntries((evidence.items.find((item) => item.id === "2.4.4")!.evidence.links as Link[]).map((link) => [link.selector, link]));
  // 名前は、生成コンテンツを含めたまま (accname 1.2)。決まった文言かどうかは、記号を除いて見る。
  assert.equal(links["#arrow"]!.name, "more →");
  assert.equal(links["#arrow"]!.generic, true);
  // 文字を足す生成コンテンツは、名前を具体的にしうる。
  assert.equal(links["#words"]!.name, "more about cats");
  assert.equal(links["#words"]!.generic, undefined);
  // リンクの検査も、記号だけのものは決まった文言のまま、名前を決めきれないものとはしない (直す前から同じ)。
  const result = await checkLinkPurpose({ url: `${origin}/lo6-link-arrow.html` });
  const arrow = of(result, "2.4.4", "#arrow");
  assert.equal(arrow.length, 1, JSON.stringify(result.findings.map((f) => [f.sc.id, f.selector, f.details?.uncertain])));
  assert.equal(arrow[0]!.details?.uncertain, undefined);
  assert.ok((of(result, "2.4.4", "#words")[0]?.details?.uncertain as string[] | undefined)?.includes("generated-name"));
});

// L6-8
test("3.2.1: Tab の走査が途中で止まったときと、モーダルの中だけを巡ったときは、3.2.1 も調べていない範囲に挙げる", { timeout: 180_000 }, async () => {
  const cut = await checkKeyboardFocus({ url: `${origin}/lo2-focus-cutshort.html`, maxSteps: 3 });
  assert.equal(cut.data?.completedCycle, false);
  assert.deepEqual(unexaminedIds(cut), ["2.1.1", "2.1.2", "2.4.11", "2.4.12", "2.4.13", "2.4.3", "2.4.7", "3.2.1"]);
  assert.deepEqual(cut.checked, []);
  const modal = await checkKeyboardFocus({ url: `${origin}/lo6-focus-modal.html` });
  assert.deepEqual(unexaminedIds(modal), ["2.1.1", "2.1.2", "2.4.11", "2.4.12", "2.4.13", "2.4.3", "2.4.7", "3.2.1"]);
  assert.deepEqual(modal.checked, []);
});

test("操作のあとの検査は、aria-label より aria-labelledby を名前にする。参照先が削除を思わせる部品は押さない", { timeout: 180_000 }, async () => {
  const result = await checkStates({ url: `${origin}/lo6-labelledby-risky.html` });
  const data = result.data as { states: { selector: string }[]; skipped: Record<string, number> };
  assert.ok(!data.states.some((state) => state.selector.includes("#risky")), JSON.stringify(data.states.map((state) => state.selector)));
  assert.ok(data.states.some((state) => state.selector.includes("#safe")), JSON.stringify(data.states.map((state) => state.selector)));
});
