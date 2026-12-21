import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// テストは dist/test から動く。リポジトリの根は 2 つ上。
const root = fileURLToPath(new URL("../../", import.meta.url));
const script = (name: string): string => path.join(root, "scripts", name);
// スクリプトは、新しい一時ディレクトリを作業ディレクトリにして動かす。--out を省いたときの docs も、その中を指す。
// こうしておけば、確かめている止め方が効かなくなっても、リポジトリの docs/ の結果は書き換わらない。
const node = (cwd: string, args: string[]): { status: number | null; stderr: string } => {
  const result = spawnSync(process.execPath, args, { cwd, encoding: "utf8", timeout: 120_000 });
  return { status: result.status, stderr: result.stderr };
};
const scratch = (prefix: string): string => mkdtempSync(path.join(tmpdir(), prefix));
/** リポジトリの docs/act-results.* の中身の要約。テストの前後で比べる。 */
const published = (): Record<string, string> =>
  Object.fromEntries(["act-results.json", "act-results.md"].map((name) => [name, createHash("sha256").update(readFileSync(path.join(root, "docs", name))).digest("hex")]));
/** ディレクトリの下にあるファイルの、相対パスの一覧。 */
const filesUnder = (dir: string): string[] => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)));

test("M-82: act-benchmark は、値のない指定と、--out のない --rule を止め、公開の結果を上書きしない", () => {
  const before = published();
  const cwd = scratch("kikori-act-cwd-");
  const cache = scratch("kikori-act-cache-");
  const out = scratch("kikori-act-out-");
  try {
    // --out を付けない。止まらなければ、作業ディレクトリの docs に書く。
    const rule = node(cwd, [script("act-benchmark.mjs"), "--cache", cache, "--rule", "abc123"]);
    assert.notEqual(rule.status, 0);
    assert.match(rule.stderr, /--out/);
    // --out を付けて、--jobs の値の確かめだけが止めるようにする。
    const jobs = node(cwd, [script("act-benchmark.mjs"), "--cache", cache, "--out", out, "--jobs", "--verbose"]);
    assert.notEqual(jobs.status, 0);
    assert.match(jobs.stderr, /--jobs needs a value/);
    // どちらの実行も、結果を書いていない。
    assert.deepEqual(filesUnder(cwd).filter((name) => /act-results\./.test(name)), []);
    assert.deepEqual(filesUnder(out), []);
  } finally {
    for (const dir of [cwd, cache, out]) rmSync(dir, { recursive: true, force: true });
  }
  assert.deepEqual(published(), before, "リポジトリの docs/act-results.* が変わった");
});

interface ActCase {
  id: string;
}
interface ActRule {
  id: string;
  judgedExperimental: boolean;
  cases: ActCase[];
}
interface ActResults {
  rules: ActRule[];
}

/** 判定した規則のテストケースを、判定の答えがあるものと、ないものとに数える。報告の数え方を、データから計算する。 */
const countJudged = (data: ActResults): { rules: number; judged: number; unjudged: number } => {
  const judgments = (JSON.parse(readFileSync(path.join(root, "docs", "act-judgments.json"), "utf8")) as { rules: Record<string, Record<string, string>> }).rules;
  const rules = data.rules.filter((r) => r.judgedExperimental);
  const answered = rules.flatMap((r) => r.cases.map((c) => judgments[r.id]?.[c.id] !== undefined));
  return { rules: rules.length, judged: answered.filter(Boolean).length, unjudged: answered.filter((a) => !a).length };
};

/** 結果のファイルから、報告の Markdown を作り直す。 */
const reportFrom = (data: ActResults): string => {
  const out = scratch("kikori-act-out-");
  try {
    writeFileSync(path.join(out, "act-results.json"), JSON.stringify(data));
    const result = node(out, [script("act-benchmark.mjs"), "--report-only", "--out", out]);
    assert.equal(result.status, 0, result.stderr);
    return readFileSync(path.join(out, "act-results.md"), "utf8");
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
};

test("M-81、M-85: act-benchmark の報告は、AAA で測ったことと、判定していない SVG と XML のケースの数を書く", () => {
  const before = published();
  const data = JSON.parse(readFileSync(path.join(root, "docs", "act-results.json"), "utf8")) as ActResults;
  const expected = countJudged(data);
  const page = reportFrom(data);
  assert.match(page, /with the target level set to AAA/);
  // 以前は、判定していないケースも含めた数を、判定した数として書いていた。
  const judged = /It judged (\d+) test cases from (\d+) rules\.( The other (\d+) test cases of those rules are SVG or XML documents)?/.exec(page);
  assert.ok(judged, "判定したケースの数");
  assert.equal(Number(judged[1]), expected.judged);
  assert.equal(Number(judged[2]), expected.rules);
  assert.equal(judged[4] === undefined ? 0 : Number(judged[4]), expected.unjudged);

  // 判定の答えがないケースを、判定した規則に 2 件足す。報告は、その 2 件を判定していない側に数える。
  const rule = data.rules.find((r) => r.judgedExperimental);
  assert.ok(rule, "判定した規則がない");
  const template = rule.cases[0]!;
  rule.cases.push({ ...template, id: "a7-unjudged-1" }, { ...template, id: "a7-unjudged-2" });
  const added = reportFrom(data);
  assert.ok(added.includes(`It judged ${expected.judged} test cases from ${expected.rules} rules. The other ${expected.unjudged + 2} test cases of those rules are SVG or XML documents`), added);
  assert.deepEqual(published(), before, "リポジトリの docs/act-results.* が変わった");
});

test("M-84: operated ベンチマークの報告は、not_checked を「なし (正しい)」と数えない", () => {
  const out = scratch("kikori-operated-out-");
  try {
    copyFileSync(path.join(root, "docs", "operated-results.json"), path.join(out, "operated-results.json"));
    const result = node(out, [script("operated-benchmark.mjs"), "--report-only", "--out", out]);
    assert.equal(result.status, 0, result.stderr);
    const page = readFileSync(path.join(out, "operated-results.md"), "utf8");
    assert.match(page, /\| Not checked \|/);
    assert.match(page, /not checked \(left open\)/);
    // 期待が不適合で、見つけたとも見逃したとも数えないページには、判定を求めたものと、調べなかったものがある。
    assert.match(page, /neither found nor missed is one where kikori asked for a judgment or did not check the criterion\./);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
