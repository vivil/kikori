import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { chromium } from "playwright";
import { checkReflow } from "../packages/core/src/web/checks/reflow.js";
import { checkTextSpacing } from "../packages/core/src/web/checks/textSpacing.js";
import { withPage } from "../packages/core/src/web/page.js";
import { parseArgs } from "../src/config.js";

const fixtures = new URL("../../test/fixtures/", import.meta.url);
const fixture = (name: string): string => new URL(name, fixtures).href;

// --- 設定、配布、CI ---

// 20 L1
test("L1: 値を取るオプションのすぐ後の -h は、値にせず、ヘルプのオプションとして読む", () => {
  // --file-root の値が足りないことを知らせる。-h をディレクトリの名前として取り込まない。
  assert.throws(() => parseArgs(["--file-root", "-h"], { KIKORI_LANG: "en" }), /--file-root requires a value/);
  assert.throws(() => parseArgs(["--allow-host", "-h"], { KIKORI_LANG: "en" }), /--allow-host requires a value/);
  // = で続けて書けば、-h も値にできる。
  assert.equal(parseArgs(["--keep-record=-h"], { KIKORI_LANG: "en" }).settings.keepRecord, "-h");
  // -h だけなら、これまでどおりヘルプ。
  assert.equal(parseArgs(["-h"], { KIKORI_LANG: "en" }).help, true);
});

// 20 L17
test("L17: 記録の範囲の値が誤っているときは、値をくれた側 (オプションか環境変数か) を名指す", () => {
  assert.throws(() => parseArgs([], { KIKORI_LANG: "en", KIKORI_KEEP_RECORD_SCOPE: "some" }), (error: Error) => error.message.startsWith("KIKORI_KEEP_RECORD_SCOPE takes review or all: some"));
  assert.throws(() => parseArgs([], { KIKORI_LANG: "en", KIKORI_KEEP_EVIDENCE_SCOPE: "some" }), (error: Error) => error.message.startsWith("KIKORI_KEEP_EVIDENCE_SCOPE takes review or all: some"));
  assert.throws(() => parseArgs(["--keep-record-scope", "some"], { KIKORI_LANG: "en" }), (error: Error) => error.message.startsWith("--keep-record-scope takes review or all: some"));
  // オプションは環境変数より優先するので、誤ったオプションの値はオプションの名前で知らせる。
  assert.throws(() => parseArgs(["--keep-evidence-scope", "some"], { KIKORI_LANG: "ja", KIKORI_KEEP_RECORD_SCOPE: "all" }), (error: Error) => error.message.startsWith("--keep-evidence-scope には review か all を指定してください: some"));
});

// 21 L4
test("L4: commitlint は、dependabot の署名行があるだけのメッセージを素通りさせない", async () => {
  const config = (await import(new URL("../../commitlint.config.js", import.meta.url).href)) as { default: { ignores: ((message: string) => boolean)[] } };
  const ignored = (message: string): boolean => config.default.ignores.some((ignore) => ignore(message));
  const signed = "Signed-off-by: dependabot[bot] <support@github.com>";
  // dependabot.yml の接頭辞 ci で始まる、dependabot の更新のメッセージ。本文の行が長いので、検査から外す。
  assert.equal(ignored(`ci: bump actions/setup-node from 7.1.0 to 7.2.0\n\nBumps [actions/setup-node](https://github.com/actions/setup-node) from 7.1.0 to 7.2.0.\n\n${signed}\n`), true);
  // 署名行を写しただけのメッセージは、ほかのメッセージと同じく検査する。
  assert.equal(ignored(`Update everything\n\n${signed}\n`), false);
  assert.equal(ignored(`feat: change the release\n\n${signed}\n`), false);
  assert.equal(ignored(`ci: bump actions/setup-node from 7.1.0 to 7.2.0\n`), false);
});

// 20 L12, L13 と、CI の 1 つの部分にかかる時間
test("L12/L13: テストを分ける数は、CI とリリースでそろえ、kikori-mobile も公開の前に共通部分のテストを通す", () => {
  const workflow = (name: string): string => readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), "utf8");
  const shards = (text: string): { list: number[]; count: number }[] =>
    [...text.matchAll(/shard: \[([\d, ]+)\][\s\S]*?SHARDS: (\d+)/g)].map((match) => ({ list: match[1]!.split(",").map((n) => Number(n.trim())), count: Number(match[2]) }));
  const ci = shards(workflow("ci.yml"));
  const release = shards(workflow("release.yml"));
  const mobile = shards(workflow("release-mobile.yml"));
  assert.equal(ci.length, 1);
  // 前回の CI で、20 分の上限のうち 17 分かかった部分があった。分ける数を増やして、1 つの部分を短くする。
  assert.ok(ci[0]!.count >= 10, String(ci[0]!.count));
  for (const each of [...ci, ...release, ...mobile]) assert.deepEqual(each.list, Array.from({ length: each.count }, (_, i) => i + 1));
  assert.deepEqual(release, ci);
  // kikori-mobile は共通部分 (packages/core) を同梱する。公開の前に、kikori と同じテストを通す。
  assert.deepEqual(mobile, ci);
  assert.match(workflow("release-mobile.yml"), /publish:[\s\S]*?needs: \[test, core-test\]/);
});

// --- フィクスチャ ---

// 22 L3
test("L3: role=grid の表も、行 (row) の中のはみ出しを、表と同じく要確認にする", async () => {
  const result = await checkReflow({ url: fixture("au-reflow-role-table.html") });
  const sheet = result.findings.filter((f) => f.sc.id === "1.4.10" && f.selector.startsWith("#sheet"));
  assert.deepEqual(sheet.map((f) => [f.severity, f.details?.side]), [["review", "right"]]);
});

// 23 L3
test("L3: スクリーンリーダー向けに見えなくした文字は、切れた文字に数えない", async () => {
  const clipped = await withPage({ url: fixture("lo6-contents-clip.html"), viewport: { width: 1280, height: 720 } }, async (page) => {
    await page.evaluate(() => window.__kikori.collectText(100));
    const measured = await page.evaluate(() => window.__kikori.measureText());
    const ids = await page.evaluate(() => window.__kikori.textElements.map((el) => el.id));
    return Object.fromEntries(ids.map((id, i) => [id, measured[i]!.clipped]));
  });
  assert.equal(clipped["hidden-text"], false);
  const result = await checkTextSpacing({ url: fixture("lo6-contents-clip.html") });
  assert.deepEqual(result.findings.filter((f) => f.sc.id === "1.4.12" && f.selector.includes("hidden-text")), []);
});

// 25 L2
test("L2: text-spacing-bad の #spill は、間隔を広げる前は収まり、広げると下の段落に重なる", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(fixture("text-spacing-bad.html"));
    const gap = (): Promise<number> =>
      page.evaluate(() => {
        const range = document.createRange();
        range.selectNodeContents(document.getElementById("spill")!);
        return document.getElementById("next")!.getBoundingClientRect().top - range.getBoundingClientRect().bottom;
      });
    // 重なりの許容 (2 px) に頼らず、はっきり離れている。
    assert.ok((await gap()) > 2, String(await gap()));
  } finally {
    await browser.close();
  }
  const result = await checkTextSpacing({ url: fixture("text-spacing-bad.html") });
  assert.equal(result.findings.find((f) => f.selector === "#spill")?.details?.overlapsWith, "#next");
});
