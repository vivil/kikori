import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { pathToFileURL } from "node:url";
import { assertAllowedUrl, getPlatform } from "../packages/core/src/web/page.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { configure, getSettings, parseArgs } from "../src/config.js";

// 閃光とメディアの検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();

const NO_AUTO_INSTALL = ["--no-auto-install"];

test("M-86: 真偽の環境変数は、1 と true、yes、on を有効と読み、0 と false、no、off、空を無効と読む", () => {
  for (const on of ["1", "true", "yes", "on", "TRUE", " Yes "]) {
    const { settings } = parseArgs([], { KIKORI_LANG: "ja", KIKORI_NO_AUTO_INSTALL: on, KIKORI_NO_FILE: on, KIKORI_STATES: on, KIKORI_KEEP_RECORD_TRACE: on });
    assert.equal(settings.autoInstall, false, `KIKORI_NO_AUTO_INSTALL=${on}`);
    assert.equal(settings.allowFile, false, `KIKORI_NO_FILE=${on}`);
    assert.ok(settings.experimental.includes("states"), `KIKORI_STATES=${on}`);
    assert.equal(settings.keepRecordTrace, true, `KIKORI_KEEP_RECORD_TRACE=${on}`);
  }
  for (const off of ["0", "false", "no", "off", ""]) {
    const { settings } = parseArgs([], { KIKORI_LANG: "ja", KIKORI_NO_AUTO_INSTALL: off, KIKORI_NO_FILE: off, KIKORI_STATES: off, KIKORI_KEEP_RECORD_TRACE: off });
    assert.equal(settings.autoInstall, true, `KIKORI_NO_AUTO_INSTALL=${off}`);
    assert.equal(settings.allowFile, true, `KIKORI_NO_FILE=${off}`);
    assert.ok(!settings.experimental.includes("states"), `KIKORI_STATES=${off}`);
    assert.equal(settings.keepRecordTrace, false, `KIKORI_KEEP_RECORD_TRACE=${off}`);
  }
  // 古い名前の KIKORI_KEEP_EVIDENCE_TRACE も、同じ読み方をする。
  assert.equal(parseArgs([], { KIKORI_LANG: "ja", KIKORI_KEEP_EVIDENCE_TRACE: "true" }).settings.keepRecordTrace, true);
  // 引数は、環境変数より優先する。
  assert.equal(parseArgs(NO_AUTO_INSTALL, { KIKORI_LANG: "ja", KIKORI_NO_AUTO_INSTALL: "false" }).settings.autoInstall, false);
});

test("M-86: 真偽の環境変数が、どちらとも読めない値なら、変数の名前を挙げて起動を止める", () => {
  for (const name of ["KIKORI_NO_FILE", "KIKORI_NO_AUTO_INSTALL", "KIKORI_STATES", "KIKORI_KEEP_RECORD_TRACE", "KIKORI_KEEP_EVIDENCE_TRACE"]) {
    for (const value of ["2", "enabled", "y"]) {
      assert.throws(() => parseArgs([], { KIKORI_LANG: "en", [name]: value }), (error: Error) => error.message.includes(`${name}=${value}`) && error.message.startsWith("These environment variables take 1 or 0"), `${name}=${value}`);
    }
  }
  // 知らせは、--lang で選んだ言語で書く。
  assert.throws(() => parseArgs(["--lang", "ja"], { KIKORI_LANG: "en", KIKORI_STATES: "2" }), /^Error: 次の環境変数には 1 か 0 .*KIKORI_STATES=2/);
});

// --- 設定、配布、CI ---

// 20 L1
test("L1: 値を取るオプションのすぐ後の -h は、値にせず、ヘルプのオプションとして読む", () => {
  // --file-root の値が足りないことを知らせる。-h をディレクトリの名前として取り込まない。
  assert.throws(() => parseArgs(["--file-root", "-h"], { KIKORI_LANG: "en" }), /--file-root requires a value/);
  assert.throws(() => parseArgs(["--allow-host", "-h"], { KIKORI_LANG: "en" }), /--allow-host requires a value/);
  // = で続けて書けば、-h も値にできる。
  assert.equal(parseArgs(["--keep-record=-h"], { KIKORI_LANG: "en" }).settings.keepRecord, "-h");
  // -h だけなら、これまでどおりヘルプ。
  assert.equal(parseArgs(["-h"], { KIKORI_LANG: "en" }).help, true);
});

// 20 L17
test("L17: 記録の範囲の値が誤っているときは、値をくれた側 (オプションか環境変数か) を名指す", () => {
  assert.throws(() => parseArgs([], { KIKORI_LANG: "en", KIKORI_KEEP_RECORD_SCOPE: "some" }), (error: Error) => error.message.startsWith("KIKORI_KEEP_RECORD_SCOPE takes review or all: some"));
  assert.throws(() => parseArgs([], { KIKORI_LANG: "en", KIKORI_KEEP_EVIDENCE_SCOPE: "some" }), (error: Error) => error.message.startsWith("KIKORI_KEEP_EVIDENCE_SCOPE takes review or all: some"));
  assert.throws(() => parseArgs(["--keep-record-scope", "some"], { KIKORI_LANG: "en" }), (error: Error) => error.message.startsWith("--keep-record-scope takes review or all: some"));
  // オプションは環境変数より優先するので、誤ったオプションの値はオプションの名前で知らせる。
  assert.throws(() => parseArgs(["--keep-evidence-scope", "some"], { KIKORI_LANG: "ja", KIKORI_KEEP_RECORD_SCOPE: "all" }), (error: Error) => error.message.startsWith("--keep-evidence-scope には review か all を指定してください: some"));
});

test("起動時のオプション: 値を取るオプションは、次のオプションを値として取り込まない", () => {
  for (const name of ["--allow-host", "--allow-frame-host", "--file-root", "--storage-state", "--keep-record", "--keep-record-scope", "--experimental", "--lang"]) {
    assert.throws(() => parseArgs([name, "--no-file"], {}), /値が必要です|requires a value/, name);
  }
  // 空の値も受け付けない (修正の前から)。
  assert.throws(() => parseArgs(["--allow-host", "", "--no-file"], {}), /値が必要です|requires a value/);
  // = で続けて書いた値は、そのまま使う。
  assert.deepEqual(parseArgs(["--allow-host=example.com", "--no-file"], {}).settings.allowedHosts, ["example.com"]);
  assert.equal(parseArgs(["--allow-host", "example.com", "--no-file"], {}).settings.allowFile, false);
});

test("起動時の環境変数: KIKORI_NO_FILE は 1 のほか true と yes でも file: を止める。空の KIKORI_FILE_ROOT は指定なしとみなす", () => {
  for (const value of ["1", "true", "TRUE", "yes", "on"]) assert.equal(parseArgs([], { KIKORI_NO_FILE: value }).settings.allowFile, false, value);
  for (const value of ["", "0", "false", "no", "off"]) assert.equal(parseArgs([], { KIKORI_NO_FILE: value }).settings.allowFile, true, value);
  // どちらとも読めない値は、黙って file: を許さず、起動を止める。
  assert.throws(() => parseArgs([], { KIKORI_NO_FILE: "maybe" }), /KIKORI_NO_FILE/);
  assert.equal(parseArgs([], { KIKORI_FILE_ROOT: "" }).settings.fileRoot, null);
});

describe("実験的な機能を有効にしたとき: ja-reading", () => {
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
});
