import assert from "node:assert/strict";
import { test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkReflow } from "../packages/core/src/web/checks/reflow.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

test("キーボード: 上に固定した要素の裏に、Shift+Tab で戻った要素が全体ごと隠れたら 2.4.11 の不適合にする", async () => {
  const result = await checkKeyboardFocus({ url: fixture("fixed-header-backward.html") });
  const backward = result.findings.filter((f) => f.sc.id === "2.4.11" && f.details?.direction === "backward");
  // 戻ったときに固定ヘッダーの裏に全体が隠れるのは、商品 B と商品 E のリンク。
  assert.deepEqual(backward.map((f) => f.selector).sort(), ["body > main > ul > li:nth-of-type(2) > a", "body > main > ul > li:nth-of-type(5) > a"]);
  assert.ok(backward.every((f) => f.severity === "fail"));
  // scroll-padding-top で余白を取れば、戻っても隠れない。
  const padded = await checkKeyboardFocus({ url: fixture("fixed-header-padded.html") });
  assert.ok(!padded.findings.some((f) => f.sc.id === "2.4.11"));
});

test("キーボード: 隠れているかを撮り比べたあと、セレクターで探し直せない要素でも、そこから戻る向きにたどり続ける", async () => {
  // リンクの id は、フォーカスがある間だけ付く。フォーカスを外すと、検査が覚えたセレクターには当たらなくなる。
  const result = await checkKeyboardFocus({ url: fixture("fixed-header-backward-id.html") });
  const backward = result.findings.filter((f) => f.sc.id === "2.4.11" && f.details?.direction === "backward");
  assert.deepEqual(backward.map((f) => f.selector), ["#current-e", "#current-b"]);
  assert.ok(backward.every((f) => f.severity === "fail"));
});

test("リフロー: 文字の大きさを画面の幅だけで決めたページは、拡大しても文字が大きくならないので 1.4.4 の不適合にする", async () => {
  const result = await checkReflow({ url: fixture("viewport-text.html") });
  const growth = result.findings.find((f) => f.sc.id === "1.4.4" && f.details?.smallestGrowth !== undefined);
  assert.equal(growth?.severity, "fail");
  assert.equal(growth?.details?.smallestGrowth, 1);
  // px や rem で決めた文字は、幅を変えても大きさが変わらないので、拡大すれば 2 倍になる。
  const plain = await checkReflow({ url: fixture("good.html") });
  assert.ok(!plain.findings.some((f) => f.sc.id === "1.4.4" && f.details?.smallestGrowth !== undefined));
});

test("キーボード: tabindex と処理だけで作った、役割のない部品を 4.1.2 として報告する", async () => {
  const result = await checkKeyboardFocus({ url: fixture("roleless-controls.html") });
  const at = (selector: string) => result.findings.find((f) => f.sc.id === "4.1.2" && f.selector === selector);
  // 自分に処理がある要素は不適合 (失敗例 F59)。
  assert.equal(at("#save")?.severity, "fail");
  // 処理を親でまとめて受ける要素は、親の処理がこの要素を部品にしているとは確かめられないので、要確認にする。
  assert.equal(at("#first")?.severity, "review");
  assert.equal(at("#first")?.details?.handledBy, "#choices");
  // キー操作の処理だけを持ち、クリックの処理がない要素は、部品でないこともあるので要確認にする。
  assert.equal(at("#map")?.severity, "review");
  assert.equal(at("#map")?.details?.keyOnly, true);
  // スクロールする領域の tabindex="0" と、ネイティブのボタンは報告しない。
  assert.equal(at("#log"), undefined);
  assert.equal(at("#native"), undefined);
});

test("リフロー: 狭い幅で消えた文字を要確認にし、メニューのボタンが開く内容は除く", async () => {
  const result = await checkReflow({ url: fixture("reflow-hidden-narrow.html") });
  const lost = result.findings.filter((f) => f.sc.id === "1.4.10" && Array.isArray(f.details?.texts));
  assert.equal(lost.length, 1);
  assert.equal(lost[0]?.severity, "review");
  const texts = (lost[0]?.details?.texts as { text: string }[]).map((t) => t.text).join(" ");
  // 表の中身は、この幅でどこからも読めない。
  assert.match(texts, /容量|消費電力/);
  // メニューのボタンが aria-controls で指すナビは、開けば読めるので含めない。
  assert.doesNotMatch(texts, /会社案内/);
  assert.deepEqual(lost[0]?.details?.controls, ["メニュー"]);

  // 狭い幅でも何も消えないページには、出さない。
  const plain = await checkReflow({ url: fixture("good.html") });
  assert.ok(!plain.findings.some((f) => Array.isArray(f.details?.texts)));
});

test("リフロー: 200% に拡大すると消える文字を、1.4.4 の要確認にする", async () => {
  const result = await checkReflow({ url: fixture("zoom-hidden.html") });
  const lost = result.findings.filter((f) => f.sc.id === "1.4.4" && Array.isArray(f.details?.texts));
  assert.equal(lost.length, 1);
  assert.equal(lost[0]?.severity, "review");
  const texts = (lost[0]?.details?.texts as { text: string }[]).map((t) => t.text).join(" ");
  assert.match(texts, /容量|消費電力/);
  // メニューのボタンが開くナビは、拡大しても読めるので含めない。
  assert.doesNotMatch(texts, /会社案内/);
  assert.deepEqual(lost[0]?.details?.controls, ["メニュー"]);

  // 幅 600px 以下でだけ消える内容は、200% の拡大 (幅 640px) では消えないので、1.4.4 には出さない。
  const narrowOnly = await checkReflow({ url: fixture("reflow-hidden-narrow.html") });
  assert.ok(!narrowOnly.findings.some((f) => f.sc.id === "1.4.4" && Array.isArray(f.details?.texts)));
});
