import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { criterion } from "../packages/core/src/criteria.js";
import { failure } from "../packages/core/src/findings.js";
import { type CheckResult, SC } from "../packages/core/src/types.js";
import { COVERS } from "../packages/core/src/web/checks/audit.js";
import { criteriaByUrl, mergeTargets } from "../packages/core/src/web/checks/urls.js";
import { captureScreenshot } from "../packages/core/src/web/evidence.js";
import { failedOnMissingElement, getPlatform, withPage } from "../packages/core/src/web/page.js";
import { readRecord, readRecordAt } from "../packages/core/src/web/recordResources.js";
import { RISKY_ACTION_NAME, RISKY_LINK_NAME, STATE_TOGGLE_NAME } from "../packages/core/src/web/riskyLinks.js";
import { findRolelessControls } from "../packages/core/src/web/roleless.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { configure, getSettings } from "../src/config.js";
import { fixture, fixtures, page, serveFiles } from "./helpers/support.js";

// 閃光とメディアの検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();

test("A-3: opacity: 0 の祖先の中の display: contents は、見えていることにしない", async () => {
  const visibility = await withPage({ url: fixture("a6-contents-opacity.html"), viewport: { width: 1280, height: 720 } }, async (page) =>
    page.evaluate(() => ({
      contents: window.__kikori.isVisible(document.getElementById("contents")!),
      shown: window.__kikori.isVisible(document.getElementById("shown")!),
    })),
  );
  assert.equal(visibility.contents, false);
  assert.equal(visibility.shown, true);
});

test("M-72: 待ち時間と URL を空白で区切った meta refresh も、移った先のページを調べる", async () => {
  const title = await withPage({ url: fixture("a6-refresh-space.html"), viewport: { width: 800, height: 600 } }, (page) => page.title());
  assert.equal(title, "Plain page");
});

test("M-24: 既定の検査のファイルが報告しうる達成基準は、すべて COVERS に挙げてある", () => {
  // 検査のファイルが指摘に使う SC.xxx と、checked、needsJudgment、inapplicable に入れる番号を読む。
  const ids = (file: string): string[] => {
    const source = readFileSync(fileURLToPath(new URL(`../../packages/core/src/web/checks/${file}`, import.meta.url)), "utf8");
    const named = [...source.matchAll(/\bSC\.([A-Za-z0-9]+)/g)].map((match) => (SC as Record<string, { id: string } | undefined>)[match[1]!]?.id).filter((id): id is string => id !== undefined);
    const pushed = [...source.matchAll(/(?:checked|needsJudgment|inapplicable)\.push\(([^)]*)\)/g)].flatMap((match) => [...match[1]!.matchAll(/"(\d\.\d+\.\d+)"/g)].map((id) => id[1]!));
    return [...new Set([...named, ...pushed])];
  };
  const files = [["interaction", "interaction.ts"], ["keyboard_focus", "focus.ts"], ["presentation", "presentation.ts"], ["reflow", "reflow.ts"], ["text_spacing", "textSpacing.ts"], ["link_purpose", "links.ts"], ["form_errors", "formErrors.ts"], ["time_limits", "timing.ts"], ["ja_reading", "reading.ts"], ["states", "states.ts"], ["extra_reviews", "extraReviews.ts"]] as const;
  for (const [check, file] of files) {
    const missing = ids(file).filter((id) => !COVERS[check]!.includes(id));
    assert.deepEqual(missing, [], `${check}: ${missing.join(", ")}`);
  }
});

test("R5-14: Shadow DOM の中の範囲を渡されたら、中の部品を調べていないと補足する", async () => {
  const result = await withPage({ url: fixture("a7-roleless-shadow-root.html"), viewport: { width: 1280, height: 720 } }, async (page) => {
    await page.waitForTimeout(200);
    const root = await page.evaluate(() => window.__kikori.selector(document.querySelector("menu-box")!.shadowRoot!.getElementById("panel")!));
    return { root, found: await findRolelessControls(page, [root]) };
  });
  assert.ok(result.root.includes(" >> "), result.root);
  assert.ok(result.found.notes.some((note) => note.includes("Shadow DOM")), JSON.stringify(result.found.notes));
});

