import assert from "node:assert/strict";
import { test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkFormErrors } from "../packages/core/src/web/checks/formErrors.js";
import { checkReflow } from "../packages/core/src/web/checks/reflow.js";
import { checkStates } from "../packages/core/src/web/checks/states.js";
import { checkTimeLimits } from "../packages/core/src/web/checks/timing.js";
import { collectEvidence } from "../packages/core/src/web/evidence.js";
import { collectSiteUrls } from "../packages/core/src/web/siteScope.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

test("M-01: 開いた shadow root の中の固定ヘッダーを見つけ、戻る向きの 2.4.11 を調べる", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a6-shadow-header.html") });
  const backward = result.findings.filter((f) => f.sc.id === "2.4.11" && f.details?.direction === "backward");
  assert.ok(backward.some((f) => f.severity === "fail"), JSON.stringify(backward.map((f) => [f.severity, f.details?.text])));
  const cut = await checkKeyboardFocus({ url: fixture("a6-shadow-header.html"), maxSteps: 3 });
  assert.equal(cut.data?.completedCycle, false);
  assert.ok(cut.notes?.some((note) => note.includes("2.4.11") && note.includes("Shift+Tab")));
});

test("M-02: フォーカス中だけ同じ id になる別の要素を、戻る向きで両方報告する", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a6-same-id-backward.html") });
  const backward = result.findings.filter((f) => f.sc.id === "2.4.11" && f.severity === "fail" && f.details?.direction === "backward");
  const texts = [...new Set(backward.map((f) => f.details?.text))];
  // フォーカス中はどれもセレクターが #current になる。番号で照合しないと、2 件目以降が落ちる。
  assert.ok(texts.length >= 2, JSON.stringify(texts));
});

test("M-03: 開いた shadow root の中で端を越える文字を、1.4.10 の不適合として特定する", async () => {
  const result = await checkReflow({ url: fixture("a6-shadow-overflow.html") });
  const fails = result.findings.filter((f) => f.sc.id === "1.4.10" && f.severity === "fail");
  assert.ok(fails.some((f) => f.selector.includes(">>") && f.selector.includes("#line")), JSON.stringify(fails.map((f) => f.selector)));
  assert.ok(!fails.some((f) => f.selector === "html"));
});

test("M-04: shadow の中を移る Tab を、ホストが繰り返しただけで閉じ込めとしない", async () => {
  const result = await checkStates({ url: fixture("a6-shadow-modal.html") });
  const escaped = result.findings.filter((f) => f.sc.id === "2.4.3" && f.selector === "#dialog");
  assert.equal(escaped.length, 1);
  assert.match(escaped[0]!.message, /外へ出/);
});

test("M-05: 開いた shadow root の画像と開閉部品を一覧に入れ、閉じた shadow root は見ていないと伝える", async () => {
  const open = await collectEvidence({ url: fixture("a6-shadow-evidence.html"), criteria: ["1.1.1"], screenshot: false });
  const images = (open.items.find((item) => item.id === "1.1.1")?.evidence as { images?: { name: string | null }[] }).images ?? [];
  assert.ok(images.some((image) => image.name === "売上のグラフ"), JSON.stringify(images));

  const states = await checkStates({ url: fixture("a6-shadow-evidence.html") });
  const pressed = (states.data?.states as { name: string; outcome: string }[]) ?? [];
  assert.ok(pressed.some((state) => state.name === "詳細" && state.outcome === "opened"), JSON.stringify(pressed));

  const closed = await collectEvidence({ url: fixture("a6-shadow-closed.html"), criteria: ["1.1.1"], screenshot: false });
  const item = closed.items.find((each) => each.id === "1.1.1");
  const evidence = item?.evidence as { images?: { name: string | null }[]; closedShadowHosts?: number };
  assert.ok(evidence.images?.some((image) => image.name === "見えるグラフ"));
  assert.ok(!evidence.images?.some((image) => image.name === "隠れたグラフ"));
  assert.ok((evidence.closedShadowHosts ?? 0) >= 1);
  assert.match(item?.unsureWhen ?? "", /閉じた shadow root/);
});

