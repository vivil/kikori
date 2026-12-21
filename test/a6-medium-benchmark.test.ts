import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// テストは dist/test から動く。リポジトリの根は 2 つ上。
const root = fileURLToPath(new URL("../../", import.meta.url));
const script = (name: string): string => path.join(root, "scripts", name);
const node = (args: string[]): { status: number | null; stderr: string } => {
  const result = spawnSync(process.execPath, args, { cwd: root, encoding: "utf8", timeout: 120_000 });
  return { status: result.status, stderr: result.stderr };
};

test("M-82: act-benchmark は、値のない指定と、--out のない --rule を止め、公開の結果を上書きしない", () => {
  const cache = mkdtempSync(path.join(tmpdir(), "kikori-act-cache-"));
  try {
    const rule = node([script("act-benchmark.mjs"), "--cache", cache, "--rule", "abc123"]);
    assert.notEqual(rule.status, 0);
    assert.match(rule.stderr, /--out/);
    const jobs = node([script("act-benchmark.mjs"), "--cache", cache, "--jobs", "--verbose"]);
    assert.notEqual(jobs.status, 0);
    assert.match(jobs.stderr, /--jobs needs a value/);
  } finally {
    rmSync(cache, { recursive: true, force: true });
  }
});

test("M-81、M-85: act-benchmark の報告は、AAA で測ったことと、判定していない SVG と XML のケースの数を書く", () => {
  const out = mkdtempSync(path.join(tmpdir(), "kikori-act-out-"));
  try {
    copyFileSync(path.join(root, "docs", "act-results.json"), path.join(out, "act-results.json"));
    const result = node([script("act-benchmark.mjs"), "--report-only", "--out", out]);
    assert.equal(result.status, 0, result.stderr);
    const page = readFileSync(path.join(out, "act-results.md"), "utf8");
    assert.match(page, /with the target level set to AAA/);
    const judged = /It judged (\d+) test cases from \d+ rules\. The other (\d+) test cases of those rules are SVG or XML documents/.exec(page);
    assert.ok(judged, "判定したケースと、判定していないケースの数");
    // 以前は、判定していないケースも含めて 268 件と書いていた。
    assert.equal(Number(judged[1]) + Number(judged[2]), 268);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("M-84: operated ベンチマークの報告は、not_checked を「なし (正しい)」と数えない", () => {
  const out = mkdtempSync(path.join(tmpdir(), "kikori-operated-out-"));
  try {
    copyFileSync(path.join(root, "docs", "operated-results.json"), path.join(out, "operated-results.json"));
    const result = node([script("operated-benchmark.mjs"), "--report-only", "--out", out]);
    assert.equal(result.status, 0, result.stderr);
    const page = readFileSync(path.join(out, "operated-results.md"), "utf8");
    assert.match(page, /\| Not checked \|/);
    assert.match(page, /not checked \(left open\)/);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
