import assert from "node:assert/strict";
import { test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkLinkPurpose } from "../packages/core/src/web/checks/links.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import type { CheckResult } from "../packages/core/src/types.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

/** 達成基準ごとに、id の付いた要素の判定を返す。指摘がなければ "none"。 */
const verdictsOf = (result: CheckResult, sc: string) => (id: string): string => {
  const found = result.findings.filter((finding) => finding.sc.id === sc && finding.selector === `#${id}`);
  assert.ok(found.length <= 1, `${id}: ${found.length}`);
  const doubt = found[0]?.details?.doubt ?? (found[0]?.details?.uncertain as string[] | undefined)?.join(",");
  return found[0] ? [found[0].severity, ...(doubt ? [doubt] : [])].join(" ") : "none";
};
const check = (verdict: (id: string) => string, expected: Record<string, string>): void => {
  assert.deepEqual(Object.fromEntries(Object.keys(expected).map((id) => [id, verdict(id)])), expected);
};

test("2.4.4: 開いた shadow root の文字を文脈に数え、閉じた shadow root の文字は要確認にする", async () => {
  const result = await checkLinkPurpose({ url: fixture("shadow-context-links.html") });
  check(verdictsOf(result, "2.4.4"), {
    "ok-sentence": "none",
    "ok-flow": "none",
    "ok-item": "none",
    "ok-cell": "none",
    "ok-slotted-para": "none",
    "ok-slotted-item": "none",
    "ok-header": "none",
    "ok-row-header": "none",
    "ok-described": "none",
    "unread-sentence": "review closed-shadow",
    "unread-slotted-item": "review closed-shadow",
    "unread-described": "review closed-shadow",
    "generated-sentence": "review generated-context",
    // 部品があっても、リンクの文脈にならないものは、不適合のまま。
    "bad-block": "fail",
    "bad-hidden": "fail",
    "bad-icon": "fail",
    "bad-same-text": "fail",
    "bad-frame": "fail",
    "bad-elsewhere": "fail",
    "bad-other-link": "fail",
    "bad-described": "fail",
    "bad-closed-elsewhere": "fail",
  });
  // 2.4.9 は、リンクの文言だけで決まる。文脈が読めなくても、判定は変わらない。
  const alone = verdictsOf(result, "2.4.9");
  for (const id of ["ok-sentence", "unread-sentence", "bad-block"]) assert.match(alone(id), /^fail/);
});

test("2.4.4: 直前の見出しの文字を、shadow root の中からも読む", async () => {
  const result = await checkLinkPurpose({ url: fixture("shadow-context-headings.html") });
  check(verdictsOf(result, "2.4.4"), {
    "in-shadow": "review",
    slotted: "review",
    closed: "review closed-shadow-heading",
    "bad-two-1": "fail",
    "bad-two-2": "fail",
    "bad-closed-1": "fail",
    "bad-closed-2": "fail",
    "bad-empty": "fail",
    "bad-hidden": "fail",
    "bad-after": "fail",
  });
  for (const id of ["in-shadow", "slotted"]) {
    assert.equal(result.findings.find((finding) => finding.sc.id === "2.4.4" && finding.selector === `#${id}`)?.details?.heading, "Annual report 2025");
  }
});

test("2.4.9: リンクの文言を変える仕組みを、shadow root の中からも探す", async () => {
  for (const [page, expected] of [["root", "review link-text-mechanism"], ["label", "review link-text-mechanism"], ["none", "fail"]] as const) {
    const result = await checkLinkPurpose({ url: fixture(`shadow-link-mechanism-${page}.html`) });
    assert.equal(verdictsOf(result, "2.4.9")("link"), expected, page);
  }
});

test("2.5.8 / 2.5.5: 部品が shadow root に描く文の中のリンクを、文章の中とみなす", async () => {
  const good = await checkPresentation({ url: fixture("shadow-target-inline.html"), motion: false });
  const bad = await checkPresentation({ url: fixture("shadow-target-inline-bad.html"), motion: false });
  for (const sc of ["2.5.8", "2.5.5"]) {
    check(verdictsOf(good, sc), {
      "ok-text-1": "none",
      "ok-text-2": "none",
      "ok-slot-1": "none",
      "ok-slot-2": "none",
      "closed-1": "review inline",
      "closed-2": "review inline",
      "closed-slot-1": "review inline",
      "closed-slot-2": "review inline",
    });
    const ids = ["block", "button", "row", "icon"].flatMap((kind) => [`bad-${kind}-1`, `bad-${kind}-2`]);
    check(verdictsOf(bad, sc), Object.fromEntries(ids.map((id) => [id, "fail"])));
  }
});

test("2.5.8 / 2.5.5: 同じ機能の部品の名前を、shadow root の中からも読む", async () => {
  const result = await checkPresentation({ url: fixture("shadow-target-equivalent.html"), motion: false });
  for (const sc of ["2.5.8", "2.5.5"]) check(verdictsOf(result, sc), { save: "review equivalent", print: "review equivalent", "bad-share": "fail" });
});

test("4.1.2 (F59): shadow root の中に標準の部品があるホストを、不適合にしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("shadow-roleless-host.html") });
  check(verdictsOf(result, "4.1.2"), {
    delegates: "none",
    wraps: "review control-in-shadow-root",
    "closed-button": "review control-in-shadow-root",
    "bad-plain": "fail",
    "bad-delegates": "fail",
    "bad-closed": "fail",
  });
});
