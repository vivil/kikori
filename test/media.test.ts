import assert from "node:assert/strict";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { auditPage } from "../packages/core/src/web/checks/audit.js";
import { checkPresentation } from "../packages/core/src/web/checks/presentation.js";
import { collectEvidence } from "../packages/core/src/web/evidence.js";
import { judgeMedia, liveness, type MediaFeed, type MediaInfo, type MediaReport } from "../packages/core/src/web/media.js";
import { parseDash, parseHls, type StreamManifest } from "../packages/core/src/web/streams.js";
import { getWebSettings, setWebSettings } from "../packages/core/src/web/settings.js";

// 字幕のトラックは、file: のページでは読み込めない。動画と音声のテストは、HTTP で配信したページで行う。

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".webm": "video/webm",
  ".ogg": "audio/ogg",
  ".vtt": "text/vtt; charset=utf-8",
  ".m3u8": "application/vnd.apple.mpegurl",
  ".m4s": "video/iso.segment",
  ".mp4": "video/mp4",
};
const root = fileURLToPath(new URL("../../test/fixtures/", import.meta.url));
let server: Server;
let base: string;
/** 別のホストとして扱う配信元。ここへの要求を数える。 */
let other: Server;
let elsewhere: string;
let requestsElsewhere = 0;
// 動画と音声の検査は実験的な機能なので、このファイルのテストの間だけ有効にする。
const original = getWebSettings();

before(async () => {
  setWebSettings({ ...original, experimental: ["media"] });
  const html = (body: string): string => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>ページ</title></head><body><main><h1>ページ</h1>${body}</main></body></html>`;
  server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    if (path === "/embed") {
      res.writeHead(200, { "content-type": TYPES[".html"] });
      res.end(html(`<iframe id="player" title="紹介の動画" src="https://www.youtube.com/embed/abc"></iframe><iframe id="map" title="地図" src="https://maps.example.com/"></iframe>`));
      return;
    }
    if (path === "/described") {
      // 音のない動画のすぐあとに、その説明かもしれない音声がある。離れた場所の動画は、近くのメディアに数えない。
      res.writeHead(200, { "content-type": TYPES[".html"] });
      res.end(
        html(
          `<div><video id="quiet" controls src="/media/video-only.webm"></video><audio id="told" controls src="/media/audio.ogg"></audio></div>
           <section><h2>別の話題</h2><p>文章</p><figure><video id="apart" controls src="/media/video-only.webm"></video></figure></section>
           <section><figure><video id="wrapped" controls src="/media/video-only.webm"></video></figure><p><audio id="beside" controls src="/media/audio.ogg"></audio></p></section>`,
        ),
      );
      return;
    }
    if (path === "/apart") {
      // 隣り合っていないメディアと、互いの代替にならない組。
      res.writeHead(200, { "content-type": TYPES[".html"] });
      res.end(html(`<section><div><video id="far-video" controls src="/media/video-only.webm"></video><p>文章</p><h2>別の話題</h2><p>文章</p><audio id="far-audio" controls src="/media/audio.ogg"></audio></div></section>
           <section><div><audio id="episode-1" controls src="/media/audio.ogg"></audio><audio id="episode-2" controls src="/media/audio.ogg"></audio></div></section>
           <section><ul><li><video id="clip-1" controls src="/media/video-only.webm"></video></li><li><video id="clip-2" controls src="/media/video-only.webm"></video></li></ul></section>`));
      return;
    }
    if (path === "/long") {
      res.writeHead(200, { "content-type": TYPES[".html"] });
      res.end(html(`<video id="long" controls src="/media/av.webm"><track kind="captions" srclang="ja" src="/media/long.vtt"></video>`));
      return;
    }
    if (path === "/elsewhere") {
      res.writeHead(200, { "content-type": TYPES[".html"] });
      res.end(html(`<video id="far" controls src="${elsewhere}/media/av.webm"></video>`));
      return;
    }
    if (path === "/stream") {
      // ブラウザが HLS をそのまま再生する。配信には字幕があるが、動画の要素のトラックには現れない。
      res.writeHead(200, { "content-type": TYPES[".html"] });
      res.end(html(`<video id="stream" controls muted src="/media/hls/master.m3u8"></video>`));
      return;
    }
    if (path === "/endless") {
      res.writeHead(200, { "content-type": TYPES[".html"] });
      res.end(html(`<video id="endless" controls muted src="/endless.m3u8"></video>`));
      return;
    }
    if (path === "/endless.m3u8") {
      // 一覧ファイルの応答を、終わらせない。
      res.writeHead(200, { "content-type": TYPES[".m3u8"] });
      res.write("#EXTM3U\n");
      return;
    }
    if (path === "/mixed") {
      // 映像だけの動画、隠れた動画、音声つきの動画。1.2.2 では、種類の違う動画を omittedByKind に回し、コマも撮らない。
      res.writeHead(200, { "content-type": TYPES[".html"] });
      res.end(
        html(
          `<video id="quiet" controls width="160" height="90" src="/media/video-only.webm"></video>
           <video id="hidden" controls width="160" height="90" style="display:none" src="/media/av.webm"></video>
           <video id="bare" width="160" height="90" src="/media/av.webm"></video>`,
        ),
      );
      return;
    }
    if (path === "/plain") {
      res.writeHead(200, { "content-type": TYPES[".html"] });
      res.end(html("<p>文章だけのページです。</p>"));
      return;
    }
    // 範囲の指定に応えないサーバー。長さは知らせる。ブラウザは、ogg の長さを読み取れない。
    const whole = /^\/(norange|chunked|chunked-long)\/(media\/[a-z-]+\.ogg)$/.exec(path);
    if (whole) {
      // chunked-long は、同じ音声を 40 回つないだ、約 390 KB の収録済みのファイル。
      // 長さを知らせない大きな応答では、ブラウザが先読みを途中で止めるので、応答が終わらない。
      const once = readFileSync(root + whole[2]!);
      const bytes = whole[1] === "chunked-long" ? Buffer.concat(Array.from({ length: 40 }, () => once)) : once;
      // chunked のほうは、長さも知らせない。
      res.writeHead(200, { "content-type": TYPES[".ogg"], ...(whole[1] === "norange" ? { "content-length": bytes.length } : {}) });
      res.end(bytes);
      return;
    }
    if (path === "/radio.ogg") {
      // 終わりのない音声の配信。長さを知らせず、送りつづける。
      const bytes = readFileSync(`${root}media/audio.ogg`);
      res.writeHead(200, { "content-type": TYPES[".ogg"] });
      res.write(bytes);
      const timer = setInterval(() => res.write(bytes), 200);
      res.on("close", () => clearInterval(timer));
      return;
    }
    if (path === "/live/master.m3u8") {
      res.writeHead(200, { "content-type": TYPES[".m3u8"] });
      res.end('#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-STREAM-INF:BANDWIDTH=61600,RESOLUTION=160x90,CODECS="avc1.64000a,mp4a.40.2"\nlive.m3u8\n');
      return;
    }
    if (path === "/live/live.m3u8") {
      // 区間の一覧に EXT-X-ENDLIST がない。配信が続いていることを示す。
      res.writeHead(200, { "content-type": TYPES[".m3u8"] });
      res.end('#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:4\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-MAP:URI="/media/hls/init.mp4"\n#EXTINF:4.000000,\n/media/hls/out_00.m4s\n#EXTINF:2.000000,\n/media/hls/out_01.m4s\n');
      return;
    }
    const file = root + path.replace(/^\/+/, "");
    if (path.includes("..") || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404);
      res.end();
      return;
    }
    // 位置を動かせるように、範囲の指定に応える。
    const size = statSync(file).size;
    const headers = { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "accept-ranges": "bytes" };
    const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? "");
    if (range) {
      const start = Number(range[1]);
      const end = range[2] ? Number(range[2]) : size - 1;
      res.writeHead(206, { ...headers, "content-range": `bytes ${start}-${end}/${size}`, "content-length": end - start + 1 });
      createReadStream(file, { start, end }).pipe(res);
      return;
    }
    res.writeHead(200, { ...headers, "content-length": size });
    createReadStream(file).pipe(res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  other = createServer((_req, res) => {
    requestsElsewhere++;
    res.writeHead(200, { "content-type": "video/webm", "access-control-allow-origin": "*" });
    createReadStream(`${root}media/av.webm`).pipe(res);
  });
  await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
  elsewhere = `http://127.0.0.1:${(other.address() as AddressInfo).port}`;
});

