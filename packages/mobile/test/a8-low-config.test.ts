import assert from "node:assert/strict";
import { test } from "node:test";
import { parseArgs } from "../src/config.js";

const BROWSER = ["--browser", "com.android.chrome"];

// 20 L1 (デスクトップの kikori と同じ読み方)
test("L1: 値を取るオプションのすぐ後の -h は、値にせず、ヘルプのオプションとして読む", () => {
  assert.throws(() => parseArgs(["--serial", "-h", ...BROWSER], { KIKORI_LANG: "en" }), /--serial requires a value/);
  assert.throws(() => parseArgs(["--browser", "-h"], { KIKORI_LANG: "en" }), /--browser requires a value/);
  assert.equal(parseArgs(["--keep-record=-h", ...BROWSER], { KIKORI_LANG: "en" }).settings.keepRecord, "-h");
  assert.equal(parseArgs(["-h"], { KIKORI_LANG: "en" }).help, true);
});

// 20 L17
test("L17: 記録の範囲の値が誤っているときは、値をくれた側 (オプションか環境変数か) を名指す", () => {
  assert.throws(() => parseArgs(BROWSER, { KIKORI_LANG: "en", KIKORI_KEEP_RECORD_SCOPE: "some" }), (error: Error) => error.message.startsWith("KIKORI_KEEP_RECORD_SCOPE takes review or all: some"));
  assert.throws(() => parseArgs(BROWSER, { KIKORI_LANG: "en", KIKORI_KEEP_EVIDENCE_SCOPE: "some" }), (error: Error) => error.message.startsWith("KIKORI_KEEP_EVIDENCE_SCOPE takes review or all: some"));
  assert.throws(() => parseArgs([...BROWSER, "--keep-record-scope", "some"], { KIKORI_LANG: "ja", KIKORI_KEEP_RECORD_SCOPE: "all" }), (error: Error) => error.message.startsWith("--keep-record-scope には review か all を指定してください: some"));
});
