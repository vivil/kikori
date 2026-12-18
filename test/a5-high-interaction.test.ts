import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { pointerSearchCoverage } from "../packages/core/src/web/checks/focus.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import type { CheckResult, Finding } from "../packages/core/src/types.js";

// 操作して確かめる検査 (check_interaction) の High の指摘 (H-11、H-16、H-20 から H-24) と、
// ほかの組が用意した呼び出し側の変更 (shadow root をまたぐセレクタ、測らなかった閃光、shadow root の中のメディア) を確かめる。
const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const of = (result: CheckResult, sc: string): Finding[] => result.findings.filter((f) => f.sc.id === sc);
const brief = (findings: Finding[]): string[] => findings.map((f) => `${f.severity} ${f.selector}`).sort();
const notes = (result: CheckResult): string => (result.notes ?? []).join("\n");

// 閃光とメディアの検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();
before(() => setWebSettings({ ...original, experimental: ["flashes", "media"] }));
after(() => setWebSettings(original));

// --- H-11: shadow root、iframe、frameset の中のフォームがあれば、フォームの達成基準を該当なしにしない ---

const FORM_CRITERIA = ["3.2.2", "3.3.8", "3.3.9", "4.1.3"];

test("H-11: 開いた shadow root の中のフォームを数え、貼り付けを取り消すパスワードの欄を指摘する。中の欄は試していないので 3.2.2 は確かめたことにしない", async () => {
  const result = await checkInteraction({ url: fixture("a5h-shadow-form.html") });
  assert.deepEqual((result.inapplicable ?? []).filter((id) => FORM_CRITERIA.includes(id)), []);
  // パスワードの欄は、ホストからつないだセレクタで名指し、取り消せる paste イベントを送って確かめる。
  assert.deepEqual(brief(of(result, "3.3.8")), ["review #login >> #pw"]);
  assert.equal(of(result, "3.3.8")[0]?.details?.pasteIntercepted, true);
  // 認知機能のテストは shadow root の中を探していないので、3.3.8 と 3.3.9 も確かめたことにしない。
  assert.ok(!result.checked.includes("3.3.8") && !result.checked.includes("3.3.9"));
  assert.ok(!result.checked.includes("3.2.2"));
  assert.match(notes(result), /shadow root の中にある入力欄 3 個/);
});

test("H-11: iframe と frameset の中のフォームは調べていないので、フォームの達成基準を該当なしにも確かめたことにもしない", async () => {
  for (const name of ["a5h-iframe-form.html", "a5h-frameset.html"]) {
    const result = await checkInteraction({ url: fixture(name) });
    assert.deepEqual((result.inapplicable ?? []).filter((id) => FORM_CRITERIA.includes(id)), [], name);
    assert.deepEqual(result.checked.filter((id) => FORM_CRITERIA.includes(id)), [], name);
    assert.match(notes(result), /iframe や frame の中の文書は調べていない/, name);
  }
});

test("H-11: 閉じた shadow root があれば、中に欄があるかもしれないので、フォームの達成基準を該当なしにしない", async () => {
  const result = await checkInteraction({ url: fixture("a5h-closed-form.html") });
  assert.deepEqual((result.inapplicable ?? []).filter((id) => FORM_CRITERIA.includes(id)), []);
  assert.ok(!result.checked.includes("3.2.2"));
  assert.match(notes(result), /閉じた shadow root/);
});

// --- H-16: ポインタと関係なく見え方が変わる要素を、ホバーで現れた内容と取り違えない ---

test("H-16: 自分で点滅するバッジを、ホバーで現れた内容として不適合にしない。本物のツールチップは見つける", async () => {
  // 点滅の位相とホバーの時刻の重なり方で結果が変わっていたので、何度か試す。
  for (let run = 0; run < 3; run++) {
    const result = await checkInteraction({ url: fixture("a5h-blink.html") });
    assert.deepEqual(
      of(result, "1.4.13").filter((f) => f.details?.content === "#badge"),
      [],
      `run ${run}: ${JSON.stringify(brief(of(result, "1.4.13")))}`,
    );
    assert.equal(result.data?.hoverContentFound, 1, `run ${run}`);
    assert.ok(result.checked.includes("1.4.13"), `run ${run}`);
  }
});

// --- H-20: 試していない種類の入力欄が残るときは、3.2.2 を確かめたことにしない ---