after(() => {
  setWebSettings(original);
  server?.closeAllConnections();
  server?.close();
  other?.close();
});

const item = (overrides: Partial<MediaInfo>): MediaInfo => ({
  selector: "#v",
  tag: "video",
  kind: "video-with-audio-track",
  durationSeconds: 60,
  live: false,
  hasAudioTrack: true,
  audioSilent: false,
  autoplay: false,
  muted: false,
  loop: false,
  controls: true,
  tracks: [],
  alternatives: [],
  textAfter: "",
  textBefore: "",
  ...overrides,
});
const report = (media: MediaInfo[], rest: Partial<MediaReport> = {}): MediaReport => ({ media, embeds: [], otherFrames: 0, streams: [], ...rest });
const captions = (cueCount: number | null, lastCueEnd: number | null, firstCueStart: number | null = cueCount ? 0 : null) => [{ kind: "captions", lang: "ja", label: null, cueCount, firstCues: [], middleCues: [], lastCues: [], firstCueStart, lastCueEnd }];

test("メディア: 機械的に言うのは要確認までで、不適合は出さない", () => {
  // 字幕も代替もない動画。不適合かどうかは、コマを見た呼び出し側が決める。
  const bare = judgeMedia(report([item({})]));
  assert.deepEqual(bare.findings, []);
  assert.deepEqual(bare.needsJudgment, ["1.2.2", "1.2.3", "1.2.5", "1.2.8"]);
  assert.deepEqual(bare.inapplicable, ["1.2.1", "1.2.4", "1.2.9"]);

  // 字幕が空、または途中で終わるときは、要確認にする。長さ全体にあれば指摘しない。
  const empty = judgeMedia(report([item({ tracks: captions(0, null) })]));
  assert.deepEqual(empty.findings.map((f) => [f.sc.id, f.severity]), [["1.2.2", "review"]]);
  const short = judgeMedia(report([item({ tracks: captions(4, 20) })]));
  assert.deepEqual(short.findings.map((f) => [f.sc.id, f.severity]), [["1.2.2", "review"]]);
  assert.deepEqual(short.findings[0]?.details, { captionsEndSeconds: 20, durationSeconds: 60 });
  assert.deepEqual(judgeMedia(report([item({ tracks: captions(30, 58) })])).findings, []);
  // 後半にしかない字幕も、要確認にする。冒頭に少し間があるだけなら指摘しない。
  const late = judgeMedia(report([item({ tracks: captions(10, 58, 40) })]));
  assert.deepEqual(late.findings.map((f) => [f.sc.id, f.severity, f.details]), [["1.2.2", "review", { captionsStartSeconds: 40, durationSeconds: 60 }]]);
  assert.deepEqual(judgeMedia(report([item({ tracks: captions(30, 58, 20) })])).findings, []);
  // 読み込めなかった字幕は、指摘にせず、確かめられなかったことを伝える。
  const unread = judgeMedia(report([item({ tracks: captions(null, null) })]));
  assert.deepEqual(unread.findings, []);
  assert.match(unread.notes.join("\n"), /字幕トラックを読み込めず/);
});

