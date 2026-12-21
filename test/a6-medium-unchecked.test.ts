import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { SC } from "../packages/core/src/types.js";
import { auditPage, COVERS } from "../packages/core/src/web/checks/audit.js";
import { checkAxe } from "../packages/core/src/web/checks/axe.js";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { checkLinkPurpose } from "../packages/core/src/web/checks/links.js";
import { getPlatform, setPlatform } from "../packages/core/src/web/page.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { checkReflow } from "../packages/core/src/web/checks/reflow.js";
import { checkTextSpacing } from "../packages/core/src/web/checks/textSpacing.js";
import { comparePages, takeSnapshot } from "../packages/core/src/web/checks/site.js";
import { collectEvidence } from "../packages/core/src/web/evidence.js";
import { judgeForms, type FieldState, type FormAttempt, type FormReport } from "../packages/core/src/web/forms.js";
import { judgeMedia, type MediaInfo } from "../packages/core/src/web/media.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

test("M-17: border-color と background-image の明滅を、宣言された点滅として測る", async () => {
  const result = await checkInteraction({ url: fixture("a6-flash-longhand.html") });
  const flashes = result.findings.filter((f) => f.sc.id === "2.3.1");
  const shown = JSON.stringify(flashes.map((f) => [f.severity, f.selector]));
  // getKeyframes は border-color を borderTopColor などの長い形に開く。名前の完全一致では候補から落ちていた。
  assert.ok(flashes.some((f) => f.selector === "#ring"), shown);
  assert.ok(flashes.some((f) => f.selector === "#paint"), shown);
});

test("M-19: touchstart と touchend だけで作るスワイプを、2.5.1 の要確認の候補にする", async () => {
  const result = await checkInteraction({ url: fixture("a6-swipe-touchend.html") });
  const gestures = result.findings.filter((f) => f.sc.id === "2.5.1");
  const shown = JSON.stringify(gestures.map((f) => [f.severity, f.selector]));
  assert.ok(gestures.some((f) => f.selector === "#cards" && f.severity === "review"), shown);
  // マウスで押したまま動かす操作は、押したまま動かす試し (2.5.7) で扱う。2.5.1 の候補にはしない。
  assert.ok(!gestures.some((f) => f.selector === "#board"), shown);
});

test("M-21: キーボードの試しのあとでホバーの内容が戻らなければ、1.4.13 を checked にせず、注記する", async () => {
  const result = await checkInteraction({ url: fixture("a6-hover-once-after-focus.html") });
  assert.ok(!result.checked.includes("1.4.13"), JSON.stringify(result.checked));
  assert.ok(result.notes?.some((note) => note.includes("1.4.13") && note.includes("載せ直しても現れませんでした")), JSON.stringify(result.notes));
});

test("M-22: Shift と英字で打つ大文字だけで動くショートカットも、2.1.4 で見つける", async () => {
  const result = await checkInteraction({ url: fixture("a6-uppercase-shortcut.html") });
  const shortcuts = result.findings.filter((f) => f.sc.id === "2.1.4");
  assert.deepEqual(
    shortcuts.map((f) => f.details?.keys),
    [["G"]],
    JSON.stringify(result.findings.map((f) => [f.sc.id, f.message])),
  );
});

test("M-23: Generic Sensor API のセンサーを使うページを、2.5.4 の要確認にする", async () => {
  const result = await checkInteraction({ url: fixture("a6-sensor-shake.html") });
  const motion = result.findings.filter((f) => f.sc.id === "2.5.4");
  assert.ok(motion.some((f) => f.severity === "review" && JSON.stringify(f.details).includes("Accelerometer")), JSON.stringify({ checked: result.checked, motion }));
});

