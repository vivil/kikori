import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import type { CheckResult } from "../packages/core/src/types.js";
import { auditPage, COVERS } from "../packages/core/src/web/checks/audit.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { checkReflow } from "../packages/core/src/web/checks/reflow.js";
import { checkTextSpacing } from "../packages/core/src/web/checks/textSpacing.js";
import { withPage } from "../packages/core/src/web/page.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const of = (result: CheckResult, id: string, selector?: string) => result.findings.filter((f) => f.sc.id === id && (selector === undefined || f.selector === selector));
const shown = (result: CheckResult, id: string): string => JSON.stringify(of(result, id).map((f) => [f.severity, f.selector, f.message.slice(0, 100)]));

// 音のファイルを遅らせて返すために、フィクスチャーを HTTP で配る。?delay=ミリ秒 で応答を遅らせる。
const root = fileURLToPath(new URL("../../test/fixtures/", import.meta.url));
let server: Server;
let base: string;
before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const name = url.pathname.replace(/^\/+/, "");
    const delay = Number(url.searchParams.get("delay") ?? "0");
    const timer = setTimeout(() => {
      try {
        if (name.includes("..") || !name.startsWith("a7-")) throw new Error("not served");
        const body = readFileSync(root + name);
        res.writeHead(200, { "content-type": name.endsWith(".wav") ? "audio/wav" : "text/html; charset=utf-8", "content-length": body.length });
        res.end(body);
      } catch {
        res.writeHead(404);
        res.end();
      }
    }, delay);
    timer.unref();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server?.closeAllConnections();
  server?.close();
});

test("R4-01: 上端の横に流れるカルーセルを、ページのスクロール元とみなして 1.4.10 の不適合にしない", async () => {
  const result = await checkReflow({ url: fixture("a7-carousel.html") });
  assert.ok(!of(result, "1.4.10").some((f) => f.severity === "fail"), shown(result, "1.4.10"));
  // カルーセルは、横にスクロールする領域として要確認になる。
  assert.ok(of(result, "1.4.10", "#hero").some((f) => f.severity === "review"), shown(result, "1.4.10"));
});

test("R4-01: html と body が隠し、画面全体を覆ってスクロールする殻のはみ出しは、要確認にとどめる", async () => {
  const result = await checkReflow({ url: fixture("a6-shell-scroll.html") });
  const wide = of(result, "1.4.10", "#wide");
  assert.ok(wide.length > 0, shown(result, "1.4.10"));
  assert.ok(wide.every((f) => f.severity === "review"), shown(result, "1.4.10"));
  assert.ok(wide.some((f) => f.details?.doubt === "shell"), shown(result, "1.4.10"));
  // R4-12: ページ全体の要確認は、スクロールする殻の大きさを示す。
  const page = of(result, "1.4.10", "html")[0];
  assert.equal(page?.details?.pageScroller, "shell", shown(result, "1.4.10"));
  assert.equal(typeof page?.details?.scrollerScroll, "number");
});

test("R4-13: 固定した箱の中の殻は、固定した箱の中身としてではなく、殻のはみ出しとして示す", async () => {
  const result = await checkReflow({ url: fixture("a7-shell-in-fixed.html") });
  const wide = of(result, "1.4.10", "#wide");
  assert.ok(wide.length > 0 && wide.every((f) => f.severity === "review"), shown(result, "1.4.10"));
  assert.ok(wide.some((f) => f.details?.doubt === "shell"), shown(result, "1.4.10"));
});

test("R4-03: 文字が端を越える箱は、中の飾りの線も一緒にはみ出していても、不適合にする", async () => {
  const result = await checkReflow({ url: fixture("a7-text-with-rule.html") });
  assert.ok(of(result, "1.4.10", "#wide").some((f) => f.severity === "fail"), shown(result, "1.4.10"));
  // 中身のない箱だけのはみ出しは、これまでどおり要確認にする。
  const decor = await checkReflow({ url: fixture("a6-decor-overflow.html") });
  assert.ok(!of(decor, "1.4.10").some((f) => f.severity === "fail"), shown(decor, "1.4.10"));
});

test("R4-04: shadow root の中の文字も、host の祖先の overflow で切れたことを見つける", async () => {
  const measured = await withPage({ url: fixture("a7-shadow-clip.html"), viewport: { width: 1280, height: 720 } }, (page) =>
    page.evaluate(() => {
      window.__kikori.collectText(100);
      return window.__kikori.measureText().map((m, i) => [window.__kikori.textElement(i)!.id, m.clipped]);
    }),
  );
  assert.deepEqual(measured, [
    ["light", true],
    ["inner", true],
  ]);
});

