import assert from "node:assert/strict";
import { test } from "node:test";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { criteriaOf } from "../packages/core/src/criteria.js";
import type { CheckResult, Severity } from "../packages/core/src/types.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const url = fixture("wcag22-bad.html");
const has = (result: CheckResult, sc: string, severity: Severity, selector: string): boolean =>
  result.findings.some((f) => f.sc.id === sc && f.severity === severity && f.selector === selector);

test("達成基準の一覧: 2.2 は 4.1.1 を外し、9 件を加える", () => {
  const v21 = criteriaOf("2.1").map((c) => c.id);
  const v22 = criteriaOf("2.2").map((c) => c.id);
  assert.equal(v21.length, 78);
  assert.equal(v22.length, 86);
  assert.ok(v21.includes("4.1.1") && !v22.includes("4.1.1"));
  for (const id of ["2.4.11", "2.4.12", "2.4.13", "2.5.7", "2.5.8", "3.2.6", "3.3.7", "3.3.8", "3.3.9"]) assert.ok(v22.includes(id) && !v21.includes(id), id);
  // 番号の順に並ぶ。2.4.10 のあとに 2.4.11 が来る。
  assert.deepEqual(v22.slice(v22.indexOf("2.4.9"), v22.indexOf("2.4.9") + 4), ["2.4.9", "2.4.10", "2.4.11", "2.4.12"]);
});

test("2.5.8: 24px に届かず間隔も足りないターゲットだけを不適合にする", async () => {
  const result = await checkPresentation({ url });
  assert.ok(has(result, "2.5.8", "fail", "#close-a"));
  assert.ok(has(result, "2.5.8", "fail", "#close-b"));
  // 周りに十分な間隔があるものは、例外として認められる。
  assert.ok(!result.findings.some((f) => f.sc.id === "2.5.8" && f.selector === "#lonely"));
  // 44px の基準 (AAA) では、どれも小さい。
  assert.ok(has(result, "2.5.5", "fail", "#lonely"));
});

test("2.4.12 / 2.4.13: 一部が隠れるフォーカスと、細いフォーカス表示を不適合にする", async () => {
  const result = await checkKeyboardFocus({ url });
  assert.ok(has(result, "2.4.12", "fail", "#half-covered"));
  assert.ok(!result.findings.some((f) => f.sc.id === "2.4.11"));
  // 太さ 1px の枠は、画素を測ると面積が足りない。
  assert.ok(has(result, "2.4.13", "fail", "#thin"));
  // 太さ 3px の枠は、ヘッダーに一部が隠れていても 2.4.13 では報告しない。隠れは 2.4.12 で報告している。
  assert.deepEqual(result.findings.filter((f) => f.sc.id === "2.4.13").map((f) => f.selector), ["#thin"]);
});

test("2.5.7 / 3.3.8: ドラッグで操作する要素と、認証を妨げる指定を報告する", async () => {
  const result = await checkInteraction({ url });
  assert.ok(has(result, "2.5.7", "review", "#card"));
  // 合成した貼り付けを取り消すだけでは、貼り付けもパスワード管理ツールも使えないとは言えないので、要確認にする。
  assert.ok(has(result, "3.3.8", "review", "#no-paste"));
  assert.equal(result.findings.find((f) => f.sc.id === "3.3.8" && f.selector === "#no-paste")?.details?.pasteIntercepted, true);
  assert.ok(has(result, "3.3.8", "review", "#no-fill"));
  assert.ok(has(result, "3.3.8", "review", "#captcha-box"));
  assert.ok(has(result, "3.3.9", "review", "#captcha-box"));

  // パスワードの欄がなくても、入力欄があれば、確認コードなどで認証する手順がありうる。該当しないとは推定しない。
  const plain = await checkInteraction({ url: fixture("good.html") });
  assert.ok(!plain.inapplicable?.includes("3.3.8"));
  assert.ok(!plain.checked.includes("3.3.8"));
  assert.ok(plain.checked.includes("2.5.7"));
  // 入力を受け付ける部品がひとつもなければ、認証の手順はないと推定する。
  const noFields = await checkInteraction({ url: fixture("same-window-links.html") });
  assert.ok(noFields.inapplicable?.includes("3.3.8"));
  assert.ok(noFields.inapplicable?.includes("3.3.9"));
});

test("監査: 2.2 を対象にすると新しい達成基準が判定に入り、2.1 では入らない", async () => {
  const v22 = await auditPage({ url });
  assert.equal(v22.criteria.find((c) => c.id === "2.5.8")?.status, "fail");
  assert.equal(v22.criteria.find((c) => c.id === "3.3.8")?.status, "review");
  assert.equal(v22.conformance.verdict, "nonconformant");

  const v21 = await auditPage({ url, wcag: "2.1" });
  assert.equal(v21.criteria.find((c) => c.id === "2.5.8"), undefined);
  assert.equal(v21.beyondTarget.find((c) => c.id === "2.5.8")?.status, "fail");
  assert.equal(v21.conformance.counts.fail, v21.criteria.filter((c) => c.status === "fail").length);
});
