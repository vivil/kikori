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
import { parseArgs as parseMobileArgs } from "../packages/mobile/src/config.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

const original = getWebSettings();
before(() => setWebSettings({ ...original, experimental: ["ja-reading"] }));
after(() => setWebSettings(original));

test("起動時の引数: 値を取らないオプションに =値 を付けると、黙って受け付けずに止める", () => {
  // --no-file=false で file: の URL が無効になるような、意図と逆の設定を防ぐ。
  for (const flag of ["--no-file", "--no-auto-install", "--states", "--keep-record-trace", "--keep-evidence-trace", "--help", "-h"]) {
    assert.throws(() => parseArgs([`${flag}=false`], { KIKORI_LANG: "en" }), new RegExp(`${flag} does not take a value`), flag);
    assert.throws(() => parseArgs([`${flag}=`], { KIKORI_LANG: "ja" }), new RegExp(`${flag} には値を指定できません`), flag);
  }
  // 値を取らない書き方は、これまでどおり受け付ける。値を取るオプションは、= でも空白でも値を渡せる。
  assert.equal(parseArgs(["--no-file"], {}).settings.allowFile, false);
  assert.equal(parseArgs(["--file-root=/srv/site"], {}).settings.fileRoot, "/srv/site");

  const browser = ["--browser", "com.android.chrome"];
  for (const flag of ["--states", "--keep-record-trace", "--keep-evidence-trace", "--help", "-h"]) {
    assert.throws(() => parseMobileArgs([...browser, `${flag}=1`], { KIKORI_LANG: "en" }), new RegExp(`${flag} does not take a value`), flag);
  }
  assert.equal(parseMobileArgs([...browser, "--states"], {}).settings.experimental.includes("states"), true);
  assert.equal(parseMobileArgs(["--browser=com.android.chrome"], {}).settings.browser, "com.android.chrome");
});
