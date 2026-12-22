import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { checkJaReading } from "../packages/core/src/web/checks/reading.js";
import { collectEvidence } from "../packages/core/src/web/evidence.js";
import { assertAllowedUrl, getPlatform } from "../packages/core/src/web/page.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { configure, getSettings, parseArgs } from "../src/config.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

const original = getWebSettings();
before(() => setWebSettings({ ...original, experimental: ["ja-reading"] }));
after(() => setWebSettings(original));

test("起動時の引数: 値を取らないオプションに =値 を付けると、黙って受け付けずに止める", async () => {
  // --no-file=false で file: の URL が無効になるような、意図と逆の設定を防ぐ。
  for (const flag of ["--no-file", "--no-auto-install", "--states", "--keep-record-trace", "--keep-evidence-trace", "--help", "-h"]) {
    assert.throws(() => parseArgs([`${flag}=false`], { KIKORI_LANG: "en" }), new RegExp(`${flag} does not take a value`), flag);
    assert.throws(() => parseArgs([`${flag}=`], { KIKORI_LANG: "ja" }), new RegExp(`${flag} には値を指定できません`), flag);
  }
  // 値を取らない書き方は、これまでどおり受け付ける。値を取るオプションは、= でも空白でも値を渡せる。
  assert.equal(parseArgs(["--no-file"], {}).settings.allowFile, false);
  assert.equal(parseArgs(["--file-root=/srv/site"], {}).settings.fileRoot, "/srv/site");

  // mobile の設定のモジュールは、読み込んだときに、プロセス全体の Web の設定を mobile のものに置き換える。
  // ほかのテストが mobile の設定で動かないよう、このテストの中でだけ読み込み、Web の設定を元に戻す。
  const web = getWebSettings();
  const { parseArgs: parseMobileArgs } = await import("../packages/mobile/src/config.js");
  setWebSettings(web);
  const browser = ["--browser", "com.android.chrome"];
  for (const flag of ["--states", "--keep-record-trace", "--keep-evidence-trace", "--help", "-h"]) {
    assert.throws(() => parseMobileArgs([...browser, `${flag}=1`], { KIKORI_LANG: "en" }), new RegExp(`${flag} does not take a value`), flag);
  }
  assert.equal(parseMobileArgs([...browser, "--states"], {}).settings.experimental.includes("states"), true);
  assert.equal(parseMobileArgs(["--browser=com.android.chrome"], {}).settings.browser, "com.android.chrome");
});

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

test("file: の範囲: 名前が .. で始まるファイルも、範囲の中なら開ける", () => {
  const saved = getSettings();
  // configure は Web の設定も saved で置き換え、before で入れた ja-reading を落とす。Web の設定も覚えて、戻す。
  const savedWeb = getWebSettings();
  const dir = mkdtempSync(path.join(tmpdir(), "kikori-dots-"));
  const root = path.join(dir, "root");
  try {
    writeFileSync(path.join(dir, "outside.html"), "<p>outside</p>");
    // 範囲にするディレクトリの中に、名前が .. で始まるファイルを置く。
    mkdirSync(root);
    writeFileSync(path.join(root, "..rv-write-dots.html"), "<p>dots</p>");
    writeFileSync(path.join(root, "..rv-write-dots.css"), "p { color: red; }");
    configure({ ...saved, fileRoot: root, allowFile: true });
    const page = pathToFileURL(path.join(root, "..rv-write-dots.html"));
    assert.equal(assertAllowedUrl(page.href).protocol, "file:");
    assert.equal(getPlatform().fileResourceAllowed(pathToFileURL(path.join(root, "..rv-write-dots.css"))), true);
    // 範囲の外は、これまでどおり開けない。
    assert.throws(() => assertAllowedUrl(pathToFileURL(path.join(dir, "outside.html")).href), /の中だけを開けます/);
    assert.equal(getPlatform().fileResourceAllowed(pathToFileURL(path.join(dir, "outside.html"))), false);
  } finally {
    configure(saved);
    setWebSettings(savedWeb);
    rmSync(dir, { recursive: true, force: true });
  }
  // このテストのあとに読み上げのテストが来ても、試験的な設定は before のまま。
  assert.deepEqual(getWebSettings().experimental, ["ja-reading"]);
});
