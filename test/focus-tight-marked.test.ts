import assert from "node:assert/strict";
import { test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

test("2.4.12: 行間の詰まったリストで、隣の項目に背景や印があっても、隠れていないリンクを不適合にしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("focus-tight-marked.html") });
  assert.equal(result.data?.["completedCycle"], true);
  const obscured = result.findings.filter((f) => f.sc.id === "2.4.12" || f.sc.id === "2.4.11");
  // 本当に隠れている所だけを不適合にする。隣の項目より手前か後ろかは、背景、枠、擬似要素のどれでも見分ける。
  assert.deepEqual(
    obscured.filter((f) => f.severity === "fail").map((f) => [f.sc.id, f.selector, f.details?.["obscuredBy"]]),
    [
      ["2.4.12", "#cut-top", "#cover-top"],
      ["2.4.12", "#cut-bottom", "#cover-bottom"],
      ["2.4.12", "#cut-side", "#cover-side"],
      ["2.4.12", "#cut-tint", "#cover-tint"],
      ["2.4.12", "#cut-item", "#after-cut"],
      ["2.4.12", "#cut-pseudo", "#by-pseudo"],
      ["2.4.12", "#cut-inline-pseudo", "#by-inline-pseudo"],
      ["2.4.12", "#cut-mark", "#by-far"],
      ["2.4.12", "#cut-stuck", "#stuck"],
    ],
  );
  // 隣の行の箱が文字の端に重なり、字が欠けるかを確かめきれない所は、要確認に残す。
  const overlaps = obscured.filter((f) => f.details?.["doubt"] === "line-overlap").map((f) => [f.severity, f.selector]);
  assert.deepEqual(overlaps, [["review", "#rel1"], ["review", "#linkbg1"]]);
});
