import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { checkReflow } from "../packages/core/src/web/checks/reflow.js";
import type { CheckResult } from "../packages/core/src/types.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const of = (result: CheckResult, sc: string, selector: string): { severity: string; doubt: unknown; width: unknown; height: unknown }[] =>
  result.findings
    .filter((f) => f.sc.id === sc && f.selector === selector)
    .map((f) => ({ severity: f.severity, doubt: f.details?.doubt, width: f.details?.width, height: f.details?.height }));
const severities = (result: CheckResult, sc: string, selector: string): string[] => of(result, sc, selector).map(({ severity }) => severity);

// --- 1.4.10: contain: paint の祖先 ---

test("1.4.10: contain: paint、strict、content の箱の中のはみ出しは、ページを広げないので不適合にせず、切り取られた部分を要確認にする", async () => {
  const result = await checkReflow({ url: fixture("md2-reflow-contain.html") });
  for (const selector of ["#in-paint", "#in-strict", "#in-content"]) {
    assert.deepEqual(
      result.findings.filter((f) => f.sc.id === "1.4.10" && f.selector === selector).map((f) => [f.severity, f.details?.paintClipped]),
      [["review", true]],
      selector,
    );
  }
  for (const selector of ["#paint", "#strict", "#content"]) assert.deepEqual(severities(result, "1.4.10", selector), [], selector);
  // 箱の外の、本当にはみ出した段落は、これまでどおり不適合。
  assert.deepEqual(severities(result, "1.4.10", "#real"), ["fail"]);
});

test("1.4.10: contain: paint の箱の中だけがはみ出すページは、切り取られた部分だけを要確認にする", async () => {
  const result = await checkReflow({ url: fixture("md2-reflow-contain-only.html") });
  assert.deepEqual(
    result.findings.filter((f) => f.sc.id === "1.4.10").map((f) => [f.severity, f.selector, f.details?.paintClipped]),
    [["review", "#in-paint", true]],
  );
});

// --- 1.4.10、1.4.4: 文字を持つ要素の上限 ---

test("1.4.10: 文字を持つ要素が上限を超えたら、先頭だけを調べたと注記する", async () => {
  const result = await checkReflow({ url: fixture("md2-reflow-many.html") });
  const notes = result.notes ?? [];
  // 「3000」を含むだけでは、ほかの数にも当たるので、補足の文言ごと確かめる。
  assert.ok(notes.some((note) => /先頭の 3000 件だけを検査しました/.test(note)), JSON.stringify(notes));
});

test("1.4.10: 文字を持つ要素が上限に届かなければ、上限の注記はない", async () => {
  const result = await checkReflow({ url: fixture("md2-reflow-contain.html") });
  const notes = result.notes ?? [];
  assert.ok(!notes.some((note) => /先頭の 3000 件だけを検査しました/.test(note)), JSON.stringify(notes));
});

// --- 2.5.8: キーボードでスクロールするためだけにフォーカスできる領域 ---

test("2.5.8: キーボードでスクロールするための tabindex の領域は、ターゲットにも隣の部品にも数えない", async () => {
  const result = await checkPresentation({ url: fixture("md2-target-scroll-region.html") });
  for (const selector of ["#copy-pre", "#copy-code", "#copy-div"]) assert.deepEqual(severities(result, "2.5.8", selector), [], `${selector} の 2.5.8`);
  for (const selector of ["#code", "#inline-code", "#region"]) {
    assert.deepEqual(severities(result, "2.5.8", selector), [], `${selector} の 2.5.8`);
    assert.deepEqual(severities(result, "2.5.5", selector), [], `${selector} の 2.5.5`);
  }
});

test("2.5.8: 役割か処理のある、スクロールする部品は、これまでどおり隣の部品に数える", async () => {
  const result = await checkPresentation({ url: fixture("md2-target-scroll-region.html") });
  assert.deepEqual(severities(result, "2.5.8", "#near-list"), ["fail"]);
  assert.deepEqual(severities(result, "2.5.8", "#near-click"), ["fail"]);
});

