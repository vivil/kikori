import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { checkExtraReviews } from "../packages/core/src/web/checks/extraReviews.js";
import { withPage } from "../packages/core/src/web/page.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { serveFixtures } from "./helpers/fixture-server.js";
import { fixture, fixtures, of, result } from "./helpers/support.js";

const served = serveFixtures();

// 閃光とメディアの検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();

test("M-10: iframe のセレクタを、兄弟の中の位置で作る", async () => {
  const result = await checkExtraReviews({ url: fixture("a6-iframe-frames.html") });
  const finding = result.findings.find((f) => f.sc.id === "4.1.2");
  const frames = (finding?.details?.frames as { selector: string; url: string }[]) ?? [];
  assert.equal(frames.length, 2, JSON.stringify(result.findings));
  // それぞれのセレクタは、ページの中でちょうど 1 つの iframe を指し、2 つのセレクタは別々の iframe を指す。
  const resolved = await withPage({ url: fixture("a6-iframe-frames.html"), viewport: { width: 1280, height: 720 } }, (page) =>
    page.evaluate((selectors) => {
      const all = [...document.querySelectorAll("iframe")];
      return selectors.map((selector) => [...document.querySelectorAll(selector)].map((el) => all.indexOf(el as HTMLIFrameElement)));
    }, frames.map((frame) => frame.selector)),
  );
  frames.forEach((frame, i) => {
    assert.ok(!/^iframe:nth-of-type\(\d+\)$/.test(frame.selector), frame.selector);
    assert.equal(resolved[i]!.length, 1, `${frame.selector}: ${JSON.stringify(resolved[i])}`);
  });
  assert.deepEqual(resolved.map((found) => found[0]).sort(), [0, 1], JSON.stringify(frames));
});

test("iframe の上限: ちょうど 30 個なら、先頭だけを調べたとは書かず、31 個なら書く", { timeout: 180_000 }, async () => {
  const capped = /iframe は、先頭の 30 個だけを調べました/;
  const thirty = await checkExtraReviews({ url: `${served.origin}/lo2-frames-30.html` });
  assert.ok(!(thirty.notes ?? []).some((note) => capped.test(note)), JSON.stringify(thirty.notes));
  const thirtyOne = await checkExtraReviews({ url: `${served.origin}/lo2-frames-31.html` });
  assert.ok((thirtyOne.notes ?? []).some((note) => capped.test(note)), JSON.stringify(thirtyOne.notes));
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

describe("実験的な機能を有効にしたとき: states, extra-reviews, ja-reading, time-limits", () => {
  before(() => setWebSettings({ ...original, experimental: ["states", "extra-reviews", "ja-reading", "time-limits"] }));
  after(() => setWebSettings(original));

test("L-2.2.2 と記号のキー: 5 秒後の 1 回の書き換えを「書き換わり続けている」と書かず、試さなかったキーを数えない", async () => {
  const result = await checkExtraReviews({ url: fixture("a8-l2-one-change.html") });
  const late = result.findings.find((f) => f.sc.id === "2.2.2" && f.selector === "#late");
  assert.ok(late, JSON.stringify(result.findings));
  assert.doesNotMatch(late.message, /書き換わり続けて/);
  assert.match(late.message, /1 回/);
  assert.equal((result.data as { symbolKeysTried: number }).symbolKeysTried, 0);
  assert.ok(!result.notes?.some((note) => note.includes("書き換わり続けて")), JSON.stringify(result.notes));
});
});
