import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, afterEach, before, test } from "node:test";
import { parseArgs } from "../src/config.js";
import { judgeForms, probeForms, type FormsReport } from "../packages/core/src/web/forms.js";
import { currentDeadline, withDeadline } from "../packages/core/src/web/page.js";
import { readRecord } from "../packages/core/src/web/recordResources.js";
import { getWebSettings, LOOPBACK_HOSTS, setWebSettings } from "../packages/core/src/web/settings.js";
import { collectSiteUrls } from "../packages/core/src/web/siteScope.js";
import { judgeStates, probeStates, type StatesReport } from "../packages/core/src/web/states.js";

// 基盤の不具合の修正: 1 回の呼び出しの時間の上限、起動時のオプションの読み方、trace をリソースとして出さないこと。

const original = getWebSettings();
afterEach(() => setWebSettings(original));

// 時間の上限のテストは、ページの読み込みの速さに頼らない。fixture を配るサーバーが、決めた回数目の読み込みを受けたところで、
// 呼び出しの上限を「いま」に早める。そのページは最後まで調べ、次に開くページから打ち切る。速い機械でも遅い機械でも、同じところで切れる。
let server: Server;
let base = "";
/** 読み込みを受けるたびに呼ぶ。テストごとに差し替える。 */
let onPage: (url: URL) => void = () => undefined;
before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (!/^\/md1-[a-z-]+\.html$/.test(url.pathname)) return void res.writeHead(404, { "content-type": "text/plain" }).end("missing");
    onPage(url);
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(readFileSync(new URL(`../../test/fixtures${url.pathname}`, import.meta.url)));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => new Promise<void>((resolve) => server.close(() => resolve())));

/**
 * 外側に outerMs の上限を設けて run を実行し、条件に合う読み込みが n 回目に来たところで、外側の上限を使い切らせる。
 * 外側の上限を検査の上限より長くすれば、検査が自分で設けた上限 (内側) も、外側と同じ時刻に終わる。検査が上限を設けたことも確かめられる。
 */
async function endingAt<T>(n: number, counts: (url: URL) => boolean, outerMs: number, run: () => Promise<T>): Promise<T> {
  setWebSettings({ ...original, allowedHosts: [...LOOPBACK_HOSTS] });
  return withDeadline(outerMs, async () => {
    const deadline = currentDeadline()!;
    let seen = 0;
    onPage = (url) => {
      if (counts(url) && ++seen === n) deadline.endIn(0);
    };
    try {
      return await run();
    } finally {
      onPage = () => undefined;
    }
  });
}

type Cut<T> = { outOfTime?: { deadlineMs: number } & T };

test("時間の上限: 部品ごとにページを開き直しても、上限は検査の全体で 1 つ。押さなかった部品を結果に書く", async () => {
  // 部品は 6 個。1 つ押すたびに、ページを開き直す。部品を探す読み込みと、2 個目の部品の読み込みのあとで、時間を使い切る。
  // 読み込みの速さによらず、押すのは 2 個、時間で押さないのは 4 個になる。
  // 検査の上限は 30 秒 (deadlineMs)。外側の 60 秒より短いので、検査が自分で設けた上限で打ち切ったことになる。
  const report = (await endingAt(3, (url) => url.search === "", 60_000, () =>
    probeStates({ url: `${base}/md1-states-six.html`, level: "AA", wcag: "2.2", deadlineMs: 30_000 }),
  )) as StatesReport & Cut<{ widgets: { selector: string }[] }>;
  assert.ok(report.outOfTime, "時間を使い切って押さなかった部品が、結果にない");
  assert.equal(report.outOfTime.deadlineMs, 30_000);
  assert.equal(report.outOfTime.widgets.length, 4);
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
  // フォームは 3 つ。空のままと形式の合わない値で、6 回試す。3 回目の読み込みのあとで、時間を使い切る。
  const report = (await endingAt(3, (url) => url.search === "", 60_000, () => probeForms({ url: `${base}/md1-forms-three.html`, deadlineMs: 30_000 }))) as FormsReport &
    Cut<{ attempts: { form: string }[] }>;
  assert.equal(report.forms.length, 3);
  assert.ok(report.outOfTime, "時間を使い切って試さなかった送信が、結果にない");
  assert.equal(report.outOfTime.deadlineMs, 30_000);
  const tried = report.forms.reduce((sum, form) => sum + form.attempts.length, 0);
  assert.equal(tried + report.outOfTime.attempts.length, 6);
  const { notes, checked } = judgeForms(report);
  // 試さなかった送信があるので、調べた達成基準として挙げない。
  assert.deepEqual(checked, []);
  assert.ok(notes.some((note) => note.includes("使い切った") && note.includes(`${report.outOfTime!.attempts.length} 回の送信は試していません`)), notes.join("\n"));
});

test("時間の上限: リンクを集めるために開くページも、呼び出しの全体の上限で打ち切り、そのことを notes に書く", async () => {
  // 起点のページのリンク先を 4 ページ開く。1 ページ目のリンク先を読み込んだところで、時間を使い切る。
  // 外側の上限は 60 分。リンクを集める呼び出しが自分で設ける 10 分の上限で打ち切ったことを、notes の分数で確かめる。
  const collected = await endingAt(1, (url) => url.search !== "", 60 * 60_000, () => collectSiteUrls({ url: `${base}/md1-crawl.html`, sources: ["links"], depth: 2 }));
  // 候補は、起点のページのリンクから集めたもの。打ち切っても失わない。
  assert.equal(collected.candidates.length, 5);
  // 開いたのは、起点のページと 1 ページ目のリンク先だけ。
  assert.equal(collected.crawled, 2, `開いたページ: ${collected.crawled}`);
  assert.ok(collected.notes.some((note) => note.includes("(10 分) を使い切った") && note.includes("ページは開いておらず")), collected.notes.join("\n"));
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
