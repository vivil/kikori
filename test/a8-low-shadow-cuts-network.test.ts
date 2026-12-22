import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { configure, getSettings } from "../src/config.js";
import { checkFormErrors } from "../packages/core/src/web/checks/formErrors.js";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkReflow } from "../packages/core/src/web/checks/reflow.js";
import { checkStates } from "../packages/core/src/web/checks/states.js";
import { comparePages, takeSnapshot } from "../packages/core/src/web/checks/site.js";
import { listSiteUrls } from "../packages/core/src/web/checks/urls.js";
import { captureScreenshot, collectEvidence } from "../packages/core/src/web/evidence.js";
import { judgeMedia, probeMedia } from "../packages/core/src/web/media.js";
import { getPlatform, withPage } from "../packages/core/src/web/page.js";
import { readRecord, readRecordAt } from "../packages/core/src/web/recordResources.js";
import { RISKY_ACTION_NAME, RISKY_LINK_NAME, STATE_TOGGLE_NAME } from "../packages/core/src/web/riskyLinks.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { isDisallowed, parseRobots, parseSitemap } from "../packages/core/src/web/siteScope.js";
import { parseDash, parseHls } from "../packages/core/src/web/streams.js";

// 監査の Low の指摘 (Shadow DOM、iframe、フォーカスの巡回、黙った打ち切り、通信と安全) を確かめる。
const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const brief = (findings: { sc: { id: string }; severity: string; selector?: string }[]): string[] => findings.map((f) => `${f.sc.id} ${f.severity} ${f.selector}`);

test("L-focus-pinned: host が固定された shadow root の中の要素は、固定した要素として 2.4.3 の上へ戻る比較から外す", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a8-l1-shadow-pinned.html") });
  // 画面の上に固定したバーの中のリンクは、ページの下から上へ戻って見えるが、順序の飛びではない。light DOM の固定と同じに扱う。
  assert.deepEqual(brief(result.findings).filter((f) => f.startsWith("2.4.3")), [], JSON.stringify(brief(result.findings)));
});

test("L-focus-hash-route: フォーカスで SPA のハッシュのルート (#/) が変わったら 3.2.1 の要確認にし、ページ内の位置の変化は数えない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a8-l1-hash-route-focus.html") });
  const urls = result.findings.filter((f) => f.sc.id === "3.2.1" && f.details?.trigger === "focus-url");
  assert.deepEqual(brief(urls), ["3.2.1 review #settings"], JSON.stringify(brief(result.findings)));
});

test("L-focus-modal-limit: モーダルを閉じた回数が上限に達したら、閉じた後のページを調べていないことを補足に残す", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a8-l1-modal-chain.html") });
  assert.equal(result.data?.completedCycle, false);
  assert.ok(result.notes?.some((note) => note.includes("上限 (3 回)") && note.includes("#answer-4")), JSON.stringify(result.notes));
  // 裏のページの要素には届いていないので、届いていない要素の達成基準を確かめたことにしない。
  const gaps = (result.unexamined ?? []).map((gap) => gap.id);
  for (const id of ["2.1.1", "2.1.2", "2.4.3", "2.4.7", "2.4.11", "2.4.12", "2.4.13", "3.2.1"]) assert.ok(gaps.includes(id), JSON.stringify(result.unexamined));
  assert.deepEqual(result.checked, []);
  // 閉じ込めの指摘は出さない。
  assert.deepEqual(brief(result.findings).filter((f) => f.startsWith("2.1.2")), []);
});

test("L-focus-zero-removed: 先頭の要素が連続で消えて 1 件も調べられないまま止まったときも、確かめたことにしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a8-l9-focus-zero-removed.html") });
  assert.equal(result.data?.completedCycle, false);
  assert.equal(result.data?.focusableCount, 0);
  assert.deepEqual(result.checked, []);
  assert.deepEqual(
    (result.unexamined ?? []).map((gap) => gap.id).sort(),
    ["2.1.1", "2.1.2", "2.4.11", "2.4.12", "2.4.13", "2.4.3", "2.4.7", "3.2.1"],
  );
});

