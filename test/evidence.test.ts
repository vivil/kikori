import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { checkLinkPurpose } from "../packages/core/src/web/checks/links.js";
import { checkStates } from "../packages/core/src/web/checks/states.js";
import { type EvidenceResult, collectEvidence } from "../packages/core/src/web/evidence.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { serveFixtures } from "./helpers/fixture-server.js";
import { fixture, fixtures, of, result, withExperimental } from "./helpers/support.js";

const openServer = serveFixtures("page");

// --- H-26: sr-only のように切り抜いて見えなくした文字を、見えているものとして扱わない ---

interface FieldMaterial {
  selector: string;
  visibleLabel: string;
  nearbyVisibleText: { text: string }[];
}

// 閃光とメディアの検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();

/** 実験的な機能を有効にして、ガイドの文を読む。ページには依らない。 */
async function guides(criteria: string[]): Promise<Map<string, { failWhen: string; unsureWhen?: string }>> {
  const original = getWebSettings();
  setWebSettings({ ...original, experimental: ["media", "form-errors", "time-limits"] });
  try {
    const result = await collectEvidence({ url: fixture("a6-plain-page.html"), criteria, screenshot: false });
    return new Map(result.items.map((item) => [item.id, item]));
  } finally {
    setWebSettings(original);
  }
}

const evidenceFor = async (name: string, id: string): Promise<Record<string, unknown>> => {
  const result = await collectEvidence({ url: fixture(name), criteria: [id], screenshot: false });
  const item = result.items.find((each) => each.id === id);
  assert.ok(item, `${id} の材料がない`);
  return item.evidence as Record<string, unknown>;
};

/** 材料の直下にある一覧の、すべての要素 */
const entriesOf = (evidence: Record<string, unknown>): Entry[] =>
  Object.values(evidence).flatMap((value) => (Array.isArray(value) ? value.filter((each): each is Entry => typeof each === "object" && each !== null && "evidenceId" in each) : []));

type Entry = { evidenceId: string; selector?: string };

const evidenceOf = (result: EvidenceResult, id: string): Record<string, unknown> => result.items.find((item) => item.id === id)!.evidence;

test("3.3.2 と 2.4.6: sr-only、clip-path、text-indent で見えなくしたラベルは、visibleLabel に入れない", async () => {
  const result = await collectEvidence({ url: fixture("a5g-sr-only.html"), criteria: ["3.3.2", "2.4.6"], screenshot: false });
  const fields = result.items.find((item) => item.id === "3.3.2")!.evidence.fields as FieldMaterial[];
  const visible = Object.fromEntries(fields.map((field) => [field.selector, field.visibleLabel]));
  assert.deepEqual(visible, { "#a": "Visible name", "#b": "", "#c": "", "#d": "", "#e": "", "#f": "Scrolled label" });
  // 見えない文字は、欄の周りに見える文章にも入れない。
  assert.ok(fields.every((field) => field.nearbyVisibleText.every((each) => !/^Hidden/.test(each.text))));

  const evidence = result.items.find((item) => item.id === "2.4.6")!.evidence;
  const labels = evidence.labels as { selector: string; label: string; visibleLabel?: string }[];
  const label = (selector: string) => labels.find((each) => each.selector === selector)!;
  assert.equal(label("#b").visibleLabel, "");
  assert.equal(label("#c").visibleLabel, "");
  assert.equal(label("#e").visibleLabel, "");
  assert.equal(label("#a").visibleLabel, undefined);
  const headings = evidence.headings as { text: string; offscreen?: boolean }[];
  assert.deepEqual(headings.map((h) => [h.text, h.offscreen ?? false]), [["Account", false], ["Hidden section heading", true]]);
});

test("4.1.3: 判断の手引きは、正しい通知の領域とフォーカスを受けるメッセージを不適合にせず、決められないときの答え方を示す", async () => {
  const result = await collectEvidence({ url: fixture("a5g-live-forms.html"), criteria: ["4.1.3"], screenshot: false });
  const status = result.items.find((item) => item.id === "4.1.3")!;
  assert.match(status.failWhen, /role="log"/);
  assert.match(status.failWhen, /output 要素/);
  assert.match(status.failWhen, /フォーカスを受けるメッセージ.*不適合にしない/);
  assert.ok(status.unsureWhen && /材料から分からない/.test(status.unsureWhen));
  const live = status.evidence.liveRegions as { selector: string }[];
  assert.deepEqual(live.map((each) => each.selector), ["#log-error", "#output-error"]);
});

test("1.4.11: 判断の手引きは、JPEG を目で見ただけで不適合にせず、例外と、測った値がないときの答え方を示す", async () => {
  const result = await collectEvidence({ url: fixture("a5g-live-forms.html"), criteria: ["1.4.11"], screenshot: false });
  const contrast = result.items.find((item) => item.id === "1.4.11")!;
  assert.match(contrast.failWhen, /画像を目で見ただけでは不適合にしない/);
  assert.match(contrast.failWhen, /無効にした \(操作できない\) 部品/);
  assert.match(contrast.failWhen, /見た目をブラウザに任せ/);
  assert.ok(contrast.unsureWhen && /比を測った値がない/.test(contrast.unsureWhen));
  assert.doesNotMatch(contrast.question, /スクリーンショットを見て/);
  assert.match(String(contrast.evidence.note), /色を測って確かめて/);
});

