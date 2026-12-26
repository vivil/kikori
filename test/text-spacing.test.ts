import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { chromium } from "playwright";
import type { CheckResult } from "../packages/core/src/types.js";
import { checkTextSpacing } from "../packages/core/src/web/checks/textSpacing.js";
import { withPage } from "../packages/core/src/web/page.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { fails, fixture, fixtures, severities, sizesOf } from "./helpers/support.js";

/** 1.4.12 の指摘を、重さ、要素、重なった相手で並べる。 */
const spacing = (result: CheckResult): string[] =>
  result.findings.filter((f) => f.sc.id === "1.4.12").map((f) => `${f.severity} ${f.selector}${f.details?.overlapsWith === undefined ? "" : ` ${String(f.details.overlapsWith)}`}`);

// 閃光とメディアの検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();

// --- 1.4.12: 重なりは、まとめた箱ではなく、行ごとの矩形で比べる ---

test("1.4.12: 間隔を広げて折り返したリンクと、次の行の隣のリンクを、重なりとしない", async () => {
  const result = await checkTextSpacing({ url: fixture("a5c-spacing-wrap.html") });
  assert.deepEqual(spacing(result), []);
  assert.equal(result.summary.fail, 0);
});

test("1.4.12: 高さを固定した箱からあふれた文字が、同じ段落の次の行に本当に重なるときは、不適合にする", async () => {
  const result = await checkTextSpacing({ url: fixture("a5c-spacing-overlap.html") });
  assert.deepEqual(spacing(result), ["fail #fixed #below"]);
});

test("1.4.12: 高さを固定した箱からあふれた文字が、下の段落に重なるときは、これまでどおり不適合にする", async () => {
  const result = await checkTextSpacing({ url: fixture("text-spacing-bad.html") });
  assert.ok(spacing(result).includes("fail #spill #next"), spacing(result).join("\n"));
});

// --- H-12: 包含ブロックの外の overflow: hidden は、固定配置や絶対配置の文字を切らない ---

test("1.4.12: 固定配置や絶対配置の文字は、包含ブロックの連なりにない overflow: hidden の祖先には切られない", async () => {
  const result = await checkTextSpacing({ url: fixture("a5e-fixed-toast.html") });
  assert.deepEqual(severities(result, "1.4.12", "#toast"), []);
  assert.deepEqual(severities(result, "1.4.12", "#escape"), []);
  // 位置を決めた祖先や、transform を持つ祖先は包含ブロックなので、これまでどおり切れた文字を不適合にする。
  assert.deepEqual(severities(result, "1.4.12", "#held"), ["fail"]);
  assert.deepEqual(severities(result, "1.4.12", "#fixed-held"), ["fail"]);
});

// --- H-14: 前後の測定のあいだに動いたもの ---

test("1.4.12: CSS のアニメーションで流れるティッカーを、文字の間隔のせいで切れたとしない", async () => {
  for (let run = 0; run < 3; run++) {
    const result = await checkTextSpacing({ url: fixture("a5e-ticker-css.html") });
    assert.deepEqual(fails(result, "1.4.12"), ["#fixed-height"], `${run + 1} 回目`);
  }
});

test("1.4.12: スクリプトで動くティッカーは、間隔と関係なく動いたので、不適合にせず要確認にする", async () => {
  for (let run = 0; run < 3; run++) {
    const result = await checkTextSpacing({ url: fixture("a5e-ticker-js.html") });
    assert.deepEqual(fails(result, "1.4.12"), [], `${run + 1} 回目`);
    for (const finding of result.findings.filter((f) => f.sc.id === "1.4.12")) assert.equal(finding.details?.doubt, "moved", `${run + 1} 回目 ${finding.selector}`);
  }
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

describe("実験的な機能を有効にしたとき: states, extra-reviews, ja-reading, time-limits", () => {
  before(() => setWebSettings({ ...original, experimental: ["states", "extra-reviews", "ja-reading", "time-limits"] }));
  after(() => setWebSettings(original));

test("L-isClipped: 高さ 0 の囲みで止まらず、その外の overflow: hidden が切り取る文字を見つける", async () => {
  const result = await checkTextSpacing({ url: fixture("a8-l2-zero-height.html") });
  assert.ok(result.findings.some((f) => f.sc.id === "1.4.12" && f.selector.includes("#text")), JSON.stringify(result.findings.map((f) => [f.sc.id, f.severity, f.selector])));
});
});
