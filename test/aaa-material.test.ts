import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { checkFormErrors } from "../packages/core/src/web/checks/formErrors.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { checkTimeLimits } from "../packages/core/src/web/checks/timing.js";
import { collectEvidence, judgeable, type EvidenceItem } from "../packages/core/src/web/evidence.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

// 2.2.3 と 3.3.6 の材料は実験的な検査が集めるので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();
before(() => setWebSettings({ ...original, experimental: ["time-limits", "form-errors"] }));
after(() => setWebSettings(original));

/** 文章、略語、領域など、ページの内容から判断待ちにする達成基準 */
const FROM_CONTENT = ["1.3.6", "2.4.10", "3.1.3", "3.1.4", "3.1.5", "3.3.5"];
const WRITING = ["2.4.10", "3.1.3", "3.1.4", "3.1.5"];

const material = async (name: string, criteria: string[]): Promise<(id: string) => EvidenceItem> => {
  const result = await collectEvidence({ url: fixture(name), criteria, screenshot: false });
  return (id) => {
    const found = result.items.find((item) => item.id === id);
    assert.ok(found, `${id} の項目がない`);
    return found;
  };
};
const statuses = async (name: string, ids: string[], level: "AA" | "AAA" = "AAA"): Promise<(string | undefined)[]> => {
  const audit = await auditPage({ url: fixture(name), level, motion: false });
  return ids.map((id) => audit.criteria.find((row) => row.id === id)?.status);
};

type Section = { heading: { level: string; text: string; selector: string } | null; paragraphs: number; paragraphStarts: string[]; startsTruncated: boolean };
type Abbreviation = {
  text: string;
  occurrences: number;
  firstContext: string;
  abbrTitle: string | null;
  nearParentheses: { text: string; occurrence: number } | null;
  linkedTo: string | null;
  definition: string | null;
};

test("文章: 見出しのない長い文章と、説明のない略語を、判断待ちにする。指摘にはしない", async () => {
  const result = await checkPresentation({ url: fixture("writing-unsectioned.html"), motion: false });
  for (const id of WRITING) assert.ok(result.needsJudgment?.includes(id), id);
  assert.ok(!result.findings.some((f) => WRITING.includes(f.sc.id)));
  assert.ok(!result.checked.some((id) => WRITING.includes(id)));
  // レベル AAA の達成基準なので、目標が AAA のときだけ一覧に出る。
  assert.deepEqual(await statuses("writing-unsectioned.html", WRITING), ["needs_judgment", "needs_judgment", "needs_judgment", "needs_judgment"]);
  assert.deepEqual(await statuses("writing-unsectioned.html", WRITING, "AA"), [undefined, undefined, undefined, undefined]);
});

test("2.4.10: 文章を見出しごとに区切り、段落の書き出しを返す", async () => {
  const bad = (await material("writing-unsectioned.html", ["2.4.10"]))("2.4.10");
  const sections = bad.evidence.sections as Section[];
  // 見出しは h1 だけで、6 つの段落がその下に続く。
  assert.deepEqual(sections.map((s) => [s.heading?.text ?? null, s.paragraphs]), [["Allotment handbook", 6]]);
  assert.equal(sections[0]!.paragraphStarts.length, 6);
  assert.ok(sections[0]!.paragraphStarts[2]!.startsWith("Water comes from the standpipes"));
  assert.equal(bad.evidence.paragraphs, 6);
  assert.match(bad.failWhen, /マークアップされていないことは 1\.3\.1 で扱う/);
  assert.match(bad.unsureWhen ?? "", /段落の書き出しだけでは、話題が変わっているかを決められない/);

  const good = (await material("writing-sectioned.html", ["2.4.10"]))("2.4.10");
  const marked = good.evidence.sections as Section[];
  assert.deepEqual(marked.map((s) => [s.heading?.text ?? null, s.paragraphs]), [
    ["Allotment handbook", 1],
    ["Rent", 2],
    ["Water", 2],
    ["Crop rotation", 1],
    ["Words used in this handbook", 1],
  ]);
  // 節に見出しがあっても、内容に合っているかは判断が要る。自動では、不適合にも要確認にもしない。
  assert.deepEqual(await statuses("writing-sectioned.html", ["2.4.10"]), ["needs_judgment"]);
});

