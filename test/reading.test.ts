import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { checkJaReading } from "../packages/core/src/web/checks/reading.js";
import { collectEvidence } from "../packages/core/src/web/evidence.js";
import { JA_READINGS } from "../packages/core/src/web/jaReadings.js";
import { judgeReading, type ReadingCandidate, type ReadingNote, type ReadingReport } from "../packages/core/src/web/reading.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

// この検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();
before(() => setWebSettings({ ...original, experimental: ["ja-reading"] }));
after(() => setWebSettings(original));

const report = (notes: ReadingNote[], rest: Partial<ReadingReport> = {}): ReadingReport => ({ japanese: true, notes, counts: {}, symbolsInBody: 0, candidates: [], truncated: [], ...rest });

test("読み上げ: 達成基準にあたるものだけを要確認にし、不適合は出さない", () => {
  const found = judgeReading(
    report([
      { kind: "spaced-characters", selector: "#a", text: "お 知 ら せ", where: "heading" },
      { kind: "broken-by-line-breaks", selector: "#b", text: "営 / 業 / 時 / 間", where: "heading" },
      { kind: "half-width-katakana", selector: "#c", text: "ｱｸｾｼﾋﾞﾘﾃｨ", where: "body" },
      { kind: "symbol-as-word", selector: "#d", text: "料金 → お支払い", where: "heading" },
    ]),
  );
  // 半角カタカナや記号は、WCAG の達成基準に収まらないので、指摘にしない。
  assert.deepEqual(found.findings.map((f) => [f.sc.id, f.severity, f.selector]), [
    ["1.3.2", "review", "#a"],
    ["1.3.2", "review", "#b"],
  ]);
  assert.deepEqual(found.notes, []);
  assert.deepEqual(found.needsJudgment, []);
  // 読みが複数ある語の候補は、3.1.6 の判断待ちにする。指摘にはしない。
  const candidate: ReadingCandidate = { word: "市場", readings: ["しじょう", "いちば"], context: "昨日は市場に行った。", selector: "#e" };
  const withCandidate = judgeReading(report([], { candidates: [candidate] }));
  assert.deepEqual([withCandidate.findings, withCandidate.needsJudgment], [[], ["3.1.6"]]);
  // 件数が多くて打ち切ったときは、そのことを伝える。
  assert.match(judgeReading(report([], { truncated: ["notes"] })).notes.join("\n"), /途中で打ち切っています \(notes\)/);
});

test("読み上げ: 1 文字ずつ空白や改行で区切った語を見つける", async () => {
  const result = await checkJaReading({ url: fixture("ja-reading.html") });
  assert.deepEqual(result.findings.map((f) => [f.sc.id, f.severity, f.selector, f.details?.text]), [
    ["1.3.2", "review", "#spaced", "お 知 ら せ"],
    ["1.3.2", "review", "#spaced-wide", "日 時 と 場 所"],
    // 文字を 1 つずつ別の要素に入れていても、読み上げでは同じように区切られる。
    ["1.3.2", "review", "#spans", "受 付 中"],
    ["1.3.2", "review", "#stacked", "営 / 業 / 時 / 間"],
    ["1.3.2", "review", "#katakana-break", "アクセシ / ビリティを確かめ"],
  ]);
  const flagged = result.findings.map((f) => f.selector);
  // CSS で字間を空けた語、語の列挙、2 文字の並び、句の切れ目での改行は、指摘しない。
  for (const selector of ["#css-spacing", "#list", "#two", "#phrase-break"]) assert.ok(!flagged.includes(selector), selector);
  // 英語の部分と、縦書きの文章は、対象にしない。
  assert.ok(!flagged.some((selector) => selector.includes("english") || selector === "#vertical"));
  // 見つからなくても、1.3.2 を調べたとは言わない。
  assert.deepEqual(result.checked, []);
});

