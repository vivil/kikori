import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { type IncomingMessage, type ServerResponse, createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

// テストは dist/test から動く。リポジトリの根は 2 つ上。
const root = fileURLToPath(new URL("../../", import.meta.url));
const script = (name: string): string => path.join(root, "scripts", name);
const scratch = (prefix: string): string => mkdtempSync(path.join(tmpdir(), prefix));
const node = (cwd: string, args: string[], env: NodeJS.ProcessEnv = process.env): { status: number | null; stdout: string; stderr: string } => {
  const result = spawnSync(process.execPath, args, { cwd, encoding: "utf8", timeout: 300_000, env });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
};
/** リポジトリの docs/ にあるベンチマークの結果の要約。テストの前後で比べ、書き換えていないことを確かめる。 */
const published = (): Record<string, string> =>
  Object.fromEntries(
    ["act-results.json", "act-results.md", "operated-results.json", "operated-results.md", "act-judgments.json"].map((name) => [
      name,
      createHash("sha256").update(readFileSync(path.join(root, "docs", name))).digest("hex"),
    ]),
  );

type Range = { start: number; end: number } | "unsatisfiable" | null;
interface CacheServer {
  HttpError: new (message: string, status: number) => Error;
  optionReader: (args: string[]) => (name: string, fallback: string | null) => string | null;
  requestPath: (url: string) => string | null;
  originUrl: (origin: string, urlPath: string) => string;
  cachePath: (cache: string, urlPath: string) => string;
  curlStatus: (error: unknown) => number;
  existingFile: (file: string, urlPath: string) => string;
  byteRange: (header: string | undefined, length: number) => Range;
  maskExampleTitle: (file: string, body: Buffer) => Buffer;
  cacheHandler: (options: { find: (urlPath: string) => Promise<string> | string; transform?: (file: string, body: Buffer) => Buffer }) => (request: IncomingMessage, response: ServerResponse) => Promise<void>;
  contentType: (file: string) => string;
  inIndexOrder: <T extends { id: string }>(cases: T[], index: { testcaseId: string }[]) => T[];
}
const helper = async (): Promise<CacheServer> => (await import(pathToFileURL(script("lib/act-cache-server.mjs")).href)) as CacheServer;

test("19 L1、L5: ACT のファイルを取りにいく URL は、パスの区切りごとに符号化し直し、値のないオプションを止める", async () => {
  const h = await helper();
  // 以前は復号したパスをそのまま curl に渡し、? や # や空白で別の URL を取っていた。[ と { は curl がパターンとして読んでいた。
  assert.equal(h.originUrl("https://www.w3.org", "/WAI/a b/c?d#e%f[1]{2}.html"), "https://www.w3.org/WAI/a%20b/c%3Fd%23e%25f%5B1%5D%7B2%7D.html");
  assert.equal(h.originUrl("https://www.w3.org", "/WAI/content-assets/wcag-act-rules/testcases.json"), "https://www.w3.org/WAI/content-assets/wcag-act-rules/testcases.json");
  assert.equal(h.requestPath("/a%20b/c.html?x=1"), "/a b/c.html");
  assert.equal(h.requestPath("/%zz"), null);
  const option = h.optionReader(["--out", "--sheet", "--cache"]);
  assert.throws(() => option("--out", null), /--out needs a value/);
  assert.throws(() => option("--cache", null), /--cache needs a value/);
  assert.equal(option("--jobs", "4"), "4");
});

test("19 L2: 範囲の要求は、本体の後ろから始まるなら 416 にし、終わりを本体の長さに切り詰める", async () => {
  const h = await helper();
  assert.deepEqual(h.byteRange("bytes=10-20", 100), { start: 10, end: 20 });
  assert.deepEqual(h.byteRange("bytes=90-200", 100), { start: 90, end: 99 });
  assert.deepEqual(h.byteRange("bytes=0-", 100), { start: 0, end: 99 });
  assert.deepEqual(h.byteRange("bytes=-10", 100), { start: 90, end: 99 });
  assert.deepEqual(h.byteRange("bytes=-500", 100), { start: 0, end: 99 });
  // 以前は 206 に「bytes 100-99/100」のような壊れた Content-Range を付けて返していた。
  assert.equal(h.byteRange("bytes=100-", 100), "unsatisfiable");
  assert.equal(h.byteRange("bytes=150-160", 100), "unsatisfiable");
  assert.equal(h.byteRange("bytes=-0", 100), "unsatisfiable");
  assert.equal(h.byteRange("bytes=0-", 0), "unsatisfiable");
  // 扱わない形と、誤った範囲は無視して、全体を 200 で返す (RFC 9110 は、無視してよいとする)。
  assert.equal(h.byteRange(undefined, 100), null);
  assert.equal(h.byteRange("bytes=5-3", 100), null);
  assert.equal(h.byteRange("bytes=0-1,5-6", 100), null);
  assert.equal(h.byteRange("items=0-1", 100), null);
});

test("19 L3: curl の失敗は、元のサーバーにないファイルだけを 404 にし、ほかは 502 にする", async () => {
  const h = await helper();
  assert.equal(h.curlStatus({ code: 22, stdout: "404" }), 404);
  assert.equal(h.curlStatus({ code: 22, stdout: "410" }), 404);
  assert.equal(h.curlStatus({ code: 22, stdout: "503" }), 502);
  // 名前を引けない、つながらないなど、HTTP の答えがない失敗。
  assert.equal(h.curlStatus({ code: 6, stdout: "000" }), 502);
  assert.equal(h.curlStatus(new Error("spawn curl ENOENT")), 502);
});

test("19 L18: 並べて動かしたケースを、索引の順に戻す", async () => {
  const h = await helper();
  const index = [{ testcaseId: "c" }, { testcaseId: "a" }, { testcaseId: "b" }];
  assert.deepEqual(
    h.inIndexOrder([{ id: "b" }, { id: "x" }, { id: "a" }, { id: "c" }], index).map((c) => c.id),
    ["c", "a", "b", "x"],
  );
  // 同じケースの id が、索引の後ろで別の規則にもう一度出る。最初の位置を使う。
  assert.deepEqual(
    h.inIndexOrder([{ id: "b" }, { id: "a" }], [{ testcaseId: "a" }, { testcaseId: "b" }, { testcaseId: "a" }]).map((c) => c.id),
    ["a", "b"],
  );
});

/** キャッシュのフォルダーから返すサーバーを立て、path に要求を送る。 */
async function serve(h: CacheServer, cache: string, find: (urlPath: string) => Promise<string> | string, requests: { path: string; range?: string }[]) {
  const server = createServer(h.cacheHandler({ find, transform: h.maskExampleTitle }));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  try {
    const answers = [];
    for (const request of requests) {
      const response = await fetch(`http://127.0.0.1:${port}${request.path}`, { headers: request.range ? { range: request.range } : {} });
      answers.push({ status: response.status, type: response.headers.get("content-type"), range: response.headers.get("content-range"), body: await response.text() });
    }
    return answers;
  } finally {
    server.close();
  }
}

test("20 L9、L10、19 L3: 壊れた % で落ちず、XHTML を XHTML として返して題名を隠し、失敗ごとに状態コードを分ける", async () => {
  const h = await helper();
  const cache = scratch("kikori-a8-l4-cache-");
  const errors: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => void errors.push(args.join(" "));
  try {
    writeFileSync(path.join(cache, "case.xhtml"), '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Failed Example 2</title></head><body/></html>');
    writeFileSync(path.join(cache, "case.html"), "<title> Passed Example 1 </title><p>x</p>");
    writeFileSync(path.join(cache, "captions.vtt"), "WEBVTT\n");
    writeFileSync(path.join(cache, "video.bin"), Buffer.alloc(100, 1));
    mkdirSync(path.join(cache, "folder"));
    const find = (urlPath: string): string => {
      if (urlPath === "/upstream-error") throw new h.HttpError("upstream answered 503", 502);
      if (urlPath === "/broken") throw new Error("unexpected");
      return h.existingFile(h.cachePath(cache, urlPath), urlPath);
    };
    const [malformed, xhtml, html, vtt, missing, folder, escape, upstream, broken, partial, beyond] = await serve(h, cache, find, [
      { path: "/%zz" },
      { path: "/case.xhtml" },
      { path: "/case.html" },
      { path: "/captions.vtt" },
      { path: "/missing.html" },
      { path: "/folder" },
      { path: "/..%2Foutside.html" },
      { path: "/upstream-error" },
      { path: "/broken" },
      { path: "/video.bin", range: "bytes=90-200" },
      { path: "/video.bin", range: "bytes=100-" },
    ]);
    // 以前の act-judge-sheet は、壊れた % で decodeURIComponent が投げ、サーバーごと落ちていた。
    assert.equal(malformed!.status, 400);
    // 以前は .xhtml を application/octet-stream で返し、題名を隠すのは .html だけだった。
    assert.equal(xhtml!.status, 200);
    assert.equal(xhtml!.type, "application/xhtml+xml");
    assert.match(xhtml!.body, /<title>Example<\/title>/);
    assert.doesNotMatch(xhtml!.body, /Failed Example/);
    assert.match(html!.body, /<title>Example<\/title>/);
    assert.equal(vtt!.type, "text/vtt");
    assert.equal(missing!.status, 404);
    assert.equal(folder!.status, 404);
    assert.equal(escape!.status, 403);
    // 以前の act-benchmark は、どの失敗も 404 にしていた。
    assert.equal(upstream!.status, 502);
    assert.equal(broken!.status, 500);
    assert.ok(errors.some((line) => line.startsWith("502 /upstream-error")), errors.join("\n"));
    assert.ok(errors.some((line) => line.startsWith("500 /broken")), errors.join("\n"));
    assert.equal(partial!.status, 206);
    assert.equal(partial!.range, "bytes 90-99/100");
    assert.equal(partial!.body.length, 10);
    assert.equal(beyond!.status, 416);
    assert.equal(beyond!.range, "bytes */100");
  } finally {
    console.error = original;
    rmSync(cache, { recursive: true, force: true });
  }
});

test("20 L11: act-judge-sheet は、規則と達成基準のない呼び出しと、値のない --out を、何も書かずに止める", () => {
  const before = published();
  const cwd = scratch("kikori-a8-l4-cwd-");
  try {
    const noCriterion = node(cwd, [script("act-judge-sheet.mjs"), "abc123", "--out", "out"]);
    assert.notEqual(noCriterion.status, 0);
    assert.match(noCriterion.stderr, /Usage: node scripts\/act-judge-sheet\.mjs <ruleId> <criterion/);
    // 以前は「--sheet」という名前のフォルダーに書こうとした。
    const noOut = node(cwd, [script("act-judge-sheet.mjs"), "abc123", "1.1.1", "--out", "--sheet"]);
    assert.notEqual(noOut.status, 0);
    assert.match(noOut.stderr, /--out needs a value/);
    assert.equal(existsSync(path.join(cwd, "--sheet")), false);
    assert.equal(existsSync(path.join(cwd, "out")), false);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
  assert.deepEqual(published(), before, "リポジトリの docs/ の結果が変わった");
});

interface ActCase {
  id: string;
  title: string;
  expected: string;
  kikori: string;
}
interface ActRule {
  id: string;
  judged: boolean;
  judgedExperimental: boolean;
  cases: ActCase[];
}
interface ActResults {
  kikori: string;
  rules: ActRule[];
}

/** 結果のファイルから、act-benchmark の報告を作り直す。 */
const actReport = (data: ActResults): string => {
  const out = scratch("kikori-a8-l4-act-");
  try {
    writeFileSync(path.join(out, "act-results.json"), JSON.stringify(data));
    const result = node(out, [script("act-benchmark.mjs"), "--report-only", "--out", out]);
    assert.equal(result.status, 0, result.stderr);
    return readFileSync(path.join(out, "act-results.md"), "utf8");
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
};

test("19 L18: act-benchmark の報告は、1 回の実行で見た事実を固定の文で書かず、結果から書く", () => {
  const before = published();
  const data = JSON.parse(readFileSync(path.join(root, "docs", "act-results.json"), "utf8")) as ActResults;
  const inapplicable = data.rules.flatMap((r) => r.cases.filter((c) => c.expected === "failed" && c.kikori === "inapplicable").map((c) => `(${r.id}, ${c.title})`));
  const media = data.rules.filter((r) => r.judgedExperimental && !r.judged).length;
  const word = (n: number): string => ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"][n] ?? String(n);
  const page = actReport(data);
  // 以前は 4b1c6c と d0f69e の 2 件だけを固定の文で書き、akn7bn を落としていた。
  for (const each of inapplicable) assert.ok(page.includes(each), each);
  const sentence =
    inapplicable.length === 0
      ? "kikori's automatic column calls none of the expected failures inapplicable"
      : inapplicable.length === 1
        ? "kikori's automatic column says inapplicable for this expected failure"
        : `kikori's automatic column says inapplicable for these ${inapplicable.length} expected failures`;
  assert.ok(page.includes(sentence), page);
  assert.ok(page.includes(`The ${word(media)} rule`), "メディアの規則の数");
  assert.doesNotMatch(page, /are now allowed/);
  assert.doesNotMatch(page, /All rules were judged with the current material/);
  assert.doesNotMatch(page, /replace earlier ones that combined several runs/);
  // 判断した日と版は act-judgments.json の about から読む。測った版と違えば、そう書く。
  assert.match(page, /The rules were judged on \d{4}-\d{2}-\d{2} from the material of kikori \d+\.\d+\.\d+/);
  // flashes は既定で動く検査になり、--experimental の一覧から外れた。
  assert.doesNotMatch(page, /flashes/);

  // 自動の列が該当なしとした期待どおりの不適合を、なくす。メディアの規則を 1 つ、判断した規則に移す。測った版を変える。
  for (const rule of data.rules) for (const c of rule.cases) if (c.expected === "failed" && c.kikori === "inapplicable") c.kikori = "failed";
  const moved = data.rules.find((r) => r.judgedExperimental && !r.judged);
  assert.ok(moved, "メディアの規則がない");
  moved.judged = true;
  data.kikori = "99.0.0";
  const changed = actReport(data);
  assert.ok(changed.includes("kikori's automatic column calls none of the expected failures inapplicable"), changed);
  assert.ok(changed.includes(`The ${word(media - 1)} rule`), "メディアの規則の数が、結果に合わせて変わる");
  assert.match(changed, /The automatic columns were measured with kikori 99\.0\.0, whose material can differ\./);
  assert.deepEqual(published(), before, "リポジトリの docs/ の結果が変わった");
});

/** 結果のファイルから、operated-benchmark の報告を作り直す。 */
const operatedReport = (data: unknown): string => {
  const out = scratch("kikori-a8-l4-operated-");
  try {
    writeFileSync(path.join(out, "operated-results.json"), JSON.stringify(data));
    const result = node(out, [script("operated-benchmark.mjs"), "--report-only", "--out", out]);
    assert.equal(result.status, 0, result.stderr);
    return readFileSync(path.join(out, "operated-results.md"), "utf8");
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
};

test("20 L4、L5、L6、L8: operated の報告は、axe の列、同時の数、誤り、実験的な検査の一覧を正しく書く", () => {
  const before = published();
  const data = JSON.parse(readFileSync(path.join(root, "docs", "operated-results.json"), "utf8")) as {
    jobs?: number;
    experimental: string[];
    cases: { id: string; disputed?: string; kikori: { outcome: string } }[];
  };
  // 同時の数を記録する前に書いた結果として読ませる。
  delete data.jobs;
  const page = operatedReport(data);
  // 以前は、記録のない同時の数を、このスクリプトの既定の 3 として書いていた。
  assert.match(page, /How many pages were audited at the same time was not recorded\./);
  assert.doesNotMatch(page, /3 pages were audited at the same time/);
  // 以前は、axe-core だけの列を「同じ監査から、操作する検査を除いたもの」と書いていた。
  assert.match(page, /The axe-core column is axe-core as shipped, run on its own with its default rules/);
  assert.doesNotMatch(page, /shows what the same audit finds/);
  // 誤りの列があり、見逃しの一覧の見出しが誤りも含むと書く。
  assert.match(page, /\| Errors \(of \d+\) \|/);
  assert.match(page, /or could not audit the page \(error\)\./);
  assert.match(page, /Only "missed", "false alarm" and "error" are in bold\./);
  // states は実験的な検査ではなく、flashes は名前を挙げても何も変えない。
  assert.match(page, /the check `states`, which is not experimental but runs only when kikori is started with `--states`/);
  assert.doesNotMatch(page, /`flashes`/);

  data.jobs = 1;
  const counted = data.cases.find((entry) => !entry.disputed);
  assert.ok(counted);
  counted.kikori = { outcome: "error" };
  const changed = operatedReport(data);
  assert.match(changed, /1 page was audited at the same time/);
  assert.match(changed, /\| kikori \|[^\n]*\| 1 \|\n/);
  assert.ok(changed.includes(`[${counted.id}]`), "誤りのページが、見逃しと誤報の一覧に載る");
  assert.deepEqual(published(), before, "リポジトリの docs/ の結果が変わった");
});

test("20 L7: operated-benchmark は、誤った --jobs、値のない --out、--out のない --case を止める", () => {
  const before = published();
  const cwd = scratch("kikori-a8-l4-cwd-");
  const out = scratch("kikori-a8-l4-out-");
  try {
    const zero = node(cwd, [script("operated-benchmark.mjs"), "--jobs", "0", "--out", out]);
    assert.notEqual(zero.status, 0);
    assert.match(zero.stderr, /--jobs must be a whole number from 1 to 32, not 0/);
    const trailing = node(cwd, [script("operated-benchmark.mjs"), "--case", "1.4.4", "--out"]);
    assert.notEqual(trailing.status, 0);
    assert.match(trailing.stderr, /--out needs a value/);
    const partial = node(cwd, [script("operated-benchmark.mjs"), "--case", "1.4.4"]);
    assert.notEqual(partial.status, 0);
    assert.match(partial.stderr, /--case runs some cases only/);
    assert.equal(existsSync(path.join(cwd, "docs")), false);
  } finally {
    for (const dir of [cwd, out]) rmSync(dir, { recursive: true, force: true });
  }
  assert.deepEqual(published(), before, "リポジトリの docs/ の結果が変わった");
});

test("20 L7、L8: operated-benchmark は、シェルの KIKORI_* を持ち込まず、空白を含むケースのパスを符号化して開く", () => {
  // スクリプトを、ケースが 1 つだけのマニフェストと一緒に一時フォルダーへ写して動かす。
  const dir = scratch("kikori-a8-l4-operated-");
  const out = path.join(dir, "out");
  try {
    mkdirSync(path.join(dir, "scripts"), { recursive: true });
    mkdirSync(path.join(dir, "benchmarks", "operated", "cases"), { recursive: true });
    copyFileSync(script("operated-benchmark.mjs"), path.join(dir, "scripts", "operated-benchmark.mjs"));
    writeFileSync(
      path.join(dir, "benchmarks", "operated", "manifest-default.json"),
      JSON.stringify([
        {
          id: "1.1.1-pass-plain-page",
          file: "cases/a8-l4 plain page.html",
          criterion: "1.1.1",
          level: "A",
          expected: "pass",
          title: "A plain page with text only",
          basis: "G73",
          why: "The page has no non-text content, so there is nothing that needs a text alternative.",
          how_to_observe: "Open the page and read it.",
        },
      ]),
    );
    writeFileSync(path.join(dir, "benchmarks", "operated", "cases", "a8-l4 plain page.html"), '<!doctype html>\n<html lang="en">\n<head><title>Plain page</title></head>\n<body><main><h1>Plain page</h1><p>Hello.</p></main></body>\n</html>\n');
    symlinkSync(path.join(root, "dist"), path.join(dir, "dist"), "dir");
    symlinkSync(path.join(root, "node_modules"), path.join(dir, "node_modules"), "dir");
    // ないファイルを指すログイン状態。以前はこれを持ち込み、どのページも開けずに error になった。
    const env = { ...process.env, KIKORI_STORAGE_STATE: path.join(dir, "missing-storage-state.json"), KIKORI_EXPERIMENTAL: "media" };
    const result = node(dir, [path.join(dir, "scripts", "operated-benchmark.mjs"), "--out", out, "--jobs", "1"], env);
    assert.equal(result.status, 0, result.stderr);
    const written = JSON.parse(readFileSync(path.join(out, "operated-results.json"), "utf8")) as {
      jobs: number;
      experimental: string[];
      optional: string[];
      cases: { id: string; kikori: { outcome: string; status?: string }; experimental: { outcome: string } }[];
    };
    const plain = written.cases[0];
    assert.ok(plain);
    assert.notEqual(plain.kikori.outcome, "error", JSON.stringify(plain.kikori));
    assert.notEqual(plain.experimental.outcome, "error", JSON.stringify(plain.experimental));
    assert.equal(written.jobs, 1);
    assert.ok(!written.experimental.includes("flashes") && !written.experimental.includes("states") && !written.experimental.includes("site-scope"), JSON.stringify(written.experimental));
    assert.deepEqual(written.optional, ["states"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