test("3.1.4: 略語の候補ごとに、元の語句を知る手段を返す", async () => {
  const bad = (await material("writing-unsectioned.html", ["3.1.4"]))("3.1.4");
  const none = bad.evidence.candidates as Abbreviation[];
  assert.deepEqual(none.map((c) => c.text), ["AGM", "e.g.", "RHS", "TUB"]);
  assert.ok(none.every((c) => c.abbrTitle === null && c.nearParentheses === null && c.linkedTo === null && c.definition === null));
  assert.match(none[0]!.firstContext, /The AGM sets the rent each autumn/);
  assert.deepEqual(bad.evidence.glossaryLinks, []);

  const good = (await material("writing-sectioned.html", ["3.1.4"]))("3.1.4");
  const found = good.evidence.candidates as Abbreviation[];
  const by = (text: string): Abbreviation => found.find((c) => c.text === text)!;
  assert.deepEqual(found.map((c) => c.text), ["AGM", "RHS", "TUB"]);
  // 最初に出てくる箇所で、元の語句のすぐ後ろに括弧で書かれている。
  assert.equal(by("AGM").nearParentheses?.occurrence, 1);
  assert.match(by("AGM").nearParentheses?.text ?? "", /annual general meeting$/);
  assert.equal(by("RHS").abbrTitle, "Royal Horticultural Society");
  assert.equal(by("TUB").linkedTo, "#def-tub");
  assert.match(by("TUB").definition ?? "", /^Temporary use ban/);
  assert.equal(by("TUB").occurrences, 2);
  assert.deepEqual((good.evidence.glossaryLinks as { name: string }[]).map((l) => l.name), ["glossary"]);
  // abbr の title だけでは pass と決めさせず、用語集の先は読んでいないことも伝える。
  assert.match(good.unsureWhen ?? "", /abbr 要素の title 属性 \(abbrTitle\) だけ/);
  assert.match(good.unsureWhen ?? "", /その先は読んでいない/);
  assert.match(good.failWhen, /IBM や NASA のように名前として通っているものは、略語に数えない/);
  assert.deepEqual(await statuses("writing-sectioned.html", ["3.1.4"]), ["needs_judgment"]);
});

test("3.1.3 と 3.1.5: 文章と、定義や補足の手段を返す", async () => {
  const bad = await material("writing-unsectioned.html", ["3.1.3", "3.1.5"]);
  assert.match(String(bad("3.1.3").evidence.text), /bite off more than they can chew/);
  assert.equal(bad("3.1.3").evidence.textTruncated, false);
  assert.deepEqual(bad("3.1.3").evidence.definitions, { inlineDefinitions: [], definitionLists: [], inPageLinks: [], glossaryLinks: [] });
  const stats = bad("3.1.5").evidence.statistics as { sentences: number; wordsPerSentence: number | null; charactersPerSentence: number | null };
  assert.equal(stats.sentences, 11);
  assert.ok(stats.wordsPerSentence !== null && stats.wordsPerSentence > 15 && stats.wordsPerSentence < 25);
  assert.equal(stats.charactersPerSentence, null);
  // いちばん長い文を先に返す。
  assert.ok((bad("3.1.5").evidence.longestSentences as string[])[0]!.startsWith("Rent that is still unpaid"));
  assert.deepEqual(bad("3.1.5").evidence.supplements, { summaryLinks: [], illustrations: [], illustrationsTotal: 0, mediaElements: 0 });
  assert.match(bad("3.1.5").unsureWhen ?? "", /読解の水準そのものではない/);
  assert.match(bad("3.1.3").unsureWhen ?? "", /読み手を決められず/);

  const good = await material("writing-sectioned.html", ["3.1.3", "3.1.5"]);
  const definitions = good("3.1.3").evidence.definitions as {
    inlineDefinitions: { term: string; context: string }[];
    definitionLists: { term: string; definition: string }[];
    inPageLinks: { text: string; href: string; target: string }[];
    glossaryLinks: { name: string; href: string }[];
  };
  assert.deepEqual(definitions.inlineDefinitions.map((d) => d.term), ["brassicas"]);
  assert.match(definitions.inlineDefinitions[0]!.context, /the cabbage family/);
  assert.deepEqual(definitions.definitionLists.map((d) => d.term), ["TUB", "Standpipe"]);
  assert.deepEqual(definitions.inPageLinks.map((l) => [l.text, l.href]), [["TUB", "#def-tub"]]);
  assert.deepEqual(definitions.glossaryLinks.map((l) => l.name), ["glossary"]);
  const supplements = good("3.1.5").evidence.supplements as { summaryLinks: { name: string }[]; illustrations: { selector: string; name: string | null }[]; illustrationsTotal: number };
  assert.deepEqual(supplements.summaryLinks.map((l) => l.name), ["Read the short summary of this handbook"]);
  assert.deepEqual(supplements.illustrations.map((i) => i.selector), ["#rotation"]);
  assert.equal(supplements.illustrationsTotal, 1);
  assert.deepEqual(await statuses("writing-sectioned.html", ["3.1.3", "3.1.5"]), ["needs_judgment", "needs_judgment"]);
});

