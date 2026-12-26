import assert from "node:assert/strict";
import { test } from "node:test";
import { documentUrl, sameDocument, screenUrl, urlKey } from "../packages/core/src/web/pageUrls.js";
import { forgetEvidence, lookUpEvidence, rememberEvidence } from "../packages/core/src/web/evidenceIds.js";

const A = "https://example.com/app";

test("文書、画面、ページの 3 通りで、同じとみなすものが違う", () => {
  // [URL の組, 同じ文書か, 同じ画面か, 同じページか]
  const rows: [string, string, boolean, boolean, boolean][] = [
    [`${A}#top`, A, true, true, true],
    [`${A}#/a`, `${A}#/b`, true, false, false],
    [`${A}#!a`, A, true, false, false],
    [`${A}/`, A, false, false, true],
    [`${A}?utm_source=x`, A, false, false, true],
    [`${A}?a=1&b=2`, `${A}?b=2&a=1`, false, false, true],
    [`${A}?a=1`, `${A}?a=2`, false, false, false],
  ];
  for (const [a, b, document, screen, page] of rows) {
    assert.equal(sameDocument(a, b), document, `文書 ${a} ${b}`);
    assert.equal(screenUrl(a) === screenUrl(b), screen, `画面 ${a} ${b}`);
    assert.equal(urlKey(a) === urlKey(b), page, `ページ ${a} ${b}`);
  }
});

test("URL として読めない文字列は、# の手前までを比べる", () => {
  assert.equal(documentUrl("not a url#x"), "not a url");
  assert.equal(screenUrl("not a url#x"), null);
});

test("SPA の画面ごとに、判断材料を分けて覚える。ページ内の位置だけの違いでは分けない", () => {
  forgetEvidence();
  const ref = (evidenceId: string) => ({ evidenceId, criterion: "1.1.1", list: "images" });
  rememberEvidence(`${A}#/a`, "1.1.1", [ref("1.1.1:aaaa")]);
  rememberEvidence(`${A}#/b`, "1.1.1", [ref("1.1.1:bbbb")]);
  assert.equal(lookUpEvidence(`${A}#/a`, "1.1.1", "1.1.1:aaaa")?.evidenceId, "1.1.1:aaaa");
  assert.equal(lookUpEvidence(`${A}#/a`, "1.1.1", "1.1.1:bbbb"), null);
  assert.equal(lookUpEvidence(A, "1.1.1", "1.1.1:aaaa"), undefined);
  rememberEvidence(`${A}#top`, "1.1.1", [ref("1.1.1:cccc")]);
  assert.equal(lookUpEvidence(A, "1.1.1", "1.1.1:cccc")?.evidenceId, "1.1.1:cccc");
  forgetEvidence();
});
