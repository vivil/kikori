import assert from "node:assert/strict";
import { test } from "node:test";
import { checkExtraReviews } from "../packages/core/src/web/checks/extraReviews.js";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { withPage } from "../packages/core/src/web/page.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

test("M-09: iframe の中の自動再生とフォームで、1.4.2 を調べたことや 3.3.x の該当なしにしない", async () => {
  const result = await checkPresentation({ url: fixture("a6-iframe-page.html") });
  assert.ok(!result.checked.includes("1.4.2"));
  for (const id of ["3.3.1", "3.3.2", "3.3.3", "3.3.5"]) assert.ok(!result.inapplicable?.includes(id), id);
});

test("M-10: iframe のセレクタを、兄弟の中の位置で作る", async () => {
  const result = await checkExtraReviews({ url: fixture("a6-iframe-frames.html") });
  const finding = result.findings.find((f) => f.sc.id === "4.1.2");
  const frames = (finding?.details?.frames as { selector: string; url: string }[]) ?? [];
  assert.equal(frames.length, 2, JSON.stringify(result.findings));
  for (const frame of frames) {
    assert.ok(!/^iframe:nth-of-type\(\d+\)$/.test(frame.selector), frame.selector);
    assert.match(frame.selector, /div/);
  }
});

test("A-1: 固定ヘッダーの下にない iframe 内のボタンを、戻る向きの 2.4.11 で不適合にしない", async (t) => {
  // file: の iframe は、既定では読み込みを許可していない。同じ場所の iframe を許可する。
  const original = getWebSettings();
  setWebSettings({ ...original, allowedFrameHosts: ["self"] });
  t.after(() => setWebSettings(original));

  const result = await checkKeyboardFocus({ url: fixture("a6-frame-focus-page.html") });
  const backward = result.findings.filter((f) => f.sc.id === "2.4.11" && f.details?.direction === "backward");
  assert.ok(!backward.some((f) => f.severity === "fail"), JSON.stringify(backward.map((f) => [f.severity, f.details?.text])));

  // iframe の中の要素のセレクターは、iframe 要素をたどる形になり、中の文書だけの組み立てにはならない。
  const selector = await withPage({ url: fixture("a6-frame-focus-page.html"), viewport: { width: 1280, height: 720 } }, async (page) => {
    await page.waitForTimeout(300);
    return page.evaluate(() => {
      const frame = document.querySelector("iframe");
      const button = frame?.contentDocument?.getElementById("inner-btn");
      return button ? window.__kikori.describe(button).selector : null;
    });
  });
  assert.ok(selector !== null && selector.includes("iframe"), String(selector));
});
