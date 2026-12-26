import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

/**
 * 検査の中で、文字や名前をページから直接読んでいないことを確かめる。
 * textContent や innerText は、部品が開いた shadow root に描く文字と、slot に入った文字を読まない。
 * document.getElementById は、shadow root の中の aria-labelledby の参照先を見つけない。
 * 代わりに packages/core/src/web/readers.ts の関数 (wordsOf、shownWords、accessibleName、referencedBy など) を使う。
 *
 * shadow root と slot の境界のたどり方 (dom.ts) と、切り取られて見えないか、操作できないかの決まり (boxes.ts) も、同じように確かめる。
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

const FORBIDDEN_WALKS: [string, RegExp][] = [
  // slot と shadow root のホストへ出る処理。dom.ts の flatParent、flatClosest、flatContains、pageParent を使う。
  ["assignedSlot", /\bassignedSlot\b/g],
  ["shadow host", /\bShadowRoot\b[^\n]*\.host\b/g],
  // " >> " でつないだセレクタを要素に戻す処理。dom.ts の find を使う。
  ["split selector", /split\(["'`] >> ["'`]\)/g],
];
const FORBIDDEN_BOXES: [string, RegExp][] = [
  // inert の中か。closest は slot の外へ出ない。boxes.ts の isInert、isUnexposed を使う。
  ["[inert]", /\[inert\b/g],
  // clip、clip-path、contain: paint の切り取り。boxes.ts の cutAway、hiddenByClip、visiblePart、paintContains を使う。
  ["clip shape", /\^(?:rect|inset)\\\(/g],
  ["paint containment", /\bpaint\|/g],
  // 色の不透明度。boxes.ts の alphaOf を使う。
  ["color alpha", /\^rgba\\\(/g],
];

/** 読む関数そのものを置くファイル */
const READERS = new Set(["readers.ts", "helpers.ts", "dom.ts"]);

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
const ALLOWED_WALKS: typeof ALLOWED = [
  { file: "checks/axe.ts", what: "split selector", count: 1, why: "axe-core が返す道筋を扱うだけで、要素を探さない" },
  { file: "checks/links.ts", what: "assignedSlot", count: 1, why: "slot に入ったリンクかを見るだけで、たどらない" },
  { file: "forms.ts", what: "shadow host", count: 1, why: "送信ボタンを描く部品のホストから名前を読む" },
  { file: "language.ts", what: "shadow host", count: 1, why: "いちばん外側のホストを求める。slot は通らない" },
  { file: "pointerOnly.ts", what: "split selector", count: 1, why: "閉じた shadow root のホストまでの道筋を取り出す" },
  { file: "readers.ts", what: "shadow host", count: 1, why: "lang 属性は、slot ではなく、もとの木の親から受け継ぐ" },
];
const ALLOWED_BOXES: typeof ALLOWED = [{ file: "checks/extraReviews.ts", what: "[inert]", count: 1, why: "フレームの中には、共通の関数を入れていない" }];

/** コメントを除く。文字列の中の // (URL) を残すため、行の途中のコメントは、前が空白のときだけ除く。 */
const withoutComments = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

const count = (source: string, patterns = FORBIDDEN): Map<string, number> => {
  const code = withoutComments(source);
  return new Map(patterns.map(([what, pattern]) => [what, code.match(pattern)?.length ?? 0] as const).filter(([, n]) => n > 0));
};

const GUARDS = [
  { name: "checks read text and names only through readers.ts", patterns: FORBIDDEN, owners: READERS, allowed: ALLOWED, use: "read text and names with window.__kikori (readers.ts)" },
  { name: "checks cross shadow roots and slots only through dom.ts", patterns: FORBIDDEN_WALKS, owners: new Set(["dom.ts"]), allowed: ALLOWED_WALKS, use: "walk the page with window.__kikori (dom.ts)" },
  { name: "checks decide what is hidden, cut or inert only through boxes.ts", patterns: FORBIDDEN_BOXES, owners: new Set(["boxes.ts"]), allowed: ALLOWED_BOXES, use: "ask window.__kikori (boxes.ts)" },
];
for (const { name, patterns, owners, allowed, use } of GUARDS)
  test(name, () => {
    // テストは dist/test からも動くので、リポジトリの根から探す。
    const root = join(process.cwd(), "packages/core/src/web");
    const files = readdirSync(root, { recursive: true, encoding: "utf8" })
      .map((file) => file.replaceAll("\\", "/"))
      .filter((file) => file.endsWith(".ts") && !owners.has(file));
    assert.ok(files.length > 30, "the source files were not found");
    const found = files.flatMap((file) => [...count(readFileSync(join(root, file), "utf8"), patterns)].map(([what, n]) => `${file}: ${what} x${n}`)).sort();
    assert.deepEqual(
      found,
      allowed.map(({ file, what, count: n }) => `${file}: ${what} x${n}`).sort(),
      `${use}. If doing it directly is really needed, add it to the allowed list with the reason`,
    );
  });

test("the guard notices direct reads and ignores comments", () => {
  assert.deepEqual([...count("const a = el.textContent; // innerText\n/* nodeValue */ el.getAttribute(\"aria-labelledby\");")], [["textContent", 1], ["aria-labelledby", 1]]);
  assert.deepEqual([...count('const url = "https://example.com/innerText";')], [["innerText", 1]]);
});

test("the guard notices hand-written walks and visibility rules", () => {
  assert.deepEqual([...count("const up = root instanceof ShadowRoot ? root.host : node.assignedSlot;", FORBIDDEN_WALKS)], [["assignedSlot", 1], ["shadow host", 1]]);
  assert.deepEqual([...count("el.closest(\"[inert], [aria-hidden='true']\")", FORBIDDEN_BOXES)], [["[inert]", 1]]);
  assert.deepEqual([...count("/^inset\\(([^)]*)\\)$/.exec(style.clipPath)", FORBIDDEN_BOXES)], [["clip shape", 1]]);
});
