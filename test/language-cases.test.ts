import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { detectLang } from "../packages/core/src/i18n.js";
import { checkJaReading } from "../packages/core/src/web/checks/reading.js";
import { judgeLanguage, probeLanguage } from "../packages/core/src/web/language.js";
import { withPage } from "../packages/core/src/web/page.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { fixture, fixtures, viewport } from "./helpers/support.js";

// 閃光とメディアの検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();

test("KIKORI_LANG は前後の空白を除いて読む", () => {
  assert.equal(detectLang({ KIKORI_LANG: " ja " }), "ja");
  assert.equal(detectLang({ KIKORI_LANG: "en\n", LANG: "ja_JP.UTF-8" }), "en");
  assert.equal(detectLang({ KIKORI_LANG: " JA" }), "ja");
});

test("LANGUAGE は、ロケールが決まっていて C でも POSIX でもないとき、ロケールより先に見る (gettext と同じ順)", () => {
  assert.equal(detectLang({ LANG: "en_US.UTF-8", LANGUAGE: "ja" }), "ja");
  assert.equal(detectLang({ LANG: "en_US.UTF-8", LANGUAGE: "ja_JP:en" }), "ja");
  assert.equal(detectLang({ LANG: "ja_JP.UTF-8", LANGUAGE: "en:ja" }), "en");
  // 空の LANGUAGE と、空の項目は飛ばす。
  assert.equal(detectLang({ LANG: "ja_JP.UTF-8", LANGUAGE: "" }), "ja");
  assert.equal(detectLang({ LANG: "en_US.UTF-8", LANGUAGE: ":ja" }), "ja");
  // 文面のない言語は飛ばし、並びの次の言語を使う。どれもなければロケールに従う。
  assert.equal(detectLang({ LANG: "en_US.UTF-8", LANGUAGE: "fr:ja" }), "ja");
  assert.equal(detectLang({ LANG: "ja_JP.UTF-8", LANGUAGE: "fr:de" }), "ja");
  assert.equal(detectLang({ LANG: "ja_JP.UTF-8", LANGUAGE: "javanese" }), "ja");
  // ロケールが C か POSIX、または決まっていないときは、gettext と同じく LANGUAGE を見ない。
  assert.equal(detectLang({ LANG: "C", LANGUAGE: "ja" }), "en");
  assert.equal(detectLang({ LC_ALL: "C.UTF-8", LANG: "ja_JP.UTF-8", LANGUAGE: "ja" }), "en");
  assert.equal(detectLang({ LANG: "POSIX", LANGUAGE: "ja" }), "en");
  assert.equal(detectLang({ LANGUAGE: "ja" }), "en");
  // これまでどおりの読み方。
  assert.equal(detectLang({ LC_ALL: "ja_JP.UTF-8", LANG: "en_US.UTF-8" }), "ja");
  assert.equal(detectLang({ LC_MESSAGES: "en_US.UTF-8", LANG: "ja_JP.UTF-8" }), "en");
  assert.equal(detectLang({}), "en");
});

describe("実験的な機能を有効にしたとき: flashes, media", () => {
  before(() => setWebSettings({ ...original, experimental: ["flashes", "media"] }));
  after(() => setWebSettings(original));

// --- H-05: shadow root の中の文章と言語 ---

test("3.1.1 (H-05): 開いた shadow root の英語の本文も数え、短い日本語の挨拶だけで不適合にしない", async () => {
  const report = await withPage({ url: fixture("a5d-lang-shadow-open.html"), viewport }, (page) => probeLanguage(page));
  const findings = judgeLanguage(report).findings;
  assert.deepEqual(
    findings.filter((f) => f.sc.id === "3.1.1"),
    [],
  );
  // shadow root の中の lang="fr" の部分は、ホストの外とは別の部分として扱い、フランス語と合うので指摘しない。
  assert.deepEqual(
    findings.filter((f) => f.sc.id === "3.1.2" && f.severity === "fail"),
    [],
  );
  // shadow root の文章を数えている。
  assert.ok(report.segments.some((segment) => segment.text.includes("This article explains")), JSON.stringify(report.segments.map((s) => s.text.slice(0, 30))));
});

test("3.1.1 (H-05): 閉じた shadow root を持ちうる部品があるページでは、3.1.1 を不適合と言い切らない", async () => {
  const report = await withPage({ url: fixture("a5d-lang-shadow-closed.html"), viewport }, (page) => probeLanguage(page));
  const found = judgeLanguage(report).findings.filter((f) => f.sc.id === "3.1.1");
  assert.deepEqual(
    found.map((f) => f.severity),
    ["review"],
  );
});
});

describe("実験的な機能を有効にしたとき: states, extra-reviews, ja-reading, time-limits", () => {
  before(() => setWebSettings({ ...original, experimental: ["states", "extra-reviews", "ja-reading", "time-limits"] }));
  after(() => setWebSettings(original));

test("L-1.3.2: カタカナの間の改行は、別々の語でありうると伝える", async () => {
  const result = await checkJaReading({ url: fixture("a8-l2-katakana.html") });
  const address = result.findings.find((f) => f.selector === "#address");
  assert.ok(address, JSON.stringify(result.findings));
  assert.equal(address.severity, "review");
  assert.match(address.message, /別々の語/);
  const spaced = result.findings.find((f) => f.selector === "#spaced");
  assert.ok(spaced, JSON.stringify(result.findings));
  assert.doesNotMatch(spaced.message, /別々の語/);
});
});

describe("実験的な機能を有効にしたとき: ja-reading", () => {
  before(() => setWebSettings({ ...original, experimental: ["ja-reading"] }));
  after(() => setWebSettings(original));

test("読み上げ: 1.3.2 の要確認は、ほかの種類の一覧の上限とは別に数え、打ち切ったときは伝える", async () => {
  const result = await checkJaReading({ url: fixture("rv-read-many-notes.html") });
  const findings = result.findings.filter((f) => f.sc.id === "1.3.2");
  // 先にほかの種類の箇所が 40 件並んでいても、1.3.2 の要確認は落とさない。
  assert.equal(findings.length, 20);
  assert.ok(findings.every((f) => f.severity === "review"));
  assert.deepEqual(findings.slice(0, 2).map((f) => [f.selector, f.details?.text]), [
    ["#spaced-1", "日 の 字"],
    ["#spaced-2", "月 の 字"],
  ]);
  const counts = result.data?.counts as Record<string, number>;
  assert.equal(counts["spaced-characters"], 22);
  assert.equal(counts["broken-by-line-breaks"], 1);
  assert.deepEqual(result.data?.truncated, ["notes", "reviews"]);
  assert.match((result.notes ?? []).join("\n"), /1\.3\.2 の要確認は、先頭の 20 件だけ/);
  // ほかの種類の一覧は、これまでどおり上限で打ち切る。
  assert.equal((result.data?.readingNotes as unknown[]).length, 40);
});
});
