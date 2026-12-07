import assert from "node:assert/strict";
import { test } from "node:test";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import type { CheckResult, Finding } from "../packages/core/src/types.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const of = (result: CheckResult, id: string): Finding[] => result.findings.filter((f) => f.sc.id === id);

test("1.3.5: type と合わない autocomplete の値を、要確認にする", async () => {
  const result = await checkPresentation({ url: fixture("autocomplete-mismatch.html"), motion: false });
  const found = of(result, "1.3.5");
  assert.deepEqual(found.map((f) => [f.selector, f.severity, f.details?.["type"], f.details?.["autocomplete"]]), [
    ["#mail", "review", "email", "tel"],
    ["#site", "review", "url", "name"],
    ["#second-mail", "review", "email", "bday-year"],
  ]);
  assert.match(found[0]!.message, /F107/);
  const audit = await auditPage({ url: fixture("autocomplete-mismatch.html"), motion: false });
  assert.equal(audit.criteria.find((c) => c.id === "1.3.5")?.status, "review");
});

test("1.3.5: type に合う値、値の形式だけを決める type、欄の名前でない値は、指摘にしない", async () => {
  const result = await checkPresentation({ url: fixture("autocomplete-match.html"), motion: false });
  assert.deepEqual(of(result, "1.3.5"), []);
  assert.ok(result.checked.includes("1.3.5"));
});

test("3.3.2: 見える手がかりがプレースホルダーだけの欄を、要確認にする", async () => {
  const result = await checkPresentation({ url: fixture("placeholder-only.html"), motion: false });
  const found = of(result, "3.3.2");
  assert.deepEqual(found.map((f) => [f.selector, f.severity, f.details?.["placeholder"]]), [
    ["#full-name", "review", "Full name"],
    ["#mail", "review", "E-mail address"],
    ["#voice", "review", "Your voice part"],
    // 文字のあるセルがない表。
    ["#first", "review", "First name"],
    ["#last", "review", "Last name"],
    // レイアウト用の表。フォームの全体がひとつのセルに入っている。
    ["#city", "review", "City"],
    ["#country", "review", "Country"],
  ]);
  // aria-label は支援技術に伝わる名前で、画面には見えない。
  assert.match(found[1]!.message, /入力を始めると消えます/);
  assert.match(found[1]!.message, /axe/);
  const audit = await auditPage({ url: fixture("placeholder-only.html"), motion: false });
  const row = audit.criteria.find((c) => c.id === "3.3.2")!;
  assert.equal(row.status, "review");
  assert.equal(row.fail, 0);
});

test("3.3.2: ラベル、そばの文章、隣のボタンが見えている欄は、プレースホルダーがあっても指摘にしない", async () => {
  const result = await checkPresentation({ url: fixture("placeholder-labelled.html"), motion: false });
  assert.deepEqual(of(result, "3.3.2"), []);
  // 内容を見た判断は、これまでどおり求める。
  assert.ok(result.needsJudgment?.includes("3.3.2"));
  const audit = await auditPage({ url: fixture("placeholder-labelled.html"), motion: false });
  assert.equal(audit.criteria.find((c) => c.id === "3.3.2")?.status, "needs_judgment");
});

test("3.3.2: 欄がひとつだけのページでは、欄の上の見出しを手がかりに数える", async () => {
  const result = await checkPresentation({ url: fixture("placeholder-single.html"), motion: false });
  assert.deepEqual(of(result, "3.3.2"), []);
});

test("3.3.2: 表、定義リスト、グループ、並んだ欄、アイコンが欄を示していれば、指摘にしない", async () => {
  const result = await checkPresentation({ url: fixture("placeholder-layouts.html"), motion: false });
  // 見出しのセルの幅が広い表、列の見出し、離れた dt、legend、3 つに分けた欄、ボタンでない虫眼鏡。
  assert.deepEqual(of(result, "3.3.2"), []);
  assert.ok(result.needsJudgment?.includes("3.3.2"));
});

test("3.3.2: 長いページの終わりにある欄でも、そばの文章を見つける。欄がひとつだけのフォームでは、上の見出しを数える", async () => {
  const result = await checkPresentation({ url: fixture("placeholder-long.html"), motion: false });
  assert.deepEqual(of(result, "3.3.2"), []);
  assert.ok(!(result.notes ?? []).some((note) => /プレースホルダー/.test(note)));
});
