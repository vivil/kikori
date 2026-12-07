import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { configure, getSettings } from "../src/config.js";
import type { CheckResult, Finding } from "../packages/core/src/types.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const original = getSettings();
const boundary = (result: CheckResult, selector: string): Finding | undefined => result.findings.find((f) => f.sc.id === "1.4.11" && f.selector === selector);

before(() => configure({ ...original, lang: "ja" }));
after(() => configure(original));

test("1.4.11: 境界だけが位置を示している入力欄は、境界が 3:1 に届かなければ不適合にする", async () => {
  const result = await checkInteraction({ url: fixture("field-boundary-bad.html") });
  const faint = boundary(result, "#faint");
  assert.equal(faint?.severity, "fail");
  assert.equal(faint?.details?.ratio, 1.36);
  assert.equal(boundary(result, "#tinted")?.severity, "fail");
});

test("1.4.11: 例外や、境界のほかの手がかりを否定できない入力欄は、理由を添えて確認に回す", async () => {
  const result = await checkInteraction({ url: fixture("field-boundary-doubt.html") });
  const expectReview = (selector: string, reason: RegExp): void => {
    const found = boundary(result, selector);
    assert.equal(found?.severity, "review", selector);
    assert.match(found?.message ?? "", reason, selector);
  };
  expectReview("#labelled", /ラベル/);
  expectReview("#hinted", /プレースホルダー/);
  expectReview("#default", /既定の見た目/);
  expectReview("#underlined", /近く/);
  expectReview("#wrapped-far", /囲む要素/);
  expectReview("#aria-off", /操作できない/);
  // disabled の欄は対象外。枠線が濃い欄には指摘がない。
  assert.equal(boundary(result, "#off"), undefined);
  assert.equal(boundary(result, "#clear"), undefined);
  assert.ok(!result.findings.some((f) => f.sc.id === "1.4.11" && f.severity === "fail"));
});

test("1.4.11: 関連付けのないラベルや説明が同じ行か少し上に見える入力欄は、不適合にしない", async () => {
  const result = await checkInteraction({ url: fixture("field-boundary-rows.html") });
  for (const selector of ["#row-name", "#below-heading", "#side-note"]) {
    const found = boundary(result, selector);
    assert.equal(found?.severity, "review", selector);
    assert.match(found?.message ?? "", /欄の近く/, selector);
  }
});
