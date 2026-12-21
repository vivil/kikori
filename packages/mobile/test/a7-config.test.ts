import assert from "node:assert/strict";
import { test } from "node:test";
import { parseArgs } from "../src/config.js";

const BROWSER = ["--browser", "com.android.chrome"];

test("M-86: 真偽の環境変数は、1 と true、yes、on を有効と読み、0 と false、no、off、空を無効と読む", () => {
  for (const on of ["1", "true", "yes", "on", "TRUE", " Yes "]) {
    const { settings } = parseArgs(BROWSER, { KIKORI_LANG: "ja", KIKORI_STATES: on, KIKORI_KEEP_RECORD_TRACE: on });
    assert.ok(settings.experimental.includes("states"), `KIKORI_STATES=${on}`);
    assert.equal(settings.keepRecordTrace, true, `KIKORI_KEEP_RECORD_TRACE=${on}`);
  }
  for (const off of ["0", "false", "no", "off", ""]) {
    const { settings } = parseArgs(BROWSER, { KIKORI_LANG: "ja", KIKORI_STATES: off, KIKORI_KEEP_RECORD_TRACE: off });
    assert.ok(!settings.experimental.includes("states"), `KIKORI_STATES=${off}`);
    assert.equal(settings.keepRecordTrace, false, `KIKORI_KEEP_RECORD_TRACE=${off}`);
  }
  // 古い名前の KIKORI_KEEP_EVIDENCE_TRACE も、同じ読み方をする。
  assert.equal(parseArgs(BROWSER, { KIKORI_LANG: "ja", KIKORI_KEEP_EVIDENCE_TRACE: "true" }).settings.keepRecordTrace, true);
});

test("M-86: 真偽の環境変数が、どちらとも読めない値なら、変数の名前を挙げて起動を止める", () => {
  for (const name of ["KIKORI_STATES", "KIKORI_KEEP_RECORD_TRACE", "KIKORI_KEEP_EVIDENCE_TRACE"]) {
    for (const value of ["2", "enabled", "y"]) {
      assert.throws(() => parseArgs(BROWSER, { KIKORI_LANG: "en", [name]: value }), (error: Error) => error.message.includes(`${name}=${value}`) && error.message.startsWith("These environment variables take 1 or 0"), `${name}=${value}`);
    }
  }
});

test("R6-04: どちらとも読めない環境変数の知らせは、デスクトップと同じく --lang で選んだ言語で書く", () => {
  assert.throws(() => parseArgs(["--lang", "ja", ...BROWSER], { KIKORI_LANG: "en", KIKORI_STATES: "2" }), /^Error: 次の環境変数には 1 か 0 .*KIKORI_STATES=2/);
  assert.throws(() => parseArgs(["--lang", "en", ...BROWSER], { KIKORI_LANG: "ja", KIKORI_STATES: "2" }), /^Error: These environment variables take 1 or 0.*KIKORI_STATES=2/);
});
