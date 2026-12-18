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