test("M-18: 一巡のあとに文書が替わったら、1 以上の tabindex を見ていない 2.4.3 を checked にせず、届かなかった要素のギャップも残す", async () => {
  // フィクスチャは、一巡のあとの静的な検査の時点で、検査の共通の関数が消えたように見せる (文書が替わったときと同じに見える)。
  const done = await checkKeyboardFocus({ url: fixture("a6-focus-replace-after.html") });
  assert.ok(done.notes?.some((note) => note.includes("1 以上の tabindex")), JSON.stringify(done.notes));
  assert.ok(!done.checked.includes("2.4.3"), JSON.stringify(done.checked));
  assert.ok(done.checked.includes("2.4.7"), JSON.stringify(done.checked));

  const cut = await checkKeyboardFocus({ url: fixture("a6-focus-replace-after.html"), maxSteps: 2 });
  assert.deepEqual(cut.checked, []);
  const ids = (cut.unexamined ?? []).map((gap) => gap.id);
  // 走査を途中で打ち切ったので、後ろの要素のフォーカス表示などは見ていない。その記録を捨てず、checked にも残さない。
  assert.ok(ids.includes("2.1.2") && ids.includes("2.4.7") && ids.includes("2.4.11"), JSON.stringify(cut.unexamined));
});

test("M-20: reflow と keyboard_focus を使えない基盤では、ほかの検査が一部だけ見た達成基準に、見ていない範囲を書く", async () => {
  const original = getPlatform();
  setPlatform({ ...original, unsupported: new Map([...original.unsupported, ["check_reflow", () => "test"], ["check_keyboard_focus", () => "test"]]) });
  try {
    const result = await auditPage({ url: fixture("a6-plain-page.html"), motion: false });
    // 1.4.4 は presentation と text_spacing も一部を見る。4.1.2 は axe も一部を見る。飛ばした検査の範囲は見ていないと書く。
    for (const [id, tool] of [["1.4.4", "check_reflow"], ["4.1.2", "check_keyboard_focus"], ["2.4.7", "check_keyboard_focus"]] as const) {
      const row = result.criteria.find((c) => c.id === id);
      assert.ok(row?.note?.includes(tool), JSON.stringify(row));
    }
  } finally {
    setPlatform(original);
  }
});

test("M-24: 既定の検査のファイルが報告しうる達成基準は、すべて COVERS に挙げてある", () => {
  // 検査のファイルが指摘に使う SC.xxx と、checked、needsJudgment、inapplicable に入れる番号を読む。
  const ids = (file: string): string[] => {
    const source = readFileSync(fileURLToPath(new URL(`../../packages/core/src/web/checks/${file}`, import.meta.url)), "utf8");
    const named = [...source.matchAll(/\bSC\.([A-Za-z0-9]+)/g)].map((match) => (SC as Record<string, { id: string } | undefined>)[match[1]!]?.id).filter((id): id is string => id !== undefined);
    const pushed = [...source.matchAll(/(?:checked|needsJudgment|inapplicable)\.push\(([^)]*)\)/g)].flatMap((match) => [...match[1]!.matchAll(/"(\d\.\d+\.\d+)"/g)].map((id) => id[1]!));
    return [...new Set([...named, ...pushed])];
  };
  const files = [["interaction", "interaction.ts"], ["keyboard_focus", "focus.ts"], ["presentation", "presentation.ts"], ["reflow", "reflow.ts"], ["text_spacing", "textSpacing.ts"], ["link_purpose", "links.ts"], ["form_errors", "formErrors.ts"], ["time_limits", "timing.ts"], ["ja_reading", "reading.ts"], ["states", "states.ts"], ["extra_reviews", "extraReviews.ts"]] as const;
  for (const [check, file] of files) {
    const missing = ids(file).filter((id) => !COVERS[check]!.includes(id));
    assert.deepEqual(missing, [], `${check}: ${missing.join(", ")}`);
  }
});

test("M-25: name や autocomplete のない入力欄だけのページを、3.3.7 の該当なしにも checked にもしない", async () => {
  const one = await takeSnapshot({ url: fixture("a6-unkeyed-fields.html") });
  assert.deepEqual(one.formFields, []);
  const compared = comparePages([one, { ...one, url: `${one.url}?step=2` }]);
  assert.ok(!compared.inapplicable?.includes("3.3.7"), JSON.stringify(compared.inapplicable));
  assert.ok(!compared.checked.includes("3.3.7"), JSON.stringify(compared.checked));
  assert.ok(compared.notes?.some((note) => note.includes("3.3.7") && note.includes("合わせて 4 個")), JSON.stringify(compared.notes));
});

