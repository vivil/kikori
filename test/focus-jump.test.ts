import assert from "node:assert/strict";
import { test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

test("キーボード: フォーカスを受けた要素が別の要素へフォーカスを移したら、3.2.1 として報告する", async () => {
  const result = await checkKeyboardFocus({ url: fixture("focus-jumps.html") });
  const jumps = result.findings.filter((f) => f.sc.id === "3.2.1");
  const at = (selector: string) => jumps.find((f) => f.selector === selector);
  // 自分を取り除いて、別の要素へフォーカスを移す。タイトルも変わる。
  assert.equal(at("#confirm")?.severity, "fail");
  assert.equal(at("#confirm")?.details?.removed, true);
  assert.equal(at("#confirm")?.details?.titleAfter, "送信しました - テストの会");
  // フォーカスを受けると、閉じていたダイアログを開いて、その中へフォーカスを移す。
  assert.equal(at("#open")?.severity, "fail");
  assert.equal(at("#open")?.details?.intoDialog, true);
  // 同じページの別の場所へフォーカスを移すだけなら、状況の変化かは決められないので、要確認にする。
  assert.equal(at("#jump")?.severity, "review");
  assert.equal(at("#jump")?.details?.to, "#more");
  // 説明を表示するだけの欄と、自分の中の欄へフォーカスを渡す要素は、報告しない。
  assert.equal(at("#hint-field"), undefined);
  assert.equal(at("#wrapper"), undefined);
  assert.equal(jumps.length, 3);
});
