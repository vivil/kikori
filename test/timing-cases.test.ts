import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { checkTimeLimits } from "../packages/core/src/web/checks/timing.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { probeTimeLimits } from "../packages/core/src/web/timing.js";
import { fixture, fixtures } from "./helpers/support.js";

// 閃光とメディアの検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();

const events = (result: Awaited<ReturnType<typeof checkTimeLimits>>): TimeEventData[] => result.data?.events as TimeEventData[];

interface TimeEventData {
  kind: string;
  detail: string;
  withinSeconds: number;
}

test("M-08: 祖先の class と shadow root で現れる時間制限の知らせを記録する", async () => {
  const byClass = await checkTimeLimits({ url: fixture("a6-class-notice.html") });
  const classEvents = byClass.data?.events as { kind: string; detail: string }[];
  assert.ok(classEvents.some((event) => event.kind === "notice" && event.detail.includes("有効期限")), JSON.stringify(classEvents));

  const byShadow = await checkTimeLimits({ url: fixture("a6-shadow-notice.html") });
  const shadowEvents = byShadow.data?.events as { kind: string; detail: string }[];
  assert.ok(shadowEvents.some((event) => event.kind === "notice" && event.detail.includes("有効期限")), JSON.stringify(shadowEvents));
  assert.ok(byShadow.notes?.some((note) => note.includes("サーバー側")));
});

test("M-08 (補い): Popover API で現れた時間制限の知らせを記録する", async () => {
  const result = await checkTimeLimits({ url: fixture("a6-popover-notice.html") });
  const events = result.data?.events as { kind: string; detail: string }[];
  assert.ok(events.some((event) => event.kind === "notice" && event.detail.includes("有効期限")), JSON.stringify(events));
});

test("R1-06: 読み込みの時点で見えていた文は、祖先の class が変わっても、時間切れの通知として記録しない", async () => {
  const result = await checkTimeLimits({ url: fixture("a7-sft-static-session.html") });
  assert.deepEqual(events(result), []);
  assert.equal(result.needsJudgment, undefined);
  // 変わった要素 (body) 自身の文が短くても、見えたまま変わっていなければ記録しない。
  const short = await checkTimeLimits({ url: fixture("a7-sft-static-session-short.html") });
  assert.deepEqual(events(short), []);
  // 空白の多いマークアップでも、監視を始めたときと同じ決まりで候補を決める。
  const spaces = await checkTimeLimits({ url: fixture("a7-sft-static-session-spaces.html") });
  assert.deepEqual(events(spaces), []);
});

test("R1-06: 見えていた文で記録の上限が埋まらず、本当の時間制限 (20 分後の移動) を見つける", async () => {
  const result = await checkTimeLimits({ url: fixture("a7-sft-session-list-redirect.html") });
  const found = events(result);
  assert.ok(found.some((event) => event.kind === "navigation" && event.detail.includes("a7-sft-logged-out.html") && event.withinSeconds === 1200), JSON.stringify(found));
  assert.equal(found.filter((event) => event.kind === "notice").length, 0, JSON.stringify(found));
  assert.equal(result.data?.advancedSeconds, 7200);
});

test("R1-06: 読み込みから見えている残り時間でも、文が変われば知らせとして記録する", async () => {
  const result = await checkTimeLimits({ url: fixture("a7-sft-countdown-visible.html") });
  assert.ok(events(result).some((event) => event.kind === "notice" && event.detail.includes("seconds left")), JSON.stringify(events(result)));
});

test("R1-07: 既存の role=alert に子要素として入った知らせは、文面を問わず記録する", async () => {
  const result = await checkTimeLimits({ url: fixture("a7-sft-alert-child.html") });
  const found = events(result);
  assert.ok(found.some((event) => event.kind === "notice" && event.detail.includes("Are you still there") && event.withinSeconds === 30), JSON.stringify(found));
});

test("R1-08: 差し込んだときに shadow root の中身を作る要素の知らせを記録する", async () => {
  const result = await checkTimeLimits({ url: fixture("a7-sft-shadow-toast-sync.html") });
  const found = events(result);
  assert.ok(found.some((event) => event.kind === "notice" && event.detail.includes("session will expire") && event.withinSeconds === 30), JSON.stringify(found));
});

test("時間制限: 同じライブリージョンに後から出た別の知らせも記録する", async () => {
  const report = await probeTimeLimits({ url: fixture("rv-int-live-region.html") });
  assert.deepEqual(
    report.events.map((event) => `${event.kind} ${event.selector} ${event.detail}`),
    ["notice #notice あと 5 分でセッションの有効期限が切れます。", "notice #notice セッションの有効期限が切れました。もう一度ログインしてください。"],
  );
});

describe("実験的な機能を有効にしたとき: states, extra-reviews, ja-reading, time-limits", () => {
  before(() => setWebSettings({ ...original, experimental: ["states", "extra-reviews", "ja-reading", "time-limits"] }));
  after(() => setWebSettings(original));

test("L-check_time_limits: 実時間で動いた短い meta refresh は、宣言した秒数で記録する", async () => {
  const result = await checkTimeLimits({ url: fixture("a8-l2-meta-refresh.html") });
  const events = (result.data as { events: { kind: string; detail: string; withinSeconds: number }[] }).events;
  const moved = events.find((event) => event.kind === "navigation" && event.detail.includes("a8-l2-landing.html"));
  assert.ok(moved, JSON.stringify(events));
  assert.equal(moved.withinSeconds, 2);
});
});