test("読み上げ: 達成基準に収まらないものは、指摘と分けて一覧で返す", async () => {
  const result = await checkJaReading({ url: fixture("ja-reading.html") });
  const notes = result.data?.readingNotes as ReadingNote[];
  assert.deepEqual(notes.map((note) => [note.kind, note.selector, note.where]), [
    ["half-width-katakana", "#half", "body"],
    ["machine-dependent", "#machine", "body"],
    ["symbol-as-word", "#symbol-heading", "heading"],
    ["symbol-as-word", "#symbol-link", "link"],
    ["text-art", "#art", "body"],
    ["abbreviated-date", "#date", "body"],
  ]);
  assert.equal(notes[0]?.text, "ｱｸｾｼﾋﾞﾘﾃｨ");
  // 本文の中の記号は一覧にせず、数だけを返す。
  assert.ok(!notes.some((note) => note.selector === "#symbol-body"));
  assert.ok((result.data?.symbolsInBody as number) >= 2);
  assert.equal((result.data?.counts as Record<string, number>)["symbol-as-word"], 2);
  assert.ok((result.data?.sources as string[]).some((source) => source.includes("JIS X 8341-3")));
  // 英語の見出しの記号は拾わない。
  assert.ok(!notes.some((note) => note.selector === "#english-heading"));
});

test("読み上げ: 読みが複数ある語の候補を、前後の文と一緒に返す", async () => {
  const result = await checkJaReading({ url: fixture("ja-reading.html") });
  const candidates = result.data?.ambiguousReadings as ReadingCandidate[];
  assert.deepEqual(candidates.map((each) => [each.word, each.selector]).sort(), [
    ["人気", "#ambiguous"],
    ["市場", "#ambiguous"],
    ["行った", "#ambiguous"],
  ]);
  assert.deepEqual(candidates.find((each) => each.word === "市場")?.readings, ["しじょう", "いちば"]);
  assert.match(candidates[0]!.context, /昨日は市場に行った/);
  // 漢字が隣り合わない語には、印を付けない。
  assert.ok(candidates.every((each) => each.besideKanji === undefined));
  // より長い語の一部 (大人気) と、ルビで読みを示している箇所は、候補にしない。
  assert.ok(!candidates.some((each) => each.selector === "#longer-word" || each.selector.includes("ruby") || each.selector === "#with-ruby"));
  // 語の一覧は、差し替えられるデータとして持つ。1 文字の語は入れない。
  assert.ok(JA_READINGS.every((entry) => entry.word.length >= 2 && entry.readings.length >= 2));

  const evidence = await collectEvidence({ url: fixture("ja-reading.html"), criteria: ["3.1.6"], screenshot: false });
  assert.ok(evidence.items[0]?.question && evidence.items[0].unsureWhen);
  assert.equal((evidence.items[0]!.evidence.candidates as ReadingCandidate[]).length, 3);
});

test("読み上げ: 日本語でないページと、有効にしていないときは、何も報告しない", async () => {
  const english = await checkJaReading({ url: fixture("media-good.html") });
  assert.deepEqual([english.findings, english.data?.readingNotes, english.data?.ambiguousReadings], [[], [], []]);

  const audit = await auditPage({ url: fixture("ja-reading.html"), motion: false });
  assert.ok(audit.results.some((result) => result.check === "ja_reading"));
  assert.equal(audit.criteria.find((row) => row.id === "1.3.2")?.status, "review");

  setWebSettings({ ...original, experimental: [] });
  try {
    const off = await auditPage({ url: fixture("ja-reading.html"), motion: false });
    assert.ok(!off.results.some((result) => result.check === "ja_reading"));
    assert.equal(off.criteria.find((row) => row.id === "1.3.2")?.status, "needs_judgment");
    const evidence = await collectEvidence({ url: fixture("ja-reading.html"), criteria: ["3.1.6"], screenshot: false });
    assert.deepEqual(evidence.items, []);
  } finally {
    setWebSettings({ ...original, experimental: ["ja-reading"] });
  }
});