test("R4-04: shadow root をまたぐ親子の文字は、light DOM の親子と同じく、重なりに数えない", async () => {
  const pairs = await withPage({ url: fixture("a7-shadow-overlap.html"), viewport: { width: 1280, height: 720 } }, (page) =>
    page.evaluate(() => {
      window.__kikori.collectText(100);
      const ids = window.__kikori.textElements.map((el) => el.id);
      return window.__kikori.overlappingPairs().map((pair) => pair.split(":").map((i) => ids[Number(i)]).join(":"));
    }),
  );
  assert.deepEqual(pairs, []);
});

test("R4-05: 自身に opacity: 0 を持つ display: contents の文字は、描かれるので見える文字として集める", async () => {
  const count = await withPage({ url: fixture("a7-contents-opacity-self.html"), viewport: { width: 1280, height: 720 } }, (page) => page.evaluate(() => window.__kikori.collectText(100)));
  assert.equal(count, 1);
});

test("R4-06: body のない文書でも、reflow と presentation が最後まで調べる", async () => {
  const reflow = await checkReflow({ url: fixture("a6-no-body.html") });
  assert.deepEqual(reflow.checked, ["1.4.4", "1.4.10"]);
  const presentation = await checkPresentation({ url: fixture("a6-no-body.html") });
  assert.ok(presentation.checked.includes("2.5.8"), JSON.stringify(presentation.checked));
  const result = await auditPage({ url: fixture("a6-no-body.html") });
  assert.deepEqual(
    (result.incomplete ?? []).filter((item) => item.reason === "failed"),
    [],
    JSON.stringify(result.incomplete),
  );
});

test("R4-02: 文字の上限で打ち切ったとき、1.4.4 と 1.4.12 を axe だけで補足なしの no_issue_found にしない", async () => {
  const url = `${fixture("a7-text-count-inline.html")}?n=3000`;
  const reflow = await checkReflow({ url });
  assert.deepEqual((reflow.unexamined ?? []).map((gap) => gap.id).sort(), ["1.4.10", "1.4.4"]);
  const spacing = await checkTextSpacing({ url });
  assert.deepEqual((spacing.unexamined ?? []).map((gap) => gap.id), ["1.4.12"]);

  const result = await auditPage({ url, motion: false });
  for (const id of ["1.4.4", "1.4.10", "1.4.12"]) {
    const row = result.criteria.find((c) => c.id === id);
    assert.ok(row && (row.status !== "no_issue_found" || (row.note ?? "") !== ""), JSON.stringify(row));
  }
});

test("R4-07: 読み込みに少し時間のかかる、止められない繰り返しの音は、不適合のままにする", async () => {
  const result = await checkPresentation({ url: `${base}/a7-slow-audio.html`, motion: false });
  const audio = of(result, "1.4.2");
  assert.ok(audio.some((f) => f.selector === "#endless" && f.severity === "fail"), shown(result, "1.4.2"));
});

test("R4-07: 待っても読み込みが終わらない音は、読み込めなかった音とは書かず、要確認にする", async () => {
  const result = await checkPresentation({ url: `${base}/a7-stalled-audio.html`, motion: false });
  const audio = of(result, "1.4.2", "#endless");
  assert.ok(audio.length === 1 && audio[0]!.severity === "review", shown(result, "1.4.2"));
  assert.ok(!audio[0]!.message.includes("読み込めていません"), audio[0]!.message);
  assert.ok(audio[0]!.message.includes("読み込みが終わっていません"), audio[0]!.message);
});

test("R4-08: presentation が返しうる達成基準は、すべて COVERS に挙げてある", async () => {
  const ids = new Set<string>();
  for (const name of ["a7-carousel.html", "a7-active-small-target.html", "a6-iframe-page.html", "autoplay-bad.html"]) {
    const result = await checkPresentation({ url: fixture(name), motion: false });
    for (const id of [...result.checked, ...(result.inapplicable ?? []), ...(result.needsJudgment ?? []), ...result.findings.map((f) => f.sc.id)]) ids.add(id);
  }
  // writing.ts と purpose が判断を求める達成基準も、presentation の結果に入る。
  for (const id of ["2.4.10", "3.1.3", "3.1.4", "3.1.5", "1.3.6"]) ids.add(id);
  const missing = [...ids].filter((id) => !COVERS.presentation!.includes(id));
  assert.deepEqual(missing, []);
});

test("R4-14: aria-disabled の大きな部品は、小さな部品と同じ機能の、大きさを満たす部品に数えない", async () => {
  const result = await checkPresentation({ url: fixture("a7-active-small-target.html"), motion: false });
  assert.ok(of(result, "2.5.5", "#small").some((f) => f.severity === "fail"), shown(result, "2.5.5"));
});

test("R4-15: この文書のメディアで 1.4.2 を調べても、iframe の中を見ていないことを残す", async () => {
  const result = await checkPresentation({ url: fixture("a7-audio-and-frame.html"), motion: false });
  assert.ok(result.checked.includes("1.4.2"), JSON.stringify(result.checked));
  assert.ok((result.unexamined ?? []).some((gap) => gap.id === "1.4.2"), JSON.stringify(result.unexamined));
});
