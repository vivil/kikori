import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { checkInteraction } from "../packages/core/src/web/checks/interaction.js";
import { analyseFrames, measureAllFlashes } from "../packages/core/src/web/flashes.js";
import { judgeLanguage, probeLanguage } from "../packages/core/src/web/language.js";
import { judgeMedia, probeMedia } from "../packages/core/src/web/media.js";
import { withPage } from "../packages/core/src/web/page.js";
import type { Bitmap } from "../packages/core/src/web/pixels.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import type { CheckResult } from "../packages/core/src/types.js";

const fixture = (name: string): string => new URL(`../../test/fixtures/${name}`, import.meta.url).href;
const viewport = { width: 1280, height: 720 };
const flashFindings = (result: CheckResult): { severity: string; selector: string }[] =>
  result.findings.filter((f) => f.sc.id === "2.3.1").map((f) => ({ severity: f.severity, selector: f.selector }));

// 閃光とメディアの検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();
before(() => setWebSettings({ ...original, experimental: ["flashes", "media"] }));
after(() => setWebSettings(original));

// --- H-17: 閾値に届かない小さな揺れを、閃光に数えない ---

/** 1 色で塗った画像 */
const plain = (width: number, height: number, value: number): Bitmap => {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([value, value, value, 255], i * 4);
  return { width, height, data };
};

test("2.3.1 (H-17): 1 秒に 1 回だけ大きく変わり、あとは 0.05 ずつ揺れるものは、閃光を 1 回と数え、below にする", () => {
  // 0 から 0.30 (rgb 149) へ 1 回変わり、そのあと 0.30 と 0.25 (rgb 137) の間を 10 回揺れる。WCAG の閃光は 1 回だけ。
  const valueAt = (fraction: number): number => {
    const percent = fraction * 100;
    if (percent < 8) return 0;
    const step = Math.floor((percent - 8) / 8);
    if (step >= 11) return 0;
    return step % 2 === 0 ? 149 : 137;
  };
  const frames = Array.from({ length: 34 }, (_, step) => plain(500, 300, valueAt(step / 34)));
  const measured = analyseFrames(frames, 1000);
  assert.equal(measured.verdict, "below", JSON.stringify(measured));
  assert.equal(measured.flashesPerSecond, 1);
});

test("2.3.1 (H-17): 0.1 以上の変化がそろった明滅は、これまでどおり数える", () => {
  // 0 と 0.30 を 1 秒に 5 回行き来する。どの変化も 0.1 以上で、暗い側は 0.8 未満。
  const frames = Array.from({ length: 40 }, (_, step) => plain(500, 300, Math.floor(step / 4) % 2 === 0 ? 0 : 149));
  const measured = analyseFrames(frames, 1000);
  assert.equal(measured.flashesPerSecond, 5);
  assert.equal(measured.verdict, "fail");
});

test("2.3.1 (H-17): 明るい側どうしの揺れ (暗い側が 0.8 以上) は、閃光に数えない", () => {
  // 0 から 1 へ 1 回変わり、そのあと 1 と 0.85 (rgb 239) の間を揺れる。揺れの暗い側は 0.8 を超える。
  const frames = Array.from({ length: 40 }, (_, step) => plain(500, 300, step < 4 ? 0 : step % 2 === 0 ? 255 : 239));
  const measured = analyseFrames(frames, 1000);
  assert.equal(measured.verdict, "below", JSON.stringify(measured));
  assert.equal(measured.flashesPerSecond, 1);
});

test("2.3.1 (H-17): 小さく揺れる脈動のページを、不適合にしない", async () => {
  const result = await checkInteraction({ url: fixture("a5d-flash-wobble.html") });
  assert.deepEqual(flashFindings(result).filter((f) => f.severity === "fail"), []);
});

// --- H-18: 測る数の上限で切った要素を、黙って捨てない ---

for (const [name, what] of [
  ["a5d-flash-cap.html", ""],
  ["a5d-flash-cap-glow.html", "影のある"],
] as const) {
  test(`2.3.1 (H-18): ${what}小さな脈動 8 個の後ろにある大きな閃光も測り、測らなかった要素を返す`, async () => {
    const measured = await withPage({ url: fixture(name), viewport }, (page) => measureAllFlashes(page));
    const big = measured.declared.find((each) => each.selector === "#big");
    assert.ok(big, JSON.stringify(measured.declared.map((each) => each.selector)));
    assert.equal(big.verdict, "fail");
    // 9 個のうち、上限 8 個を超えた 1 個は、測らなかったものとして返す。
    assert.equal(measured.skipped?.length, 1, JSON.stringify(measured.skipped));
    assert.equal(measured.declaredFailed, false);
  });
}

test("2.3.1 (H-18): 小さな脈動 8 個の後ろにある大きな閃光を、不適合として報告する", async () => {
  const result = await checkInteraction({ url: fixture("a5d-flash-cap.html") });
  assert.ok(flashFindings(result).some((f) => f.severity === "fail" && f.selector === "#big"), JSON.stringify(flashFindings(result)));
});