test("メディア: 種類に応じて、判断が要る達成基準と該当しない達成基準を分ける", () => {
  const audio = judgeMedia(report([item({ tag: "audio", kind: "audio-only" })]));
  assert.deepEqual(audio.needsJudgment, ["1.2.1"]);
  assert.deepEqual(audio.inapplicable, ["1.2.2", "1.2.3", "1.2.5", "1.2.8", "1.2.4", "1.2.9"]);
  const silent = judgeMedia(report([item({ kind: "video-only", hasAudioTrack: false })]));
  assert.deepEqual(silent.needsJudgment, ["1.2.1", "1.2.8"]);

  // 種類が分からない動画は、どの達成基準にも当たりうる。
  const unknown = judgeMedia(report([item({ kind: "unknown", hasAudioTrack: null, durationSeconds: null })]));
  assert.deepEqual(unknown.needsJudgment, ["1.2.1", "1.2.2", "1.2.3", "1.2.5", "1.2.8"]);
  assert.match(unknown.notes.join("\n"), /音声トラックの有無を確かめられなかった/);

  // ライブ配信の手がかりがあるメディアは、人の確認に回す。不適合にはしない。
  const live = judgeMedia(report([item({ live: true, liveSignal: "manifest", durationSeconds: null })]));
  assert.deepEqual(live.findings.map((f) => [f.sc.id, f.severity]), [["1.2.4", "review"]]);
  assert.match(live.findings[0]!.message, /EXT-X-ENDLIST/);
  assert.ok(!live.inapplicable.includes("1.2.4"));
  // スクリプトが再生する要素は、一覧ファイルと結びつけられない。そのことを文面で伝える。
  const scripted = judgeMedia(report([item({ tag: "audio", kind: "audio-only", live: true, liveSignal: "page-manifest", durationSeconds: null })]));
  assert.deepEqual(scripted.findings.map((f) => [f.sc.id, f.severity]), [["1.2.9", "review"]]);
  assert.match(scripted.findings[0]!.message, /この要素がその配信を再生しているかは、確かめられません/);
  // MediaStream は、通話や、計算機が作った内容のこともある。その場合は対象にならないことを伝える。
  const call = judgeMedia(report([item({ live: true, liveSignal: "media-stream", durationSeconds: null })]));
  assert.deepEqual(call.findings.map((f) => [f.sc.id, f.severity]), [["1.2.4", "review"]]);
  assert.match(call.findings[0]!.message, /通話/);

  // 長さを読み取れないだけのメディアは、ライブ配信として指摘しない。
  // 応答が最後まで届いていれば、終わりのあるファイル。1.2.4 と 1.2.9 は、該当しないと推定する。
  const finite = judgeMedia(report([item({ tag: "audio", kind: "audio-only", durationSeconds: null, lengthUnreadable: "finite" })]));
  assert.deepEqual(finite.findings, []);
  assert.ok(finite.inapplicable.includes("1.2.4") && finite.inapplicable.includes("1.2.9"));
  assert.match(finite.notes.join("\n"), /#v は、長さを読み取れませんでした。データは最後まで届いているので、ライブ配信とはみなしていません/);
  // 終わりのあるファイルかどうかも分からないときは、指摘せず、該当しないとも言わない。
  const undetermined = judgeMedia(report([item({ tag: "audio", kind: "audio-only", durationSeconds: null, lengthUnreadable: "undetermined" })]));
  assert.deepEqual(undetermined.findings, []);
  assert.ok(!undetermined.inapplicable.includes("1.2.4") && !undetermined.inapplicable.includes("1.2.9"));
  assert.match(undetermined.notes.join("\n"), /ライブ配信かどうかを決められませんでした/);

  // 埋め込みやほかのフレームがあるページでは、該当しないとは言わない。
  const mixed = judgeMedia(report([item({ tag: "audio", kind: "audio-only" })], { otherFrames: 1 }));
  assert.deepEqual(mixed.inapplicable, []);
  const embedded = judgeMedia(report([], { embeds: [{ selector: "#p", tag: "iframe", service: "YouTube", host: "www.youtube.com", title: null }] }));
  assert.deepEqual(embedded.needsJudgment, []);
  assert.match(embedded.notes.join("\n"), /埋め込みのプレーヤーが 1 件あります \(YouTube\)/);
});

test("メディア: 字幕の中身、近くの代替、途中のコマを判断材料として返す", async () => {
  const result = await collectEvidence({ url: `${base}/media-good.html` });
  const captioned = result.items.find((i) => i.id === "1.2.2");
  assert.ok(captioned?.question && captioned.failWhen && captioned.unsureWhen);
  const media = (captioned.evidence.media as MediaInfo[])[0]!;
  assert.equal(media.selector, "#captioned");
  assert.equal(media.kind, "video-with-audio-track");
  assert.equal(media.hasAudioTrack, true);
  // 短いメディアは、音声を取り出して、音が入っていることまで確かめる。
  assert.equal(media.audioSilent, false);
  assert.equal(media.durationSeconds, 6);
  assert.deepEqual(media.tracks, [{ kind: "captions", lang: "ja", label: "日本語", cueCount: 3, firstCues: ["こんにちは。kikori の紹介です。", "[斧で木を切る音]", "以上です。"], middleCues: [], lastCues: [], firstCueStart: 0, lastCueEnd: 6 }]);
  assert.ok(media.alternatives.some((alternative) => alternative.text === "動画の書き起こし" && alternative.href?.endsWith("#text")));
  // 音声だけ、映像だけのメディアはないので、1.2.1 の材料には何も入らない。
  assert.deepEqual(result.items.find((i) => i.id === "1.2.1")?.evidence.media, []);
  // ページ全体の 1 枚に加えて、動画の 3 か所のコマが付く。
  assert.equal(result.screenshots.length, 4);
  assert.match(result.screenshots[2]!.description, /#captioned の 3 秒の位置のコマ/);

  const withoutFrames = await collectEvidence({ url: `${base}/media-good.html`, criteria: ["1.2.2"], mediaFrames: false });
  assert.equal(withoutFrames.screenshots.length, 1);
});

test("メディア: 映像だけ、音声だけ、読み込めないメディアを見分ける", async () => {
  const result = await collectEvidence({ url: `${base}/media-bad.html`, criteria: ["1.2.1", "1.2.2"], screenshot: false });
  const kinds = (id: string): Record<string, string> => Object.fromEntries((result.items.find((i) => i.id === id)!.evidence.media as MediaInfo[]).map((m) => [m.selector, m.kind]));
  // 種類が分からないメディアは、どちらの材料にも入れる。
  // 無音の音声トラックを持つ動画は、映像だけの動画として扱う。
  assert.deepEqual(kinds("1.2.1"), { "#silent": "video-only", "#muted-track": "video-only", "#podcast": "audio-only", "#broken": "unknown" });
  const all = result.items.find((i) => i.id === "1.2.1")!.evidence.media as MediaInfo[];
  assert.deepEqual([all.find((m) => m.selector === "#muted-track")!.hasAudioTrack, all.find((m) => m.selector === "#muted-track")!.audioSilent], [true, true]);
  assert.deepEqual([all.find((m) => m.selector === "#silent")!.hasAudioTrack, all.find((m) => m.selector === "#silent")!.audioSilent], [false, null]);
  assert.deepEqual(kinds("1.2.2"), { "#no-captions": "video-with-audio-track", "#short-captions": "video-with-audio-track", "#empty-captions": "video-with-audio-track", "#broken": "unknown" });
  const media = result.items.find((i) => i.id === "1.2.2")!.evidence.media as MediaInfo[];
  // preload="none" の動画も、長さと字幕を読む。
  const short = media.find((m) => m.selector === "#short-captions")!;
  assert.equal(short.durationSeconds, 6);
  assert.equal(short.tracks[0]?.lastCueEnd, 1.5);
  assert.equal(media.find((m) => m.selector === "#empty-captions")!.tracks[0]?.cueCount, 0);
  // 「字幕のない動画」という見出しを、代替として拾わない。
  assert.deepEqual(media.find((m) => m.selector === "#no-captions")!.alternatives, []);
  assert.match(media.find((m) => m.selector === "#broken")!.problem ?? "", /could not be loaded/);
  assert.equal(result.screenshots.length, 0);
});

test("メディア: 近くにある別の音声や動画を材料に入れ、聞けないときは unsure にするよう伝える", async () => {
  const result = await collectEvidence({ url: `${base}/described`, criteria: ["1.2.1"], screenshot: false, mediaFrames: false });
  const item = result.items.find((i) => i.id === "1.2.1")!;
  const media = Object.fromEntries((item.evidence.media as MediaInfo[]).map((m) => [m.selector, m]));
  assert.deepEqual(media["#quiet"]?.nearbyMedia, [{ selector: "#told", tag: "audio", kind: "audio-only", position: "after" }]);
  assert.deepEqual(media["#told"]?.nearbyMedia, [{ selector: "#quiet", tag: "video", kind: "video-only", position: "before" }]);
  // すぐ隣の要素の中にあるメディアも、近くのものとして数える。
  assert.deepEqual(media["#wrapped"]?.nearbyMedia, [{ selector: "#beside", tag: "audio", kind: "audio-only", position: "after" }]);
  // そばにメディアのない動画には、付けない。代替が見当たらないことは、これまでどおり材料から分かる。
  assert.equal("nearbyMedia" in media["#apart"]!, false);
  assert.deepEqual([media["#apart"]?.kind, media["#apart"]?.alternatives], ["video-only", []]);
  // 同じ親の中でも、間に文章をはさむメディアは、近くに数えない。
  // 音声どうし、音のない動画どうしは、隣り合っていても互いの代替にならないので、付けない。
  const apart = await collectEvidence({ url: `${base}/apart`, criteria: ["1.2.1"], screenshot: false, mediaFrames: false });
  const others = Object.fromEntries((apart.items[0]!.evidence.media as MediaInfo[]).map((m) => [m.selector, m]));
  for (const selector of ["#far-video", "#far-audio", "#episode-1", "#episode-2", "#clip-1", "#clip-2"]) {
    assert.equal("nearbyMedia" in others[selector]!, false, selector);
    assert.deepEqual(others[selector]?.alternatives, [], selector);
  }
  assert.match(item.unsureWhen ?? "", /nearbyMedia/);
  assert.match(item.unsureWhen ?? "", /nearbyMedia がなければ/);
  assert.match(item.unsureWhen ?? "", /音声を聞けない/);

  // そばにメディアのないページでは、材料の形は変わらない。
  const alone = await collectEvidence({ url: `${base}/media-bad.html`, criteria: ["1.2.1"], screenshot: false, mediaFrames: false });
  assert.equal((alone.items[0]!.evidence.media as MediaInfo[]).some((m) => "nearbyMedia" in m), false);
});

test("メディア: 見た目の検査が、字幕の不足を要確認にし、判断待ちの達成基準を返す", async () => {
  const result = await checkPresentation({ url: `${base}/media-bad.html`, motion: false });
  const media = result.findings.filter((f) => f.sc.id.startsWith("1.2."));
  assert.deepEqual(media.map((f) => [f.sc.id, f.severity, f.selector]).sort(), [
    ["1.2.2", "review", "#empty-captions"],
    ["1.2.2", "review", "#short-captions"],
  ]);
  // 動画と音声のほかの達成基準 (ページの部品から判断待ちになる 1.3.6 など) は、ここでは見ない。
  assert.deepEqual(result.needsJudgment?.filter((id) => id.startsWith("1.2.")), ["1.2.1", "1.2.2", "1.2.3", "1.2.5", "1.2.8"]);
  assert.ok(result.inapplicable?.includes("1.2.4"));
  assert.ok(!result.checked.some((id) => id.startsWith("1.2.")));

  // 動画も音声もないページでは、これまでどおり該当しないと推定する。
  const plain = await checkPresentation({ url: `${base}/plain`, motion: false });
  assert.ok(plain.inapplicable?.includes("1.2.2"));
  assert.ok(!plain.needsJudgment?.some((id) => id.startsWith("1.2.")));
  const nothing = await collectEvidence({ url: `${base}/plain`, screenshot: false });
  assert.ok(!nothing.items.some((i) => i.id.startsWith("1.2.")));
  // 求められたときは、メディアがなくても項目を返す。
  const asked = await collectEvidence({ url: `${base}/plain`, criteria: ["1.2.2"], screenshot: false });
  assert.deepEqual(asked.items[0]?.evidence.media, []);
});

test("メディア: 埋め込みのプレーヤーは、確かめられないことを伝え、該当しないとは言わない", async () => {
  const result = await checkPresentation({ url: `${base}/embed`, motion: false });
  assert.match(result.notes?.join("\n") ?? "", /埋め込みのプレーヤーが 1 件あります \(YouTube\)/);
  assert.ok(!result.inapplicable?.includes("1.2.2"));
  const evidence = await collectEvidence({ url: `${base}/embed`, criteria: ["1.2.2"], screenshot: false });
  // 材料の 1 件ごとに付く ID は、ここでは比べない。
  assert.deepEqual((evidence.items[0]?.evidence.embeddedPlayers as { evidenceId: string }[]).map(({ evidenceId: _id, ...player }) => player), [{ selector: "#player", tag: "iframe", service: "YouTube", host: "www.youtube.com", title: "紹介の動画" }]);
});

test("メディア: 監査では判断待ちになり、pass の判断にも、確かめていない範囲を添える", async () => {
  const url = `${base}/media-good.html`;
  const before = await auditPage({ url, motion: false });
  const status = (audit: typeof before, id: string) => audit.criteria.find((row) => row.id === id);
  assert.equal(status(before, "1.2.2")?.status, "needs_judgment");
  assert.equal(status(before, "1.2.3")?.status, "needs_judgment");
  assert.equal(status(before, "1.2.5")?.status, "needs_judgment");
  assert.equal(status(before, "1.2.1")?.status, "inapplicable");
  assert.equal(status(before, "1.2.4")?.status, "inapplicable");

  const judged = await auditPage({
    url,
    motion: false,
    judgments: [
      { id: "1.2.2", verdict: "pass", reason: "字幕トラックがあり、キューが全体にわたっている。" },
      { id: "1.2.3", verdict: "fail", reason: "映像だけで伝えている内容に代替がない。", evidenceIds: ["1.2.3:all"] },
    ],
  });
  assert.equal(status(judged, "1.2.2")?.status, "judged_pass");
  assert.match(status(judged, "1.2.2")?.note ?? "", /音声は聞いていない/);
  assert.equal(status(judged, "1.2.3")?.status, "fail");
});

test("メディア: 有効にしていなければ調べず、結果は機能を足す前と同じになる", async () => {
  setWebSettings({ ...original, experimental: [] });
  try {
    const result = await checkPresentation({ url: `${base}/media-bad.html`, motion: false });
    assert.ok(!result.findings.some((f) => f.sc.id.startsWith("1.2.")));
    assert.ok(!result.needsJudgment?.some((id) => id.startsWith("1.2.")));
    assert.ok(!result.inapplicable?.some((id) => id.startsWith("1.2.")));
    const evidence = await collectEvidence({ url: `${base}/media-bad.html`, criteria: ["1.2.2", "1.4.2", "2.4.2"], screenshot: false });
    assert.deepEqual(evidence.items.map((i) => i.id), ["2.4.2"]);
    const audit = await auditPage({ url: `${base}/media-good.html`, motion: false });
    assert.equal(audit.criteria.find((row) => row.id === "1.2.1")?.status, "not_checked");
  } finally {
    setWebSettings({ ...original, experimental: ["media"] });
  }

  // 有効にしていても、呼び出しごとに止められる。そのときは、調べていないことを伝える。
  const skipped = await checkPresentation({ url: `${base}/media-bad.html`, motion: false, media: false });
  assert.ok(!skipped.needsJudgment?.some((id) => id.startsWith("1.2.")));
  assert.match(skipped.notes?.join("\n") ?? "", /media に false が指定されたため、動画と音声の字幕や代替は調べていません/);
  const none = await collectEvidence({ url: `${base}/media-bad.html`, criteria: ["1.2.2"], screenshot: false, media: false });
  assert.deepEqual(none.items, []);
});

test("メディア: 長い字幕は、最初、途中、最後のキューを材料に入れる", async () => {
  const result = await collectEvidence({ url: `${base}/long`, criteria: ["1.2.2"], screenshot: false });
  const track = (result.items[0]!.evidence.media as MediaInfo[])[0]!.tracks[0]!;
  assert.equal(track.cueCount, 14);
  assert.deepEqual([track.firstCueStart, track.lastCueEnd], [0, 5.6]);
  assert.deepEqual(track.firstCues, ["台詞 1", "台詞 2", "台詞 3", "台詞 4", "台詞 5"]);
  assert.deepEqual(track.middleCues, ["台詞 7", "台詞 8", "台詞 9"]);
  assert.deepEqual(track.lastCues, ["台詞 12", "台詞 13", "台詞 14"]);
});

test("メディア: 開いてよいホストに含まれない配信元へは、音声を確かめるためにも読みにいかない", async () => {
  const host = new URL(base).host;
  setWebSettings({ ...original, allowedHosts: [host], experimental: ["media"] });
  try {
    requestsElsewhere = 0;
    const blocked = await collectEvidence({ url: `${base}/elsewhere`, criteria: ["1.2.2"], screenshot: false });
    const media = (blocked.items[0]!.evidence.media as MediaInfo[])[0]!;
    assert.equal(requestsElsewhere, 0);
    assert.deepEqual([media.kind, media.hasAudioTrack, media.audioSilent], ["unknown", null, null]);

    // 配信元も許可すれば、読み込んで確かめる。
    setWebSettings({ ...original, allowedHosts: [host, new URL(elsewhere).host], experimental: ["media"] });
    const allowed = await collectEvidence({ url: `${base}/elsewhere`, criteria: ["1.2.2"], screenshot: false });
    const loaded = (allowed.items[0]!.evidence.media as MediaInfo[])[0]!;
    assert.ok(requestsElsewhere > 0);
    assert.deepEqual([loaded.kind, loaded.hasAudioTrack, loaded.audioSilent], ["video-with-audio-track", true, false]);
  } finally {
    setWebSettings({ ...original, experimental: ["media"] });
  }
});

test("メディア: 配信の一覧ファイルから、字幕と音声解説の宣言を読む", () => {
  const hls = parseHls(`#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="日本語",LANGUAGE="ja",DEFAULT=YES,URI="a.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="音声解説",LANGUAGE="ja",CHARACTERISTICS="public.accessibility.describes-video",URI="ad.m3u8"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="日本語",LANGUAGE="ja",URI="s.m3u8"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s",NAME="聴覚障害者向け",LANGUAGE="ja",CHARACTERISTICS="public.accessibility.transcribes-spoken-dialog,public.accessibility.describes-music-and-sound",URI="cc.m3u8"
#EXT-X-MEDIA:TYPE=CLOSED-CAPTIONS,GROUP-ID="cc",NAME="CC1",LANGUAGE="en",INSTREAM-ID="CC1"
#EXT-X-STREAM-INF:BANDWIDTH=100000,AUDIO="a",SUBTITLES="s"
v.m3u8`);
  assert.deepEqual(hls, {
    tracks: [
      { kind: "descriptions", lang: "ja", name: "音声解説" },
      { kind: "subtitles", lang: "ja", name: "日本語" },
      { kind: "captions", lang: "ja", name: "聴覚障害者向け" },
      { kind: "captions", lang: "en", name: "CC1" },
    ],
    audioTracks: 2,
    live: false,
  });
  // 区間の一覧には宣言がないので、何も言えない。一覧ファイルでないものも読まない。
  assert.equal(parseHls("#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nseg0.m4s\n#EXT-X-ENDLIST\n"), null);
  assert.equal(parseHls("<html>"), null);
  // 字幕の宣言のない配信は、宣言がないことが分かる。
  assert.deepEqual(parseHls("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nv.m3u8"), { tracks: [], audioTracks: null, live: false });
  // 区間の一覧に EXT-X-ENDLIST がなければ、配信が続いている。VOD と宣言された一覧は、続いていない。
  assert.deepEqual(parseHls("#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\nseg0.m4s"), { tracks: [], audioTracks: null, live: true });
  assert.equal(parseHls("#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXTINF:4,\nseg0.m4s"), null);
  // 長い一覧でも、末尾の EXT-X-ENDLIST を見落とさない。
  assert.equal(parseHls(`#EXTM3U\n#EXT-X-TARGETDURATION:4\n${"#EXTINF:4,\nseg.m4s\n".repeat(4000)}#EXT-X-ENDLIST\n`), null);

  const dash = parseDash(`<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011"><Period>
<AdaptationSet contentType="video" mimeType="video/mp4"><Representation id="v"/></AdaptationSet>
<AdaptationSet contentType="audio" lang="ja"><Representation id="a"/></AdaptationSet>
<AdaptationSet contentType="audio" lang="ja"><Role schemeIdUri="urn:mpeg:dash:role:2011" value="description"/><Label>音声解説</Label><Representation id="ad"/></AdaptationSet>
<AdaptationSet mimeType="text/vtt" lang="ja"><Role schemeIdUri="urn:mpeg:dash:role:2011" value="caption"/><Representation id="cc"/></AdaptationSet>
<AdaptationSet contentType="text" lang="en"><Role schemeIdUri="urn:mpeg:dash:role:2011" value="subtitle"/><Representation id="s" mimeType="application/ttml+xml"/></AdaptationSet>
</Period></MPD>`);
  assert.deepEqual(dash, {
    tracks: [
      { kind: "descriptions", lang: "ja", name: "音声解説" },
      { kind: "captions", lang: "ja", name: null },
      { kind: "subtitles", lang: "en", name: null },
    ],
    audioTracks: 2,
    live: false,
  });
  assert.equal(parseDash("#EXTM3U"), null);
  // MPD の type が dynamic なら、配信が続いている。static と、指定のないものは、続いていない。
  assert.equal(parseDash('<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="dynamic"><Period/></MPD>')?.live, true);
  assert.equal(parseDash('<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static"><Period/></MPD>')?.live, false);

  // 一覧ファイルの中身は、検査しているページのもの。壊れたものや、宣言を大量に並べたものでも、すぐに読み終える。
  const started = Date.now();
  const unterminated = parseDash(`<MPD>${'<AdaptationSet contentType="text">'.repeat(20000)}`);
  const flood = parseDash(`<MPD>${'<AdaptationSet contentType="text"></AdaptationSet>'.repeat(20000)}`);
  assert.ok(Date.now() - started < 1000);
  assert.deepEqual(unterminated?.tracks, []);
  // 読む宣言の数には上限がある。
  assert.equal(flood?.tracks.length, 200);
  // 終わりのないタグ、極端に長いタグや行も、時間をかけずに読み飛ばす。
  const again = Date.now();
  assert.deepEqual(parseDash(`<MPD><AdaptationSet contentType="text">${"<Role ".repeat(40000)}`)?.tracks, []);
  assert.deepEqual(parseDash(`<MPD><AdaptationSet contentType="text" ${"x".repeat(5000)}></AdaptationSet><AdaptationSet mimeType="text/vtt"/>`)?.tracks, [{ kind: "subtitles", lang: null, name: null }]);
  assert.deepEqual(parseHls(`#EXTM3U\n#EXT-X-MEDIA:${"A".repeat(200000)}\n#EXT-X-MEDIA:TYPE=SUBTITLES,NAME="字幕",LANGUAGE="ja"`), { tracks: [{ kind: "subtitles", lang: "ja", name: "字幕" }], audioTracks: null, live: false });
  assert.ok(Date.now() - again < 1000);
});

test("メディア: 動画の要素に現れない字幕も、配信の宣言から分かる", async () => {
  const result = await collectEvidence({ url: `${base}/stream`, criteria: ["1.2.2"], screenshot: false, waitMs: 1500 });
  const evidence = result.items[0]!.evidence;
  const media = (evidence.media as MediaInfo[])[0]!;
  // 種類、長さ、音声トラックの有無は、配信でも分かる。無音かどうかは確かめられない。
  assert.deepEqual([media.kind, media.hasAudioTrack, media.audioSilent], ["video-with-audio-track", true, null]);
  assert.ok((media.durationSeconds ?? 0) >= 5.5);
  assert.deepEqual(media.tracks, []);
  // 一覧ファイルには、字幕の宣言がある。
  const streams = evidence.streams as StreamManifest[];
  assert.deepEqual(streams.map((stream) => [new URL(stream.url).pathname, stream.format, stream.tracks]), [["/media/hls/master.m3u8", "hls", [{ kind: "subtitles", lang: "ja", name: "subtitle_0" }]]]);

  const check = await checkPresentation({ url: `${base}/stream`, motion: false, waitMs: 1500 });
  assert.match(check.notes?.join("\n") ?? "", /ストリーミング配信の一覧ファイルに、字幕 1 件、音声解説 0 件の宣言があります/);
  // 配信のないページでは、何も返さない。
  const plain = await collectEvidence({ url: `${base}/media-good.html`, criteria: ["1.2.2"], screenshot: false });
  assert.deepEqual(plain.items[0]!.evidence.streams, []);
});

test("メディア: 終わらない一覧ファイルの応答を、待ちつづけない", async () => {
  const started = Date.now();
  const result = await collectEvidence({ url: `${base}/endless`, criteria: ["1.2.2"], screenshot: false });
  assert.ok(Date.now() - started < 20000);
  assert.deepEqual(result.items[0]!.evidence.streams, []);
});

test("メディア: 長さを読み取れないだけの収録済みのファイルを、ライブ配信として指摘しない", async () => {
  // サーバーが範囲の指定に応えないと、ブラウザは ogg の長さを読み取れず、duration が Infinity になる。
  // このページは、ライブ配信の一覧ファイルも読み込むが、再生はしない。再生するのは、収録済みの音声だけ。
  const check = await checkPresentation({ url: `${base}/media-unseekable.html`, motion: false, waitMs: 1000 });
  assert.deepEqual(check.findings.filter((f) => f.sc.id === "1.2.4" || f.sc.id === "1.2.9"), []);
  // 応答が最後まで届いているので、終わりのあるファイルと分かる。ライブだけが対象の達成基準は、該当しないと推定する。
  assert.ok(check.inapplicable?.includes("1.2.4") && check.inapplicable.includes("1.2.9"));
  assert.match(check.notes?.join("\n") ?? "", /#clip は、長さを読み取れませんでした。データは最後まで届いているので、ライブ配信とはみなしていません/);

  const evidence = await collectEvidence({ url: `${base}/media-unseekable.html`, criteria: ["1.2.1"], screenshot: false, waitMs: 1000 });
  const media = Object.fromEntries((evidence.items[0]!.evidence.media as MediaInfo[]).map((m) => [m.selector, [m.live, m.lengthUnreadable, m.durationSeconds]]));
  assert.deepEqual(media["#clip"], [false, "finite", null]);
  assert.deepEqual(media["#chunked"], [false, "finite", null]);
  // 音声のトラックがない MediaStream は、ライブの音声を含まない。
  assert.equal(media["#drawn"]?.[0], false);
  // Blob から作った場所の音声は、そろったデータ。ページがライブ配信の一覧ファイルを読み込んでいても、ライブ配信としない。
  assert.deepEqual(media["#memo"], [false, undefined, 6]);
});

test("メディア: 応答が終わらないだけでは、ライブ配信として指摘しない", async () => {
  // #long は収録済みの大きなファイル、#radio は終わりのない配信。どちらも、長さを知らせない応答が終わらない。
  // ブラウザからは区別できないので、どちらも指摘せず、注記で伝える。1.2.4 と 1.2.9 を、該当しないとも言わない。
  const check = await checkPresentation({ url: `${base}/media-length-unknown.html`, motion: false, waitMs: 1500 });
  assert.deepEqual(check.findings.filter((f) => f.sc.id === "1.2.4" || f.sc.id === "1.2.9"), []);
  assert.ok(!check.inapplicable?.includes("1.2.4") && !check.inapplicable?.includes("1.2.9"));
  assert.match(check.notes?.join("\n") ?? "", /#long は、長さを読み取れず、ライブ配信かどうかを決められませんでした/);
  assert.match(check.notes?.join("\n") ?? "", /#radio は、長さを読み取れず、ライブ配信かどうかを決められませんでした/);

  const evidence = await collectEvidence({ url: `${base}/media-length-unknown.html`, criteria: ["1.2.1"], screenshot: false, waitMs: 1500 });
  const media = Object.fromEntries((evidence.items[0]!.evidence.media as MediaInfo[]).map((m) => [m.selector, [m.live, m.lengthUnreadable]]));
  assert.deepEqual(media["#long"], [false, "undetermined"]);
  assert.deepEqual(media["#radio"], [false, "undetermined"]);
});

test("メディア: ライブ配信かどうかを、出どころと一覧ファイルから決める", () => {
  const feed = (over: Partial<MediaFeed>): MediaFeed => ({ from: "url", url: "https://example.com/a.ogg", streamAudioTracks: 0, endless: true, ...over });
  const liveList: StreamManifest = { url: "https://example.com/live.m3u8", format: "hls", tracks: [], audioTracks: null, live: true };
  const never = (): boolean => false;
  const always = (): boolean => true;
  // 長さに終わりがないだけでは、ライブ配信としない。応答が最後まで届いていれば、終わりのあるファイル。
  assert.deepEqual(liveness(feed({}), [], always), { live: false, lengthUnreadable: "finite" });
  assert.deepEqual(liveness(feed({}), [], never), { live: false, lengthUnreadable: "undetermined" });
  assert.deepEqual(liveness(feed({ endless: false }), [liveList], never), { live: false });
  // 一覧ファイルの応答は、ライブ配信でもすぐに終わる。終わりのあるファイルとは言わない。
  assert.deepEqual(liveness(feed({ url: "https://example.com/other.m3u8?token=1" }), [], always), { live: false, lengthUnreadable: "undetermined" });
  // ブラウザが一覧ファイルをそのまま再生していて、終わりを宣言していない一覧ファイルがある。
  assert.deepEqual(liveness(feed({ url: "https://example.com/master.m3u8" }), [liveList], always), { live: true, liveSignal: "manifest" });
  // ほかのファイルを再生する要素は、ページがライブ配信の一覧ファイルを読み込んでいても、ライブ配信としない。
  assert.deepEqual(liveness(feed({}), [liveList], always), { live: false, lengthUnreadable: "finite" });
  // スクリプトがデータを渡す要素は、一覧ファイルと結びつけられないので、別の手がかりにする。
  assert.deepEqual(liveness(feed({ from: "media-source", url: "blob:https://example.com/1" }), [liveList], never), { live: true, liveSignal: "page-manifest" });
  assert.deepEqual(liveness(feed({ from: "media-source", url: "blob:https://example.com/1" }), [], never), { live: false, lengthUnreadable: "undetermined" });
  // Blob は、あとから増えない。録音したデータのように長さを読み取れなくても、ライブ配信ではない。
  assert.deepEqual(liveness(feed({ from: "blob", url: "blob:https://example.com/2" }), [liveList], never), { live: false, lengthUnreadable: "finite" });
  assert.deepEqual(liveness(feed({ from: "blob", url: "blob:https://example.com/2", endless: false }), [liveList], never), { live: false });
  // MediaStream は、音声のトラックがあるときだけ。
  assert.deepEqual(liveness(feed({ from: "media-stream", url: "", streamAudioTracks: 1 }), [], never), { live: true, liveSignal: "media-stream" });
  assert.deepEqual(liveness(feed({ from: "media-stream", url: "", streamAudioTracks: 0 }), [], never), { live: false });
});

test("メディア: 手がかりのあるライブ配信は、手がかりを添えて要確認にする", async () => {
  const check = await checkPresentation({ url: `${base}/media-live.html`, motion: false, waitMs: 1500 });
  const live = check.findings.filter((f) => f.sc.id === "1.2.4" || f.sc.id === "1.2.9");
  assert.deepEqual(live.map((f) => [f.sc.id, f.severity, f.selector, f.details?.signal]).sort(), [
    ["1.2.4", "review", "#player", "page-manifest"],
    ["1.2.4", "review", "#relay", "manifest"],
    ["1.2.4", "review", "#venue", "media-stream"],
  ]);
  assert.ok(!check.inapplicable?.includes("1.2.4") && !check.inapplicable?.includes("1.2.9"));
});

test("メディア: 種類で外した要素を omittedByKind に残し、見えているか、利用者が再生を始められるかを返す", async () => {
  const result = await collectEvidence({ url: `${base}/mixed`, criteria: ["1.2.2"] });
  const evidence = result.items.find((i) => i.id === "1.2.2")!.evidence;
  assert.deepEqual((evidence.omittedByKind as { evidenceId: string }[]).map(({ evidenceId: _id, ...omitted }) => omitted), [{ selector: "#quiet", kind: "video-only" }]);
  const media = Object.fromEntries((evidence.media as MediaInfo[]).map((m) => [m.selector, m]));
  assert.deepEqual([media["#hidden"]!.rendered, media["#hidden"]!.visible, media["#hidden"]!.userCanStart], [false, false, false]);
  // controls も autoplay もない動画は、ページの部品では再生を始められない。
  assert.deepEqual([media["#bare"]!.visible, media["#bare"]!.userCanStart, media["#bare"]!.size], [true, false, "160x90"]);
  // コマは、1.2.2 の対象になる音声つきの動画だけから撮る。映像だけの #quiet は撮らない。
  assert.ok(result.screenshots.length > 1);
  assert.ok(result.screenshots.slice(1).every((shot) => !shot.description.includes("#quiet")));

  const quiet = await collectEvidence({ url: `${base}/mixed`, criteria: ["1.2.1"], screenshot: false });
  const only = quiet.items.find((i) => i.id === "1.2.1")!.evidence;
  assert.deepEqual((only.media as MediaInfo[]).map((m) => [m.selector, m.visible, m.userCanStart]), [["#quiet", true, true]]);
});
