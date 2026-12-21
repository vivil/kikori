import assert from "node:assert/strict";
import { test } from "node:test";
import { checkKeyboardFocus } from "../packages/core/src/web/checks/focus.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { checkLinkPurpose } from "../packages/core/src/web/checks/links.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { checkStates } from "../packages/core/src/web/checks/states.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

test("M-45: 読み込めないループのメディアを、3 秒を超えて鳴る不適合にしない", async () => {
  const result = await checkPresentation({ url: fixture("a6-broken-loop-audio.html"), motion: false });
  const audio = result.findings.filter((f) => f.sc.id === "1.4.2");
  assert.deepEqual(audio.map((f) => f.severity), ["review"], JSON.stringify(audio));
  assert.match(audio[0]?.message ?? "", /読み込めていません/);
});

test("M-46〜M-48: リンクの文脈を決めきれないものは、2.4.4 の不適合にせず要確認にする", async () => {
  const result = await checkLinkPurpose({ url: fixture("a6-link-contexts.html") });
  const severity = (selector: string): string[] => result.findings.filter((f) => f.sc.id === "2.4.4" && f.selector === selector).map((f) => f.severity);
  // M-46: 同じ見出しの下の 2 つのリンクが、同じ行き先 (フラグメントの違いだけ) を指す。見出しで目的が分かるかもしれない。
  assert.deepEqual(severity("#same-1"), ["review"]);
  assert.deepEqual(severity("#same-2"), ["review"]);
  // M-47: 「Inc.」の点は文の終わりではないかもしれない。
  assert.deepEqual(severity("#abbr"), ["review"]);
  // M-48: 説明リストの dt は、dd のリンクの文脈かもしれない。
  assert.deepEqual(severity("#dl"), ["review"]);
  // 行き先の違う 2 つのリンクは、見出しでは区別できないので、これまでどおり不適合。
  assert.deepEqual(severity("#other-1"), ["fail"]);
  assert.deepEqual(severity("#other-2"), ["fail"]);
});

test("M-49: 開いた内容がフェードし終わる前に、色の不適合を出さない", async () => {
  const result = await checkStates({ url: fixture("a6-slow-fade.html") });
  const colour = result.findings.filter((f) => ["1.4.3", "1.4.6", "1.4.11"].includes(f.sc.id) && f.severity === "fail");
  assert.deepEqual(colour.map((f) => [f.sc.id, f.selector]), [], JSON.stringify(result.findings.map((f) => [f.sc.id, f.severity, f.selector])));
});

test("M-50: playbackRate で遅くした点滅を、宣言の周期で数えて不適合にしない", async () => {
  const result = await checkInteraction({ url: fixture("a6-slow-playback.html") });
  const flashes = result.findings.filter((f) => f.sc.id === "2.3.1" && f.severity === "fail");
  assert.deepEqual(flashes.map((f) => [f.selector, f.details?.flashesPerSecond]), [], JSON.stringify(result.findings.filter((f) => f.sc.id === "2.3.1")));
});

test("M-51: React の根にページが付けたキーの処理を捨てず、その下の部品を F54 の不適合にしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a6-react-root-keys.html") });
  const f54 = result.findings.filter((f) => f.sc.id === "2.1.1" && f.selector === "#item");
  assert.ok(f54.length > 0, JSON.stringify(result.findings.map((f) => [f.sc.id, f.severity, f.selector])));
  assert.ok(f54.every((f) => f.severity === "review"), JSON.stringify(f54));
  // React 自身の処理 (根に付けた click など) は、ページの処理として数えない。数えると、根の要素に要確認が出る。
  assert.deepEqual(result.findings.filter((f) => f.selector === "#root").map((f) => [f.sc.id, f.severity]), []);
});

test("M-52: F59 は tabindex を HTML の整数の読み方で読み、空の tabindex をフォーカスできるものにしない", async () => {
  const result = await checkKeyboardFocus({ url: fixture("a6-empty-tabindex.html") });
  const f59 = result.findings.filter((f) => f.sc.id === "4.1.2").map((f) => f.selector);
  assert.ok(!f59.includes("#card"), JSON.stringify(f59));
  // 前後に空白のある「 0」は有効で、これまでどおり F59 の対象。
  assert.ok(f59.includes("#valid"), JSON.stringify(f59));
});
