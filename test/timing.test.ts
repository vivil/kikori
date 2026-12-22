import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { checkTimeLimits } from "../packages/core/src/web/checks/timing.js";
import { collectEvidence } from "../packages/core/src/web/evidence.js";
import { analyseFrames, analyseSamples, SAFE_AREA_PX, type FlashSample } from "../packages/core/src/web/flashes.js";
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
  // 面積は、400 × 300 の箱全体ではなく、視野 10 度にあたる 341 × 256 px の範囲の中で数える。
  assert.deepEqual(flashes[0]?.details, { cycleMs: 100, flashesPerSecond: 10, areaPx: 341 * 256, safeAreaPx: SAFE_AREA_PX, luminanceSwing: 1, saturatedRed: false });
  // 行って戻る指定は、明るさが元に戻るまでを 1 周期として数える。
  assert.equal(flashes[1]?.details?.cycleMs, 300);
  assert.equal(flashes[1]?.details?.flashesPerSecond, 3.3);
  // 小さい箱、明るさがほとんど変わらない箱、ゆっくり明滅する箱は、指摘しない。
  assert.ok(!flashes.some((f) => ["#tiny", "#gentle", "#slow"].includes(f.selector)));
  assert.ok(result.checked.includes("2.3.1"));
});

/** 2 つの絵を toggleMs ごとに入れ替えた、時刻つきのコマの並び。コマは、絵が変わったときにだけ届く。 */
const toggling = (a: Bitmap, b: Bitmap, toggleMs: number, totalMs = 2500): FlashSample[] =>
  Array.from({ length: Math.floor(totalMs / toggleMs) + 1 }, (_, step) => ({ bitmap: step % 2 === 0 ? a : b, timeMs: 5000 + step * toggleMs }));
/** 白地に、指定した範囲だけを別の色で塗った画像 */
const patch = (width: number, height: number, box: { x: number; y: number; w: number; h: number }, color: [number, number, number]): Bitmap => {
  const image = plain(width, height, [255, 255, 255]);
  for (let y = box.y; y < box.y + box.h; y++) for (let x = box.x; x < box.x + box.w; x++) image.data.set([...color, 255], (y * width + x) * 4);
  return image;
};

test("閃光: 時刻つきのコマから、1 秒の間の回数と、視野 10 度の中の面積を測る", () => {
  const black: [number, number, number] = [0, 0, 0];
  const white: [number, number, number] = [255, 255, 255];
  const box = { x: 0, y: 0, w: 300, h: 200 };
  const lit = plain(400, 300, white);
  // 300 × 200 の範囲が、62 ミリ秒ごとに白と黒を行き来する。明滅は 1 秒に 8 回。
  const strobe = analyseSamples(toggling(lit, patch(400, 300, box, black), 62));
  assert.deepEqual([strobe.verdict, strobe.flashesPerSecond, strobe.areaPx, strobe.luminanceSwing], ["fail", 8, 60000, 1]);
  assert.deepEqual(strobe.region, { x: 0, y: 0, width: 300, height: 200 });
  // 縮めて撮ったコマでも、面積と範囲は CSS px で数える。
  const scaled = analyseSamples(toggling(plain(100, 75, white), patch(100, 75, { x: 0, y: 0, w: 75, h: 50 }, black), 62), 0.25);
  assert.deepEqual([scaled.verdict, scaled.areaPx, scaled.region], ["fail", 60000, { x: 0, y: 0, width: 300, height: 200 }]);

  // 1 秒に 3 回の明滅は、閾値を超えない。167 ミリ秒ごとの切り替えで、明滅は 1 秒に 3 回。
  assert.equal(analyseSamples(toggling(lit, patch(400, 300, box, black), 167)).verdict, "below");
  // 小さい範囲、明るさの差が小さいもの、明るい側どうしの変化は、閾値を下回る。
  assert.equal(analyseSamples(toggling(lit, patch(400, 300, { x: 0, y: 0, w: 40, h: 40 }, black), 62)).verdict, "below");
  assert.equal(analyseSamples(toggling(plain(400, 300, [119, 119, 119]), plain(400, 300, [124, 124, 124]), 62)).verdict, "below");
  assert.equal(analyseSamples(toggling(lit, plain(400, 300, [235, 235, 235]), 62)).verdict, "below");
  // 変化のないページでは、コマが 1 つしか届かない。
  assert.equal(analyseSamples([{ bitmap: lit, timeMs: 0 }]).verdict, "below");

  // 面積が閾値は超えるが、余裕をもって超えてはいないとき。測定だけでは決めない。
  const border = analyseSamples(toggling(lit, patch(400, 300, { x: 0, y: 0, w: 200, h: 150 }, black), 62));
  assert.deepEqual([border.areaPx, border.verdict], [30000, "review"]);
  // 明滅する範囲が広くても、視野 10 度にあたる 341 × 256 px の中の面積で決める。細い帯は、どこをとっても 25% に届かない。
  const stripe = analyseSamples(toggling(plain(1200, 300, white), patch(1200, 300, { x: 0, y: 0, w: 1200, h: 60 }, black), 62));
  assert.deepEqual([stripe.areaPx, stripe.verdict], [341 * 60, "below"]);
  // 4 px ごとに 1 px の縞は、範囲の 25% しか明滅していない。まとめて平均した明るさで数えて、不適合にしてはいけない。
  const lines = plain(400, 300, white);
  for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x += 4) lines.data.set([0, 0, 0, 255], (y * 400 + x) * 4);
  const striped = analyseSamples(toggling(lit, lines, 62));
  assert.deepEqual([striped.areaPx, striped.verdict], [(341 / 4 + 0.75) * 256, "review"]);

  // 細かい市松模様が入れ替わるだけのものは、明暗がつりあっているので、閃光に数えない。
  const checker = (shift: number): Bitmap => {
    const image = plain(400, 300, white);
    for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) if ((x + y + shift) % 2 === 0) image.data.set([0, 0, 0, 255], (y * 400 + x) * 4);
    return image;
  };
  assert.equal(analyseSamples(toggling(checker(0), checker(1), 62)).verdict, "below");

  // 赤の閃光は、明るさの差が小さくても数える。ただし、要確認にとどめる。
  const red = analyseSamples(toggling(plain(400, 300, [255, 0, 0]), plain(400, 300, [255, 90, 90]), 62));
  assert.deepEqual([red.saturatedRed, red.flashesPerSecond, red.verdict], [true, 8, "review"]);

  // 速い明滅が 1 秒に満たない間だけ続くとき。0.5 秒の間に 4 回明滅すれば、1 秒の間に 3 回を超える。
  const dark = patch(400, 300, box, black);
  const burst: FlashSample[] = [{ bitmap: lit, timeMs: 0 }, ...Array.from({ length: 9 }, (_, step) => ({ bitmap: step % 2 === 0 ? dark : lit, timeMs: 1000 + step * 62 })), { bitmap: dark, timeMs: 2500 }];
  assert.deepEqual([analyseSamples(burst).verdict, analyseSamples(burst).flashesPerSecond], ["fail", 4]);
});