// --- H-19: 要素の枠の外に描く明滅 ---

for (const [name, what] of [
  ["a5d-flash-box-shadow.html", "box-shadow"],
  ["a5d-flash-pseudo.html", "擬似要素"],
] as const) {
  test(`2.3.1 (H-19): ${what}で枠の外に描く広い明滅を見逃さない`, async () => {
    const result = await checkInteraction({ url: fixture(name) });
    const found = flashFindings(result).filter((f) => f.severity === "fail" || f.severity === "review");
    assert.ok(found.length > 0, JSON.stringify(result.findings.filter((f) => f.sc.id === "2.3.1")));
  });
}

test("2.3.1 (H-19): box-shadow の明滅は、画面全体を撮って測り、閾値を超えると分かる。ほかの変化も写りうるので、要確認にとどめる", async () => {
  const measured = await withPage({ url: fixture("a5d-flash-box-shadow.html"), viewport }, (page) => measureAllFlashes(page));
  const dot = measured.declared.find((each) => each.selector === "#dot");
  assert.ok(dot, JSON.stringify(measured.declared));
  assert.deepEqual([dot.verdict, dot.wholeViewport], ["review", true], JSON.stringify(dot));
  assert.ok(dot.areaPx > 21824 * 2, JSON.stringify(dot));
});

test("2.3.1 (H-19): 枠の外に小さな影を持つ、ゆっくりした脈動は、画面全体を撮っても指摘しない", async () => {
  const measured = await withPage({ url: fixture("a5d-flash-glow-ok.html"), viewport }, (page) => measureAllFlashes(page));
  const badge = measured.declared.find((each) => each.selector === "#badge");
  assert.ok(badge, JSON.stringify(measured.declared));
  assert.deepEqual([badge.verdict, badge.wholeViewport], ["below", true]);
  const result = await checkInteraction({ url: fixture("a5d-flash-glow-ok.html") });
  assert.deepEqual(flashFindings(result), []);
});

// --- H-04: shadow root の中のメディア ---

test("1.2.x (H-04): 部品の開いた shadow root にある動画を数え、1.2 の達成基準を該当しないと推定しない", async () => {
  const report = await withPage({ url: fixture("a5d-media-shadow.html"), viewport }, (page) => probeMedia(page));
  assert.equal(report.inShadowRoots, 1);
  const verdict = judgeMedia(report);
  for (const id of ["1.2.2", "1.2.3", "1.2.5", "1.2.8", "1.2.4", "1.2.9"]) assert.ok(!verdict.inapplicable.includes(id), `${id}: ${JSON.stringify(verdict.inapplicable)}`);
  assert.ok(verdict.notes.some((note) => /shadow root/i.test(note)), JSON.stringify(verdict.notes));
});

test("1.2.x (H-04): 閉じた shadow root にある動画も数える", async () => {
  const report = await withPage({ url: fixture("a5d-media-closed.html"), viewport }, (page) => probeMedia(page));
  assert.equal(report.inShadowRoots, 1);
  assert.deepEqual(judgeMedia(report).inapplicable, []);
});

test("1.2.x (H-04): メディアを持たない部品だけなら、これまでどおり該当しないと推定する", async () => {
  const report = await withPage({ url: fixture("a5d-media-plain-component.html"), viewport }, (page) => probeMedia(page));
  assert.equal(report.inShadowRoots ?? 0, 0);
  // 音声だけのページなので、映像の字幕や音声解説 (1.2.2 を除く 1.2.3、1.2.5) は該当しないと推定できる。
  assert.ok(judgeMedia(report).inapplicable.includes("1.2.5"), JSON.stringify(judgeMedia(report)));
});

// --- H-05: shadow root の中の文章と言語 ---

test("3.1.1 (H-05): 開いた shadow root の英語の本文も数え、短い日本語の挨拶だけで不適合にしない", async () => {
  const report = await withPage({ url: fixture("a5d-lang-shadow-open.html"), viewport }, (page) => probeLanguage(page));
  const findings = judgeLanguage(report).findings;
  assert.deepEqual(
    findings.filter((f) => f.sc.id === "3.1.1"),
    [],
  );
  // shadow root の中の lang="fr" の部分は、ホストの外とは別の部分として扱い、フランス語と合うので指摘しない。
  assert.deepEqual(
    findings.filter((f) => f.sc.id === "3.1.2" && f.severity === "fail"),
    [],
  );
  // shadow root の文章を数えている。
  assert.ok(report.segments.some((segment) => segment.text.includes("This article explains")), JSON.stringify(report.segments.map((s) => s.text.slice(0, 30))));
});

test("3.1.1 (H-05): 閉じた shadow root を持ちうる部品があるページでは、3.1.1 を不適合と言い切らない", async () => {
  const report = await withPage({ url: fixture("a5d-lang-shadow-closed.html"), viewport }, (page) => probeLanguage(page));
  const found = judgeLanguage(report).findings.filter((f) => f.sc.id === "3.1.1");
  assert.deepEqual(
    found.map((f) => f.severity),
    ["review"],
  );
});