test("L-focus-popup: 前へ進む走査の外 (Shift+Tab で戻る間) に開いたウィンドウも、要確認として報告する", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a8-l1-popup-backward.html") });
  const popups = result.findings.filter((f) => f.sc.id === "3.2.1" && String(f.details?.movedTo ?? "").includes("opened-on-shift-tab"));
  assert.deepEqual(brief(popups), ["3.2.1 review #late"], JSON.stringify(brief(result.findings)));
  assert.equal(popups[0]?.details?.afterWalk, true);
});

test("L-focus-shadow-drop: shadow root の中で一度だけフォーカスを失う要素は、中の要素に当て直して確かめ、不適合にしない", async () => {
  const once = await checkKeyboardFocus({ url: fixture("a8-l1-shadow-drop-once.html") });
  assert.deepEqual(brief(once.findings).filter((f) => / fail /.test(f)), [], JSON.stringify(brief(once.findings)));
  // 毎回手放す要素は、これまでどおり不適合にする。
  const always = await checkKeyboardFocus({ url: fixture("a8-l1-shadow-drop-always.html") });
  assert.deepEqual(brief(always.findings).filter((f) => / fail /.test(f)).sort(), ["2.1.1 fail body > main > redraw-button", "2.4.7 fail body > main > redraw-button", "3.2.1 fail body > main > redraw-button"]);
});

// ---- 黙った打ち切り ----

/** 試すあいだだけ、実験的な機能を有効にする。 */
async function withExperimental<T>(names: string[], run: () => Promise<T>): Promise<T> {
  const original = getWebSettings();
  setWebSettings({ ...original, experimental: names as typeof original.experimental });
  try {
    return await run();
  } finally {
    setWebSettings(original);
  }
}

test("L-cut-moves: 止めた移動の行き先を 3 件で切るときは、残りの数と総数を書く", async () => {
  const result = await checkReflow({ url: fixture("a8-l1-moves-many.html") });
  const note = result.notes?.find((each) => each.includes("別の文書へ移ろうとしました")) ?? "";
  assert.match(note, /a8-l1-move-target-3\.html ほか \d+ 件、全 \d+ 件\)/, JSON.stringify(result.notes));
});