test("M-06: shadow root、area、SVG の a を集め、2000 件で打ち切ったことを注記する", async () => {
  const found = await collectSiteUrls({ url: fixture("a6-shadow-links.html"), sources: ["links"], depth: 1 });
  const urls = found.candidates.map((candidate) => candidate.url);
  assert.ok(urls.some((url) => url.includes("a6-shadow-target.html")), JSON.stringify(urls));
  assert.ok(urls.some((url) => url.includes("a6-area-target.html")), JSON.stringify(urls));
  assert.ok(urls.some((url) => url.includes("a6-svg-target.html")), JSON.stringify(urls));

  const cut = await collectSiteUrls({ url: fixture("a6-link-cut.html"), sources: ["links"], depth: 1 });
  assert.ok(cut.notes.some((note) => note.includes("2000")));
});

test("M-07: shadow root の欄だけのフォームと、カスタム要素だけのフォームは、試さずに数える", async () => {
  // shadow root の中の欄はフォームに属さず、送信の前後でその状態を読み取れない。試して「送信された」と記録しない。
  const shadow = await checkFormErrors({ url: fixture("a6-shadow-form.html") });
  const forms = shadow.data?.forms as { selector: string; attempts: { outcome: string }[] }[];
  assert.ok(!forms.some((form) => form.attempts.some((attempt) => attempt.outcome === "sent")), JSON.stringify(forms));
  assert.ok(shadow.notes?.some((note) => note.includes("shadow root") && note.includes("試していません")), JSON.stringify(shadow.notes));

  const custom = await checkFormErrors({ url: fixture("a6-custom-form.html") });
  assert.ok(custom.notes?.some((note) => note.includes("試していません")));
});

test("M-08: 祖先の class と shadow root で現れる時間制限の知らせを記録する", async () => {
  const byClass = await checkTimeLimits({ url: fixture("a6-class-notice.html") });
  const classEvents = byClass.data?.events as { kind: string; detail: string }[];
  assert.ok(classEvents.some((event) => event.kind === "notice" && event.detail.includes("有効期限")), JSON.stringify(classEvents));

  const byShadow = await checkTimeLimits({ url: fixture("a6-shadow-notice.html") });
  const shadowEvents = byShadow.data?.events as { kind: string; detail: string }[];
  assert.ok(shadowEvents.some((event) => event.kind === "notice" && event.detail.includes("有効期限")), JSON.stringify(shadowEvents));
  assert.ok(byShadow.notes?.some((note) => note.includes("サーバー側")));
});

// 以下は、先行の直しを確かめ直したときに補ったテスト。

test("M-05 (補い): 開いた shadow root の live region、操作部品、フォームを証拠の一覧に入れる", async () => {
  const result = await collectEvidence({ url: fixture("a6-shadow-lists.html"), criteria: ["4.1.3", "2.5.1"], screenshot: false });
  const status = result.items.find((item) => item.id === "4.1.3")?.evidence as { liveRegions?: { selector: string }[]; forms?: { selector: string }[] };
  assert.ok(status.liveRegions?.some((region) => region.selector.includes("#saved")), JSON.stringify(status.liveRegions));
  assert.ok(status.forms?.some((form) => form.selector.includes("#cart")), JSON.stringify(status.forms));
  const dragging = result.items.find((item) => item.id === "2.5.1")?.evidence as { draggable?: string[] };
  assert.ok(dragging.draggable?.some((selector) => selector.includes("#volume")), JSON.stringify(dragging.draggable));
});