test("M-55〜M-57: ガイドに、規定の例外、しきい値、材料で決められないときの unsureWhen がある", async () => {
  const items = await guides(["3.3.3", "1.2.1", "1.2.2", "1.2.3", "1.2.5", "1.2.8", "2.3.1", "2.5.1", "2.5.2", "2.2.1"]);
  // M-55: 3.3.3 の、セキュリティや目的を損なう場合の例外。
  assert.match(items.get("3.3.3")?.failWhen ?? "", /セキュリティや内容の目的を損なう/);
  assert.match(items.get("3.3.3")?.unsureWhen ?? "", /パスワード/);
  // M-56: 収録済みのメディアの達成基準は、ライブ配信を対象にしない。
  for (const id of ["1.2.1", "1.2.2", "1.2.3", "1.2.5", "1.2.8"]) assert.match(items.get(id)?.failWhen ?? "", /live が true/, id);
  // M-57: 2.3.1 のしきい値、2.5.1 と 2.5.2 の例外、2.2.1 の 3 つの手段。どれにも unsureWhen がある。
  assert.match(items.get("2.3.1")?.failWhen ?? "", /341 × 256/);
  assert.match(items.get("2.5.1")?.failWhen ?? "", /欠かせない/);
  assert.match(items.get("2.5.2")?.failWhen ?? "", /離した時点/);
  assert.match(items.get("2.2.1")?.failWhen ?? "", /10 倍/);
  assert.match(items.get("2.2.1")?.failWhen ?? "", /予告するだけで延長できないものは、手段にあたらない/);
  for (const id of ["2.3.1", "2.5.1", "2.5.2"]) assert.ok(items.get(id)?.unsureWhen, id);
});