test("L-cut-crawl: 上限で開かなかったページは、何ページからリンクされていても 1 つと数える", async () => {
  const page = (body: string): string => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>t</title></head><body>${body}</body></html>`;
  // 起点は 40 ページへリンクし、どのページも同じ /shared へリンクする。開くのは起点を含めて 30 ページまで。
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    const body = path === "/" ? Array.from({ length: 40 }, (_, i) => `<a href="/p${i}">p${i}</a>`).join(" ") : '<a href="/shared">Shared</a>';
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page(body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const result = await listSiteUrls({ url: `${origin}/`, sources: ["links"], depth: 3 });
    // 開かなかったのは /p29 から /p39 の 11 ページと /shared の 1 ページ。/shared を 29 回数えない。
    assert.ok(result.notes.some((note) => note.includes("12 ページは開いておらず")), JSON.stringify(result.notes));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("L-cut-evidence: 証拠の一覧を上限で切るときは、総数と切ったことの印を付ける", async () => {
  const result = await collectEvidence({ url: fixture("a8-l1-many-lists.html"), criteria: ["1.3.2", "1.3.3", "1.4.5", "2.3.1", "2.5.1", "4.1.3"], screenshot: false });
  const evidence = (id: string): Record<string, unknown> => result.items.find((item) => item.id === id)?.evidence ?? {};
  const expect = (id: string, name: string, listed: number, total: number): void => {
    const e = evidence(id);
    assert.equal((e[name] as unknown[]).length, listed, `${id} ${name}`);
    assert.equal(e[`${name}Total`], total, `${id} ${name}Total ${JSON.stringify(Object.keys(e))}`);
    assert.equal(e[`${name}Truncated`], true, `${id} ${name}Truncated`);
  };
  expect("1.3.2", "layoutTables", 3, 4);
  expect("1.3.3", "candidates", 20, 25);
  expect("1.4.5", "backgroundImages", 20, 25);
  expect("2.3.1", "media", 20, 25);
  expect("2.5.1", "draggable", 20, 25);
  expect("4.1.3", "liveRegions", 20, 25);
  expect("4.1.3", "forms", 10, 12);
});

test("L-cut-evidence: 切っていない一覧には、総数も印も足さない", async () => {
  const result = await collectEvidence({ url: fixture("a8-l1-nav-a.html"), criteria: ["2.5.1", "4.1.3"], screenshot: false });
  const evidence = result.items.find((item) => item.id === "4.1.3")?.evidence ?? {};
  assert.equal(evidence.formsTotal, undefined);
  assert.equal(evidence.formsTruncated, undefined);
});

test("L-cut-destinations: 同じ文言の組を開く上限で切ったら、組の総数と切ったことを書く", async () => {
  const result = await collectEvidence({ url: fixture("a8-l1-same-text-groups.html"), criteria: ["2.4.9"], screenshot: false });
  const evidence = result.items.find((item) => item.id === "2.4.9")?.evidence ?? {};
  assert.equal(evidence.destinationsTruncated, true, JSON.stringify(Object.keys(evidence)));
  assert.equal(evidence.sameTextGroupsTotal, 5);
});

test("L-cut-screenshot: capture_screenshot のページ全体を 6000px で切ったら、説明に全体の高さを書く", async () => {
  const shot = await captureScreenshot({ url: fixture("a8-l1-tall.html"), fullPage: true });
  assert.match(shot.description ?? "", /高さ 6000px。全体は 80\d\dpx あり、下の部分は切れています/, shot.description);
  const short = await captureScreenshot({ url: fixture("a8-l1-dest.html"), fullPage: true });
  assert.doesNotMatch(short.description ?? "", /切れています/, short.description);
});

test("L-cut-form-fields: 欄が 30 個を超えるフォームでは、値を入れなかった欄があることを書く", async () => {
  const result = await withExperimental(["form-errors"], () => checkFormErrors({ url: fixture("a8-l1-long-form.html") }));
  assert.ok(result.notes?.some((note) => note.includes("35 個の欄") && note.includes("先頭の 30 個だけ")), JSON.stringify(result.notes));
  // 残りの欄のエラーの示し方は確かめていないので、3.3.1 と 4.1.3 は確かめたことにしない。
  assert.ok(!result.checked.includes("3.3.1") && !result.checked.includes("4.1.3"), JSON.stringify(result.checked));
});

test("L-cut-embeds: 埋め込みのプレーヤーは 20 件を超えても総数を数える", async () => {
  const report = await withPage({ url: fixture("a8-l1-many-players.html"), viewport: { width: 1280, height: 720 } }, (page) => probeMedia(page));
  assert.equal(report.embeds.length, 20);
  assert.equal(report.embedsTotal, 25);
  const verdict = judgeMedia(report);
  assert.ok(verdict.notes.some((note) => note.includes("埋め込みのプレーヤーが 25 件")), JSON.stringify(verdict.notes));
  assert.deepEqual(verdict.inapplicable, []);
});

test("L-cut-time-events: 時間の出来事を上限で記録しなかったことを、判断材料にも残す", async () => {
  const result = await withExperimental(["time-limits"], () => collectEvidence({ url: fixture("a8-l1-many-alerts.html"), criteria: ["2.2.1"], screenshot: false }));
  const evidence = result.items.find((item) => item.id === "2.2.1")?.evidence ?? {};
  assert.equal((evidence.events as unknown[]).length, 10, JSON.stringify(evidence));
  assert.equal(evidence.eventsDropped, 2);
  assert.equal(evidence.eventsTruncated, true);
});

test("L-cut-site: 3.2.4 と 3.3.7 の指摘を上限で切ったら、総数を注記に書く", async () => {
  const pages = [await takeSnapshot({ url: fixture("a8-l1-nav-a.html") }), await takeSnapshot({ url: fixture("a8-l1-nav-b.html") })];
  const result = comparePages(pages);
  assert.equal(result.findings.filter((f) => f.sc.id === "3.2.4").length, 20);
  assert.equal(result.findings.filter((f) => f.sc.id === "3.3.7").length, 20);
  assert.ok(result.notes?.some((note) => note.startsWith("3.2.4:") && note.includes("25 件")), JSON.stringify(result.notes));
  assert.ok(result.notes?.some((note) => note.startsWith("3.3.7:") && note.includes("25 件")), JSON.stringify(result.notes));
});

// ---- 通信と安全 ----

test("L-net-robots: robots.txt にそのまま書いた ASCII でない文字の決まりも、% の並びの URL に当てる", () => {
  const robots = parseRobots("User-agent: *\nDisallow: /ログアウト\nDisallow: /%e3%81%82\nAllow: /公開/\nDisallow: /公開/");
  assert.equal(isDisallowed(robots, `https://example.com/${encodeURIComponent("ログアウト")}`), true);
  // 16 進の小文字で書いた決まりも、ブラウザの大文字の % の並びに当てる。
  assert.equal(isDisallowed(robots, `https://example.com/${encodeURIComponent("あ")}`), true);
  // 長さが同じなら Allow を優先する。
  assert.equal(isDisallowed(robots, `https://example.com/${encodeURIComponent("公開")}/a`), false);
  assert.equal(isDisallowed(robots, "https://example.com/other"), false);
});