test("B-2: null を DOM の操作に渡した失敗も、ない要素を読もうとした失敗として見分ける", () => {
  assert.equal(failedOnMissingElement(new Error("page.evaluate: TypeError: Failed to execute 'createTreeWalker' on 'Document': parameter 1 is not of type 'Node'.")), true);
  assert.equal(failedOnMissingElement(new Error("page.evaluate: TypeError: Failed to execute 'observe' on 'MutationObserver': parameter 1 is not of type 'Node'.")), true);
  // 型の違う失敗のうち、Node 以外を求めるものは置き換えない。
  assert.equal(failedOnMissingElement(new Error("page.evaluate: TypeError: Failed to execute 'fetch' on 'Window': parameter 1 is not of type 'Request'.")), false);
});

test("自己点検: id の参照は、指す側の要素と同じ木 (shadow root) の中で解決する", async () => {
  const withHost = page(`<div id="host"></div><p id="name">Light name</p><script>
    const root = document.getElementById("host").attachShadow({ mode: "open" });
    root.innerHTML = '<span id="name">Shadow name</span><button id="b" aria-labelledby="name">x</button>';
  </script>`);
  await serveFiles({ "/": ["text/html", withHost] }, async (origin) => {
    await withPage({ url: `${origin}/`, viewport: { width: 800, height: 600 }, check: "test" }, async (p) => {
      const names = await p.evaluate(() => {
        const button = document.getElementById("host")!.shadowRoot!.getElementById("b")!;
        const light = document.querySelector("p")!;
        return [window.__kikori.byId(button, "name")?.textContent, window.__kikori.byId(light, "name")?.textContent, window.__kikori.byId(button, "")];
      });
      assert.deepEqual(names, ["Shadow name", "Light name", null]);
    });
  });
});

test("L-cut-screenshot: capture_screenshot のページ全体を 6000px で切ったら、説明に全体の高さを書く", async () => {
  const shot = await captureScreenshot({ url: fixture("a8-l1-tall.html"), fullPage: true });
  assert.match(shot.description ?? "", /高さ 6000px。全体は 80\d\dpx あり、下の部分は切れています/, shot.description);
  const short = await captureScreenshot({ url: fixture("a8-l1-dest.html"), fullPage: true });
  assert.doesNotMatch(short.description ?? "", /切れています/, short.description);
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

test("押すと状態が変わるボタンの名前は、取り消しや、すでに済んだ言い方でも見分ける", () => {
  for (const name of ["Follow", "Unfollow", "Following", "Favourited", "Unmute", "Unlike", "Unpin", "Subscribed", "Starred"]) assert.ok(STATE_TOGGLE_NAME.test(name), name);
  for (const name of ["Followers", "Likely causes", "Starting out", "Pinned posts", "Following feed", "Pinterest", "Commute", "Startup guide"]) assert.ok(!STATE_TOGGLE_NAME.test(name), name);
});

describe("実験的な機能を有効にしたとき: states, extra-reviews, ja-reading, time-limits", () => {
  before(() => setWebSettings({ ...original, experimental: ["states", "extra-reviews", "ja-reading", "time-limits"] }));
  after(() => setWebSettings(original));

test("L-audit_urls: http と https の違いだけの URL は、1 つにまとめる", () => {
  const merged = mergeTargets([
    { url: "http://e.test/a", key: "http://e.test/a" },
    { url: "https://e.test/a", key: "https://e.test/a" },
    { url: "https://e.test/b", key: "https://e.test/b" },
  ]);
  assert.deepEqual(merged.map((each) => each.url), ["http://e.test/a", "https://e.test/b"]);
});

test("L-audit_urls: byCriterion は、ページどうしを比べた指摘も crossPage に数える", () => {
  const crossPage: CheckResult = {
    check: "cross_page",
    url: "https://e.test/",
    viewport: { width: 1280, height: 720 },
    summary: { fail: 1, review: 1 },
    findings: [
      failure({ basis: "read", confirmed: { given: true } }, { sc: criterion("3.2.6"), selector: "a", message: "m" }),
      { sc: criterion("2.4.2"), severity: "review", selector: "title", message: "m" },
    ],
    checked: [],
  };
  const byCriterion = criteriaByUrl([], crossPage, "2.2");
  assert.deepEqual(byCriterion, [
    { sc: "2.4.2", fail: [], review: [], crossPage: { fail: 0, review: 1 } },
    { sc: "3.2.6", fail: [], review: [], crossPage: { fail: 1, review: 0 } },
  ]);
  // 対象のバージョンにない達成基準 (2.2 で加わった 3.2.6) は、2.1 では数えない。
  assert.deepEqual(criteriaByUrl([], crossPage, "2.1").map((each) => each.sc), ["2.4.2"]);
});
});