test("対象になるものがないページでは、判断待ちにせず、材料も返さない", async () => {
  const result = await checkPresentation({ url: fixture("writing-none.html"), motion: false });
  for (const id of FROM_CONTENT) assert.ok(!result.needsJudgment?.includes(id), id);
  const evidence = await collectEvidence({ url: fixture("writing-none.html"), screenshot: false });
  assert.deepEqual(evidence.items.filter((item) => [...FROM_CONTENT, "2.2.3", "3.3.6"].includes(item.id)), []);
  // 該当しないとも言わない。探し方に限りがあるので、これまでどおり未検査 (not_checked) のままにする。3.3.5 は、フォームの部品がないので該当なしのまま。
  assert.deepEqual(await statuses("writing-none.html", FROM_CONTENT), ["not_checked", "not_checked", "not_checked", "not_checked", "not_checked", "inapplicable"]);
  // 求められたときは、対象がなくても項目を返す。
  const asked = await material("writing-none.html", ["3.1.4"]);
  assert.deepEqual(asked("3.1.4").evidence.candidates, []);
});

test("2.4.10: 見出しが上限を超えても、その先の段落を最後の見出しの下に集めない", async () => {
  const item = (await material("writing-many-sections.html", ["2.4.10"]))("2.4.10");
  const sections = item.evidence.sections as Section[];
  // 見出しは 46 ある (h1 と、45 の h2)。40 までを返し、打ち切ったことを伝える。
  assert.equal(sections.length, 40);
  assert.equal(item.evidence.sectionsTruncated, true);
  assert.equal(item.evidence.paragraphs, 45);
  // 材料の 1 件ごとに付く ID は、ここでは比べない。
  const { evidenceId: _id, ...first } = sections[0] as Section & { evidenceId: string };
  assert.deepEqual(first, { heading: { level: "1", text: "Site rules", selector: "body > h1" }, paragraphs: 0, characters: 0, paragraphStarts: [], startsTruncated: false });
  // どの見出しの下にも、段落は 1 つだけ。
  assert.ok(sections.slice(1).every((s) => s.paragraphs === 1 && s.paragraphStarts.length === 1));
  assert.match(sections[39]!.paragraphStarts[0]!, /^Rule 39 /);
  assert.match(item.unsureWhen ?? "", /sectionsTruncated/);
});

test("3.1.4: 候補が多いときは、文章の中の候補を先に残し、打ち切ったことを伝える", async () => {
  const item = (await material("writing-many-abbreviations.html", ["3.1.4"]))("3.1.4");
  const found = item.evidence.candidates as Abbreviation[];
  assert.equal(item.evidence.candidatesTotal, 34);
  assert.equal(found.length, 30);
  // メニューの 32 語が先に出てくるが、文章の中の 2 つを残す。
  assert.deepEqual(found.slice(0, 2).map((c) => [c.text, c.nearParentheses?.text]), [["AGM", "The annual general meeting"], ["RHS", "Advice on pests comes from the Royal Horticultural Society"]]);
  assert.equal(found[2]!.text, "QAA");
  assert.match(item.unsureWhen ?? "", /candidatesTotal が candidates の件数より多く/);
  // pass と判断されても、打ち切った分は確かめていないことを残す。
  const judged = await auditPage({ url: fixture("writing-many-abbreviations.html"), level: "AAA", motion: false, judgments: [{ id: "3.1.4", verdict: "pass", reason: "どの略語にも元の語句が添えてある" }] });
  const row = judged.criteria.find((each) => each.id === "3.1.4");
  assert.equal(row?.status, "judged_pass");
  assert.match(row?.note ?? "", /30 件を超えると、途中で打ち切ります/);
});