test("閃光: 流れる文字のように、画素ごとにばらばらな明暗の入れ替わりは、閃光に数えない", () => {
  const white: [number, number, number] = [255, 255, 255];
  // 幅 6 px の黒い縦線を、不ぞろいな間隔で並べた帯。大きな太字が横に並んだものにあたる。
  const strip = new Uint8Array(1800);
  let seed = 7;
  for (let x = 0; x < strip.length; x += 6) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    if (seed % 10 < 3) strip.fill(1, x, x + 6);
  }
  const shifted = (offset: number): Bitmap => {
    const image = plain(400, 300, white);
    for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) if (strip[x + offset] === 1) image.data.set([0, 0, 0, 255], (y * 400 + x) * 4);
    return image;
  };
  // 帯が、0.6 秒かけて 1 コマに 35 px ずつ横に流れる。どの画素も明暗が何度も入れ替わるが、面積としての明るさは明滅しない。
  const sliding: FlashSample[] = [
    { bitmap: shifted(0), timeMs: 0 },
    ...Array.from({ length: 38 }, (_, step) => ({ bitmap: shifted((step + 1) * 35), timeMs: 1000 + step * 16 })),
    { bitmap: shifted(38 * 35), timeMs: 2500 },
  ];
  const slid = analyseSamples(sliding);
  assert.equal(slid.verdict, "below");
  // たまたまそろって変わる画素は、わずかしかない。
  assert.ok(slid.areaPx < SAFE_AREA_PX / 10, `areaPx: ${slid.areaPx}`);

  // 2 つの面が互い違いに明滅するとき。全体の平均の明るさは変わらないが、どちらの面も閃光なので、面積は合わせて数える。
  const black: [number, number, number] = [0, 0, 0];
  const leftDark = patch(400, 300, { x: 0, y: 0, w: 152, h: 200 }, black);
  const rightDark = patch(400, 300, { x: 152, y: 0, w: 148, h: 200 }, black);
  const alternating = analyseSamples(toggling(leftDark, rightDark, 62));
  assert.deepEqual([alternating.verdict, alternating.flashesPerSecond, alternating.areaPx], ["fail", 8, 60000]);
});

test("閃光: スクリプトによる明滅を、画面に描かれたコマから測る", async () => {
  const result = await checkInteraction({ url: fixture("flash-script-bad.html") });
  const flashes = result.findings.filter((f) => f.sc.id === "2.3.1");
  assert.deepEqual(flashes.map((f) => [f.severity, f.selector, f.details?.method]), [["fail", "#strobe", "frames"]]);
  // 62 ミリ秒ごとの切り替えなので、明滅は 1 秒に 8 回。タイマーの遅れを見込んで、幅を持たせる。
  const perSecond = Number(flashes[0]?.details?.flashesPerSecond);
  assert.ok(perSecond >= 6 && perSecond <= 9, `flashesPerSecond: ${perSecond}`);
  // 視野 10 度にあたる範囲 (341 × 256 px) の全体が明滅している。
  assert.ok(Number(flashes[0]?.details?.areaPx) >= SAFE_AREA_PX * 3);
  assert.match(flashes[0]?.message ?? "", /画面に描かれたコマ/);
});