test("読み上げ: 漢字や数字に続く語も、語の切れ目にあれば候補にする", async () => {
  const result = await checkJaReading({ url: fixture("ja-reading-words.html") });
  const candidates = result.data?.ambiguousReadings as ReadingCandidate[];
  assert.deepEqual(candidates.map((each) => [each.word, each.selector, each.besideKanji ?? false]).sort(), [
    ["1日", "#date", true],
    ["一日", "#kanji-date", true],
    ["人気", "#after-kanji", true],
    ["今日", "#after-kanji", true],
    // 複合語の一部かどうかは決められないので、候補に残して印を付ける。
    ["市場", "#compound", true],
    // 送り仮名で終わる語は、あとに「ら」や「り」が続いても候補にする。
    ["行った", "#conditional", false],
    ["通った", "#repeated", false],
    ["開いた", "#repeated", false],
    ["１日", "#monthly", true],
  ]);
});

test("読み上げ: 候補があるときだけ、3.1.6 を判断待ちにする。不適合や要確認にはしない", async () => {
  const found = await auditPage({ url: fixture("ja-reading-words.html"), level: "AAA", motion: false });
  const row = found.criteria.find((each) => each.id === "3.1.6");
  assert.deepEqual([row?.status, row?.fail, row?.review], ["needs_judgment", 0, 0]);
  const reading = found.results.find((result) => result.check === "ja_reading");
  assert.deepEqual(reading?.needsJudgment, ["3.1.6"]);
  assert.ok(!reading?.findings.some((finding) => finding.sc.id === "3.1.6"));
  assert.match((reading?.notes ?? []).join("\n"), /3\.1\.6.*collect_evidence/);

  // より長い語の一部、別の数の一部、ルビのある語しかないページでは、候補を出さず、3.1.6 は未検査 (not_checked) のままにする。
  const clear = await auditPage({ url: fixture("ja-reading-clear.html"), level: "AAA", motion: false });
  const none = clear.results.find((result) => result.check === "ja_reading");
  assert.deepEqual(none?.data?.ambiguousReadings, []);
  assert.equal(none?.needsJudgment, undefined);
  assert.equal(clear.criteria.find((each) => each.id === "3.1.6")?.status, "not_checked");

  // 判断を渡すと、その判断が状態になる。
  const judged = await auditPage({ url: fixture("ja-reading-words.html"), level: "AAA", motion: false, judgments: [{ id: "3.1.6", verdict: "pass", reason: "どの語も、前後の文から読みが決まる。" }] });
  const passed = judged.criteria.find((each) => each.id === "3.1.6");
  assert.equal(passed?.status, "judged_pass");
  // 見たのは短い一覧の語だけなので、そのことを結果に残す。
  assert.match(passed?.note ?? "", /一覧にない語/);

  // 3.1.6 はレベル AAA。目標が AA のときは、結果の行に入れない。注記も、判断待ちだとは言わない。
  const atAA = await auditPage({ url: fixture("ja-reading-words.html"), level: "AA", motion: false });
  assert.ok(!atAA.criteria.some((each) => each.id === "3.1.6"));
  const note = (atAA.results.find((result) => result.check === "ja_reading")?.notes ?? []).join("\n");
  assert.match(note, /目標に 3\.1\.6 が入るとき/);
});

test("読み上げ: 複合語が多く並ぶページでも、漢字が隣り合わない候補を一覧に残す", async () => {
  const result = await checkJaReading({ url: fixture("ja-reading-many.html") });
  const candidates = result.data?.ambiguousReadings as ReadingCandidate[];
  assert.equal(candidates.length, 20);
  // 「人気商品」が上限より多く並んでいても、あとに出てくる「市場」と「行った」は一覧の先頭に入る。
  assert.deepEqual(candidates.slice(0, 2).map((each) => [each.word, each.selector, each.besideKanji ?? false]).sort(), [
    ["市場", "#plain", false],
    ["行った", "#plain", false],
  ]);
  assert.ok(candidates.slice(2).every((each) => each.word === "人気" && each.besideKanji === true));
  assert.match((result.notes ?? []).join("\n"), /途中で打ち切っています \(candidates\)/);
});
