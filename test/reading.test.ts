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
  // 別の語の一部 (市場調査、大人気) と、ルビで読みを示している箇所は、候補にしない。
  assert.ok(!candidates.some((each) => each.selector === "#compound" || each.selector.includes("ruby") || each.selector === "#with-ruby"));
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