test("3.1.4: 大きなブロックに候補が多くても、前後の文章は近くからだけ取る", async () => {
  const lines = Array.from({ length: 6000 }, (_, i) => `Part AB${i}X fits bracket CD${i}Y`).join("<br>");
  // 大きなページは、ビルドの出力先に書いて、テストのあとで消す。
  const file = new URL("./aaa-material-parts.html", import.meta.url);
  writeFileSync(file, `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Parts</title></head><body><div>${lines}</div></body></html>`);
  const started = Date.now();
  let result;
  try {
    result = await collectEvidence({ url: file.href, criteria: ["3.1.4"], screenshot: false });
  } finally {
    rmSync(file, { force: true });
  }
  const item = result.items.find((each) => each.id === "3.1.4")!;
  assert.equal(item.evidence.candidatesTotal, 12000);
  const found = item.evidence.candidates as Abbreviation[];
  assert.equal(found.length, 30);
  assert.equal(found[0]!.firstContext, "Part AB0X fits bracket CD0YPart AB1X fits bracket CD1YPart AB2X fits bracket CD2");
  // ブロック全体を候補ごとに読むと、この大きさで 10 秒ほどかかる。
  assert.ok(Date.now() - started < 5000);
});

type HelpField = { selector: string; describedBy: string | null; title: string | null; constraints: Record<string, unknown>; nearbyVisibleText: { text: string }[] };

test("3.3.5: 値を入力する欄があれば判断待ちにし、欄ごとのヘルプの手がかりを返す", async () => {
  const result = await checkPresentation({ url: fixture("help-missing.html"), motion: false });
  assert.ok(result.needsJudgment?.includes("3.3.5"));
  assert.ok(!result.inapplicable?.includes("3.3.5"));
  assert.ok(!result.findings.some((f) => f.sc.id === "3.3.5"));

  const bad = (await material("help-missing.html", ["3.3.5"]))("3.3.5");
  const bare = bad.evidence.fields as HelpField[];
  assert.deepEqual(bare.map((f) => [f.selector, f.describedBy, f.title]), [["#ref", null, null], ["#when", null, null]]);
  assert.deepEqual(bare[0]!.constraints, { required: true, pattern: "[A-Z]{2}-[0-9]{4}" });
  assert.deepEqual(bad.evidence.formInstructions, []);
  assert.deepEqual(bad.evidence.helpLinks, []);

  const good = (await material("help-provided.html", ["3.3.5"]))("3.3.5");
  const helped = good.evidence.fields as HelpField[];
  assert.match(helped[0]!.describedBy ?? "", /for example AB-1234/);
  assert.equal(helped[0]!.title, "Two letters, a hyphen and four digits");
  assert.match(helped[1]!.describedBy ?? "", /DD\/MM\/YYYY/);
  assert.deepEqual((good.evidence.formInstructions as { form: string; textBeforeFirstField: string }[]).map((f) => [f.form, f.textBeforeFirstField]), [
    ["#booking", "Both fields are required. Your reference is printed on your tenancy letter."],
  ]);
  assert.deepEqual((good.evidence.helpLinks as { selector: string; name: string }[]).map((l) => [l.selector, l.name]), [["#help", "Help with this form"]]);
  // 分かりやすいラベルはヘルプになる。プレースホルダーだけ、リンクの先を読んでいないときは unsure。
  assert.match(good.question, /分かりやすいラベルは、それ自体がヘルプになります/);
  assert.match(good.unsureWhen ?? "", /その先は読んでいない/);
  // ヘルプがあっても、内容が足りているかは判断が要る。
  assert.deepEqual(await statuses("help-provided.html", ["3.3.5"]), ["needs_judgment"]);
  assert.deepEqual(await statuses("help-missing.html", ["3.3.5"]), ["needs_judgment"]);
  // 送信ボタンだけのフォームでは、判断待ちにしない。
  const submitOnly = await checkPresentation({ url: fixture("form-submit-only.html"), motion: false });
  assert.ok(!submitOnly.needsJudgment?.includes("3.3.5"));
});

type Purpose = {
  landmarks: { role: string; name: string | null; selector: string }[];
  outsideLandmarks: { selector: string; text: string }[];
  charactersOutsideLandmarks: number;
  icons: { selector: string; name: string | null; hiddenFromAssistiveTech: boolean; inControl: string | null; controlText: string | null; nearbyText: string | null }[];
  fields: { selector: string; autocomplete: string | null }[];
  controlsWithoutName: { selector: string }[];
};

