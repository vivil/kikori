import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// テストは dist/test から動く。リポジトリの根は 2 つ上。
const root = fileURLToPath(new URL("../../", import.meta.url));

test("M-88: operated-benchmark は、空白や日本語を含むパスの下でもマニフェストを読める", () => {
  // URL の pathname のままパスを作ると、空白や日本語が %20 などのままになり、存在しないフォルダーを読もうとする。
  // スクリプトとマニフェストを、空白と日本語を含む名前のフォルダーへ写して動かす。
  const dir = path.join(tmpdir(), `kikori m88 テスト-${process.pid}`);
  const out = path.join(dir, "out");
  try {
    mkdirSync(path.join(dir, "scripts"), { recursive: true });
    mkdirSync(path.join(dir, "benchmarks", "operated", "cases"), { recursive: true });
    copyFileSync(path.join(root, "scripts", "operated-benchmark.mjs"), path.join(dir, "scripts", "operated-benchmark.mjs"));
    writeFileSync(
      path.join(dir, "benchmarks", "operated", "manifest-default.json"),
      JSON.stringify([
        {
          id: "1.1.1-pass-plain-page",
          file: "cases/plain.html",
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
    writeFileSync(
      path.join(dir, "benchmarks", "operated", "cases", "plain.html"),
      "<!doctype html>\n<html lang=\"en\">\n<head><title>Plain page</title></head>\n<body><p>Hello.</p></body>\n</html>\n",
    );
    symlinkSync(path.join(root, "dist"), path.join(dir, "dist"), "dir");
    symlinkSync(path.join(root, "node_modules"), path.join(dir, "node_modules"), "dir");
    const result = spawnSync(process.execPath, [path.join(dir, "scripts", "operated-benchmark.mjs"), "--out", out], {
      encoding: "utf8",
      timeout: 300_000,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(existsSync(path.join(out, "operated-results.json")), "結果の JSON が書かれる");
    // ケースのページが本当に届いて検査されたことも確かめる。サーバーが 404 を返すと、
    // 終了コードは 0 のままで、ケースの結果だけが error になる (M-88 の直しで一度起きた)。
    const written = JSON.parse(readFileSync(path.join(out, "operated-results.json"), "utf8")) as {
      cases: { id: string; kikori: { outcome: string } }[];
    };
    const plain = written.cases.find((entry) => entry.id === "1.1.1-pass-plain-page");
    assert.ok(plain, "ケースの結果が書かれる");
    assert.notEqual(plain.kikori.outcome, "error", JSON.stringify(plain.kikori));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