test("M-25: ラジオボタンだけのページでも、同じ name の欄を複数のページで比べる", async () => {
  const one = await takeSnapshot({ url: fixture("a6-radio-fields.html") });
  const compared = comparePages([one, { ...one, url: `${one.url}?step=2` }]);
  assert.ok(!compared.inapplicable?.includes("3.3.7"), JSON.stringify(compared.inapplicable));
  assert.ok(compared.checked.includes("3.3.7"), JSON.stringify(compared.checked));
  assert.ok(compared.findings.some((f) => f.sc.id === "3.3.7" && f.details?.field === "delivery"), JSON.stringify(compared.findings));
});

test("M-26: motion: false で画面を撮り比べなかったときは、2.2.2 を checked にしない", async () => {
  const result = await checkPresentation({ url: fixture("a6-plain-page.html"), motion: false });
  assert.ok(!result.checked.includes("2.2.2"), JSON.stringify(result.checked));
  assert.ok(result.notes?.some((note) => note.includes("motion に false") && note.includes("2.2.2 は確かめたことにしていません")), JSON.stringify(result.notes));
});

test("M-27: リンクの中や周りの描かれない文字を、名前と文脈に数えない", async () => {
  const result = await checkLinkPurpose({ url: fixture("a6-link-hidden-text.html") });
  const purpose = result.findings.filter((f) => f.sc.id === "2.4.4");
  const shown = JSON.stringify(purpose.map((f) => [f.severity, f.selector, f.details?.name]));
  // display: none の文字は、名前にも文脈にもならない (accname 1.2 の手順 2A)。どちらのリンクも、目的の分からない名前として報告する。
  assert.ok(purpose.some((f) => f.selector === "#name-hidden"), shown);
  assert.ok(purpose.some((f) => f.selector === "#context-hidden"), shown);

  // display: contents の要素は箱を持たないが、中の文字は描かれる。名前と文脈から落とさない。
  const contents = await checkLinkPurpose({ url: fixture("a6-link-contents-context.html") });
  const flagged = contents.findings.filter((f) => f.sc.id === "2.4.4").map((f) => f.selector);
  assert.deepEqual(flagged, [], JSON.stringify(contents.findings.map((f) => [f.sc.id, f.severity, f.selector])));
});