// --- 2.5.5、2.5.8: 疑似要素で広げた押せる範囲 ---

test("2.5.5: 疑似要素で 44 × 44px に広げたボタンと、カード全体に広げたリンクは、指摘しない", async () => {
  const result = await checkPresentation({ url: fixture("md2-target-pseudo.html") });
  for (const selector of ["#big-a", "#big-b", "#stretched"]) {
    assert.deepEqual(of(result, "2.5.5", selector), [], `${selector} の 2.5.5`);
    assert.deepEqual(of(result, "2.5.8", selector), [], `${selector} の 2.5.8`);
  }
});

test("2.5.8: 疑似要素で 24 × 24px 以上に広げたボタンは、隣が近くても指摘しない。2.5.5 では広げた大きさで測る", async () => {
  const result = await checkPresentation({ url: fixture("md2-target-pseudo.html") });
  assert.deepEqual(of(result, "2.5.8", "#corner"), []);
  assert.deepEqual(of(result, "2.5.5", "#corner"), [{ severity: "fail", doubt: undefined, width: 30, height: 30 }]);
});

test("2.5.8: pointer-events: none の疑似要素は押せる範囲に入れない", async () => {
  const result = await checkPresentation({ url: fixture("md2-target-pseudo.html") });
  for (const selector of ["#ghost-a", "#ghost-b"]) {
    assert.deepEqual(severities(result, "2.5.8", selector), ["fail"], `${selector} の 2.5.8`);
    assert.deepEqual(severities(result, "2.5.5", selector), ["fail"], `${selector} の 2.5.5`);
  }
});

test("2.5.5: 画面の外にあり、疑似要素の範囲を確かめられないターゲットは、要確認にする", async () => {
  const result = await checkPresentation({ url: fixture("md2-target-pseudo.html") });
  for (const selector of ["#far-a", "#far-b"]) assert.deepEqual(of(result, "2.5.5", selector).map(({ severity, doubt }) => [severity, doubt]), [["review", "pseudo-element"]], selector);
});

// --- 2.5.5、2.5.8: contain: paint の祖先 ---

test("2.5.8: contain: paint の箱の外にあって見えないリンクは、ターゲットにも隣の部品にも数えない", async () => {
  const result = await checkPresentation({ url: fixture("md2-target-contain.html") });
  for (const selector of ["#s2a", "#s2b"]) {
    assert.deepEqual(of(result, "2.5.8", selector), [], `${selector} の 2.5.8`);
    assert.deepEqual(of(result, "2.5.5", selector), [], `${selector} の 2.5.5`);
  }
  assert.deepEqual(of(result, "2.5.8", "#next"), []);
});

test("2.5.5: contain: paint の箱に一部を切り取られたターゲットは、見えている部分で測って要確認にする", async () => {
  const result = await checkPresentation({ url: fixture("md2-target-contain.html") });
  assert.deepEqual(of(result, "2.5.5", "#peek"), [{ severity: "review", doubt: "clipped", width: 30, height: 44 }]);
});

test("2.5.5: transform で中央に寄せた疑似要素や、位置を指定しない疑似要素で広げたターゲットは、不適合にしない", async () => {
  const result = await checkPresentation({ url: fixture("md2-target-pseudo.html") });
  // transform のかかった疑似要素の範囲は、確かめられないので要確認にする。
  assert.deepEqual(of(result, "2.5.5", "#centred").map(({ severity, doubt }) => [severity, doubt]), [["review", "pseudo-element"]]);
  for (const selector of ["#centred", "#static-hit"]) {
    assert.deepEqual(of(result, "2.5.5", selector).filter(({ severity }) => severity === "fail"), [], `${selector} の 2.5.5`);
    assert.deepEqual(of(result, "2.5.8", selector).filter(({ severity }) => severity === "fail"), [], `${selector} の 2.5.8`);
  }
});