test("H-20: 日付、時刻、範囲、色、パスワードの欄も値を変えて試し、値を変えると移動する欄を 3.2.2 で指摘する", async () => {
  const result = await checkInteraction({ url: fixture("a5h-native-kinds.html") });
  assert.deepEqual(brief(of(result, "3.2.2")), ["review #colour", "review #day", "review #pin", "review #time", "review #volume"]);
  assert.ok(result.checked.includes("3.2.2"));
});

test("H-20: contenteditable と role で作った部品は値を変えていないので、3.2.2 を確かめたことにせず、補足に書く", async () => {
  const result = await checkInteraction({ url: fixture("a5h-editable.html") });
  assert.ok(!result.checked.includes("3.2.2"));
  assert.ok(!(result.inapplicable ?? []).includes("3.2.2"));
  assert.match(notes(result), /contenteditable の領域と role で作った部品 2 個は、値を変えて試していない/);
});

// --- H-21: DOM の変化を見張れなかったときは、2.1.4 を確かめたことにしない ---

test("H-21: ひとりでに書き換わり続けるページでは、2.1.4 を判断待ちにし、補足に書く", async () => {
  const result = await checkInteraction({ url: fixture("a5h-keys.html") });
  assert.ok(!result.checked.includes("2.1.4"));
  assert.ok((result.needsJudgment ?? []).includes("2.1.4"));
  assert.match(notes(result), /2\.1\.4: ページがひとりでに書き換わり続けている/);
});

// --- H-22: ホバーを試していない部品が残るときは、1.4.13 を確かめたことにしない ---

test("H-22: 先頭の 40 個のあとにある部品はホバーを試していないので、1.4.13 を確かめたことにしない", async () => {
  const result = await checkInteraction({ url: fixture("a5h-hover45.html") });
  assert.ok(!result.checked.includes("1.4.13"));
  assert.match(notes(result), /先頭の 40 個の要素だけ.*1\.4\.13 は確かめたことにしていません/);
});

test("H-22: 開いた shadow root の中の部品はホバーを試していないので、1.4.13 を確かめたことにしない", async () => {
  const result = await checkInteraction({ url: fixture("a5h-hover-shadow.html") });
  assert.ok(!result.checked.includes("1.4.13"));
  assert.match(notes(result), /shadow root の中の部品 1 個には、ホバーを試していません/);
});

// --- H-23: 押したまま動かす操作を試していない候補が残るときは、2.5.7 を確かめたことにしない ---

test("H-23: 押したまま動かす操作を先頭の 8 個だけで試したときは、2.5.7 を確かめたことにしない", async () => {
  const result = await checkInteraction({ url: fixture("a5h-drag-many.html") });
  assert.ok(!result.checked.includes("2.5.7"));
  assert.match(notes(result), /先頭の 8 個の要素だけです。.*2\.5\.7 は確かめたことにしていません/);
});

test("H-23: 別の要素に覆われて押せなかった候補があるときは、2.5.7 を確かめたことにしない", async () => {
  const result = await checkInteraction({ url: fixture("a5h-drag-covered.html") });
  assert.ok(!result.checked.includes("2.5.7"));
  assert.match(notes(result), /1 個は、別の要素に隠れているなどで押せなかった.*2\.5\.7 は確かめたことにしていません/);
});

// --- H-24: リスナーを上限で切ったときは、補足に書き、ポインタの達成基準を確かめたことにしない ---

test("H-24: リスナーを上限で切ったときは、2.5.1、2.5.2、2.5.4 を判断待ちにし、2.5.7 も確かめたことにしない", async () => {
  const result = await checkInteraction({ url: fixture("a5h-listeners305.html") });
  for (const id of ["2.5.1", "2.5.2", "2.5.4", "2.5.7"]) assert.ok(!result.checked.includes(id), id);
  for (const id of ["2.5.1", "2.5.2", "2.5.4"]) assert.ok((result.needsJudgment ?? []).includes(id), id);
  assert.match(notes(result), /イベントの処理が多すぎて、すべては読んでいません/);
});

// --- 呼び出し側の変更 1: shadow root をまたぐセレクタを、shadow root をたどって解決する ---

test("shadow root の中のジェスチャの領域を 2.5.1 で、ドラッグするつまみを 2.5.7 で、そばのボタンと合わせて伝える", async () => {
  const result = await checkInteraction({ url: fixture("a5h-shadow-pointer.html") });
  const gestures = of(result, "2.5.1").filter((f) => f.details?.touchAction !== undefined);
  assert.deepEqual(brief(gestures), ["review #pad >> section > div"]);
  assert.deepEqual(gestures[0]?.details?.controls, ["Next"]);
  const drags = of(result, "2.5.7");
  assert.deepEqual(brief(drags), ["review #slider >> div > div > div"]);
  assert.deepEqual(
    (drags[0]?.details?.alternatives as { text: string }[] | undefined)?.map((a) => a.text),
    ["Less", "More"],
  );
});