/** XML の文書を配るサーバーを立て、終わったら閉じる。 */
async function serving(type: string, body: string, run: (url: string) => Promise<void>): Promise<void> {
  const server = createServer((_req, res) => res.writeHead(200, { "content-type": type }).end(body));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}/document`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test("M-28: SVG 文書では、axe のルールが対象を持たなくても、2.4.2 と 3.1.1 を該当なしにしない", async () => {
  await serving("image/svg+xml", '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="60"><text x="10" y="30">Opening hours</text></svg>', async (url) => {
    const result = await checkAxe({ url });
    assert.deepEqual(result.inapplicable ?? [], [], JSON.stringify(result.inapplicable));
    const audited = await auditPage({ url, level: "AA", motion: false });
    for (const id of ["2.4.2", "3.1.1"]) assert.notEqual(audited.criteria.find((c) => c.id === id)?.status, "inapplicable", id);
  });
  // HTML のページでは、これまでどおり。
  const html = await checkAxe({ url: fixture("a6-plain-page.html") });
  assert.ok(html.checked.includes("2.4.2"), JSON.stringify(html.checked));
});

test("M-35: ブラウザの XML の表示を調べて、達成基準を no_issue_found にしない", async () => {
  await serving("application/xml", '<?xml version="1.0" encoding="utf-8"?><note><to>Ann</to><body>Opening hours change next week.</body></note>', async (url) => {
    const result = await auditPage({ url, level: "AA", motion: false });
    // ブラウザが描いた XML の表示は、文書の作者が作ったページではない。そこで見つからなかったことを、問題がないことにしない。
    const passed = result.criteria.filter((c) => c.status === "no_issue_found" && c.checkedBy.some((by) => by !== "wcag21_errata")).map((c) => [c.id, c.checkedBy]);
    assert.deepEqual(passed, []);
    assert.ok(result.results.flatMap((r) => r.notes ?? []).some((note) => note.includes("application/xml")), "調べなかった検査が、理由を伝える");
  });
});

test("M-29: コマを 1 枚も撮れなかった動画を記録し、コマがないことを根拠にしないよう求める", async () => {
  const original = getWebSettings();
  setWebSettings({ ...original, experimental: ["media"] });
  let result: Awaited<ReturnType<typeof collectEvidence>>;
  try {
    result = await collectEvidence({ url: fixture("a6-video-broken.html"), criteria: ["1.2.2"] });
  } finally {
    setWebSettings(original);
  }
  const item = result.items.find((each) => each.id === "1.2.2");
  const frames = item?.evidence.frames as { selector: string; frames: number; reason?: string }[] | undefined;
  assert.ok(frames?.some((record) => record.selector === "#intro" && record.frames === 0 && record.reason === "duration-unknown"), JSON.stringify(item?.evidence));
  assert.match(item?.unsureWhen ?? "", /コマを 1 枚も撮れていません/);
});

test("M-30: 無音かどうかを確かめられなかった動画では、1.2.1 を該当なしと推定しない", () => {
  const video: MediaInfo = { selector: "#v", tag: "video", kind: "video-with-audio-track", durationSeconds: 400, live: false, hasAudioTrack: true, audioSilent: null, autoplay: false, muted: false, loop: false, controls: true, tracks: [], alternatives: [], textAfter: "", textBefore: "" } as unknown as MediaInfo;
  const verdict = judgeMedia({ media: [video], embeds: [], otherFrames: 0, streams: [] } as unknown as Parameters<typeof judgeMedia>[0]);
  assert.ok(!verdict.inapplicable.includes("1.2.1"), JSON.stringify(verdict.inapplicable));
  assert.ok(verdict.needsJudgment.includes("1.2.1"), JSON.stringify(verdict.needsJudgment));
  // 音が入っていると確かめた動画は、これまでどおり 1.2.1 の対象にしない。
  const heard = judgeMedia({ media: [{ ...video, audioSilent: false }], embeds: [], otherFrames: 0, streams: [] } as unknown as Parameters<typeof judgeMedia>[0]);
  assert.ok(heard.inapplicable.includes("1.2.1"), JSON.stringify(heard.inapplicable));
});

test("M-31: 時間切れ以外の理由で終えられなかった送信の試行を注記し、3.3.1 と 4.1.3 を checked にしない", () => {
  const field = { selector: "#mail", label: "メール", type: "email", required: true, entered: null, invalid: true, ariaInvalid: false, validationMessage: "入力してください", linkedMessage: "", styleChanged: false } as unknown as FieldState;
  const tried = { attempt: "empty", outcome: "native-validation", fields: [field], appeared: [], focusMovedTo: null } as unknown as FormAttempt;
  const form = { selector: "#signup", name: "登録", submitLabel: "登録", purposes: [], safeguards: [], attempts: [tried] } as unknown as FormReport;
  // 1 回めの試行だけで終えたなら、3.3.1 は確かめたことになる。
  assert.ok(judgeForms({ forms: [form], skipped: 0 }).checked.includes("3.3.1"));
  const verdict = judgeForms({ forms: [form], skipped: 0, failed: [{ form: "#signup", attempt: "invalid", reason: "page closed" }] } as Parameters<typeof judgeForms>[0]);
  assert.ok(!verdict.checked.includes("3.3.1") && !verdict.checked.includes("4.1.3"), JSON.stringify(verdict.checked));
  assert.ok(verdict.notes.some((note) => note.includes("#signup") && note.includes("3.3.1")), JSON.stringify(verdict.notes));
});

test("M-32: ふりがなのある段落を 1 つの段落として数え、rt の読みを本文に入れない", async () => {
  const result = await collectEvidence({ url: fixture("a6-ruby-paragraph.html"), criteria: ["3.1.5"], screenshot: false });
  const item = result.items.find((each) => each.id === "3.1.5");
  const shown = JSON.stringify(item?.evidence);
  // ruby をブロックとして扱うと段落が細切れになり、短い断片は文章として数えられない。rt の読みが入ると、語が読みで割れる。
  assert.ok(shown.includes("この町は、川の港として栄え、商人が多く住んでいました。"), shown);
  assert.ok(!shown.includes("まち") && !shown.includes("みなと"), shown);
});

test("M-33: 画面の外から始まるスクロール連動のアニメーションを、画面に入って動いたときに 2.3.3 の要確認にする", async () => {
  // #panel は上から約 2800px にある。スクロールの段に入った時点では画面の外にあり、4 回めのスクロール (2304px) で画面に入る。
  const original = getWebSettings();
  setWebSettings({ ...original, experimental: ["interaction-motion"] });
  try {
    const result = await checkInteraction({ url: fixture("a6-scroll-timeline.html") });
    const motions = result.findings.filter((f) => f.sc.id === "2.3.3").map((f) => [f.severity, f.selector, f.details?.kind]);
    assert.ok(motions.some(([severity, selector, kind]) => severity === "review" && selector === "#panel" && kind === "scroll-timeline"), JSON.stringify(motions));
  } finally {
    setWebSettings(original);
  }
});

test("M-34: 画像やアイコンだけの「削除」「支払い」のボタンを、3.3.4 の候補にする", async () => {
  const result = await checkPresentation({ url: fixture("a6-icon-delete.html"), motion: false });
  const actions = (result.data?.consequentialActions as { selector: string; name: string }[] | undefined) ?? [];
  const names = actions.map((action) => action.name).sort();
  assert.deepEqual(names, ["Delete", "削除", "支払いを確定"], JSON.stringify(actions));
  assert.ok(result.needsJudgment?.includes("3.3.4"), JSON.stringify(result.needsJudgment));
});

test("M-36: 文字の上限ちょうどでは打ち切ったとせず、上限を超えたら 1.4.4、1.4.10、1.4.12 を checked にしない", async () => {
  // 見出しと n 個の語で、文字を持つ要素は n + 1 件。reflow の上限は 3000 件、text spacing の上限は 1500 件。
  const exact = await checkReflow({ url: `${fixture("a6-text-count.html")}?n=2999` });
  assert.ok(!exact.notes?.some((note) => note.includes("3000")), JSON.stringify(exact.notes));
  assert.ok(exact.checked.includes("1.4.4") && exact.checked.includes("1.4.10"), JSON.stringify(exact.checked));

  const over = await checkReflow({ url: `${fixture("a6-text-count.html")}?n=3000` });
  assert.ok(over.notes?.some((note) => note.includes("3000") && note.includes("1.4.4")), JSON.stringify(over.notes));
  assert.ok(!over.checked.includes("1.4.4") && !over.checked.includes("1.4.10"), JSON.stringify(over.checked));

  const spacingExact = await checkTextSpacing({ url: `${fixture("a6-text-count.html")}?n=1499` });
  assert.ok(spacingExact.checked.includes("1.4.12"), JSON.stringify(spacingExact.checked));
  assert.ok(!spacingExact.notes?.some((note) => note.includes("1500")), JSON.stringify(spacingExact.notes));
  const spacingOver = await checkTextSpacing({ url: `${fixture("a6-text-count.html")}?n=1500` });
  assert.ok(!spacingOver.checked.includes("1.4.12"), JSON.stringify(spacingOver.checked));
  assert.ok(spacingOver.notes?.some((note) => note.includes("1500")), JSON.stringify(spacingOver.notes));
});

test("M-37: 開く部品の後ろにあるとみなして除いた文字を、押して確かめていない要確認として伝える", async () => {
  const narrow = await checkReflow({ url: fixture("reflow-hidden-narrow.html") });
  const behind = narrow.findings.filter((f) => f.sc.id === "1.4.10" && f.details?.behindToggles !== undefined);
  assert.equal(behind.length, 1, JSON.stringify(narrow.findings));
  assert.equal(behind[0]?.severity, "review");
  assert.match(behind[0]?.message ?? "", /メニュー/);

  const zoomed = await checkReflow({ url: fixture("zoom-hidden.html") });
  const hidden = zoomed.findings.filter((f) => f.sc.id === "1.4.4" && f.details?.behindToggles !== undefined);
  assert.equal(hidden.length, 1, JSON.stringify(zoomed.findings));
  assert.equal(hidden[0]?.details?.zoom, "200%");
});
