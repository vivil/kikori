import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { checkReflow } from "../packages/core/src/web/checks/reflow.js";
import { withPage } from "../packages/core/src/web/page.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const of = (result: Awaited<ReturnType<typeof checkReflow>>, id: string, selector?: string) =>
  result.findings.filter((f) => f.sc.id === id && (selector === undefined || f.selector === selector));

test("M-11: 無効な部品と pointer-events: none は測らず、aria-disabled は要確認にする", async () => {
  const result = await checkPresentation({ url: fixture("a6-disabled-targets.html") });
  const size = result.findings.filter((f) => f.sc.id === "2.5.5" || f.sc.id === "2.5.8");
  assert.ok(!size.some((f) => f.selector === "#off" || f.selector === "#none" || f.selector === "#dead"));
  const aria = size.filter((f) => f.selector === "#aria");
  assert.ok(aria.every((f) => f.severity === "review"), JSON.stringify(aria));
  assert.ok(size.some((f) => f.selector === "#real" && f.sc.id === "2.5.5" && f.severity === "fail"));
  assert.ok(!size.some((f) => f.selector === "#real" && f.sc.id === "2.5.8" && f.severity === "fail"));
});

test("M-12: html が overflow を隠し body がスクロールするページを、ページのスクロールとして扱う", async () => {
  const body = await checkReflow({ url: fixture("a6-body-scroll.html") });
  assert.ok(of(body, "1.4.10", "#wide").some((f) => f.severity === "fail"), JSON.stringify(of(body, "1.4.10")));

  // 画面全体を覆う殻をページのスクロール元とみなすのは形からの推定なので、殻の中のはみ出しは要確認にとどめる (R4-01)。
  const shell = await checkReflow({ url: fixture("a6-shell-scroll.html") });
  const wide = of(shell, "1.4.10", "#wide");
  assert.ok(wide.length > 0 && wide.every((f) => f.severity === "review"), JSON.stringify(of(shell, "1.4.10")));
});

test("M-13: 中身のない箱のはみ出しは要確認にし、端を越える文字は不適合にする", async () => {
  const decor = await checkReflow({ url: fixture("a6-decor-overflow.html") });
  const boxes = of(decor, "1.4.10", "#decor");
  assert.ok(boxes.length > 0, JSON.stringify(of(decor, "1.4.10")));
  assert.ok(boxes.every((f) => f.severity === "review"));

  const text = await checkReflow({ url: fixture("reflow-bad.html") });
  assert.ok(of(text, "1.4.10", "#wide").some((f) => f.severity === "fail"));
});

test("M-14: display: contents の中の文字を、拡大しても大きくならない文字として測る", async () => {
  const result = await checkReflow({ url: fixture("a6-contents-text.html") });
  const growth = result.findings.find((f) => f.sc.id === "1.4.4" && f.details?.smallestGrowth !== undefined);
  assert.ok(growth, JSON.stringify(result.findings.filter((f) => f.sc.id === "1.4.4")));
  assert.equal(growth?.severity, "fail");
});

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

test("B-1: aria-disabled の小さいターゲットは 2.5.8 で要確認にし、有効な隣は不適合にしない", async () => {
  const result = await checkPresentation({ url: fixture("a6-adjacent-targets.html") });
  const minimum = result.findings.filter((f) => f.sc.id === "2.5.8");
  assert.ok(!minimum.some((f) => f.selector === "#ok"), JSON.stringify(minimum.map((f) => [f.selector, f.severity])));
  const off = minimum.filter((f) => f.selector === "#off");
  assert.equal(off.length, 1, JSON.stringify(minimum.map((f) => [f.selector, f.severity, f.details?.doubt])));
  assert.equal(off[0]!.severity, "review");
  assert.equal(off[0]!.details?.doubt, "inactive");
});
