import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { checkFormErrors } from "../packages/core/src/web/checks/formErrors.js";
import { checkStates } from "../packages/core/src/web/checks/states.js";
import { checkTimeLimits } from "../packages/core/src/web/checks/timing.js";
import { auditUrls, listSiteUrls } from "../packages/core/src/web/checks/urls.js";
import { collectEvidence } from "../packages/core/src/web/evidence.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

test("M-38: どのページにも当てなかった判断を、黙って捨てずに注記する", async () => {
  const page = fixture("a6-plain-page.html");
  const elsewhere = fixture("a6-not-in-the-list.html");
  const result = await auditUrls({
    urls: [page],
    motion: false,
    judgments: [
      { url: page, id: "1.1.1", verdict: "unsure", reason: "材料だけでは決められない。" },
      { url: elsewhere, id: "1.1.1", verdict: "pass", reason: "一覧にないページへの判断。" },
    ],
  });
  assert.ok(result.notes.some((note) => note.includes("1 件") && note.includes("a6-not-in-the-list.html")), JSON.stringify(result.notes));
  // 当てた判断は、これまでどおり反映する (unsure は要確認になる)。
  const row = result.pages[0]?.criteria?.find((c) => c.id === "1.1.1");
  assert.equal(row?.status, "review", JSON.stringify(row));
});

test("M-39: check_states、check_form_errors、check_time_limits が、ページを開いたときの補足 (止めた読み込み) を捨てない", async () => {
  const blocked = (notes: string[] | undefined): boolean => (notes ?? []).some((note) => note.includes("cdn.example.com"));
  const states = await checkStates({ url: fixture("a6-blocked-resource.html") });
  assert.ok(blocked(states.notes), JSON.stringify(states.notes));
  // 部品ごとの結果には、補足を残さない。
  assert.ok(!JSON.stringify(states.data).includes("cdn.example.com"), JSON.stringify(states.data));
  const time = await checkTimeLimits({ url: fixture("a6-blocked-resource.html") });
  assert.ok(blocked(time.notes), JSON.stringify(time.notes));
  const original = getWebSettings();
  setWebSettings({ ...original, experimental: ["form-errors"] });
  try {
    const forms = await checkFormErrors({ url: fixture("a6-blocked-resource.html") });
    assert.ok(blocked(forms.notes), JSON.stringify(forms.notes));
    assert.ok(!JSON.stringify(forms.data).includes("cdn.example.com"), JSON.stringify(forms.data));
  } finally {
    setWebSettings(original);
  }
});

test("M-40: 1.4.2 の操作部品は、止める名前の部品を先に入れ、総数と打ち切りを返す", async () => {
  const original = getWebSettings();
  setWebSettings({ ...original, experimental: ["media"] });
  try {
    const result = await collectEvidence({ url: fixture("a6-many-controls.html"), criteria: ["1.4.2"], screenshot: false });
    const evidence = result.items.find((item) => item.id === "1.4.2")?.evidence ?? {};
    const controls = evidence.controlsNearTop as { selector: string; name: string }[];
    // 文書の先頭から 15 件で切ると、21 番めの「一時停止」が落ちていた。
    assert.equal(controls[0]?.selector, "#pause", JSON.stringify(controls));
    assert.equal(controls.length, 15);
    assert.equal(evidence.controlsTotal, 21);
    assert.equal(evidence.controlsTruncated, true);
  } finally {
    setWebSettings(original);
  }
});

test("M-41: check_states が、上限で調べなかった開いた内容を注記する", async () => {
  const result = await checkStates({ url: fixture("a6-many-revealed.html") });
  assert.ok(result.notes?.some((note) => note.includes("7 個あり、先頭の 5 個だけ")), JSON.stringify(result.notes));
  const states = result.data?.states as { selector: string; revealedTotal?: number }[];
  assert.equal(states.find((state) => state.selector === "#more")?.revealedTotal, 7, JSON.stringify(states));
});

/** サイトの候補を集めるためのサーバー。robots.txt は 503、sitemap は 5001 件、/missing は 404、#ready は起点のページにだけある。 */
async function site(run: (origin: string) => Promise<void>): Promise<void> {
  const page = (body: string): string => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>p</title></head><body>${body}</body></html>`;
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    if (path === "/robots.txt") return void res.writeHead(503).end("busy");
    if (path === "/sitemap.xml") {
      const locs = Array.from({ length: 5001 }, (_, i) => `<url><loc>http://${req.headers.host}/p${i}</loc></url>`).join("");
      return void res.writeHead(200, { "content-type": "application/xml" }).end(`<urlset>${locs}</urlset>`);
    }
    if (path === "/") return void res.writeHead(200, { "content-type": "text/html" }).end(page('<p id="ready">起点</p><a href="/a">A</a> <a href="/missing">ない</a>'));
    if (path === "/a") return void res.writeHead(200, { "content-type": "text/html" }).end(page('<p>A のページ</p><a href="/b">B</a>'));
    if (path === "/b") return void res.writeHead(200, { "content-type": "text/html" }).end(page("<p>B のページ</p>"));
    res.writeHead(404, { "content-type": "text/html" }).end(page("<p>ありません</p>"));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test("M-42: list_site_urls が、候補に加えなかった URL を理由とともに返す", async () => {
  await site(async (origin) => {
    const long = `${origin}/${"x".repeat(2100)}`;
    const result = await listSiteUrls({ url: `${origin}/`, sources: ["links"], depth: 1, urls: ["http://other.invalid/listed", `${origin}/report.pdf`, long, `${origin}/a`] });
    const reasons = (result.rejected ?? []).map((each) => each.reason).sort();
    assert.deepEqual(reasons, ["file-type", "out-of-scope", "too-long"], JSON.stringify(result.rejected));
    assert.ok(result.notes.some((note) => note.includes("3 件は、候補に加えていません")), JSON.stringify(result.notes));
  });
});

test("M-43: 開けなかったページを理由ごとに注記して crawled に数えず、waitForSelector は起点にだけ使う", async () => {
  await site(async (origin) => {
    const result = await listSiteUrls({ url: `${origin}/`, sources: ["links"], depth: 2, waitForSelector: "#ready" });
    const paths = (result.urls ?? []).map((candidate) => new URL(candidate.url).pathname).sort();
    // /a には #ready がない。待つ要素を全ページに当てると /a を開けず、その先の /b を見つけられなかった。
    assert.ok(paths.includes("/b"), JSON.stringify(paths));
    assert.ok(result.notes.some((note) => note.includes("1 ページは、開けませんでした")), JSON.stringify(result.notes));
  });
});

test("M-44: robots.txt を読めなかったことと、sitemap の件数の上限で打ち切ったことを注記する", async () => {
  await site(async (origin) => {
    const result = await listSiteUrls({ url: `${origin}/`, sources: ["sitemap"] });
    assert.ok(result.notes.some((note) => note.includes("robots.txt を読めませんでした") && note.includes("HTTP 503")), JSON.stringify(result.notes));
    assert.ok(result.notes.some((note) => note.includes("5000 件読んだところで打ち切りました")), JSON.stringify(result.notes));
  });
});
