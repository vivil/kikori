import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, afterEach, before, test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkReflow } from "../packages/core/src/web/checks/reflow.js";
import { attachEvidence, withRecording, type EvidenceSummary, type RecordedResult, type SavedFile } from "../packages/core/src/web/record.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import type { CheckResult } from "../packages/core/src/types.js";

// 検査の証拠を、ページごとのフォルダに残す (--keep-evidence)。

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const original = getWebSettings();
let root: string;

before(() => {
  root = mkdtempSync(path.join(tmpdir(), "kikori-evidence-"));
});
afterEach(() => {
  setWebSettings(original);
  for (const name of readdirSync(root)) rmSync(path.join(root, name), { recursive: true, force: true });
});
after(() => rmSync(root, { recursive: true, force: true }));

interface Manifest {
  url: string;
  checkedAt: string;
  coreVersion: string;
  tool: string;
  arguments: unknown;
  options: { scope: string; trace: boolean };
  results: RecordedResult[];
  files: SavedFile[];
}

/** ツールを 1 回呼んだときと同じ形で検査を実行する。 */
async function recorded(tool: string, url: string, run: () => Promise<CheckResult>): Promise<CheckResult & { evidence?: EvidenceSummary }> {
  return withRecording(tool, { url }, async () => attachEvidence(await run()));
}
const manifestIn = (directory: string): Manifest => JSON.parse(readFileSync(path.join(directory, "manifest.json"), "utf8")) as Manifest;

test("証拠: all では、指摘のないページでも、検査した状態の画面と目録を残す", async () => {
  setWebSettings({ ...original, keepEvidence: root, keepEvidenceScope: "all" });
  const url = fixture("good.html");
  const result = await recorded("check_reflow", url, () => checkReflow({ url }));
  const directory = result.evidence!.directory!;
  // フォルダの名前は、日時、ホスト名、短いハッシュ。
  assert.match(path.basename(directory), /^\d{8}T\d{6}Z-file-[0-9a-f]{8}$/);
  assert.equal(path.dirname(directory), root);
  const manifest = manifestIn(directory);
  // 読み込み直後、200% に拡大した状態、幅 320px の 3 枚。
  assert.deepEqual(manifest.files.map((file) => [file.kind, file.check, file.label]), [
    ["screenshot", "reflow", "loaded"],
    ["screenshot", "reflow", "zoom-200"],
    ["screenshot", "reflow", "width-320"],
  ]);
  assert.deepEqual(readdirSync(directory).sort(), [...manifest.files.map((file) => file.file), "manifest.json"].sort());
  for (const file of manifest.files) {
    assert.match(file.file, /\.jpg$/);
    assert.equal(readFileSync(path.join(directory, file.file)).length, file.bytes);
    assert.ok(file.bytes > 1000, file.file);
  }
  // フォルダとファイルは、本人だけが読める。
  if (process.platform !== "win32") {
    assert.equal(statSync(directory).mode & 0o777, 0o700);
    for (const name of readdirSync(directory)) assert.equal(statSync(path.join(directory, name)).mode & 0o777, 0o600, name);
  }
  assert.equal(manifest.url, url);
  assert.equal(manifest.tool, "check_reflow");
  assert.deepEqual(manifest.arguments, { url });
  assert.deepEqual(manifest.options, { scope: "all", trace: false, experimental: original.experimental });
  assert.match(manifest.checkedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.ok(manifest.results.some((row) => row.criterion === "1.4.10" && row.status === "no_issue_found"), JSON.stringify(manifest.results));
  // ツールの結果に足すのは、保存先だけ。
  assert.deepEqual(result.evidence, { directory, manifest: "manifest.json" });
});

test("証拠: review (既定) では、不適合も要確認もないページを残さない", async () => {
  setWebSettings({ ...original, keepEvidence: root });
  const url = fixture("good.html");
  const result = await recorded("check_reflow", url, () => checkReflow({ url }));
  assert.deepEqual(result.summary, { fail: 0, review: 0 });
  assert.deepEqual(result.evidence, { notKept: 1 });
  assert.deepEqual(readdirSync(root), []);
});

test("証拠: review では指摘のあるページを残し、trace を指定すると操作する検査の trace も残す", async () => {
  setWebSettings({ ...original, keepEvidence: root, keepEvidenceTrace: true });
  const url = fixture("focus-bad.html");
  const result = await recorded("check_keyboard_focus", url, () => checkKeyboardFocus({ url }));
  const directory = result.evidence!.directory!;
  const manifest = manifestIn(directory);
  // フォーカスを受けた要素ごとに 1 枚ある。検査が撮った画像を、そのまま残している。
  const focused = manifest.files.filter((file) => file.label === "focused");
  assert.ok(focused.length >= 3, String(focused.length));
  assert.ok(focused.some((file) => file.selector === "#no-ring"));
  // trace は zip で、Playwright の trace の中身を持つ。
  const traces = manifest.files.filter((file) => file.kind === "trace");
  assert.equal(traces.length, 1);
  assert.match(traces[0]!.file, /trace-keyboard-focus\.zip$/);
  const zip = readFileSync(path.join(directory, traces[0]!.file));
  assert.equal(zip.subarray(0, 2).toString("latin1"), "PK");
  assert.ok(zip.includes(Buffer.from("trace.trace")));
  assert.ok(manifest.results.some((row) => row.criterion === "2.4.7" && row.status === "fail"), JSON.stringify(manifest.results));
  // 指摘そのものには、何も足さない。
  assert.ok(result.findings.every((finding) => !("screenshot" in finding)));
});

test("証拠: trace を指定しても、ページを操作しない検査では取らない", async () => {
  setWebSettings({ ...original, keepEvidence: root, keepEvidenceScope: "all", keepEvidenceTrace: true });
  const url = fixture("good.html");
  const result = await recorded("check_reflow", url, () => checkReflow({ url }));
  assert.ok(manifestIn(result.evidence!.directory!).files.every((file) => file.kind === "screenshot"));
});

test("証拠: 保存できなくても検査は終わり、失敗したことを結果に書く", async () => {
  // 保存先にファイルがあって、フォルダを作れない。
  const blocked = path.join(root, "blocked");
  const { writeFileSync } = await import("node:fs");
  writeFileSync(blocked, "");
  setWebSettings({ ...original, keepEvidence: blocked, keepEvidenceScope: "all" });
  const url = fixture("good.html");
  const result = await recorded("check_reflow", url, () => checkReflow({ url }));
  assert.deepEqual(result.summary, { fail: 0, review: 0 });
  assert.ok((result.evidence?.errors ?? []).length > 0, JSON.stringify(result.evidence));
  assert.equal(result.evidence?.directory, undefined);
});

test("証拠: 保存先を指定していなければ、何も残さず、結果も変えない", async () => {
  setWebSettings({ ...original, keepEvidence: null, keepEvidenceTrace: true });
  const url = fixture("focus-bad.html");
  const result = await recorded("check_keyboard_focus", url, () => checkKeyboardFocus({ url }));
  assert.equal("evidence" in result, false);
  assert.deepEqual(readdirSync(root), []);
});