test("L-net-sitemap: sitemap の接頭辞付きの loc、閉じ括弧の前の空白、数値の文字参照を読む", () => {
  const text = `<?xml version="1.0"?><sm:urlset xmlns:sm="http://www.sitemaps.org/schemas/sitemap/0.9">
    <sm:url><sm:loc>https://example.com/a?x=1&#38;y=2</sm:loc></sm:url>
    <url><loc >https://example.com/&#x30ED;&#12464;</loc ></url>
    <url><loc>https://example.com/c&amp;d&#0;&#xD800;</loc></url>
  </sm:urlset>`;
  assert.deepEqual(parseSitemap(text).locs, ["https://example.com/a?x=1&y=2", "https://example.com/ログ", "https://example.com/c&d&#0;&#xD800;"]);
  assert.equal(parseSitemap('<sm:sitemapindex xmlns:sm="x"><sm:sitemap><sm:loc>https://example.com/s.xml</sm:loc></sm:sitemap></sm:sitemapindex>').index, true);
  // 閉じていない loc で止まる。前から 1 回たどるだけで、長い入力でも遅くならない。
  const started = performance.now();
  parseSitemap(`<loc>${"<sm".repeat(200_000)}`);
  assert.ok(performance.now() - started < 3000);
});

test("L-net-start-page: 起点のページに印が付いていても開くが、そのことを注記に書く", async () => {
  const page = (body: string): string => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>t</title></head><body>${body}</body></html>`;
  const seen: string[] = [];
  const server = createServer((req, res) => {
    seen.push(new URL(req.url ?? "/", "http://x").pathname);
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page('<a href="/about">About</a>'));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const result = await listSiteUrls({ url: `${origin}/account/delete`, sources: ["links"], depth: 1 });
    assert.ok(result.notes.some((note) => note.includes("起点のページには caution の印")), JSON.stringify(result.notes));
    const plain = await listSiteUrls({ url: `${origin}/`, sources: ["links"], depth: 1 });
    assert.ok(!plain.notes.some((note) => note.includes("起点のページには")), JSON.stringify(plain.notes));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("L-net-arrays: ツールの入力の配列には、どれも長さの上限がある", async () => {
  const client = new Client({ name: "test", version: "0.0.0" });
  const entry = fileURLToPath(new URL("../src/index.js", import.meta.url));
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [entry, "--experimental", "form-errors,time-limits,ja-reading,site-scope,extra-reviews", "--states"], env: process.env as Record<string, string> }),
  );
  try {
    const tools = (await client.listTools()).tools;
    const unbounded: string[] = [];
    const walk = (schema: unknown, where: string): void => {
      if (!schema || typeof schema !== "object") return;
      const node = schema as Record<string, unknown>;
      if (node.type === "array" && typeof node.maxItems !== "number") unbounded.push(where);
      for (const [key, value] of Object.entries(node)) walk(value, `${where}.${key}`);
    };
    for (const tool of tools) walk(tool.inputSchema, tool.name);
    assert.deepEqual(unbounded, []);
  } finally {
    await client.close();
  }
});

test("L-net-history-back: 戻る先の見えない history.back() を、about:blank への移動と書かない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a8-l1-history-back.html") });
  const moved = result.findings.find((f) => f.sc.id === "3.2.1" && f.selector === "#back");
  assert.equal(moved?.severity, "fail", JSON.stringify(brief(result.findings)));
  assert.match(moved?.message ?? "", /history\.back\(\) で前のページへ戻ろうとしました \(行き先は分かりません\)/);
  assert.doesNotMatch(JSON.stringify(result), /about:blank/);
});

test("L-net-risky-names: 押さない部品の名前を 1 つの一覧にそろえ、取り消し、解除、投稿、確定、登録、フォローを含める", () => {
  for (const name of [
    "キャンセル",
    "予約を取り消す",
    "取消",
    "通知を解除",
    "投稿する",
    "Post",
    "Confirm",
    "確定",
    "承認",
    "会員登録",
    "Cancel subscription",
    "Publish",
    "Approve",
    "公開する",
    "公開 →",
    "登録 !",
    "保存 >",
    "変更を保存 (Ctrl+S)",
    "記事を公開",
    "記事を公開 →",
    "記事を投稿",
    "会員を登録 (無料)",
    "消します",
    "買います",
    "払います",
    "送ります",
    "Log-out",
    "Log-off",
    "Sign-out",
    "Sign-off",
    "Sign-up",
    "Opt-out",
  ]) {
    assert.ok(RISKY_ACTION_NAME.test(name), name);
  }
  for (const name of ["Follow", "フォロー", "いいね", "Subscribe"]) assert.ok(STATE_TOGGLE_NAME.test(name), name);
  // 開いて確かめたい部品と、ふつうのリンクの名前は巻き込まない。語の途中 (Spin、Starter) や見送る、公開 (日付) にも当てない。
  for (const name of ["登録情報", "非公開", "公開日", "公開 (2025年1月)", "登録 > 手続きの流れ", "見送る理由", "見送ります", "Catalog output", "Blog outdoor", "Border style", "Details", "Posts", "Read more"]) {
    assert.ok(!RISKY_ACTION_NAME.test(name), name);
  }
  for (const name of ["Spin", "Starter kit", "Pinned posts"]) assert.ok(!STATE_TOGGLE_NAME.test(name), name);
});

test("L-net-risky-link-names: リンクは、それをする言い方だけを拾い、開いて確かめたいリンクは開く", () => {
  for (const name of [
    "キャンセル",
    "予約を取り消す",
    "取消",
    "通知を解除",
    "投稿する",
    "公開する",
    "保存",
    "公開 →",
    "登録 !",
    "保存！",
    "公開する →",
    "公開する ↗",
    "保存 ⇒",
    "変更を保存 (Ctrl+S)",
    "変更を保存（Ctrl+S）",
    "変更を保存 [Ctrl+S]",
    "変更を保存［任意］",
    "変更を保存【確定】",
    "下書きを破棄",
    "申請を取り下げ",
    "Log out",
    "Sign-out",
    "Delete account",
    "Checkout",
  ]) {
    assert.ok(RISKY_LINK_NAME.test(name), name);
  }
  for (const name of [
    "投稿一覧",
    "最新の投稿",
    "確定申告について",
    "Latest post",
    "Register for the conference",
    "Save 20%",
    "How to confirm your booking",
    "公開日",
    "登録情報",
    "公開 (2025年1月)",
    "登録 > 手続きの流れ",
    "公開する → 詳しくはこちら",
    "変更を保存 (a) (b)",
    "今すぐ買う",
    "消す",
    "消します",
    "払う",
    "メールを送る",
    "記事を公開",
    "記事を投稿",
    "会員を登録",
    "承認",
    "Publish",
    "Approve",
    "フォロー",
    "いいね",
    "Like",
    "Star",
    "Display settings",
    "Replay",
    "Sendai",
    "Descending",
    "Buyer's guide",
    "Catalog output",
    "Blog outdoor",
    "見送る理由",
    "Sign up",
  ]) {
    assert.ok(!RISKY_LINK_NAME.test(name), name);
  }
});

test("L-net-caution-narrow: list_site_urls の caution に RISKY_LINK_NAME やトグル名を巻き込まず、先のページまでたどる", async () => {
  const page = (body: string): string => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>t</title></head><body>${body}</body></html>`;
  const server = createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://x").pathname;
    const body =
      pathname === "/"
        ? '<a href="/follow-guide">フォロー</a> <a href="/orders">注文履歴</a> <a href="/logout">ログアウト</a>'
        : pathname === "/follow-guide"
          ? '<a href="/follow-detail">詳しい案内</a>'
          : pathname === "/orders"
            ? '<a href="/order-detail">注文の見方</a>'
            : "<p>leaf</p>";
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page(body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const result = await listSiteUrls({ url: `${origin}/`, sources: ["links"], depth: 2 });
    const byPath = new Map((result.urls ?? []).map((each) => [new URL(each.url).pathname, each]));
    assert.equal(byPath.get("/follow-guide")?.caution, undefined);
    assert.equal(byPath.get("/orders")?.caution, undefined);
    assert.equal(byPath.get("/logout")?.caution, true);
    // フォローや注文履歴に caution が付かないので、その先のページまでたどれる。
    assert.ok(byPath.has("/follow-detail"), JSON.stringify([...byPath.keys()]));
    assert.ok(byPath.has("/order-detail"), JSON.stringify([...byPath.keys()]));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("L-net-sitemap-cut: 上限ちょうどのページの loc のあとに、読まない拡張の loc だけが残っても、打ち切りにしない", () => {
  const pages = Array.from({ length: 5000 }, (_, i) => `<url><loc>https://example.com/p${i}</loc></url>`).join("");
  const text = `<urlset xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">${pages}<url><image:image><image:loc>https://example.com/i.png</image:loc></image:image></url></urlset>`;
  const parsed = parseSitemap(text);
  assert.equal(parsed.locs.length, 5000);
  assert.equal(parsed.truncated, undefined);
  assert.equal(parseSitemap(`${text.slice(0, -9)}<url><loc>https://example.com/over</loc></url></urlset>`).truncated, true);
});

test("L-net-sitemap-extensions: 画像、動画、ニュースの拡張の loc は、ページの URL として読まない", () => {
  const text =
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:img="http://www.google.com/schemas/sitemap-image/1.1" xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">' +
    "<url><loc>https://example.com/a</loc><img:image><img:loc>https://example.com/photo</img:loc></img:image>" +
    "<video:video><video:loc>https://example.com/clip</video:loc></video:video></url></urlset>";
  assert.deepEqual(parseSitemap(text).locs, ["https://example.com/a"]);
});

test("L-net-risky-switch: 開いた中のフォローのスイッチは押さず、押さなかったことを補足に書く", async () => {
  const result = await checkStates({ url: fixture("a8-l1-switch-follow.html") });
  // Dark mode は押して、aria-checked が変わらないことを要確認にする。Follow は押さない。
  assert.deepEqual(brief(result.findings).filter((f) => f.startsWith("4.1.2")), ["4.1.2 review #dark"]);
  assert.ok(result.notes?.some((note) => note.includes("「Follow」") && note.includes("押していません")), JSON.stringify(result.notes));
});

test("L-net-reflow-names: 1.4.10 の指摘に入るボタンの名前を、60 字で切る", async () => {
  const result = await checkReflow({ url: fixture("a8-l1-reflow-long-button.html") });
  const lost = result.findings.find((f) => f.sc.id === "1.4.10" && Array.isArray(f.details?.controls));
  const controls = lost?.details?.controls as string[];
  assert.equal(controls.length, 1, JSON.stringify(result.findings));
  assert.ok(controls[0]!.length <= 61 && controls[0]!.endsWith("…"), controls[0]);
});

test("L-net-hls-dash: HLS の属性を行の長さに比例する時間で読み、DASH の一重引用符と名前空間付きの名前を読む", () => {
  const hostile = `#EXTM3U\n${Array.from({ length: 62 }, () => `#EXT-X-MEDIA:${"A".repeat(4000)}`).join("\n")}`;
  const started = performance.now();
  parseHls(hostile);
  // 正規表現で読んでいたときは、この入力で約 0.5 秒かかった。
  assert.ok(performance.now() - started < 250, `${performance.now() - started}ms`);
  const hls = parseHls('#EXTM3U\n#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English, CC",LANGUAGE="en",CHARACTERISTICS="public.accessibility.transcribes-spoken-dialog"');
  assert.deepEqual(hls?.tracks, [{ kind: "captions", lang: "en", name: "English, CC" }]);
  const dash = parseDash(
    `<?xml version="1.0"?><mpd:MPD xmlns:mpd="urn:mpeg:dash:schema:mpd:2011" type='dynamic'><mpd:Period>` +
      `<mpd:AdaptationSet contentType='text' lang='ja'><mpd:Role schemeIdUri='urn:mpeg:dash:role:2011' value='caption'/></mpd:AdaptationSet>` +
      `<AdaptationSet contentType = "audio" lang="en"><Role value="description"/></AdaptationSet></mpd:Period></mpd:MPD>`,
  );
  assert.deepEqual(dash, { tracks: [{ kind: "captions", lang: "ja", name: null }, { kind: "descriptions", lang: "en", name: null }], audioTracks: 1, live: true });
});

test("L-net-record: 1000 番め以降の画像を読み、壊れた % の並びは見つからないことにし、リンクは読まない", () => {
  const root = mkdtempSync(path.join(tmpdir(), "kikori-a8-record-"));
  const original = getWebSettings();
  try {
    const folder = "20261221T000000Z-localhost-0123abcd";
    mkdirSync(path.join(root, folder));
    writeFileSync(path.join(root, folder, "1000-reflow.png"), Buffer.from("89504e470d0a1a0a", "hex"));
    writeFileSync(path.join(root, "secret.png"), Buffer.from("secret"));
    setWebSettings({ ...original, keepRecord: root });
    assert.equal(readRecord(folder, "1000-reflow.png").blob, Buffer.from("89504e470d0a1a0a", "hex").toString("base64"));
    assert.throws(() => readRecordAt(folder, "%E3-reflow.png"), /見つかりません|No record file/);
    // リンクは、記録のフォルダの外を指すので読まない。
    try {
      symlinkSync(path.join(root, "secret.png"), path.join(root, folder, "001-link.png"));
      assert.throws(() => readRecord(folder, "001-link.png"), /見つかりません|No record file/);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EPERM") throw error;
    }
  } finally {
    setWebSettings(original);
    rmSync(root, { recursive: true, force: true });
  }
});

test("L-net-file-root: file: の範囲のディレクトリが後で消えたら、生の ENOENT ではなく何が見つからないかを伝える", () => {
  const root = mkdtempSync(path.join(tmpdir(), "kikori-a8-root-"));
  const original = getSettings();
  try {
    writeFileSync(path.join(root, "page.html"), "<!doctype html><title>t</title>");
    configure({ ...original, fileRoot: root });
    const url = pathToFileURL(path.join(root, "page.html"));
    assert.equal(getPlatform().resolveFile(url).protocol, "file:");
    rmSync(root, { recursive: true, force: true });
    assert.throws(() => getPlatform().resolveFile(url), (error: Error) => error.message.includes("見つかりません") && error.message.includes(root) && !/ENOENT/.test(error.message));
    assert.equal(getPlatform().fileResourceAllowed?.(url) ?? false, false);
  } finally {
    configure(original);
    rmSync(root, { recursive: true, force: true });
  }
});
