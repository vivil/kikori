import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { checkTimeLimits } from "../packages/core/src/web/checks/timing.js";
import { collectEvidence } from "../packages/core/src/web/evidence.js";
import { analyseFrames, SAFE_AREA_PX } from "../packages/core/src/web/flashes.js";
import type { Bitmap } from "../packages/core/src/web/pixels.js";
import { judgeTimeLimits, type TimeEvent } from "../packages/core/src/web/timing.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

// この検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();
before(() => setWebSettings({ ...original, experimental: ["time-limits", "flashes", "media"] }));
after(() => setWebSettings(original));

/** 1 色で塗った画像 */
const plain = (width: number, height: number, [r, g, b]: [number, number, number]): Bitmap => {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([r, g, b, 255], i * 4);
  return { width, height, data };
};
/** 前半が 1 つめの色、後半が 2 つめの色の、12 コマの 1 周期 */
const cycle = (width: number, height: number, first: [number, number, number], second: [number, number, number]): Bitmap[] =>
  Array.from({ length: 12 }, (_, step) => plain(width, height, step < 6 ? first : second));

test("閃光: 回数、面積、明るさの差がそろって閾値を大きく超えるときだけ、不適合にする", () => {
  const black: [number, number, number] = [0, 0, 0];
  const white: [number, number, number] = [255, 255, 255];
  // 300 × 200 の範囲が、100 ミリ秒の周期で白と黒を行き来する。1 秒に 10 回。
  const strobe = analyseFrames(cycle(300, 200, black, white), 100);
  assert.deepEqual([strobe.flashesPerSecond, strobe.areaPx, strobe.verdict], [10, 60000, "fail"]);
  assert.ok(strobe.areaPx >= SAFE_AREA_PX * 2);

  // 小さい範囲、遅い明滅、明るさの差が小さいものは、閾値を下回る。
  assert.equal(analyseFrames(cycle(20, 20, black, white), 100).verdict, "below");
  assert.equal(analyseFrames(cycle(300, 200, black, white), 1000).verdict, "below");
  const faint = analyseFrames(cycle(300, 200, [119, 119, 119], [124, 124, 124]), 100);
  assert.deepEqual([faint.areaPx, faint.verdict], [0, "below"]);

  // 面積が閾値は超えるが、余裕をもって超えてはいないとき。測定だけでは決めない。
  const border = analyseFrames(cycle(200, 150, black, white), 100);
  assert.deepEqual([border.areaPx, border.verdict], [30000, "review"]);

  // 赤の閃光は、明るさの差が小さくても数える。ただし、要確認にとどめる。
  const red = analyseFrames(cycle(300, 200, [255, 0, 0], [255, 90, 90]), 100);
  assert.deepEqual([red.saturatedRed, red.flashesPerSecond, red.areaPx, red.luminanceSwing, red.verdict], [true, 10, 60000, 0, "review"]);
  assert.equal(strobe.saturatedRed, false);
  // 小さい範囲の赤の明滅は、閾値を下回る。
  assert.equal(analyseFrames(cycle(20, 20, [255, 0, 0], [255, 90, 90]), 100).verdict, "below");

  // 1 周期の中で 2 回明滅するものは、2 回と数える。600 ミリ秒の周期なら、1 秒に 3.3 回。
  const twice = Array.from({ length: 20 }, (_, step) => plain(300, 200, Math.floor(step / 5) % 2 === 0 ? black : white));
  assert.deepEqual([analyseFrames(twice, 600).flashesPerSecond, analyseFrames(twice, 600).verdict], [3.3, "review"]);

  // 端末の細かい画素で撮った画像でも、面積は CSS px で数える。
  assert.equal(analyseFrames(cycle(600, 400, black, white), 100, 2).areaPx, 60000);
});

test("閃光: 宣言されたアニメーションを 1 周期ぶん刻んで測る", async () => {
  const result = await checkInteraction({ url: fixture("flash-bad.html") });
  const flashes = result.findings.filter((f) => f.sc.id === "2.3.1");
  assert.deepEqual(flashes.map((f) => [f.severity, f.selector]), [
    ["fail", "#strobe"],
    ["review", "#edge"],
    ["review", "#double"],
    ["review", "#red"],
  ]);
  // 周期が長くても、その中で 2 回明滅すれば、1 秒に 3 回を超える。
  assert.deepEqual([flashes[2]?.details?.cycleMs, flashes[2]?.details?.flashesPerSecond], [600, 3.3]);
  // 明るさの差が小さい赤の明滅も拾う。
  assert.deepEqual([flashes[3]?.details?.saturatedRed, flashes[3]?.details?.luminanceSwing], [true, 0]);
  assert.deepEqual(flashes[0]?.details, { cycleMs: 100, flashesPerSecond: 10, areaPx: 120000, safeAreaPx: SAFE_AREA_PX, luminanceSwing: 1, saturatedRed: false });
  // 行って戻る指定は、明るさが元に戻るまでを 1 周期として数える。
  assert.equal(flashes[1]?.details?.cycleMs, 300);
  assert.equal(flashes[1]?.details?.flashesPerSecond, 3.3);
  // 小さい箱、明るさがほとんど変わらない箱、ゆっくり明滅する箱は、指摘しない。
  assert.ok(!flashes.some((f) => ["#tiny", "#gentle", "#slow"].includes(f.selector)));
  assert.ok(result.checked.includes("2.3.1"));
});