test("1.3.6: 領域、アイコン、入力欄の目的の手がかりを返す", async () => {
  const result = await checkPresentation({ url: fixture("purpose-unmarked.html"), motion: false });
  assert.ok(result.needsJudgment?.includes("1.3.6"));
  assert.ok(!result.findings.some((f) => f.sc.id === "1.3.6"));

  const bad = (await material("purpose-unmarked.html", ["1.3.6"]))("1.3.6");
  const unmarked = bad.evidence as unknown as Purpose;
  assert.deepEqual(unmarked.landmarks, []);
  assert.ok(unmarked.charactersOutsideLandmarks > 0);
  assert.ok(unmarked.outsideLandmarks.some((block) => block.text.startsWith("Home")));
  assert.deepEqual(unmarked.icons.map((i) => [i.selector, i.name, i.inControl, i.controlText]), [["#print-icon", null, "#print", null]]);
  assert.deepEqual(unmarked.fields.map((f) => [f.selector, f.autocomplete]), [["#mail", null]]);
  assert.deepEqual(unmarked.controlsWithoutName.map((c) => c.selector), ["#print"]);

  const good = (await material("purpose-marked.html", ["1.3.6"]))("1.3.6");
  const marked = good.evidence as unknown as Purpose;
  assert.deepEqual(marked.landmarks.map((l) => [l.role, l.name, l.selector]), [["navigation", "Main", "#menu"], ["main", null, "#content"], ["contentinfo", null, "#foot"]]);
  assert.equal(marked.charactersOutsideLandmarks, 0);
  assert.deepEqual(marked.icons.map((i) => [i.selector, i.name, i.hiddenFromAssistiveTech, i.controlText]), [
    ["#print-icon", "Print this page", false, null],
    ["#save-icon", null, true, "Save"],
  ]);
  assert.deepEqual(marked.fields.map((f) => [f.selector, f.autocomplete]), [["#mail", "email"]]);
  assert.deepEqual(marked.controlsWithoutName, []);
  assert.match(good.failWhen, /装飾のアイコン/);
  // 部品の中のアイコンには、そばの文字を付けない。
  assert.ok(marked.icons.every((icon) => icon.nearbyText === null));
  assert.ok(good.unsureWhen);
  assert.deepEqual(await statuses("purpose-marked.html", ["1.3.6"]), ["needs_judgment"]);

  // 判断を渡すと、その結果になる。pass には、確かめていない範囲を添える。
  const judged = await auditPage({ url: fixture("purpose-marked.html"), level: "AAA", motion: false, judgments: [{ id: "1.3.6", verdict: "pass", reason: "領域はランドマークで、アイコンには名前がある" }] });
  const row = judged.criteria.find((each) => each.id === "1.3.6");
  assert.equal(row?.status, "judged_pass");
  assert.match(row?.note ?? "", /ランドマーク、アイコンの名前、autocomplete の範囲/);
});

test("1.3.6: 箱の大きさが 0 のランドマークも数え、部品の外のアイコンにはそばの文字を添える", async () => {
  const item = (await material("purpose-fixed-header.html", ["1.3.6"]))("1.3.6");
  const purpose = item.evidence as unknown as Purpose & { landmarksTotal: number };
  // header の中身は position: fixed で、main は display: contents。どちらも要素自身の箱は空だが、ランドマークである。
  assert.deepEqual(purpose.landmarks.map((l) => [l.role, l.selector]), [["banner", "#top"], ["navigation", "#menu"], ["main", "#content"], ["contentinfo", "#foot"]]);
  assert.equal(purpose.landmarksTotal, 4);
  assert.equal(purpose.charactersOutsideLandmarks, 0);
  assert.deepEqual(purpose.outsideLandmarks, []);
  assert.deepEqual(purpose.icons.map((i) => [i.selector, i.name, i.hiddenFromAssistiveTech, i.inControl, i.controlText, i.nearbyText]), [["#phone-icon", null, true, null, null, "Telephone 01632 960123"]]);
  assert.match(item.failWhen, /リンクやボタンの外で意味を伝えるアイコン \(inControl が null\) に名前がなく、そばに文字もない/);
  assert.match(item.unsureWhen ?? "", /そばの文字 \(nearbyText\) が同じ意味を伝えているかを決められない/);
  // 中身のない、隠したランドマークは数えない。
  const none = (await material("purpose-hidden-landmark.html", ["1.3.6"]))("1.3.6");
  assert.deepEqual(none.evidence.landmarks, []);
});

