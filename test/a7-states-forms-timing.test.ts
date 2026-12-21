import assert from "node:assert/strict";
import { test } from "node:test";
import { checkFormErrors } from "../packages/core/src/web/checks/formErrors.js";
import { checkStates } from "../packages/core/src/web/checks/states.js";
import { checkTimeLimits } from "../packages/core/src/web/checks/timing.js";

// 先行の直し (Medium) を見直したときに見つかった誤りの、回帰テスト。

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

interface TimeEventData {
  kind: string;
  detail: string;
  withinSeconds: number;
}
interface StateData {
  selector: string;
  name: string;
  outcome: string;
  revealed: { selector: string }[];
  dialog: { focusInside: boolean; tabStaysInside: boolean | null } | null;
}
interface FormData {
  selector: string;
  attempts: { attempt: string; outcome: string }[];
}

const events = (result: Awaited<ReturnType<typeof checkTimeLimits>>): TimeEventData[] => result.data?.events as TimeEventData[];
const states = (result: Awaited<ReturnType<typeof checkStates>>): StateData[] => result.data?.states as StateData[];
const forms = (result: Awaited<ReturnType<typeof checkFormErrors>>): FormData[] => result.data?.forms as FormData[];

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

test("R1-01: 同じオリジンの iframe の中のフォーカスを、ダイアログの中にあるものとして数える", async () => {
  const start = await checkStates({ url: fixture("a7-sft-iframe-dialog.html") });
  const opened = states(start).find((state) => state.selector === "#open");
  assert.equal(opened?.dialog?.focusInside, true, JSON.stringify(opened));
  assert.equal(opened?.dialog?.tabStaysInside, true, JSON.stringify(opened));
  assert.deepEqual(
    start.findings.filter((finding) => finding.sc.id === "2.4.3"),
    [],
  );

  const tab = await checkStates({ url: fixture("a7-sft-iframe-dialog-b.html") });
  const openedB = states(tab).find((state) => state.selector === "#open");
  assert.equal(openedB?.dialog?.tabStaysInside, true, JSON.stringify(openedB));
  assert.deepEqual(
    tab.findings.filter((finding) => finding.sc.id === "2.4.3"),
    [],
  );
});

test("R1-02: 中を読めない iframe を通ったあとに外へ出るフォーカスを、閉じ込めとみなさない", async () => {
  const result = await checkStates({ url: fixture("a7-sft-sandbox-leaky-modal.html") });
  const opened = states(result).find((state) => state.selector === "#open");
  // iframe の中を通るあいだは数えずに Tab を押し続け、外の #out へ出たところで、閉じ込めていないと分かる。
  assert.equal(opened?.dialog?.tabStaysInside, false, JSON.stringify(opened));
});

test("R1-03: shadow root の中で aria-labelledby が名前を付けた部品を、同じ名前で計画し、押す", async () => {
  const result = await checkStates({ url: fixture("a7-sft-shadow-labelledby.html") });
  const faq = states(result).find((state) => state.selector.endsWith(">> #t"));
  assert.equal(faq?.name, "Shipping questions", JSON.stringify(states(result)));
  assert.equal(faq?.outcome, "opened", JSON.stringify(faq));
  // 「Delete account」と名付けた部品は、危ない名前として押さない。
  assert.ok(!states(result).some((state) => state.selector.endsWith(">> #go")), JSON.stringify(states(result)));
  assert.ok(((result.data?.skipped as Record<string, number>)["risky-name"] ?? 0) >= 1, JSON.stringify(result.data?.skipped));
});

test("R1-09: 現れた要素の shadow root の中身を、別の現れた内容として数え直さない", async () => {
  const result = await checkStates({ url: fixture("a7-sft-shadow-in-panel.html") });
  const opened = states(result).find((state) => state.selector === "#more");
  assert.deepEqual(
    opened?.revealed.map((each) => each.selector),
    ["#panel"],
  );
});

test("R1-04: shadow root の中の送信ボタンで試したフォームを、送信されたと誤って記録しない", async () => {
  // 送信ボタンは shadow root の中にあり、押すと requestSubmit() を呼ぶ。ブラウザの検証が送信を止める。
  const ds = await checkFormErrors({ url: fixture("a7-sft-ds-button-form.html") });
  const contact = forms(ds).find((form) => form.selector === "#contact");
  assert.ok(contact && contact.attempts.length > 0, JSON.stringify(forms(ds)));
  assert.ok(
    contact!.attempts.every((attempt) => attempt.outcome === "native-validation"),
    JSON.stringify(contact!.attempts),
  );
  assert.ok(!ds.notes?.some((note) => note.includes("そのまま送信されました")), JSON.stringify(ds.notes));

  // 押せない shadow root の中の送信ボタンの代わりに、フォームを直接送信しない。試さなかったことを注記する。
  const blocked = await checkFormErrors({ url: fixture("a7-sft-shadow-submit-blocked.html") });
  assert.ok(!forms(blocked).some((form) => form.attempts.some((attempt) => attempt.outcome === "sent")), JSON.stringify(forms(blocked)));
  // 1 回めは最初のページで、2 回め (形式の合わない値) は開き直したページで試す。どちらも、押せなかった試行として注記する。
  const unpressed = blocked.notes?.filter((note) => note.includes("#search") && note.includes("shadow root") && note.includes("押せなかった")) ?? [];
  assert.equal(unpressed.length, 2, JSON.stringify(blocked.notes));
  assert.ok(!blocked.notes?.some((note) => note.includes("終えられませんでした")), JSON.stringify(blocked.notes));
  assert.ok(!blocked.checked.includes("3.3.1"));

  // light DOM にも欄があるフォームは、shadow root の中に欄があっても試す。
  const mixed = await checkFormErrors({ url: fixture("a7-sft-mixed-form.html") });
  const news = forms(mixed).find((form) => form.selector === "#news");
  assert.ok(news && news.attempts.length > 0 && news.attempts.every((attempt) => attempt.outcome === "native-validation"), JSON.stringify(forms(mixed)));
});

test("R1-04 / R1-11: 送信のあとを読めなかった試行を、ページが入れ替わらない限り送信されたとしない", async () => {
  const result = await checkFormErrors({ url: fixture("a7-sft-form-read-fails.html") });
  assert.ok(!forms(result).some((form) => form.attempts.some((attempt) => attempt.outcome === "sent")), JSON.stringify(forms(result)));
  assert.ok(result.notes?.some((note) => note.includes("#contact") && note.includes("終えられませんでした")), JSON.stringify(result.notes));
  assert.ok(!result.checked.includes("3.3.1"));
});

test("R1-05: 隠れたフォームを、試さなかったフォームとして数えない", async () => {
  const result = await checkFormErrors({ url: fixture("a7-sft-hidden-form.html") });
  assert.deepEqual(forms(result), []);
  assert.ok(!result.notes?.some((note) => note.includes("試していません")), JSON.stringify(result.notes));
});

test("R1-10: 終わりのないアニメーションの途中で測った色の不適合を、要確認に下げる", async () => {
  const result = await checkStates({ url: fixture("a7-sft-pulse-panel.html") });
  const colour = result.findings.filter((finding) => finding.sc.id === "1.4.3");
  assert.ok(colour.length > 0, JSON.stringify(result.findings.map((finding) => [finding.sc.id, finding.severity])));
  assert.ok(
    colour.every((finding) => finding.severity === "review"),
    JSON.stringify(colour.map((finding) => finding.severity)),
  );
  assert.ok(result.notes?.some((note) => note.includes("アニメーション")), JSON.stringify(result.notes));
});