test("時間制限: 機械的に言うのは要確認までで、何も起きなくても調べたとは言わない", () => {
  const events: TimeEvent[] = [
    { kind: "notice", withinSeconds: 600, detail: "あと 5 分で切れます。", selector: "#w" },
    { kind: "navigation", withinSeconds: 900, detail: "https://example.com/login" },
  ];
  const found = judgeTimeLimits({ events, advancedSeconds: 7200 });
  assert.deepEqual(found.findings.map((f) => [f.sc.id, f.severity, f.selector]), [
    ["2.2.1", "review", "#w"],
    ["2.2.1", "review", "html"],
  ]);
  assert.match(found.findings[1]!.message, /読み込みから 15 分以内に、スクリプトがページを https:\/\/example\.com\/login へ移動させます/);
  assert.deepEqual(found.needsJudgment, ["2.2.1"]);
  assert.match(found.notes.join("\n"), /サーバー側で切れるセッションは、この方法では見つかりません/);

  const quiet = judgeTimeLimits({ events: [], advancedSeconds: 7200 });
  assert.deepEqual([quiet.findings, quiet.needsJudgment, quiet.notes], [[], [], []]);
});

test("時間制限: 時計を進めて、スクリプトによる移動と時間切れの知らせを見つける", async () => {
  const result = await checkTimeLimits({ url: fixture("time-limit.html") });
  assert.deepEqual(result.data?.events, [
    { kind: "notice", detail: "あと 5 分でセッションの有効期限が切れます。 延長する", selector: "#warning", withinSeconds: 600 },
    { kind: "navigation", detail: fixture("good.html?expired=1"), withinSeconds: 900 },
  ]);
  assert.deepEqual(result.findings.map((f) => f.severity), ["review", "review"]);
  assert.deepEqual(result.needsJudgment, ["2.2.1"]);
  // 調べた、とは言わない。サーバー側の時間制限は見えないため。
  assert.deepEqual(result.checked, []);

  const quiet = await checkTimeLimits({ url: fixture("good.html") });
  assert.deepEqual([quiet.findings, quiet.needsJudgment, quiet.data?.events, quiet.data?.advancedSeconds], [[], undefined, [], 7200]);
});

test("時間制限と音声の制御: 判断材料を返し、監査では要確認になる", async () => {
  const evidence = await collectEvidence({ url: fixture("time-limit.html"), screenshot: false });
  const limits = evidence.items.find((item) => item.id === "2.2.1");
  assert.ok(limits?.question && limits.unsureWhen);
  assert.equal((limits.evidence.events as TimeEvent[]).length, 2);
  // 何も起きないページと、自動で再生される音声のないページでは、求められていない限り項目を返さない。
  const plainPage = await collectEvidence({ url: fixture("good.html"), screenshot: false });
  assert.ok(!plainPage.items.some((item) => item.id === "2.2.1" || item.id === "1.4.2"));
  const asked = await collectEvidence({ url: fixture("good.html"), criteria: ["1.4.2", "2.2.1"], screenshot: false });
  assert.deepEqual(asked.items.map((item) => item.id), ["1.4.2", "2.2.1"]);
  assert.deepEqual(asked.items[0]?.evidence.autoplayingMedia, []);
  assert.ok(Array.isArray(asked.items[0]?.evidence.controlsNearTop));

  const audit = await auditPage({ url: fixture("time-limit.html"), motion: false });
  const row = audit.criteria.find((each) => each.id === "2.2.1");
  assert.equal(row?.status, "review");
  assert.ok(audit.results.some((result) => result.check === "time_limits"));
});

test("時間制限と閃光: 有効にしていなければ、時計は進めず、速い明滅は測らずに要確認にする", async () => {
  setWebSettings({ ...original, experimental: [] });
  try {
    const audit = await auditPage({ url: fixture("time-limit.html"), motion: false });
    assert.ok(!audit.results.some((result) => result.check === "time_limits"));
    const evidence = await collectEvidence({ url: fixture("time-limit.html"), criteria: ["2.2.1"], screenshot: false });
    assert.deepEqual(evidence.items, []);
    const flashes = (await checkInteraction({ url: fixture("flash-bad.html") })).findings.filter((f) => f.sc.id === "2.3.1");
    assert.ok(flashes.length > 0);
    assert.ok(flashes.every((f) => f.severity === "review" && f.details?.flashesPerSecond === undefined));
  } finally {
    setWebSettings({ ...original, experimental: ["time-limits", "flashes", "media"] });
  }
});
