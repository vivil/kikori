import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);

// テストの開始処理は、実行する人の KIKORI_* を (KIKORI_LANG 以外) 引き継がず、
// file: の範囲をこのリポジトリに固定する。子のプロセスで確かめる。
test("テストの開始処理: KIKORI_* は KIKORI_LANG 以外消え、fileRoot はこのリポジトリになる", async () => {
  const setup = fileURLToPath(new URL("./setup.js", import.meta.url));
  const config = new URL("../src/config.js", import.meta.url).href;
  const script = [
    `const { getSettings } = await import(${JSON.stringify(config)});`,
    `const s = getSettings();`,
    `console.log(JSON.stringify({ lang: s.lang, allowFile: s.allowFile, fileRoot: s.fileRoot, states: process.env.KIKORI_STATES ?? null }));`,
  ].join("\n");
  const { stdout } = await run(process.execPath, ["--import", setup, "--input-type=module", "-e", script], {
    encoding: "utf8",
    env: {
      ...process.env,
      KIKORI_LANG: "en",
      KIKORI_NO_FILE: "1",
      KIKORI_FILE_ROOT: "/nonexistent-kikori",
      KIKORI_STATES: "1",
    },
  });
  const got = JSON.parse(stdout.trim()) as { lang: string; allowFile: boolean; fileRoot: string; states: string | null };
  // KIKORI_LANG はテストのコマンドが決めるので、そのまま残る。
  assert.equal(got.lang, "en");
  // KIKORI_NO_FILE は消えるので、file: は使える既定に戻る。
  assert.equal(got.allowFile, true);
  // KIKORI_STATES も消える。
  assert.equal(got.states, null);
  // KIKORI_FILE_ROOT は消え、開始処理がこのリポジトリに固定する。
  assert.equal(got.fileRoot, fileURLToPath(new URL("../../", import.meta.url)));
});