test("閃光: スクリプトで色が変わっても、閾値を下回るものは指摘しない", async () => {
  const result = await checkInteraction({ url: fixture("flash-script-ok.html") });
  assert.deepEqual(result.findings.filter((f) => f.sc.id === "2.3.1"), []);
  assert.ok(result.checked.includes("2.3.1"));
  // コマを受け取れたので、測れなかったという注記は付かない。
  assert.equal(result.notes?.some((note) => note.includes("コマを受け取れなかった")) ?? false, false);
  // 宣言されたアニメーションは、1 周期ぶん刻んで測った結果だけを伝える。コマからも測って、2 回指摘しない。
  const declared = (await checkInteraction({ url: fixture("flash-bad.html") })).findings.filter((f) => f.sc.id === "2.3.1");
  // 空なら下の every は何も示さないので、宣言された明滅を見つけたことを先に確かめる。
  assert.ok(declared.length > 0);
  assert.ok(declared.every((f) => f.details?.method === undefined));
});

test("閃光: 大きな文字のスライドが横に流れるだけのページは、指摘しない", async () => {
  // 明るいスライドと暗いスライドが、1 秒ごとに 0.6 秒かけて入れ替わる。動きであって、閃光ではない。
  const result = await checkInteraction({ url: fixture("flash-carousel-ok.html") });
  // コマから測った指摘だけでなく、宣言されたアニメーション (#track の transition) からの指摘も出さない。
  assert.deepEqual(result.findings.filter((f) => f.sc.id === "2.3.1"), []);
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
  assert.deepEqual(found.needsJudgment, ["2.2.1", "2.2.3"]);
  assert.match(found.notes.join("\n"), /サーバー側で切れるセッションは、この方法では見つかりません/);

  const quiet = judgeTimeLimits({ events: [], advancedSeconds: 7200 });
  // 何も起きなくても、見ていない範囲がある。空の注記は、時間制限がないと読めてしまうので、注記は常に付ける。
  assert.deepEqual(quiet.findings, []);
  assert.deepEqual(quiet.needsJudgment, []);
  assert.match(quiet.notes.join("\n"), /サーバー側で切れるセッションは、この方法では見つかりません/);
});

test("時間制限: 時計を進めて、スクリプトによる移動と時間切れの知らせを見つける", async () => {
  const result = await checkTimeLimits({ url: fixture("time-limit.html") });
  assert.deepEqual(result.data?.events, [
    { kind: "notice", detail: "あと 5 分でセッションの有効期限が切れます。 延長する", selector: "#warning", withinSeconds: 600 },
    { kind: "navigation", detail: fixture("good.html?expired=1"), withinSeconds: 900 },
  ]);
  assert.deepEqual(result.findings.map((f) => f.severity), ["review", "review"]);
  assert.deepEqual(result.needsJudgment, ["2.2.1", "2.2.3"]);
  // 調べた、とは言わない。サーバー側の時間制限は見えないため。
  assert.deepEqual(result.checked, []);

  const quiet = await checkTimeLimits({ url: fixture("good.html") });
  assert.deepEqual([quiet.findings, quiet.needsJudgment, quiet.data?.events, quiet.data?.advancedSeconds], [[], undefined, [], 7200]);
});

test("時間制限: 1 秒ごとに進むカウントダウンも最後まで進め、役割 alert の知らせを記録する", async () => {
  const result = await checkTimeLimits({ url: fixture("time-limit-countdown.html") });
  const events = (result.data?.events ?? []) as TimeEvent[];
  // 知らせは 15 秒の時点で出て、20 秒の時点で移動する。どちらも、20 秒まで進めた刻みの中で記録される。
  assert.deepEqual(events.map((event) => [event.kind, event.withinSeconds]).sort(), [
    ["navigation", 20],
    ["notice", 20],
  ]);
  assert.match(events.find((event) => event.kind === "notice")!.detail, /released soon/);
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

test("時間制限: 有効にしていなければ、時計は進めない。閃光は既定で測る", async () => {
  setWebSettings({ ...original, experimental: [] });
  try {
    const audit = await auditPage({ url: fixture("time-limit.html"), motion: false });
    assert.ok(!audit.results.some((result) => result.check === "time_limits"));
    const evidence = await collectEvidence({ url: fixture("time-limit.html"), criteria: ["2.2.1"], screenshot: false });
    assert.deepEqual(evidence.items, []);
    const flashes = (await checkInteraction({ url: fixture("flash-bad.html") })).findings.filter((f) => f.sc.id === "2.3.1");
    assert.ok(flashes.length > 0);
    // 閃光は既定で測る。flashes の名前がなくても、明滅の回数を測って不適合にする。
    assert.ok(flashes.some((f) => f.severity === "fail"));
    // スクリプトによる明滅も測る。
    const scripted = (await checkInteraction({ url: fixture("flash-script-bad.html") })).findings.filter((f) => f.sc.id === "2.3.1");
    assert.ok(scripted.some((f) => f.severity === "fail"));
  } finally {
    setWebSettings({ ...original, experimental: ["time-limits", "flashes", "media"] });
  }
});
