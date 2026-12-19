import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

// この検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();
before(() => setWebSettings({ ...original, experimental: ["interaction-motion"] }));
after(() => setWebSettings(original));

test("操作による動き: 動きを減らす設定でも止まらない動きを、要確認にする", async () => {
  const result = await checkInteraction({ url: fixture("motion-interaction-bad.html") });
  const motions = result.findings.filter((f) => f.sc.id === "2.3.3");
  // 欠かせない動きかどうかは決められないので、不適合にはしない。
  assert.deepEqual(motions.map((f) => [f.severity, f.selector, f.details?.trigger, f.details?.kind]), [
    ["review", "#card", "scroll", "transition"],
    ["review", "#banner", "scroll", "script"],
    ["review", "#grow", "hover", "transition"],
  ]);
  // 透明度の変化は、動きに数えない。
  assert.deepEqual(motions[0]?.details?.properties, ["transform"]);
  assert.deepEqual([motions[0]?.details?.durationMs, motions[0]?.details?.durationWithoutPreferenceMs], [600, 600]);
  assert.equal(motions[2]?.details?.hovered, "#grow");
  assert.match(motions[0]?.message ?? "", /スクロールすると.*prefers-reduced-motion: reduce.*欠かせない動きでなければ/);
  assert.match(motions[2]?.message ?? "", /#grow にポインタを載せると/);
  // 色だけが変わるボタンと、ページが自分で回し続ける表示は、指摘しない。
  assert.ok(!motions.some((f) => ["#tint", "#spinner"].includes(f.selector)));
  // 宣言された動きしか見つけられないので、調べたとは言わない。
  assert.ok(!result.checked.includes("2.3.3"));
});

test("操作による動き: 動きを減らす設定で止まるページは、指摘しない", async () => {
  const result = await checkInteraction({ url: fixture("motion-interaction-ok.html") });
  assert.deepEqual(result.findings.filter((f) => f.sc.id === "2.3.3"), []);
  assert.ok(!result.checked.includes("2.3.3"));
  assert.equal(result.notes?.some((note) => note.includes("2.3.3")) ?? false, false);
});

test("操作による動き: タイマーで進むスライドが、たまたまスクロールの間に動いても、指摘しない", async () => {
  // スライドは 700 ミリ秒ごとに進む。スクロールもホバーも、きっかけではない。これは 2.2.2 の対象。
  const result = await checkInteraction({ url: fixture("motion-timer-ok.html") });
  assert.deepEqual(result.findings.filter((f) => f.sc.id === "2.3.3"), []);
});

test("操作による動き: 目標がレベル AAA より低い検査では、調べない", async () => {
  // 2.3.3 はレベル AAA の達成基準。auditPage は、目標が AAA のときにだけ interactionMotion を有効にする。
  const skipped = await checkInteraction({ url: fixture("motion-interaction-bad.html"), interactionMotion: false });
  assert.deepEqual(skipped.findings.filter((f) => f.sc.id === "2.3.3"), []);
  // checkInteraction を直接呼ぶと有効になるので、目標レベルで切り替わることは auditPage で確かめる。
  // AA では、動きのあるページでも 2.3.3 は調べない (行がないか、未検査のまま) し、指摘も出ない。
  const aa = await auditPage({ url: fixture("motion-interaction-bad.html"), level: "AA", motion: false });
  const row = [...aa.criteria, ...aa.beyondTarget].find((each) => each.id === "2.3.3");
  assert.ok(row === undefined || row.status === "not_checked", `2.3.3 の状態: ${row?.status}`);
  assert.deepEqual(aa.results.flatMap((result) => result.findings).filter((f) => f.sc.id === "2.3.3"), []);
});

test("操作による動き: 結果は要確認にまとまり、何も見つからなければ未検査の確認のままになる", async () => {
  const bad = await auditPage({ url: fixture("motion-interaction-bad.html"), level: "AAA", motion: false });
  assert.equal(bad.criteria.find((each) => each.id === "2.3.3")?.status, "review");
  const ok = await auditPage({ url: fixture("motion-interaction-ok.html"), level: "AAA", motion: false });
  assert.equal(ok.criteria.find((each) => each.id === "2.3.3")?.status, "not_checked");
});

test("操作による動き: 有効にしていなければ、調べない", async () => {
  setWebSettings({ ...original, experimental: [] });
  try {
    const result = await checkInteraction({ url: fixture("motion-interaction-bad.html") });
    assert.deepEqual(result.findings.filter((f) => f.sc.id === "2.3.3"), []);
  } finally {
    setWebSettings({ ...original, experimental: ["interaction-motion"] });
  }
});
