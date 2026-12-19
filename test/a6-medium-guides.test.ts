import assert from "node:assert/strict";
import { test } from "node:test";
import { collectEvidence } from "../packages/core/src/web/evidence.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;

/** 実験的な機能を有効にして、ガイドの文を読む。ページには依らない。 */
async function guides(criteria: string[]): Promise<Map<string, { failWhen: string; unsureWhen?: string }>> {
  const original = getWebSettings();
  setWebSettings({ ...original, experimental: ["media", "form-errors", "time-limits"] });
  try {
    const result = await collectEvidence({ url: fixture("a6-plain-page.html"), criteria, screenshot: false });
    return new Map(result.items.map((item) => [item.id, item]));
  } finally {
    setWebSettings(original);
  }
}

test("M-55〜M-57: ガイドに、規定の例外、しきい値、材料で決められないときの unsureWhen がある", async () => {
  const items = await guides(["3.3.3", "1.2.1", "1.2.2", "1.2.3", "1.2.5", "1.2.8", "2.3.1", "2.5.1", "2.5.2", "2.2.1"]);
  // M-55: 3.3.3 の、セキュリティや目的を損なう場合の例外。
  assert.match(items.get("3.3.3")?.failWhen ?? "", /セキュリティや内容の目的を損なう/);
  assert.match(items.get("3.3.3")?.unsureWhen ?? "", /パスワード/);
  // M-56: 収録済みのメディアの達成基準は、ライブ配信を対象にしない。
  for (const id of ["1.2.1", "1.2.2", "1.2.3", "1.2.5", "1.2.8"]) assert.match(items.get(id)?.failWhen ?? "", /live が true/, id);
  // M-57: 2.3.1 のしきい値、2.5.1 と 2.5.2 の例外、2.2.1 の 3 つの手段。どれにも unsureWhen がある。
  assert.match(items.get("2.3.1")?.failWhen ?? "", /341 × 256/);
  assert.match(items.get("2.5.1")?.failWhen ?? "", /欠かせない/);
  assert.match(items.get("2.5.2")?.failWhen ?? "", /離した時点/);
  assert.match(items.get("2.2.1")?.failWhen ?? "", /10 倍/);
  assert.match(items.get("2.2.1")?.failWhen ?? "", /予告するだけで延長できないものは、手段にあたらない/);
  for (const id of ["2.3.1", "2.5.1", "2.5.2"]) assert.ok(items.get(id)?.unsureWhen, id);
});

test("M-58、M-59: リンクの文脈はリンクの位置で切り出し、描かれない見出しを headingBefore にしない", async () => {
  const result = await collectEvidence({ url: fixture("a6-evidence-links.html"), criteria: ["2.4.4"], screenshot: false });
  const links = result.items.find((item) => item.id === "2.4.4")?.evidence.links as { selector?: string; context: string | null; headingBefore: string | null }[];
  const fees = links.find((link) => link.selector === "#fees");
  // 「料金」は容器の先頭にも出る。最初の位置で切ると、リンクの周りの文が落ちていた。
  assert.match(fees?.context ?? "", /表を見てください/, JSON.stringify(fees));
  assert.equal(fees?.headingBefore, "利用の案内", JSON.stringify(fees));
});
