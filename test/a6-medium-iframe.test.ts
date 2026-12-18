import assert from "node:assert/strict";
import { test } from "node:test";
import { checkExtraReviews } from "../packages/core/src/web/checks/extraReviews.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

test("M-09: iframe の中の自動再生とフォームで、1.4.2 を調べたことや 3.3.x の該当なしにしない", async () => {
  const result = await checkPresentation({ url: fixture("a6-iframe-page.html") });
  assert.ok(!result.checked.includes("1.4.2"));
  for (const id of ["3.3.1", "3.3.2", "3.3.3", "3.3.5"]) assert.ok(!result.inapplicable?.includes(id), id);
});

test("M-10: iframe のセレクタを、兄弟の中の位置で作る", async () => {
  const result = await checkExtraReviews({ url: fixture("a6-iframe-frames.html") });
  const finding = result.findings.find((f) => f.sc.id === "4.1.2");
  const frames = (finding?.details?.frames as { selector: string; url: string }[]) ?? [];
  assert.equal(frames.length, 2, JSON.stringify(result.findings));
  for (const frame of frames) {
    assert.ok(!/^iframe:nth-of-type\(\d+\)$/.test(frame.selector), frame.selector);
    assert.match(frame.selector, /div/);
  }
});
