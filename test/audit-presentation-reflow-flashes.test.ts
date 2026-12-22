import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { checkReflow } from "../packages/core/src/web/checks/reflow.js";
import { analyseFrames, SAFE_AREA_PX } from "../packages/core/src/web/flashes.js";
import type { Bitmap } from "../packages/core/src/web/pixels.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import type { CheckResult, Severity } from "../packages/core/src/types.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const of = (result: CheckResult, sc: string, selector: string): { severity: Severity; message: string; details: Record<string, unknown> | undefined }[] =>
  result.findings.filter((f) => f.sc.id === sc && f.selector === selector).map((f) => ({ severity: f.severity, message: f.message, details: f.details }));
const severities = (result: CheckResult, sc: string, selector: string): Severity[] => of(result, sc, selector).map((f) => f.severity);

// 閃光の検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();
before(() => setWebSettings({ ...original, experimental: ["flashes"] }));
after(() => setWebSettings(original));

// --- 2.5.5 と 2.5.8: 見えないように隠したリンク (C1) ---

test("2.5.5 / 2.5.8: 見えないように切り取ったスキップリンクは、ターゲットにも隣の部品にも数えない", async () => {
  const result = await checkPresentation({ url: fixture("au-pres-skip.html"), motion: false });
  for (const selector of ["#skip", "#skip-clip-path", "#skip-in-box"]) {
    assert.deepEqual(severities(result, "2.5.5", selector), [], `${selector} の 2.5.5`);
    assert.deepEqual(severities(result, "2.5.8", selector), [], `${selector} の 2.5.8`);
  }
  // スキップリンクが隣に数えられなければ、ロゴのリンクは混み合わない。
  assert.deepEqual(severities(result, "2.5.8", "#logo"), []);
  // 見えている小さいリンクは、これまでどおり不適合。
  assert.deepEqual(severities(result, "2.5.5", "#tiny"), ["fail"]);
  assert.deepEqual(severities(result, "2.5.8", "#tiny"), ["fail"]);
});

// --- 1.4.8: 利用者が変えられる仕組み (H11) ---

test("1.4.8: 両端揃えと行の高さは、変える仕組みがあるかを確かめる要確認にする", async () => {
  const result = await checkPresentation({ url: fixture("au-pres-text.html"), motion: false });
  const justified = of(result, "1.4.8", "#justified");
  assert.deepEqual(justified.map((f) => f.severity), ["review"]);
  assert.match(justified[0]!.message, /仕組み/);
  const tight = of(result, "1.4.8", "#tight");
  assert.deepEqual(tight.map((f) => f.severity), ["review"]);
  assert.match(tight[0]!.message, /仕組み/);
  assert.equal(tight[0]!.details?.lineHeightRatio, 1.2);
  assert.deepEqual(severities(result, "1.4.8", "#fine"), []);
  assert.ok(!result.findings.some((f) => f.sc.id === "1.4.8" && f.severity === "fail"));
});

// --- 1.4.10: ARIA で作った表 (H12) ---

test("1.4.10: role=table や role=grid の中のはみ出しは、表と同じく要確認にする", async () => {
  const result = await checkReflow({ url: fixture("au-reflow-role-table.html") });
  const reflow = result.findings.filter((f) => f.sc.id === "1.4.10");
  assert.ok(!reflow.some((f) => f.severity === "fail"), JSON.stringify(reflow.map((f) => [f.severity, f.selector])));
  // role=table と role=grid のどちらの中のはみ出しも、要確認として示す。
  const reviewed = reflow.filter((f) => f.severity === "review" && f.details?.side === "right").map((f) => f.selector);
  assert.ok(reviewed.some((selector) => selector.startsWith("#prices ")), JSON.stringify(reviewed));
  assert.ok(reviewed.some((selector) => selector.startsWith("#sheet ")), JSON.stringify(reviewed));
});

// --- 1.4.10: 画面に固定した箱の中身 (H13) ---

test("1.4.10: 画面に固定した箱の中の文字は、ページを横にスクロールさせたとは言わない", async () => {
  const result = await checkReflow({ url: fixture("au-reflow-fixed.html") });
  const cookie = of(result, "1.4.10", "#cookie").filter((f) => f.details?.side !== undefined);
  assert.deepEqual(cookie.map((f) => f.severity), ["review"]);
  assert.ok(!result.findings.some((f) => f.sc.id === "1.4.10" && f.severity === "fail"));
});

// --- 1.4.10: 見えない要素がページを広げる (H14) ---

test("1.4.10: 見える要素がはみ出していないのにページが広がるときは、要確認にする", async () => {
  const result = await checkReflow({ url: fixture("au-reflow-hidden-drawer.html") });
  const page = of(result, "1.4.10", "html");
  assert.deepEqual(page.map((f) => f.severity), ["review"]);
  assert.match(page[0]!.message, /見えない/);
  assert.ok(!result.findings.some((f) => f.sc.id === "1.4.10" && f.severity === "fail"));
});

test("1.4.10: 箱は収まっていても、文字が画面の外へはみ出してページを広げるなら、不適合のまま", async () => {
  const result = await checkReflow({ url: fixture("au-reflow-long-word.html") });
  // はみ出した文字を持つ要素を、原因として示す。
  const word = of(result, "1.4.10", "#word").filter((f) => f.details?.side !== undefined);
  assert.deepEqual(word.map((f) => [f.severity, f.details?.side]), [["fail", "right"]]);
});

// --- 2.3.1: 速く明滅する部分だけで面積を数える (H16) ---

/** 左の stripWidth px の帯は 1 秒に 5 回明滅し、残りは 1 秒に 1 回だけ明るくなって暗くなる、1 秒の周期の 34 コマ */
const stripAndSlow = (width: number, height: number, stripWidth: number, slow = true): Bitmap[] =>
  Array.from({ length: 34 }, (_, step) => {
    const t = (step * 1000) / 34;
    const data = new Uint8Array(width * height * 4);
    const bigOn = slow && t >= 500;
    const smallOn = Math.floor(t / 100) % 2 === 1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const v = x < stripWidth ? (smallOn ? 255 : 0) : bigOn ? 255 : 0;
        data.set([v, v, v, 255], (y * width + x) * 4);
      }
    }
    return { width, height, data };
  });

test("2.3.1: 速く明滅する小さい帯と、ゆっくり変わる広い面を、1 つの閃光として数えない", () => {
  // 帯は 70 × 300 = 21000px で、閾値に届かない。広い面は 1 秒に 1 回しか明滅しない。
  const mixed = analyseFrames(stripAndSlow(400, 300, 70), 1000);
  assert.equal(mixed.verdict, "below");
  assert.ok(mixed.areaPx < SAFE_AREA_PX, `areaPx ${mixed.areaPx}`);
  // 帯が広く、それだけで閾値の 2 倍を超えるなら、これまでどおり不適合。
  const wide = analyseFrames(stripAndSlow(400, 300, 200), 1000);
  assert.equal(wide.verdict, "fail");
  assert.equal(wide.flashesPerSecond, 5);
});

test("2.3.1: ページの宣言したアニメーションでも、速く明滅する部分だけの面積で決める", async () => {
  const result = await checkInteraction({ url: fixture("au-flash-strip.html") });
  assert.deepEqual(severities(result, "2.3.1", "#mix"), []);
  assert.deepEqual(severities(result, "2.3.1", "#whole"), ["fail"]);
});
