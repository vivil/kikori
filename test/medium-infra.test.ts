import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, afterEach, test } from "node:test";
import { parseArgs } from "../src/config.js";
import { judgeForms, probeForms, type FormsReport } from "../packages/core/src/web/forms.js";
import { withDeadline } from "../packages/core/src/web/page.js";
import { readRecord } from "../packages/core/src/web/recordResources.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { collectSiteUrls } from "../packages/core/src/web/siteScope.js";
import { judgeStates, probeStates, type StatesReport } from "../packages/core/src/web/states.js";

// 基盤の不具合の修正: 1 回の呼び出しの時間の上限、起動時のオプションの読み方、trace をリソースとして出さないこと。

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const original = getWebSettings();
afterEach(() => setWebSettings(original));

type Cut<T> = { outOfTime?: { deadlineMs: number } & T };

test("時間の上限: 部品ごとにページを開き直しても、上限は検査の全体で 1 つ。押さなかった部品を結果に書く", async () => {
  // 部品は 6 個。1 つ押すたびに、ページを開いて 1.5 秒待つ。全体の上限の 5 秒では、全部は押せない。
  const report = (await probeStates({ url: fixture("md1-states-six.html"), level: "AA", wcag: "2.2", waitMs: 1500, deadlineMs: 5000 })) as StatesReport & Cut<{ widgets: { selector: string }[] }>;
  assert.ok(report.outOfTime, "時間を使い切って押さなかった部品が、結果にない");
  assert.ok(report.outOfTime.widgets.length > 0);
  // 押した部品と、時間で押さなかった部品を合わせると、押す予定の 6 個になる。時間で打ち切ったものを「押せなかった」に数えない。
  assert.equal(report.states.length + report.outOfTime.widgets.length, 6);
  assert.ok(report.states.every((state) => state.outcome !== "could-not-press"), JSON.stringify(report.states.map((state) => state.outcome)));
  const { notes } = judgeStates(report);
  assert.ok(
    notes.some((note) => note.includes("時間") && note.includes("使い切った") && note.includes(`${report.outOfTime!.widgets.length} 個の部品は押していません`)),
    notes.join("\n"),
  );
});

test("時間の上限: フォームの送信を試すたびにページを開き直しても、上限は検査の全体で 1 つ。試さなかった送信を結果に書く", async () => {
  // フォームは 3 つ。空のままと形式の合わない値で、6 回試す。全体の上限の 6 秒では、全部は試せない。
  const report = (await probeForms({ url: fixture("md1-forms-three.html"), waitMs: 1500, deadlineMs: 6000 })) as FormsReport & Cut<{ attempts: { form: string }[] }>;
  assert.equal(report.forms.length, 3);
  assert.ok(report.outOfTime, "時間を使い切って試さなかった送信が、結果にない");
  const tried = report.forms.reduce((sum, form) => sum + form.attempts.length, 0);
  assert.equal(tried + report.outOfTime.attempts.length, 6);
  const { notes, checked } = judgeForms(report);
  // 試さなかった送信があるので、調べた達成基準として挙げない。
  assert.deepEqual(checked, []);
  assert.ok(notes.some((note) => note.includes("使い切った") && note.includes(`${report.outOfTime!.attempts.length} 回の送信は試していません`)), notes.join("\n"));
});

test("時間の上限: リンクを集めるために開くページも、呼び出しの全体の上限で打ち切り、そのことを notes に書く", async () => {
  // 起点のページのリンク先を 4 ページ開く。開くたびに 1.5 秒待つ。全体の上限の 3 秒では、全部は開けない。
  const collected = await withDeadline(3000, () => collectSiteUrls({ url: fixture("md1-crawl.html"), sources: ["links"], depth: 2, waitMs: 1500 }));
  // 候補は、起点のページのリンクから集めたもの。打ち切っても失わない。
  assert.equal(collected.candidates.length, 5);
  assert.ok(collected.crawled < 5, `開いたページ: ${collected.crawled}`);
  assert.ok(collected.notes.some((note) => note.includes("使い切った") && note.includes("ページは開いておらず")), collected.notes.join("\n"));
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

const recordRoot = mkdtempSync(path.join(tmpdir(), "kikori-md1-record-"));
after(() => rmSync(recordRoot, { recursive: true, force: true }));

test("記録: trace はリソースとして読ませない。画像と目録は読める", () => {
  const folder = "20261218T000000Z-localhost-0123abcd";
  mkdirSync(path.join(recordRoot, folder));
  writeFileSync(path.join(recordRoot, folder, "manifest.json"), JSON.stringify({ files: [{ file: "002-trace-keyboard-focus.zip", kind: "trace" }] }));
  writeFileSync(path.join(recordRoot, folder, "001-reflow.png"), Buffer.from("89504e470d0a1a0a", "hex"));
  writeFileSync(path.join(recordRoot, folder, "002-trace-keyboard-focus.zip"), Buffer.from("PK\u0003\u0004 trace.trace"));
  setWebSettings({ ...original, keepRecord: recordRoot });

  assert.equal(readRecord(folder, "manifest.json").mimeType, "application/json");
  assert.equal(readRecord(folder, "001-reflow.png").mimeType, "image/png");
  // trace には、ログインの Cookie や入力した値が入る。クライアントの AI からは読めないようにする。
  assert.throws(() => readRecord(folder, "002-trace-keyboard-focus.zip"), /見つかりません|No record file/);
});
