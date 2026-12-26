import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { type MediaInfo, judgeMedia, probeMedia } from "../packages/core/src/web/media.js";
import { withPage } from "../packages/core/src/web/page.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";
import { parseDash, parseHls } from "../packages/core/src/web/streams.js";
import { fixture, fixtures, viewport } from "./helpers/support.js";

// 閃光とメディアの検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();

test("M-30: 無音かどうかを確かめられなかった動画では、1.2.1 を該当なしと推定しない", () => {
  const video: MediaInfo = { selector: "#v", tag: "video", kind: "video-with-audio-track", durationSeconds: 400, live: false, hasAudioTrack: true, audioSilent: null, autoplay: false, muted: false, loop: false, controls: true, tracks: [], alternatives: [], textAfter: "", textBefore: "" } as unknown as MediaInfo;
  const verdict = judgeMedia({ media: [video], embeds: [], otherFrames: 0, streams: [] } as unknown as Parameters<typeof judgeMedia>[0]);
  assert.ok(!verdict.inapplicable.includes("1.2.1"), JSON.stringify(verdict.inapplicable));
  assert.ok(verdict.needsJudgment.includes("1.2.1"), JSON.stringify(verdict.needsJudgment));
  // 音が入っていると確かめた動画は、これまでどおり 1.2.1 の対象にしない。
  const heard = judgeMedia({ media: [{ ...video, audioSilent: false }], embeds: [], otherFrames: 0, streams: [] } as unknown as Parameters<typeof judgeMedia>[0]);
  assert.ok(heard.inapplicable.includes("1.2.1"), JSON.stringify(heard.inapplicable));
});

test("L-cut-embeds: 埋め込みのプレーヤーは 20 件を超えても総数を数える", async () => {
  const report = await withPage({ url: fixture("a8-l1-many-players.html"), viewport: { width: 1280, height: 720 } }, (page) => probeMedia(page));
  assert.equal(report.embeds.length, 20);
  assert.equal(report.embedsTotal, 25);
  const verdict = judgeMedia(report);
  assert.ok(verdict.notes.some((note) => note.includes("埋め込みのプレーヤーが 25 件")), JSON.stringify(verdict.notes));
  assert.deepEqual(verdict.inapplicable, []);
});

test("L-net-hls-dash: HLS の属性を行の長さに比例する時間で読み、DASH の一重引用符と名前空間付きの名前を読む", () => {
  const hostile = `#EXTM3U\n${Array.from({ length: 62 }, () => `#EXT-X-MEDIA:${"A".repeat(4000)}`).join("\n")}`;
  const started = performance.now();
  parseHls(hostile);
  // 正規表現で読んでいたときは、この入力で約 0.5 秒かかった。
  assert.ok(performance.now() - started < 250, `${performance.now() - started}ms`);
  const hls = parseHls('#EXTM3U\n#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English, CC",LANGUAGE="en",CHARACTERISTICS="public.accessibility.transcribes-spoken-dialog"');
  assert.deepEqual(hls?.tracks, [{ kind: "captions", lang: "en", name: "English, CC" }]);
  const dash = parseDash(
    `<?xml version="1.0"?><mpd:MPD xmlns:mpd="urn:mpeg:dash:schema:mpd:2011" type='dynamic'><mpd:Period>` +
      `<mpd:AdaptationSet contentType='text' lang='ja'><mpd:Role schemeIdUri='urn:mpeg:dash:role:2011' value='caption'/></mpd:AdaptationSet>` +
      `<AdaptationSet contentType = "audio" lang="en"><Role value="description"/></AdaptationSet></mpd:Period></mpd:MPD>`,
  );
  assert.deepEqual(dash, { tracks: [{ kind: "captions", lang: "ja", name: null }, { kind: "descriptions", lang: "en", name: null }], audioTracks: 1, live: true });
});

test("メディア: 上限を超えて調べなかったメディアがあれば、動画の達成基準を該当しないとは言わない", async () => {
  const report = await withPage({ url: fixture("rv-media-many.html"), viewport: { width: 1280, height: 720 } }, (page) => probeMedia(page));
  assert.equal(report.media.length, 10);
  assert.equal(report.skipped, 1);
  const verdict = judgeMedia(report);
  for (const id of ["1.2.2", "1.2.3", "1.2.5", "1.2.8"]) assert.ok(!verdict.inapplicable.includes(id), `${id} を該当しないとした`);
  assert.match(verdict.notes.join("\n"), /1 個の動画と音声は調べていません/);
});

test("メディア: 調べなかったメディアがなければ、これまでどおり該当しない達成基準を挙げる", () => {
  const audio = { selector: "#a", tag: "audio", kind: "audio-only", durationSeconds: 10, live: false, hasAudioTrack: true, audioSilent: false, autoplay: false, muted: false, loop: false, controls: true, tracks: [], alternatives: [], textAfter: "", textBefore: "" } satisfies MediaInfo;
  const verdict = judgeMedia({ media: [audio], embeds: [], otherFrames: 0, streams: [] });
  assert.ok(verdict.inapplicable.includes("1.2.2"));
});

describe("実験的な機能を有効にしたとき: flashes, media", () => {
  before(() => setWebSettings({ ...original, experimental: ["flashes", "media"] }));
  after(() => setWebSettings(original));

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
});