test("2.2.3: 時計を進めて何かが起きたときだけ、2.2.1 と同じ記録を材料にして判断待ちにする", async () => {
  assert.ok(judgeable().includes("2.2.3"));
  const result = await checkTimeLimits({ url: fixture("time-limit.html") });
  assert.deepEqual(result.needsJudgment, ["2.2.1", "2.2.3"]);
  // 指摘は 2.2.1 のものだけ。2.2.3 を調べたとは言わない。
  assert.ok(!result.findings.some((f) => f.sc.id === "2.2.3"));
  const item = (await material("time-limit.html", ["2.2.3"]))("2.2.3");
  assert.equal((item.evidence.events as unknown[]).length, 2);
  assert.match(item.failWhen, /20 時間を超える制限/);
  assert.match(item.unsureWhen ?? "", /延長または調整できるが、解除はできない/);
  assert.deepEqual(await statuses("time-limit.html", ["2.2.3"]), ["needs_judgment"]);

  // 何も起きないページでは、判断待ちにしない。時間制限がないとも言わない。
  const quiet = await checkTimeLimits({ url: fixture("good.html") });
  assert.equal(quiet.needsJudgment, undefined);
  assert.deepEqual(await statuses("good.html", ["2.2.3"]), ["not_checked"]);
});

test("3.3.6: フォームがあれば、3.3.4 の材料に送信してみた結果を添えて判断待ちにする", async () => {
  const result = await checkFormErrors({ url: fixture("form-good.html") });
  assert.ok(result.needsJudgment?.includes("3.3.6"));
  assert.ok(!result.findings.some((f) => f.sc.id === "3.3.6"));
  const item = (await material("form-good.html", ["3.3.6"]))("3.3.6");
  const forms = item.evidence.forms as { selector: string; submitLabel: string; attempts: { attempt: string; outcome: string; appeared: string[] }[] }[];
  assert.deepEqual(forms.map((form) => [form.selector, form.submitLabel]), [["#signup", "登録する"], ["#search", "検索する"]]);
  assert.equal(forms[0]!.attempts.length, 2);
  assert.ok(forms[0]!.attempts[1]!.appeared.some((text) => text.startsWith("メールアドレスの形式が正しくありません")));
  assert.match(item.question, /情報を送信するすべてのフォームが対象/);
  assert.match(item.unsureWhen ?? "", /送信のあとの画面は見ていない/);
  assert.deepEqual(await statuses("form-good.html", ["3.3.6"]), ["needs_judgment"]);

  // フォームのないページでは、求められていない限り項目を返さない。
  const plain = await collectEvidence({ url: fixture("site/index.html"), screenshot: false });
  assert.ok(!plain.items.some((each) => each.id === "3.3.6"));
});

test("実験的な検査を有効にしていなければ、2.2.3 と 3.3.6 の材料は返さず、未検査 (not_checked) のままにする", async () => {
  setWebSettings({ ...original, experimental: [] });
  try {
    assert.ok(!judgeable().includes("2.2.3") && !judgeable().includes("3.3.6"));
    const evidence = await collectEvidence({ url: fixture("time-limit.html"), criteria: ["2.2.3", "3.3.6", "2.4.2"], screenshot: false });
    assert.deepEqual(evidence.items.map((item) => item.id), ["2.4.2"]);
    const audit = await auditPage({ url: fixture("time-limit.html"), level: "AAA", motion: false });
    const row = audit.criteria.find((each) => each.id === "2.2.3");
    assert.equal(row?.status, "not_checked");
    // スクリプトのあるページでは、調べていない範囲を補足に残す。
    assert.match(row?.note ?? "", /--experimental time-limits/);
  } finally {
    setWebSettings({ ...original, experimental: ["time-limits", "form-errors"] });
  }
});

test("材料を集められない達成基準は未検査 (not_checked) のままにし、その理由を補足に書く", async () => {
  const audit = await auditPage({ url: fixture("media-good.html"), level: "AAA", motion: false });
  const row = (id: string) => audit.criteria.find((each) => each.id === id);
  for (const id of ["1.2.6", "1.2.7", "1.4.7", "2.2.5", "2.2.6", "2.5.6"]) {
    assert.equal(row(id)?.status, "not_checked", id);
    assert.ok(row(id)?.note, id);
  }
  assert.match(row("1.2.6")?.note ?? "", /手話/);
  assert.match(row("1.4.7")?.note ?? "", /聞/);
  assert.match(row("2.2.5")?.note ?? "", /サーバー側/);
  assert.match(row("2.5.6")?.note ?? "", /入力装置/);
});