test("M-58、M-59: リンクの文脈はリンクの位置で切り出し、描かれない見出しを headingBefore にしない", async () => {
  const result = await collectEvidence({ url: fixture("a6-evidence-links.html"), criteria: ["2.4.4"], screenshot: false });
  const links = result.items.find((item) => item.id === "2.4.4")?.evidence.links as { selector?: string; context: string | null; headingBefore: string | null }[];
  const fees = links.find((link) => link.selector === "#fees");
  // 「料金」は容器の先頭にも出る。最初の位置で切ると、リンクの周りの文が落ちていた。
  assert.match(fees?.context ?? "", /表を見てください/, JSON.stringify(fees));
  assert.equal(fees?.headingBefore, "利用の案内", JSON.stringify(fees));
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

// 以下は、先行の直しを確かめ直したときに補ったテスト。

test("M-05 (補い): 開いた shadow root の live region、操作部品、フォームを証拠の一覧に入れる", async () => {
  const result = await collectEvidence({ url: fixture("a6-shadow-lists.html"), criteria: ["4.1.3", "2.5.1"], screenshot: false });
  const status = result.items.find((item) => item.id === "4.1.3")?.evidence as { liveRegions?: { selector: string }[]; forms?: { selector: string }[] };
  assert.ok(status.liveRegions?.some((region) => region.selector.includes("#saved")), JSON.stringify(status.liveRegions));
  assert.ok(status.forms?.some((form) => form.selector.includes("#cart")), JSON.stringify(status.forms));
  const dragging = result.items.find((item) => item.id === "2.5.1")?.evidence as { draggable?: string[] };
  assert.ok(dragging.draggable?.some((selector) => selector.includes("#volume")), JSON.stringify(dragging.draggable));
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

test("M-40: 1.4.2 の操作部品は、止める名前の部品を先に入れ、総数と打ち切りを返す", async () => {
  const original = getWebSettings();
  setWebSettings({ ...original, experimental: ["media"] });
  try {
    const result = await collectEvidence({ url: fixture("a6-many-controls.html"), criteria: ["1.4.2"], screenshot: false });
    const evidence = result.items.find((item) => item.id === "1.4.2")?.evidence ?? {};
    const controls = evidence.controlsNearTop as { selector: string; name: string }[];
    // 文書の先頭から 15 件で切ると、21 番めの「一時停止」が落ちていた。
    assert.equal(controls[0]?.selector, "#pause", JSON.stringify(controls));
    assert.equal(controls.length, 15);
    assert.equal(evidence.controlsTotal, 21);
    assert.equal(evidence.controlsTruncated, true);
  } finally {
    setWebSettings(original);
  }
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

test("M-32: ふりがなのある段落を 1 つの段落として数え、rt の読みを本文に入れない", async () => {
  const result = await collectEvidence({ url: fixture("a6-ruby-paragraph.html"), criteria: ["3.1.5"], screenshot: false });
  const item = result.items.find((each) => each.id === "3.1.5");
  const shown = JSON.stringify(item?.evidence);
  // ruby をブロックとして扱うと段落が細切れになり、短い断片は文章として数えられない。rt の読みが入ると、語が読みで割れる。
  assert.ok(shown.includes("この町は、川の港として栄え、商人が多く住んでいました。"), shown);
  assert.ok(!shown.includes("まち") && !shown.includes("みなと"), shown);
});

test("R3-01: shadow root の中の aria-labelledby と aria-describedby を、要素と同じ木の中で解決する", async () => {
  const result = await collectEvidence({ url: fixture("a7-shadow-names.html"), criteria: ["1.1.1", "3.1.1", "3.3.1", "3.3.2"], screenshot: false });
  const images = result.items.find((item) => item.id === "1.1.1")?.evidence.images as { selector: string; name: string | null }[];
  const chart = images.find((image) => image.selector.endsWith("#chart"));
  assert.equal(chart?.name, "Sales grew 20% in 2025", JSON.stringify(images));
  // shadow root の中の要素は、文書の id を指せない。文書の id を名前にしない。
  const stray = images.find((image) => image.selector.endsWith("#stray"));
  assert.ok(stray && !stray.name, JSON.stringify(images));
  const fields = result.items.find((item) => item.id === "3.3.2")?.evidence.fields as { selector: string; name: string; nameSource: string }[];
  const mail = fields.find((field) => field.selector.endsWith("#mail"));
  assert.equal(mail?.name, "Email address", JSON.stringify(fields));
  assert.equal(mail?.nameSource, "aria-labelledby", JSON.stringify(fields));
  const messages = JSON.stringify(result.items.find((item) => item.id === "3.3.1")?.evidence);
  assert.ok(messages.includes("Enter an email address that contains @"), messages);
  // shadow root の中の名前は、ホストの祖先の lang (ja) で読まれる。ページの言語 (en) の名前に入れない。
  const names = result.items.find((item) => item.id === "3.1.1")?.evidence.namesInPageLanguage as string[];
  assert.ok(names.includes("Sales grew 20% in 2025"), JSON.stringify(names));
  assert.ok(!names.includes("新着のお知らせ"), JSON.stringify(names));
});

test("R3-02: body のない文書でも、collect_evidence が失敗せず、html の直下のリンクを材料に入れる", async () => {
  // 1.3.1 と 2.4.10 は、見出しの候補を集める別のモジュール (pseudoHeadings) を通るので、ここでは求めない。
  const criteria = ["1.1.1", "1.4.5", "2.4.2", "2.4.4", "2.4.6", "2.4.9", "3.1.1", "3.1.2", "3.1.3", "3.1.5", "3.3.2", "4.1.3"];
  const result = await collectEvidence({ url: fixture("a6-no-body.html"), criteria, screenshot: false });
  assert.deepEqual(result.items.map((item) => item.id).filter((id) => criteria.includes(id)).length > 0, true);
  const links = result.items.find((item) => item.id === "2.4.4")?.evidence.links as { name?: string; text?: string }[] | undefined;
  assert.ok(JSON.stringify(links ?? []).includes("こちら"), JSON.stringify(links));
});

test("R3-04、R3-05、R3-10: 一覧を shadow root を含む文書の順に並べ、リンクの文脈を見えている文字で切り、display: contents の見出しを飛ばさない", async () => {
  const result = await collectEvidence({ url: fixture("a7-evidence-order.html"), criteria: ["2.4.4", "2.4.6"], screenshot: false });
  const headings = result.items.find((item) => item.id === "2.4.6")?.evidence.headings as { level: number; text: string }[];
  assert.deepEqual(
    headings.map((heading) => `${heading.level}:${heading.text}`),
    ["1:Library", "2:Services", "3:Opening hours", "2:Events"],
  );
  const links = result.items.find((item) => item.id === "2.4.4")?.evidence.links as { selector?: string; context: string | null; headingBefore: string | null }[];
  const fees = links.find((link) => link.selector === "#fees");
  // 隠れた「Fees」と script の中の「Fees」は、innerText にない。数えると、後ろの別の「Fees」の周りを切り出していた。
  assert.match(fees?.context ?? "", /For copy prices see the Fees table/, JSON.stringify(fees));
  const rooms = links.find((link) => link.selector === "#rooms");
  // text-transform で大文字になった「rooms」も、innerText では「ROOMS」になる。
  assert.match(rooms?.context ?? "", /open the ROOMS page/, JSON.stringify(rooms));
  const events = links.find((link) => link.selector === "#events");
  assert.equal(events?.headingBefore, "Events", JSON.stringify(events));
});

test("R3-11、R3-13: 1.4.2 の操作部品を shadow root の中からも集め、語の一部の一致で先に並べない。2.3.1 と 1.4.2 の文言", async () => {
  const original = getWebSettings();
  setWebSettings({ ...original, experimental: ["media"] });
  try {
    const result = await collectEvidence({ url: fixture("a7-audio-controls.html"), criteria: ["1.4.2", "2.3.1"], screenshot: false });
    const item = result.items.find((each) => each.id === "1.4.2");
    const controls = item?.evidence.controlsNearTop as { selector: string; name: string }[];
    assert.equal(controls[0]?.name, "Pause", JSON.stringify(controls));
    assert.ok(controls[0]?.selector.endsWith("#pause"), JSON.stringify(controls));
    assert.equal(item?.evidence.controlsTotal, 18);
    assert.match(item?.unsureWhen ?? "", /または、controlsTruncated が true/);
    const flashes = result.items.find((each) => each.id === "2.3.1");
    assert.match(flashes?.failWhen ?? "", /ある 1 秒の間に 3 回を超えて明滅する/);
    assert.doesNotMatch(flashes?.failWhen ?? "", /どの 1 秒/);
  } finally {
    setWebSettings(original);
  }
});

test("R3-06、R3-07: 無音か分からない動画のコマを 1.2.1 でも撮り、コマの記録は、その達成基準の media にある動画だけに付ける", async () => {
  const original = getWebSettings();
  setWebSettings({ ...original, experimental: ["media"] });
  try {
    type Frames = { selector: string; frames: number }[] | undefined;
    const only = await collectEvidence({ url: fixture("a7-video-kinds.html"), criteria: ["1.2.1"] });
    const first = only.items.find((item) => item.id === "1.2.1");
    const media = (first?.evidence.media as { selector: string }[]).map((item) => item.selector);
    assert.ok(media.includes("#av"), JSON.stringify(media));
    assert.ok((first?.evidence.frames as Frames)?.some((record) => record.selector === "#av"), JSON.stringify(first?.evidence.frames));
    const both = await collectEvidence({ url: fixture("a7-video-kinds.html"), criteria: ["1.2.1", "1.2.2"] });
    const captions = both.items.find((item) => item.id === "1.2.2");
    // 映像だけの動画は 1.2.2 の対象ではない (omittedByKind)。そのコマの記録を 1.2.2 に付けない。
    assert.ok(!(captions?.evidence.frames as Frames)?.some((record) => record.selector === "#vo"), JSON.stringify(captions?.evidence.frames));
    assert.ok((captions?.evidence.frames as Frames)?.some((record) => record.selector === "#av"), JSON.stringify(captions?.evidence.frames));
  } finally {
    setWebSettings(original);
  }
});

test("L-cut-evidence: 証拠の一覧を上限で切るときは、総数と切ったことの印を付ける", async () => {
  const result = await collectEvidence({ url: fixture("a8-l1-many-lists.html"), criteria: ["1.3.2", "1.3.3", "1.4.5", "2.3.1", "2.5.1", "4.1.3"], screenshot: false });
  const evidence = (id: string): Record<string, unknown> => result.items.find((item) => item.id === id)?.evidence ?? {};
  const expect = (id: string, name: string, listed: number, total: number): void => {
    const e = evidence(id);
    assert.equal((e[name] as unknown[]).length, listed, `${id} ${name}`);
    assert.equal(e[`${name}Total`], total, `${id} ${name}Total ${JSON.stringify(Object.keys(e))}`);
    assert.equal(e[`${name}Truncated`], true, `${id} ${name}Truncated`);
  };
  expect("1.3.2", "layoutTables", 3, 4);
  expect("1.3.3", "candidates", 20, 25);
  expect("1.4.5", "backgroundImages", 20, 25);
  expect("2.3.1", "media", 20, 25);
  expect("2.5.1", "draggable", 20, 25);
  expect("4.1.3", "liveRegions", 20, 25);
  expect("4.1.3", "forms", 10, 12);
});

test("L-cut-evidence: 切っていない一覧には、総数も印も足さない", async () => {
  const result = await collectEvidence({ url: fixture("a8-l1-nav-a.html"), criteria: ["2.5.1", "4.1.3"], screenshot: false });
  const evidence = result.items.find((item) => item.id === "4.1.3")?.evidence ?? {};
  assert.equal(evidence.formsTotal, undefined);
  assert.equal(evidence.formsTruncated, undefined);
});

test("L-cut-destinations: 同じ文言の組を開く上限で切ったら、組の総数と切ったことを書く", async () => {
  const result = await collectEvidence({ url: fixture("a8-l1-same-text-groups.html"), criteria: ["2.4.9"], screenshot: false });
  const evidence = result.items.find((item) => item.id === "2.4.9")?.evidence ?? {};
  assert.equal(evidence.destinationsTruncated, true, JSON.stringify(Object.keys(evidence)));
  assert.equal(evidence.sameTextGroupsTotal, 5);
});

test("L-cut-time-events: 時間の出来事を上限で記録しなかったことを、判断材料にも残す", async () => {
  const result = await withExperimental(["time-limits"], () => collectEvidence({ url: fixture("a8-l1-many-alerts.html"), criteria: ["2.2.1"], screenshot: false }));
  const evidence = result.items.find((item) => item.id === "2.2.1")?.evidence ?? {};
  assert.equal((evidence.events as unknown[]).length, 10, JSON.stringify(evidence));
  assert.equal(evidence.eventsDropped, 2);
  assert.equal(evidence.eventsTruncated, true);
});

test("証拠の ID: いくつかの達成基準が同じ一覧を使っても、それぞれの材料に自分の ID が付く", async () => {
  const url = fixture("a9-shared-evidence.html");
  // 既定の一覧 (criteria を渡さない) と、同じ一覧を使う達成基準を並べたとき。2.2.1 と 2.2.3 は、材料の全体を分け合う。
  for (const criteria of [undefined, ["1.1.1", "1.4.5", "1.4.9", "2.2.1", "2.2.3", "2.4.6", "3.3.1", "3.1.3", "3.1.5", "3.3.3"]]) {
    const result = await collectEvidence({ url, ...(criteria ? { criteria } : {}), screenshot: false });
    let counted = 0;
    for (const item of result.items) {
      for (const entry of entriesOf(item.evidence)) {
        counted++;
        assert.ok(entry.evidenceId.startsWith(`${item.id}:`), `${item.id} の材料に ${entry.evidenceId}`);
      }
    }
    assert.ok(counted > 10, `ID の付いた材料が ${counted} 件`);
  }
});

test("証拠の ID: ほかの達成基準と一緒に集めた材料の ID を挙げた不適合は、不適合のまま結果に載る", async () => {
  const url = fixture("a9-shared-evidence.html");
  const result = await collectEvidence({ url, criteria: ["1.1.1", "1.4.5", "1.4.9"], screenshot: false });
  const chart = (evidenceOf(result, "1.1.1").images as Entry[]).find((image) => image.selector === "#chart")!;
  const judged = await auditPage({ url, motion: false, judgments: [{ id: "1.1.1", verdict: "fail", reason: "代替テキストが図の内容を伝えていない。", evidenceIds: [chart.evidenceId] }] });
  const row = judged.criteria.find((c) => c.id === "1.1.1")!;
  assert.equal(row.judgment?.unknownEvidenceIds, undefined);
  assert.equal(row.status, "fail");
});

test("3.3.1: パスワードや使い捨てのコードの値は、材料に載せない", async () => {
  const result = await collectEvidence({ url: fixture("a9-shared-evidence.html"), criteria: ["3.3.1"], screenshot: false });
  const text = JSON.stringify(result);
  for (const secret of ["hunter2", "hunter3", "998877"]) assert.ok(!text.includes(secret), secret);
  const messages = evidenceOf(result, "3.3.1").messages as { selector: string; value: string | null; valueWithheld?: true }[];
  const at = (selector: string) => messages.find((each) => each.selector === selector)!;
  // 値がないのではなく、載せていないことを伝える。
  assert.deepEqual([at("#pw").value, at("#pw").valueWithheld], [null, true]);
  assert.deepEqual([at("#shown-pw").value, at("#shown-pw").valueWithheld], [null, true]);
  // 秘密でない欄の値は、誤りの文章が合っているかを見る手がかりなので、これまでどおり載せる。
  assert.deepEqual([at("#qty").value, at("#qty").valueWithheld], ["twelve", undefined]);
});

test("リンクの名前: 開いた shadow root が描く文字を、名前に含める", async () => {
  const result = await collectEvidence({ url: fixture("a9-shadow-names.html"), criteria: ["2.4.4"], screenshot: false });
  const links = evidenceOf(result, "2.4.4").links as { selector: string; name: string; generic?: true }[];
  const at = (id: string) => links.find((each) => each.selector === `#${id}`)!;
  assert.deepEqual([at("from-shadow").name, at("from-shadow").generic], ["About our company", undefined]);
  assert.deepEqual([at("from-slot").name, at("from-slot").generic], ["See our open positions now", undefined]);
  // slot に入らない子は描かれないので、名前に入れない。
  assert.deepEqual([at("unslotted").name, at("unslotted").generic], ["More about our awards", undefined]);
  // 文字がないリンクは、これまでどおり名前なしとして伝える。
  assert.deepEqual([at("really-empty").name, at("really-empty").generic], ["", true]);
});

test("3.3.2: 部品の中に描かれたラベルと、shadow root の中の欄のそばの文章を、材料に載せる", async () => {
  const result = await collectEvidence({ url: fixture("a9-shadow-names.html"), criteria: ["3.3.2"], screenshot: false });
  const fields = evidenceOf(result, "3.3.2").fields as { selector: string; visibleLabel: string; nearbyVisibleText: { direction: string; text: string }[] }[];
  assert.equal(fields.length, 2);
  assert.equal(fields.find((field) => field.selector === "#mail")!.visibleLabel, "E-mail address");
  const zip = fields.find((field) => field.selector !== "#mail")!;
  assert.ok(zip.nearbyVisibleText.some((each) => each.direction === "left" && each.text === "Postal code"), JSON.stringify(zip));
});

test("3.3.2: 文字の多いページの終わりにある欄でも、そばの文章を材料に載せる", async () => {
  const result = await collectEvidence({ url: fixture("a9-long-page-field.html"), criteria: ["3.3.2"], screenshot: false });
  const [field] = evidenceOf(result, "3.3.2").fields as { nearbyVisibleText: { direction: string; text: string }[] }[];
  assert.ok(field!.nearbyVisibleText.some((each) => each.direction === "left" && each.text === "Newsletter e-mail"), JSON.stringify(field));
});

test("材料: スクリプトの中身、textarea に入っている値、カードの期限の選択を載せない", async () => {
  const result = await collectEvidence({ url: fixture("a9-secrets-in-page.html"), criteria: ["1.3.6", "2.4.2", "2.4.6", "3.1.1", "3.1.2", "3.3.1", "3.3.2"], screenshot: false });
  const text = JSON.stringify(result);
  for (const secret of ["token-in-script", "saved-recovery-code", "saved-backup-phrase", "saved-note-text", "saved-reply-text"]) assert.ok(!text.includes(secret), secret);
  // 欄を含む説明の文章には、その欄で選んでいる項目を入れない。
  assert.ok(!JSON.stringify(evidenceOf(result, "3.3.1")).includes("year-of-my-card"));
  // 誤りを伝える入れ物の文章からは、中の欄の文字だけを除く。
  const messages = evidenceOf(result, "3.3.1").messages as { selector: string; message: string }[];
  assert.equal(messages.find((each) => each.selector === "#told")?.message, "Enter the code again.");
  // 選べる項目の一覧は秘密ではない。どれを選んでいるかだけを載せない。
  const month = (evidenceOf(result, "3.3.2").fields as { selector: string; selectedOption?: string | null }[]).find((each) => each.selector === "#month")!;
  assert.equal(month.selectedOption, null);
  // 欄の名前と、アイコンのそばの文章には、欄の中身だけを入れない。
  const purpose = evidenceOf(result, "1.3.6") as { icons: { nearbyText: string | null }[]; fields: { name: string }[] };
  assert.equal(purpose.icons[0]?.nearbyText, "Backup phrase");
  assert.ok(purpose.fields.some((each) => each.name === "Backup phrase Lock"));
  // aria-labelledby が複数行の欄を指していても、その中身を名前にしない。欄に付いた aria-label を使う。
  assert.equal(purpose.fields.filter((each) => each.name === "Note").length, 2);
  // 言語を指定した部分の文章に、スクリプトを入れない。
  assert.deepEqual((evidenceOf(result, "3.1.2").parts as { ownText: string }[]).map((each) => each.ownText), ["保存した番号 番号"]);
  // 見出しのあとの文章と、欄のそばの文章は、これまでどおり読める。
  const headings = evidenceOf(result, "2.4.6").headings as { following: string }[];
  assert.deepEqual(headings.map((each) => each.following.trim()), ["Hello, this is your account page.", "Recovery codes Expiry month Backup phrase Card Name on card Enter the code again. 保存した番号 番号"]);
});

test("材料: 見えている選択肢の文字は残し、閉じた details の中身と、文章のそばの欄に入っている値は載せない", async () => {
  const result = await collectEvidence({ url: fixture("a9-readable-parts.html"), criteria: ["3.1.2", "3.1.4", "3.3.1"], screenshot: false });
  assert.deepEqual((evidenceOf(result, "3.1.2").parts as { ownText: string }[]).map((each) => each.ownText), ["Italiano"]);
  const messages = evidenceOf(result, "3.3.1").messages as { selector: string; message: string }[];
  assert.equal(messages.find((each) => each.selector === "#told")?.message, "Enter the code again. Why?");
  const words = evidenceOf(result, "3.1.4").candidates as { text: string; firstContext: string }[];
  assert.equal(words.find((each) => each.text === "XYZ")?.firstContext, "Ask the XYZ desk.");
});

test("材料: aria-labelledby と aria-describedby が欄そのものを指していても、秘密の値と、その欄自身の値を載せない", async () => {
  const result = await collectEvidence({ url: fixture("a9-secrets-referenced.html"), screenshot: false });
  assert.doesNotMatch(JSON.stringify(result.items.map((item) => item.evidence)), /PRIVATE/);
  const labels = evidenceOf(result, "2.4.6").labels as { label: string }[];
  assert.deepEqual(labels.slice(0, 2).map((each) => each.label), ["Backup codes", "Memo"]);
});

test("材料: 引用する文章の中に欄があっても、欄に入っている値を載せない", async () => {
  const original = getWebSettings();
  setWebSettings({ ...original, experimental: ["form-errors"] });
  try {
    const result = await collectEvidence({ url: fixture("a9-fields-in-quotes.html"), screenshot: false });
    const quoted = JSON.stringify(result.items.map((item) => item.evidence));
    assert.deepEqual(quoted.match(/PRIVATE-\d+/g) ?? [], []);
    // 欄のそばの文章は、これまでどおり載せる。
    for (const text of ["Vul uw naam in.", "Up to 200 letters.", "Token is the word you were given.", "Reports", "Way to answer", "Files", "Terms of the desk.", "A film about the desk.", "Send a request"]) assert.ok(quoted.includes(text), text);
  } finally {
    setWebSettings(original);
  }
});

test("M15: aria-describedby と aria-errormessage の両方を読み、aria-errormessage は aria-invalid が true のときだけ読む", async () => {
  const result = await collectEvidence({ url: `${openServer.origin}/au-ev-error-messages.html`, criteria: ["3.3.1"], screenshot: false });
  type Message = { selector: string; message: string; referencedMessages?: { from: string; selector: string; text: string; visible: boolean }[] };
  const messages = evidenceOf(result, "3.3.1").messages as Message[];
  const of = (selector: string): Message => messages.find((message) => message.selector === selector)!;
  assert.equal(of("#both").message, "Format: YYYY-MM-DD Enter a date in the past");
  // aria-describedby が空でも、aria-errormessage を読む。
  assert.equal(of("#empty-described").message, "Enter a time between 9:00 and 17:00");
  // aria-invalid のない欄の aria-errormessage は、まだ誤りを伝えていないので読まない。
  // 欄そのものは材料に入る (入っていなければ、下の否定は何も示さない)。
  const valid = of("#valid");
  assert.ok(valid, "#valid が材料にない");
  assert.doesNotMatch(valid.message, /Enter your name/);
  assert.equal((valid.referencedMessages ?? []).some((each) => each.from === "aria-errormessage"), false);
  // 参照した要素ごとに、見えているかを返す。
  assert.deepEqual(
    of("#hidden-error").referencedMessages!.map(({ from, text, visible }) => [from, text, visible]),
    [
      ["aria-describedby", "Digits only", true],
      ["aria-errormessage", "Enter a phone number", false],
    ],
  );
});

test("M18: 一覧を上限で切ったときは、全体の数と切ったことを返し、unsureWhen で触れる。labels はボタンを含まない", async () => {
  const result = await collectEvidence({ url: `${openServer.origin}/au-ev-many.html`, criteria: ["1.1.1", "2.4.4", "2.4.6", "3.3.1", "3.1.2"], screenshot: false });
  const images = evidenceOf(result, "1.1.1");
  assert.equal((images.images as unknown[]).length, 40);
  assert.equal(images.imagesTotal, 46);
  assert.equal(images.imagesTruncated, true);
  const links = evidenceOf(result, "2.4.4");
  assert.equal((links.links as unknown[]).length, 80);
  assert.equal(links.linksTotal, 85);
  assert.equal(links.linksTruncated, true);
  const headings = evidenceOf(result, "2.4.6");
  assert.equal((headings.headings as unknown[]).length, 60);
  assert.equal(headings.headingsTotal, 66);
  assert.equal(headings.headingsTruncated, true);
  // ボタンの類 (submit、button、reset、image) は、ラベルの一覧に入れない。
  const labels = headings.labels as { selector: string; type: string }[];
  assert.ok(labels.every((label) => !["submit", "button", "reset", "image"].includes(label.type)));
  assert.equal(labels[0]!.selector, "#only");
  assert.equal(labels.length, 40);
  assert.equal(headings.labelsTotal, 46);
  assert.equal(headings.labelsTruncated, true);
  const errors = evidenceOf(result, "3.3.1");
  assert.equal((errors.messages as unknown[]).length, 20);
  assert.equal(errors.messagesTotal, 25);
  assert.equal(errors.messagesTruncated, true);
  const parts = evidenceOf(result, "3.1.2");
  assert.equal((parts.parts as unknown[]).length, 20);
  assert.equal(parts.partsTotal, 25);
  assert.equal(parts.partsTruncated, true);
  const unsure = Object.fromEntries(result.items.map((item) => [item.id, item.unsureWhen ?? ""]));
  assert.match(unsure["1.1.1"]!, /imagesTruncated/);
  assert.match(unsure["2.4.4"]!, /linksTruncated/);
  assert.match(unsure["2.4.6"]!, /headingsTruncated/);
  assert.match(unsure["2.4.6"]!, /labelsTruncated/);
  assert.match(unsure["3.3.1"]!, /messagesTruncated/);
  assert.match(unsure["3.1.2"]!, /partsTruncated/);
});

test("M18: 一覧を切らなかったときは、truncated を false にする", async () => {
  const result = await collectEvidence({ url: `${openServer.origin}/au-ev-link-names.html`, criteria: ["1.1.1", "2.4.4"], screenshot: false });
  assert.equal(evidenceOf(result, "1.1.1").imagesTruncated, false);
  assert.equal(evidenceOf(result, "1.1.1").imagesTotal, 2);
  assert.equal(evidenceOf(result, "2.4.4").linksTruncated, false);
  assert.equal(evidenceOf(result, "2.4.4").linksTotal, 3);
});

test("M19: alt が空でも、aria-label か aria-labelledby で名前を付けた画像は、装飾として扱わない", async () => {
  const result = await collectEvidence({ url: `${openServer.origin}/au-ev-decorative.html`, criteria: ["1.1.1"], screenshot: false });
  type Image = { selector: string; exposure: string; name: string | null; ignoredByAssistiveTech: boolean };
  const images = Object.fromEntries((evidenceOf(result, "1.1.1").images as Image[]).map((image) => [image.selector, image]));
  assert.equal(images["#empty"]!.exposure, "decorative-by-author");
  assert.equal(images["#empty"]!.ignoredByAssistiveTech, true);
  assert.deepEqual([images["#empty-labelled"]!.exposure, images["#empty-labelled"]!.name, images["#empty-labelled"]!.ignoredByAssistiveTech], ["exposed", "Company logo", false]);
  assert.deepEqual([images["#empty-labelledby"]!.exposure, images["#empty-labelledby"]!.name, images["#empty-labelledby"]!.ignoredByAssistiveTech], ["exposed", "Floor plan", false]);
  // role が none でも、aria-label のようなグローバルな属性があれば、ブラウザは画像として伝える (WAI-ARIA 1.2 の衝突の解決)。
  assert.deepEqual([images["#none-labelled"]!.exposure, images["#none-labelled"]!.ignoredByAssistiveTech], ["exposed", false]);
});

test("A2-2: role が presentation か none でも、aria-label か aria-labelledby のある画像は、リンクの名前になる", async () => {
  const result = await collectEvidence({ url: `${openServer.origin}/a2-ev-presentation-name.html`, criteria: ["1.1.1", "2.4.4"], screenshot: false });
  const names = Object.fromEntries((evidenceOf(result, "2.4.4").links as { selector: string; name: string }[]).map((link) => [link.selector, link.name]));
  assert.equal(names["#home"], "Home");
  assert.equal(names["#help"], "Help");
  // 名前のない装飾の画像は、これまでどおり名前に足さない。
  assert.equal(names["#deco"], "Contact");
  type Image = { selector: string; exposure: string; name: string | null; linkOrButton: string | null; linkOrButtonNameFrom?: string };
  const images = Object.fromEntries((evidenceOf(result, "1.1.1").images as Image[]).map((image) => [image.selector, image]));
  assert.deepEqual([images["#home-img"]!.exposure, images["#home-img"]!.name, images["#home-img"]!.linkOrButton, images["#home-img"]!.linkOrButtonNameFrom], ["exposed", "Home", "Home", "image-alternative"]);
  assert.deepEqual([images["#help-img"]!.exposure, images["#help-img"]!.name, images["#help-img"]!.linkOrButton, images["#help-img"]!.linkOrButtonNameFrom], ["exposed", "Help", "Help", "image-alternative"]);
  assert.deepEqual([images["#deco-img"]!.exposure, images["#deco-img"]!.linkOrButton, images["#deco-img"]!.linkOrButtonNameFrom], ["decorative-by-author", "Contact", "text"]);
});

// L6-7
test("記号だけの生成コンテンツは、決まった文言のリンクを具体的にしない。材料でも、リンクの検査と同じく決まった文言とみなす", { timeout: 120_000 }, async () => {
  const evidence = await collectEvidence({ url: `${openServer.origin}/lo6-link-arrow.html`, criteria: ["2.4.4"], screenshot: false });
  type Link = { selector: string; name: string; generic?: boolean };
  const links = Object.fromEntries((evidence.items.find((item) => item.id === "2.4.4")!.evidence.links as Link[]).map((link) => [link.selector, link]));
  // 名前は、生成コンテンツを含めたまま (accname 1.2)。決まった文言かどうかは、記号を除いて見る。
  assert.equal(links["#arrow"]!.name, "more →");
  assert.equal(links["#arrow"]!.generic, true);
  // 文字を足す生成コンテンツは、名前を具体的にしうる。
  assert.equal(links["#words"]!.name, "more about cats");
  assert.equal(links["#words"]!.generic, undefined);
  // リンクの検査も、記号だけのものは決まった文言のまま、名前を決めきれないものとはしない (直す前から同じ)。
  const result = await checkLinkPurpose({ url: `${openServer.origin}/lo6-link-arrow.html` });
  const arrow = of(result, "2.4.4", "#arrow");
  assert.equal(arrow.length, 1, JSON.stringify(result.findings.map((f) => [f.sc.id, f.selector, f.details?.uncertain])));
  assert.equal(arrow[0]!.details?.uncertain, undefined);
  assert.ok((of(result, "2.4.4", "#words")[0]?.details?.uncertain as string[] | undefined)?.includes("generated-name"));
});

test("判断材料: すべて返せるときは、skipped を付けない", async () => {
  const result = await collectEvidence({ url: fixture("rv-page-redirect.html"), criteria: ["2.4.2"], screenshot: false });
  assert.equal(result.skipped, undefined);
});

describe("実験的な機能を有効にしたとき: states, extra-reviews, ja-reading, time-limits", () => {
  before(() => setWebSettings({ ...original, experimental: ["states", "extra-reviews", "ja-reading", "time-limits"] }));
  after(() => setWebSettings(original));

test("L-見出しの水準と 2.4.6 のラベル: 正しくない aria-level は数字に直し、欄の aria-label を nameFromAria で返す", async () => {
  const evidence = await evidenceFor("a8-l2-headings.html", "2.4.6");
  const headings = evidence.headings as { level: string; selector: string }[];
  const level = (selector: string): string | undefined => headings.find((h) => h.selector === selector)?.level;
  assert.deepEqual([level("#bad-level"), level("#no-level"), level("#four"), level("#h3-bad"), level("#h2-five")], ["2", "2", "4", "3", "5"]);
  const labels = evidence.labels as { selector: string; label: string; nameFromAria?: string }[];
  const field = labels.find((each) => each.selector === "#f");
  // label は見えるラベルのまま。支援技術に伝わる aria-label の名前は、見出しと同じく nameFromAria に入れる。
  assert.equal(field?.label, "Visible label");
  assert.equal(field?.nameFromAria, "Accessible name");
});

test("L-collect_evidence: 同じ達成基準を 2 回頼んでも、項目は 1 つ", async () => {
  const result = await collectEvidence({ url: fixture("a8-l2-headings.html"), criteria: ["2.4.2", "2.4.2"], screenshot: false });
  assert.equal(result.items.filter((item) => item.id === "2.4.2").length, 1);
});

test("L-1.3.6: リガチャのアイコンを集め、ランドマークは最初の正しい役割で決め、role の区分の中の header はバナーにしない", async () => {
  const evidence = await evidenceFor("a8-l2-purpose.html", "1.3.6");
  const icons = evidence.icons as { selector: string; name: string | null }[];
  const ligature = icons.find((icon) => icon.selector === "#lig");
  assert.ok(ligature, JSON.stringify(icons));
  assert.equal(ligature.name, "home");
  const landmarks = evidence.landmarks as { role: string; selector: string }[];
  assert.ok(landmarks.some((each) => each.role === "main" && each.selector === "#fallback-main"), JSON.stringify(landmarks));
  assert.ok(!landmarks.some((each) => each.selector === "#article-header"), JSON.stringify(landmarks));
});

test("L-1.3.3: namedTargets の名前は accname の順に決める", async () => {
  const evidence = await evidenceFor("a8-l2-purpose.html", "1.3.3");
  const names = (evidence.namedTargets as { name: string }[]).map((each) => each.name);
  assert.ok(names.includes("Send"), JSON.stringify(names));
  assert.ok(names.includes("Real name"), JSON.stringify(names));
  assert.ok(!names.includes("Tooltip"), JSON.stringify(names));
  // SVG のリンクは innerText を持たない。例外で材料を失わず、中の文字を名前にする。
  assert.ok(names.includes("Map"), JSON.stringify(names));
});
});

describe("実験的な機能を有効にしたとき: states", () => {
  before(() => setWebSettings({ ...original, experimental: ["states"] }));
  after(() => setWebSettings(original));

test("証拠: 部品や見出しの中の複数行の入力欄の中身を、名前として引用しない", async () => {
  const before = getWebSettings();
  setWebSettings({ ...before, experimental: ["media", "form-errors"] });
  try {
    const { items } = await collectEvidence({ url: fixture("a9-secrets-in-controls.html"), screenshot: false });
    const evidence = (id: string) => JSON.stringify(items.find((item) => item.id === id)?.evidence ?? null);
    // 名前の、秘密ではない部分は残る。
    assert.ok(evidence("1.4.2").includes("Mute"), evidence("1.4.2"));
    for (const name of ["Payment", "Submit", "Review order"]) assert.ok(evidence("3.3.4").includes(name), `${name}: ${evidence("3.3.4")}`);
    for (const secret of ["saved-mute-code", "saved-heading-code", "saved-review-code", "saved-submit-code"]) assert.ok(!JSON.stringify(items.map((item) => item.evidence)).includes(secret), secret);
  } finally {
    setWebSettings(before);
  }
});
});

describe("実験的な機能を有効にしたとき: ja-reading", () => {
  before(() => setWebSettings({ ...original, experimental: ["ja-reading"] }));
  after(() => setWebSettings(original));

test("3.1.4: 日本語の文章の中の略語を、大文字だけの文と取り違えない。全角の英字も略語として拾う", async () => {
  const result = await collectEvidence({ url: fixture("rv-write-mixed.html"), criteria: ["3.1.4"], screenshot: false });
  const item = result.items.find((each) => each.id === "3.1.4");
  assert.ok(item);
  const candidates = item.evidence.candidates as { text: string; occurrences: number; firstContext: string }[];
  const texts = candidates.map((c) => c.text);
  for (const text of ["WCAG", "ARIA", "HTML", "JIS", "PDF"]) assert.ok(texts.includes(text), text);
  // 全角の ＷＣＡＧ は、半角の WCAG と同じ略語として数える。
  assert.equal(candidates.find((c) => c.text === "WCAG")?.occurrences, 2);
  // 大文字だけで書いた英語の文の語は、略語にしない。同じ段落の、ふつうの文の略語は拾う。
  for (const text of ["PLEASE", "READ", "TERMS", "SUPPORT", "THIS", "NOW"]) assert.ok(!texts.includes(text), text);
});
});