test("F54 の探索が失敗したか、処理を読めなかったときは、2.1.1 を確かめたことにせず、補足に書く", () => {
  const failed = pointerSearchCoverage(null, null);
  assert.equal(failed.keyboardChecked, false);
  assert.equal(failed.notes.length, 2);
  assert.equal(pointerSearchCoverage({}, { complete: false }).keyboardChecked, false);
  assert.deepEqual(pointerSearchCoverage({}, { complete: true }), { keyboardChecked: true, notes: [] });
});

// --- 呼び出し側の変更 2: 上限で測らなかった閃光と、測れなかった閃光 ---

test("2.3.1: 上限で測らなかった明滅を要確認にし、2.3.1 を確かめたことにしない", async () => {
  const result = await checkInteraction({ url: fixture("a5h-flash-many.html") });
  const skipped = of(result, "2.3.1").filter((f) => f.details?.measured === false);
  assert.deepEqual(brief(skipped), ["review #d8", "review #d9"]);
  assert.equal(skipped[0]?.details?.cycleMs, 1000);
  assert.ok(!result.checked.includes("2.3.1"));
  assert.match(notes(result), /2\.3\.1: 測る数の上限 \(8 個\) を超えた 2 個の明滅は、測っていません/);
});

test("2.3.1: 宣言されたアニメーションを測れなかったときは、2.3.1 を確かめたことにせず、補足に書く", async () => {
  const result = await checkInteraction({ url: fixture("a5h-flash-broken.html") });
  assert.ok(!result.checked.includes("2.3.1"));
  assert.match(notes(result), /宣言されたアニメーションの明滅を測る途中で失敗した/);
});

test("2.3.1: 表示領域の全体を撮って測った明滅は、そのことを伝える要確認にする", async () => {
  const result = await checkInteraction({ url: fixture("a5h-flash-glow.html") });
  const glow = of(result, "2.3.1").filter((f) => f.selector === "#dot");
  assert.deepEqual(brief(glow), ["review #dot"]);
  assert.match(glow[0]!.message, /表示領域の全体を撮って測りました/);
  assert.equal(glow[0]?.details?.wholeViewport, true);
});

test("2.3.1: shadow root の中の canvas も、明滅しうるものとして判断待ちにする", async () => {
  const result = await checkInteraction({ url: fixture("a5h-flash-shadow-canvas.html") });
  assert.ok((result.needsJudgment ?? []).includes("2.3.1"));
  assert.ok(!result.checked.includes("2.3.1"));
});

// --- 呼び出し側の変更 3: shadow root の中のメディアがあれば、1.2 と 1.4.7 を該当なしと推定しない ---

const MEDIA_CRITERIA = ["1.2.1", "1.2.2", "1.2.3", "1.2.4", "1.2.5", "1.2.6", "1.2.7", "1.2.8", "1.2.9", "1.4.7"];

test("開いた shadow root の中の動画があれば、1.2 と 1.4.7 を該当なしと推定しない (media を有効にしないときも)", async () => {
  for (const experimental of [["flashes", "media"], []] as ReturnType<typeof getWebSettings>["experimental"][]) {
    setWebSettings({ ...original, experimental });
    try {
      const result = await checkPresentation({ url: fixture("a5h-media-shadow.html"), motion: false });
      assert.deepEqual((result.inapplicable ?? []).filter((id) => MEDIA_CRITERIA.includes(id)), [], experimental.join(","));
    } finally {
      setWebSettings({ ...original, experimental: ["flashes", "media"] });
    }
  }
});

test("閉じた shadow root の中の動画を media の検査が数えたら、1.2 と 1.4.7 を該当なしと推定しない", async () => {
  const result = await checkPresentation({ url: fixture("a5h-media-closed.html"), motion: false });
  assert.deepEqual((result.inapplicable ?? []).filter((id) => MEDIA_CRITERIA.includes(id)), []);
});

test("1.4.2: shadow root の中で自動で鳴る音声を見つけ、同じ shadow root の中のボタンも止める手段の候補に数える", async () => {
  const result = await checkPresentation({ url: fixture("a5h-autoplay-shadow.html"), motion: false });
  const audio = of(result, "1.4.2");
  assert.deepEqual(brief(audio), ["review #radio >> audio"]);
  assert.equal(audio[0]?.details?.pageHasButtons, true);
});
