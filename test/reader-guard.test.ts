import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

/**
 * 検査の中で、文字や名前をページから直接読んでいないことを確かめる。
 * textContent や innerText は、部品が開いた shadow root に描く文字と、slot に入った文字を読まない。
 * document.getElementById は、shadow root の中の aria-labelledby の参照先を見つけない。
 * 代わりに packages/core/src/web/readers.ts の関数 (wordsOf、shownWords、accessibleName、referencedBy など) を使う。
 */
const FORBIDDEN: [string, RegExp][] = [
  ["textContent", /\btextContent\b/g],
  ["innerText", /\binnerText\b/g],
  ["outerText", /\bouterText\b/g],
  ["nodeValue", /\bnodeValue\b/g],
  ["createTreeWalker", /\bcreate(?:TreeWalker|NodeIterator)\b/g],
  ["getElementById", /\bgetElementById\b/g],
  ["aria-labelledby", /getAttribute\(["'`]aria-labelledby["'`]\)/g],
];

/** 読む関数そのものを置くファイル */
const READERS = new Set(["readers.ts", "helpers.ts"]);

/** 直接読んでよい箇所。ファイル、読み方、その数と、理由。数が変わったら、理由が当てはまるかを見直す。 */
const ALLOWED: { file: string; what: string; count: number; why: string }[] = [
  { file: "closedRoots.ts", what: "nodeValue", count: 2, why: "CDP が返す DOM の写しで、ページの要素ではない" },
  { file: "page.ts", what: "getElementById", count: 1, why: "XML を表示するブラウザの画面かを、決まった id で見分ける" },
  { file: "checks/axe.ts", what: "getElementById", count: 1, why: "XML を表示するブラウザの画面かを、決まった id で見分ける" },
  { file: "secrets.ts", what: "textContent", count: 2, why: "共通の関数を入れていないフレームの中でも、欄のラベルを読む" },
  { file: "secrets.ts", what: "getElementById", count: 1, why: "同じ理由。欄と同じ shadow root の中から探す" },
  { file: "pointerOnly.ts", what: "getElementById", count: 1, why: "操作の対象を探すだけで、文字を読まない" },
  { file: "checks/extraReviews.ts", what: "textContent", count: 1, why: "フレームの中には、共通の関数を入れていない" },
  { file: "checks/extraReviews.ts", what: "innerText", count: 1, why: "フレームの中には、共通の関数を入れていない" },
  { file: "checks/extraReviews.ts", what: "getElementById", count: 1, why: "フレームの中には、共通の関数を入れていない" },
  { file: "checks/extraReviews.ts", what: "aria-labelledby", count: 1, why: "フレームの中には、共通の関数を入れていない" },
  { file: "checks/focus.ts", what: "aria-labelledby", count: 2, why: "属性の値が同じかを比べるだけで、文字を読まない" },
  { file: "checks/reflow.ts", what: "aria-labelledby", count: 1, why: "属性があるかを見るだけで、文字を読まない" },
];

/** コメントを除く。文字列の中の // (URL) を残すため、行の途中のコメントは、前が空白のときだけ除く。 */
const withoutComments = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

const count = (source: string): Map<string, number> => {
  const code = withoutComments(source);
  return new Map(FORBIDDEN.map(([what, pattern]) => [what, code.match(pattern)?.length ?? 0] as const).filter(([, n]) => n > 0));
};

test("checks read text and names only through readers.ts", () => {
  // テストは dist/test からも動くので、リポジトリの根から探す。
  const root = join(process.cwd(), "packages/core/src/web");
  const files = readdirSync(root, { recursive: true, encoding: "utf8" })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file.endsWith(".ts") && !READERS.has(file));
  assert.ok(files.length > 30, "the source files were not found");
  const found = files.flatMap((file) => [...count(readFileSync(join(root, file), "utf8"))].map(([what, n]) => `${file}: ${what} x${n}`)).sort();
  assert.deepEqual(
    found,
    ALLOWED.map(({ file, what, count: n }) => `${file}: ${what} x${n}`).sort(),
    "read text and names with window.__kikori (readers.ts). If a direct read is really needed, add it to ALLOWED with the reason",
  );
});

test("the guard notices direct reads and ignores comments", () => {
  assert.deepEqual([...count("const a = el.textContent; // innerText\n/* nodeValue */ el.getAttribute(\"aria-labelledby\");")], [["textContent", 1], ["aria-labelledby", 1]]);
  assert.deepEqual([...count('const url = "https://example.com/innerText";')], [["innerText", 1]]);
});