test("M-05 (補い): shadow root の中で開いた内容にも axe と切り替えスイッチの確認をかける", async () => {
  const result = await checkStates({ url: fixture("a6-shadow-revealed.html") });
  const states = (result.data?.states as { name: string; outcome: string; switches?: unknown[] }[]) ?? [];
  const opened = states.find((state) => state.name === "詳しい設定");
  assert.equal(opened?.outcome, "opened", JSON.stringify(states));
  // 開いた内容のセレクタは " >> " で木をつなぐ。document.querySelector に渡すと例外になり、黙って何も調べなかった。
  assert.ok((opened?.switches?.length ?? 0) > 0, JSON.stringify(opened));
  assert.ok(result.findings.some((f) => f.sc.id === "4.1.2" && f.selector.includes("#mail")), JSON.stringify(result.findings.map((f) => [f.sc.id, f.selector])));
  assert.ok(result.findings.some((f) => f.sc.id === "1.1.1" && f.selector.includes("img")), JSON.stringify(result.findings.map((f) => [f.sc.id, f.selector])));
});

test("M-08 (補い): Popover API で現れた時間制限の知らせを記録する", async () => {
  const result = await checkTimeLimits({ url: fixture("a6-popover-notice.html") });
  const events = result.data?.events as { kind: string; detail: string }[];
  assert.ok(events.some((event) => event.kind === "notice" && event.detail.includes("有効期限")), JSON.stringify(events));
});

test("A-2: 開いた shadow root の中の正常なモーダルを、2.4.3 で指摘しない", async () => {
  const result = await checkStates({ url: fixture("a6-shadow-dialog.html") });
  const states = (result.data?.states as { dialog: { focusInside: boolean; tabStaysInside: boolean | null; focusReturns: boolean | null } | null }[]) ?? [];
  const dialog = states.find((state) => state.dialog)?.dialog;
  assert.ok(dialog, JSON.stringify(states));
  assert.equal(dialog.focusInside, true);
  assert.equal(dialog.tabStaysInside, true);
  assert.equal(dialog.focusReturns, true);
  assert.ok(!result.findings.some((f) => f.sc.id === "2.4.3"), JSON.stringify(result.findings.map((f) => [f.sc.id, f.selector])));
});

test("B-2: shadow root をはさんでも、見出しの続きとリンクの前の見出しが取れる", async () => {
  const result = await collectEvidence({ url: fixture("a6-shadow-headings.html"), criteria: ["2.4.6", "2.4.4"], screenshot: false });
  const headings = (result.items.find((item) => item.id === "2.4.6")?.evidence.headings as { selector: string; text: string; following: string }[]) ?? [];
  const light = headings.find((heading) => heading.text === "外側の見出し");
  const inner = headings.find((heading) => heading.text === "内側の見出し");
  assert.ok(light && inner, JSON.stringify(headings));
  // 画面に描かれる順に読む。外側の見出しのすぐ次は内側の見出しなので、外側の文章は、内側の見出しの続きになる。shadow root を使わずに同じ並びで書いたページと同じ結果である。
  assert.equal(light.following, "");
  assert.match(inner.following, /内側の文章です.*外側の文章です/);
  const links = (result.items.find((item) => item.id === "2.4.4")?.evidence.links as { selector?: string; headingBefore: string | null }[]) ?? [];
  const innerLink = links.find((link) => (link.selector ?? "").includes(">>"));
  assert.equal(innerLink?.headingBefore, "内側の見出し", JSON.stringify(links));
});

test("B-4: 有効なリンクがちょうど 2000 件で、後ろの無効な SVG リンクでは打ち切りにしない", async () => {
  const found = await collectSiteUrls({ url: fixture("a6-link-exact-2000.html"), sources: ["links"], depth: 1 });
  const pages = found.candidates.filter((candidate) => candidate.url.includes("a6-page-"));
  // 候補の上限 (500 件、起点のページを含む) まで、有効なリンクだけで埋まる。
  assert.equal(pages.length, 499);
  assert.ok(!found.notes.some((note) => note.includes("2000")), JSON.stringify(found.notes));
});
