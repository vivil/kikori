import type { Page } from "playwright";
import { criterion } from "../criteria.js";
import { tr } from "../i18n.js";
import type { Finding } from "../types.js";
import { mediaResponseEnded, streamsOf, type StreamManifest } from "./streams.js";

/**
 * ページの中の動画と音声について、機械的に分かることを集める。
 * 字幕が音声と合っているか、映像だけで伝えている内容があるか、といった判断はしない。
 */

export interface MediaTrack {
  /** captions、subtitles、descriptions、chapters、metadata のいずれか */
  kind: string;
  lang: string | null;
  label: string | null;
  /** キューの数。読み込めなかったときは null */
  cueCount: number | null;
  /** 最初のほうのキューの文面 */
  firstCues: string[];
  /** 途中のキューの文面。キューが少ないときは空 */
  middleCues: string[];
  /** 最後のほうのキューの文面。firstCues と重ならないものだけ */
  lastCues: string[];
  /** 最初のキューが始まる時刻 (秒)。キューがないときは null */
  firstCueStart: number | null;
  /** 最後のキューが終わる時刻 (秒)。キューがないときは null */
  lastCueEnd: number | null;
}

export interface MediaAlternative {
  text: string;
  href: string | null;
}

/**
 * - audio-only: 音声だけ
 * - video-only: 映像だけ。音声トラックがないか、あっても無音だと確かめられた
 * - video-with-audio-track: 映像と音声トラックがある。無音かどうかを確かめられなかったものも含む
 * - unknown: 読み込めなかったなどで、決められない
 */
export type MediaKind = "audio-only" | "video-only" | "video-with-audio-track" | "unknown";

export interface MediaInfo {
  selector: string;
  tag: "video" | "audio";
  kind: MediaKind;
  /** 長さ (秒)。読めないときは null */
  durationSeconds: number | null;
  /**
   * ライブ配信らしいか。liveSignal の手がかりがあるときだけ true になる。
   * 長さに終わりがない (duration が Infinity) だけでは true にしない。
   * 範囲の指定に応えないサーバーが配る短いファイルでも、長さは Infinity になる。
   */
  live: boolean;
  /** live を true にした手がかり */
  liveSignal?: LiveSignal;
  /**
   * 長さを読み取れなかった (duration が Infinity) が、ライブ配信の手がかりもないときに持つ。
   * - finite: データが最後まで届いている。終わりのあるファイルなので、ライブ配信ではない。
   * - undetermined: 終わりのあるファイルかどうかも、確かめられなかった。
   */
  lengthUnreadable?: "finite" | "undetermined";
  /** 音声トラックがあるか。確かめられなかったときは null。無音のトラックでも true になる */
  hasAudioTrack: boolean | null;
  /** 音声トラックが無音か。音声を取り出して確かめられたときだけ true か false になり、確かめられなければ null */
  audioSilent: boolean | null;
  autoplay: boolean;
  muted: boolean;
  loop: boolean;
  controls: boolean;
  /** 要素に表示の箱があるか (幅と高さがあり、display が none でない)。音声の要素は、controls がなければ箱を持たない */
  rendered?: boolean;
  /** 画面に見えているか (rendered で、visibility や透明度で隠されていない) */
  visible?: boolean;
  /** 表示の大きさ (幅x高さ、px) */
  size?: string;
  /**
   * 利用者がページの部品で再生を始められるか。autoplay か、見えている controls があるとき true。
   * スクリプトで再生する独自のボタンは見ていないので、false でも再生の手段がないとは限らない。
   */
  userCanStart?: boolean;
  tracks: MediaTrack[];
  /** 近くにある、書き起こしや代替らしいリンクと文章 */
  alternatives: MediaAlternative[];
  /** メディアのすぐあとに続く文章の冒頭 */
  textAfter: string;
  /** メディアのすぐ前にある文章の末尾 */
  textBefore: string;
  /**
   * すぐ前かすぐ後ろにある、ほかの video と audio の要素。音のない動画と、音声だけのメディアが隣り合う組にだけ持つ。
   * 音のない動画の隣に置いた音声が、その動画の説明になっていることがある。音は聞けないので、位置の事実だけを伝える。
   */
  nearbyMedia?: { selector: string; tag: "video" | "audio"; kind?: MediaKind; position: "before" | "after" }[];
  /** 前後の文章のうち、支援技術から隠されているもの。あるときだけ持つ */
  textHiddenFromAssistiveTech?: string;
  /** 読み込めなかった理由 */
  problem?: string;
}

/**
 * ライブ配信の手がかり。
 * - media-stream: 要素が MediaStream (カメラ、マイク、通話、画面の取り込みなど) を再生していて、音声のトラックがある
 * - manifest: 要素が配信の一覧ファイルをそのまま再生していて、ページが読み込んだ一覧ファイルが終わりを宣言していない
 * - page-manifest: ページが読み込んだ一覧ファイルが終わりを宣言していて、要素はスクリプトが渡すデータを再生している。
 *   その要素がその配信を再生しているかは、確かめられていない
 */
export type LiveSignal = "media-stream" | "manifest" | "page-manifest";

export interface EmbeddedPlayer {
  selector: string;
  tag: string;
  /** 動画や音声のサービスと分かるときの名前 */
  service: string | null;
  /** 埋め込み先のホスト */
  host: string | null;
  /** 埋め込みに付いた名前 (title か aria-label)。ないときは null */
  title: string | null;
}

export interface MediaReport {
  media: MediaInfo[];
  /** iframe、object、embed による埋め込み。中身は確かめていない */
  embeds: EmbeddedPlayer[];
  /** 上のどちらにも数えなかった iframe、object、embed の数。メディアを含むかどうかは分からない */
  otherFrames: number;
  /** 埋め込みのプレーヤーの総数。embeds は先頭の MAX_EMBEDS 件まで。切ったときだけ付く */
  embedsTotal?: number;
  /**
   * ページが読み込んだ、ストリーミング配信の一覧ファイル。字幕や音声解説のトラックの宣言が入っている。
   * プレーヤーによっては、ここに宣言のある字幕が、動画の要素のトラックには現れない。
   */
  streams: StreamManifest[];
  /** 上限を超えたため、調べなかった video と audio の要素の数。ないときは省く。 */
  skipped?: number;
  /**
   * 部品の shadow root (開いたものも閉じたものも) の中にある、video、audio、iframe、object、embed の数。ないときは省く。
   * shadow root の中の要素は、外から指すセレクターが作れないので、中身は調べず、数だけを数える。
   */
  inShadowRoots?: number;
  /** 閉じた shadow root の中を確かめられなかった (デバッグ用プロトコルで文書の木を読めなかった)。確かめられたときは省く。 */
  shadowUnknown?: boolean;
}

/** 字幕のキューが、メディアの長さのこの割合より手前で終わるか、この割合より後に始まれば、一部にしかないとみなす。 */
const CAPTIONS_COVER = 0.5;

export interface MediaVerdict {
  findings: Finding[];
  /** 呼び出し側の判断が要る達成基準 */
  needsJudgment: string[];
  /** 該当するメディアがなく、該当しないと推定した達成基準 */
  inapplicable: string[];
  notes: string[];
}

/**
 * 集めた事実から、機械的に言えることを決める。ここで出すのは要確認までで、不適合は出さない。
 * 字幕や代替が内容に合っているかは、判断材料を見た呼び出し側が決める。
 */
export function judgeMedia(report: MediaReport): MediaVerdict {
  const findings: Finding[] = [];
  const notes: string[] = [];
  const needs = new Set<string>();
  const { media, embeds } = report;
  const shadowNote = inShadowNote(report);
  if (media.length === 0) {
    if (embeds.length > 0) notes.push(embedNote(embeds, report.embedsTotal));
    if (shadowNote) notes.push(shadowNote);
    return { findings, needsJudgment: [], inapplicable: [], notes };
  }

  for (const item of media) {
    // 種類が分からないメディアは、どちらの達成基準にも当たりうる。
    if (item.kind === "audio-only" || item.kind === "video-only" || item.kind === "unknown") needs.add("1.2.1");
    // 音声トラックはあるが、無音かどうかを確かめられなかった動画 (異なるオリジン、長すぎる、大きすぎる)。
    // 音が入っていなければ映像だけのメディアにあたり、1.2.1 の対象になる。該当しないとは言わない。
    if (item.tag === "video" && item.kind === "video-with-audio-track" && item.audioSilent === null) needs.add("1.2.1");
    if (item.kind === "video-with-audio-track" || (item.kind === "unknown" && item.tag === "video")) for (const id of ["1.2.2", "1.2.3", "1.2.5"]) needs.add(id);
    // 映像のあるメディアは、全体を文章で伝える代替 (1.2.8) の対象になる。
    if (item.kind === "video-with-audio-track" || item.kind === "video-only" || (item.kind === "unknown" && item.tag === "video")) needs.add("1.2.8");

    if (item.live) {
      const id = item.tag === "audio" || item.kind === "audio-only" ? "1.2.9" : "1.2.4";
      findings.push({
        sc: criterion(id),
        severity: "review",
        selector: item.selector,
        message: liveMessage(item.liveSignal),
        ...(item.liveSignal ? { details: { signal: item.liveSignal } } : {}),
      });
    } else if (item.lengthUnreadable === "finite") {
      notes.push(
        tr(
          `${item.selector} は、長さを読み取れませんでした。データは最後まで届いているので、ライブ配信とはみなしていません。`,
          `The length of ${item.selector} could not be read. All of its data has arrived, so it is not treated as a live stream.`,
        ),
      );
    } else if (item.lengthUnreadable === "undetermined") {
      notes.push(
        tr(
          `${item.selector} は、長さを読み取れず、ライブ配信かどうかを決められませんでした。ライブ配信であれば、1.2.4 か 1.2.9 の対象になります。`,
          `The length of ${item.selector} could not be read, and whether it is a live stream could not be decided. If it is live, 1.2.4 or 1.2.9 applies.`,
        ),
      );
    }

    if (item.kind !== "video-with-audio-track" || item.durationSeconds === null) continue;
    const captions = item.tracks.filter((track) => track.kind === "captions" || track.kind === "subtitles");
    const readable = captions.filter((track) => track.cueCount !== null);
    if (captions.length > 0 && readable.length === 0) {
      notes.push(tr(`${item.selector} の字幕トラックを読み込めず、中身を確かめられませんでした。`, `The captions track of ${item.selector} could not be loaded, so its content was not checked.`));
      continue;
    }
    if (readable.length === 0) continue;
    const longest = Math.max(...readable.map((track) => track.lastCueEnd ?? 0));
    if (readable.every((track) => track.cueCount === 0)) {
      findings.push({
        sc: criterion("1.2.2"),
        severity: "review",
        selector: item.selector,
        message: tr("字幕トラックはありますが、キューが 1 つもありません。", "There is a captions track, but it has no cues."),
        details: { durationSeconds: item.durationSeconds },
      });
    } else if (Math.min(...readable.filter((track) => track.firstCueStart !== null).map((track) => track.firstCueStart!)) > item.durationSeconds * CAPTIONS_COVER) {
      const earliest = Math.min(...readable.filter((track) => track.firstCueStart !== null).map((track) => track.firstCueStart!));
      findings.push({
        sc: criterion("1.2.2"),
        severity: "review",
        selector: item.selector,
        message: tr(
          `字幕は ${earliest} 秒から始まりますが、メディアは ${item.durationSeconds} 秒あります。前半に音声があれば、字幕が足りません。`,
          `The captions start at ${earliest}s, but the media lasts ${item.durationSeconds}s. If there is speech or sound before that, captions are missing.`,
        ),
        details: { captionsStartSeconds: earliest, durationSeconds: item.durationSeconds },
      });
    } else if (longest < item.durationSeconds * CAPTIONS_COVER) {
      findings.push({
        sc: criterion("1.2.2"),
        severity: "review",
        selector: item.selector,
        message: tr(
          `字幕は ${longest} 秒で終わりますが、メディアは ${item.durationSeconds} 秒あります。後半に音声があれば、字幕が足りません。`,
          `The captions end at ${longest}s, but the media lasts ${item.durationSeconds}s. If there is speech or sound after that, captions are missing.`,
        ),
        details: { captionsEndSeconds: longest, durationSeconds: item.durationSeconds },
      });
    }
  }

  if (media.some((item) => item.hasAudioTrack === null)) {
    notes.push(tr("音声トラックの有無を確かめられなかったメディアがあります。", "For some media, whether there is an audio track could not be determined."));
  }
  if (embeds.length > 0) notes.push(embedNote(embeds, report.embedsTotal));
  if (shadowNote) notes.push(shadowNote);
  const skipped = report.skipped ?? 0;
  if (skipped > 0) {
    notes.push(
      tr(
        `1 ページで調べるメディアは ${MAX_MEDIA} 個までです。残りの ${skipped} 個の動画と音声は調べていません。その中に音声のある動画があるかもしれないので、1.2 の達成基準を該当しないとはしていません。`,
        `At most ${MAX_MEDIA} media elements are examined per page. The other ${skipped} video and audio element(s) were not examined. They may include video with sound, so no criterion under 1.2 is reported as not applicable.`,
      ),
    );
  }
  const declared = report.streams.flatMap((stream) => stream.tracks);
  if (declared.length > 0) {
    const count = (kind: string): number => declared.filter((track) => track.kind === kind).length;
    notes.push(
      tr(
        `ストリーミング配信の一覧ファイルに、字幕 ${count("captions") + count("subtitles")} 件、音声解説 ${count("descriptions")} 件の宣言があります。動画の要素に現れないトラックの中身は、読んでいません。`,
        `The streaming manifests declare ${count("captions") + count("subtitles")} caption or subtitle track(s) and ${count("descriptions")} audio description track(s). The content of tracks that do not appear on the video element was not read.`,
      ),
    );
  }

  // 埋め込みやほかのフレームがあるページでは、その中にメディアがあるかもしれないので、該当しないとは言わない。
  // 上限を超えて調べなかったメディアがあるページでも、その中身が分からないので、該当しないとは言わない。
  // 部品の shadow root の中にメディアがあるページや、閉じた shadow root の中を確かめられなかったページも同じ。
  const onlyElements = embeds.length === 0 && report.otherFrames === 0 && skipped === 0 && !shadowNote;
  // ライブ配信かどうかを決められなかったメディアがあるページでも、1.2.4 と 1.2.9 を該当しないとは言わない。
  const live = media.some((item) => item.live || item.lengthUnreadable === "undetermined");
  const inapplicable = onlyElements ? [...["1.2.1", "1.2.2", "1.2.3", "1.2.5", "1.2.8"].filter((id) => !needs.has(id)), ...(live ? [] : ["1.2.4", "1.2.9"])] : [];
  return { findings, needsJudgment: [...needs].sort(), inapplicable, notes };
}

/**
 * ライブ配信らしいメディアに付ける文面。手がかりごとに、対象にならない場合も伝える。
 *
 * WCAG の「ライブ」は、現実の出来事から取り込み、放送の遅延を超えずに届ける情報のこと。
 * すべて計算機が作った情報は、ライブではない (用語集 live の注記 2)。収録済みの内容は、配信の形で流しても、ライブではない。
 * https://www.w3.org/TR/WCAG22/#dfn-live
 * 1.2.4 は放送のような配信に向けたもので、利用者どうしの通話に字幕を付けることまでは求めていない。
 * https://www.w3.org/WAI/WCAG22/Understanding/captions-live.html
 * どれに当たるかは機械的に決められないので、要確認にとどめる。
 */
function liveMessage(signal: LiveSignal | undefined): string {
  const ask = tr(
    "現実の出来事をそのまま届けるライブ配信であれば、音声に字幕や代替が要ります。あるかどうかは、この検査では確かめられません。人が確認してください。収録済みの内容を流している場合は、ライブに当たりません。",
    "If it is a live stream of a real-world event, its audio needs captions or an alternative. Whether it has them cannot be checked here. A person needs to check. If it plays prerecorded content, it is not live.",
  );
  if (signal === "media-stream") {
    return tr(
      `カメラ、マイク、通話などの流れ (MediaStream) を再生していて、音声のトラックがあります。${ask}利用者どうしの通話や、すべて計算機が作った内容も、対象になりません。`,
      `The element plays a MediaStream (camera, microphone, call and the like) that has an audio track. ${ask} A two-way call between users, or content that is completely computer generated, is not covered either.`,
    );
  }
  if (signal === "manifest") {
    return tr(
      `ページが読み込んだ配信の一覧ファイルが、終わりを宣言していません (HLS で EXT-X-ENDLIST がない、または DASH で type が dynamic)。ライブ配信のようです。${ask}`,
      `A streaming manifest that the page loaded declares no end (HLS without EXT-X-ENDLIST, or DASH with type "dynamic"), so this looks like a live stream. ${ask}`,
    );
  }
  if (signal === "page-manifest") {
    return tr(
      `ページが読み込んだ配信の一覧ファイルが、終わりを宣言していません (HLS で EXT-X-ENDLIST がない、または DASH で type が dynamic)。この要素は、スクリプトが渡すデータを再生しています。この要素がその配信を再生しているかは、確かめられません。再生していれば、ライブ配信のようです。${ask}`,
      `A streaming manifest that the page loaded declares no end (HLS without EXT-X-ENDLIST, or DASH with type "dynamic"). This element plays data that a script feeds to it. Whether it plays that stream cannot be checked. If it does, this looks like a live stream. ${ask}`,
    );
  }
  return tr(`ライブ配信のようです。${ask}`, `This looks like a live stream. ${ask}`);
}

/** shadow root の中のメディアを調べていないことを伝える文面。該当するものがなければ null */
function inShadowNote(report: MediaReport): string | null {
  const count = report.inShadowRoots ?? 0;
  if (count > 0) {
    return tr(
      `部品の shadow root の中に、動画、音声、埋め込みが ${count} 個あります。その中身は調べていません。字幕や代替が要るかもしれないので、1.2 の達成基準を該当しないとはしていません。`,
      `There are ${count} video, audio or embedded element(s) inside components' shadow roots. They were not examined. They may need captions or alternatives, so no criterion under 1.2 is reported as not applicable.`,
    );
  }
  if (report.shadowUnknown) {
    return tr(
      "閉じた shadow root の中に動画や音声があるかを確かめられませんでした。そのため、1.2 の達成基準を該当しないとはしていません。",
      "Whether closed shadow roots hold video or audio could not be determined. So no criterion under 1.2 is reported as not applicable.",
    );
  }
  return null;
}

function embedNote(embeds: EmbeddedPlayer[], total = embeds.length): string {
  const names = [...new Set(embeds.map((embed) => embed.service ?? embed.tag))].join(tr("、", ", "));
  const listed = total > embeds.length ? tr(`。名前は先頭の ${embeds.length} 件から挙げています`, `; the names come from the first ${embeds.length}`) : "";
  return tr(
    `埋め込みのプレーヤーが ${total} 件あります (${names}${listed})。プレーヤーの中は別のサイトなので、字幕や代替の有無は確かめられません。`,
    `There are ${total} embedded player(s) (${names}${listed}). The inside of a player is another site, so whether it has captions or alternatives cannot be checked.`,
  );
}

/** 結果に載せる、埋め込みのプレーヤーの数の上限。数えるのは、すべての埋め込み */
const MAX_EMBEDS = 20;

/** 1 ページで調べるメディアの数の上限 */
const MAX_MEDIA = 10;

/**
 * ページの動画と音声を調べる。
 * only にセレクターを渡すと、その要素だけを調べる。ほかの要素は読み込まず、位置も動かさない。配信の一覧も取りにいかない。
 */
export async function probeMedia(page: Page, only?: string[]): Promise<MediaReport> {
  const collected = await page.evaluate(collectMedia, { limit: MAX_MEDIA, only: only ?? null, maxEmbeds: MAX_EMBEDS });
  const streams = only ? [] : await streamsOf(page);
  const media = collected.media.map(({ feed, ...item }) => ({ ...item, ...liveness(feed, streams, (url) => mediaResponseEnded(page, url)) }));
  const { skipped, inOpenShadowRoots, embedsTotal, ...rest } = collected;
  // 閉じた shadow root の中は、ページの中からは見えない。どの要素にも付けられるので、デバッグ用プロトコルで数える。
  const inClosed = only ? 0 : await mediaInClosedShadowRoots(page);
  const inShadowRoots = inOpenShadowRoots + (inClosed ?? 0);
  return { ...rest, media, streams, ...(embedsTotal > rest.embeds.length ? { embedsTotal } : {}), ...(skipped > 0 ? { skipped } : {}), ...(inShadowRoots > 0 ? { inShadowRoots } : {}), ...(inClosed === null ? { shadowUnknown: true } : {}) };
}

/**
 * 閉じた shadow root の中にある、video、audio、iframe、object、embed の数を返す。数えられなかったときは null を返す。
 * ページの中からは閉じた shadow root が見えないので、Chromium のデバッグ用プロトコルで、shadow root を含めた文書の木を読む。
 * フレームの中の文書には入らない。ブラウザが作る shadow root (video の操作部品など) は数えない。
 */
async function mediaInClosedShadowRoots(page: Page): Promise<number | null> {
  const MEDIA = new Set(["VIDEO", "AUDIO", "IFRAME", "OBJECT", "EMBED"]);
  type DomNode = { nodeName: string; children?: DomNode[]; shadowRoots?: (DomNode & { shadowRootType?: string })[] };
  const cdp = await page.context().newCDPSession(page);
  try {
    const { root } = (await cdp.send("DOM.getDocument", { depth: -1, pierce: true })) as { root: DomNode };
    let count = 0;
    const walk = (node: DomNode, closed: boolean): void => {
      if (closed && MEDIA.has(node.nodeName)) count++;
      for (const child of node.children ?? []) walk(child, closed);
      for (const shadow of node.shadowRoots ?? []) {
        if (shadow.shadowRootType === "user-agent") continue;
        walk(shadow, closed || shadow.shadowRootType === "closed");
      }
    };
    walk(root, false);
    return count;
  } catch {
    return null;
  } finally {
    await cdp.detach().catch(() => undefined);
  }
}

/** ブラウザ側で集める、メディアの出どころ。ライブ配信かどうかを決めるのに使う。 */
export interface MediaFeed {
  /**
   * - media-stream: srcObject が MediaStream
   * - media-source: スクリプトがデータを足していく再生 (MediaSource)。中身を取り出せなかった blob: の場所も、ここに入れる。
   *   場所を取り消した Blob や、ページの決まり (CSP) で取り出せない Blob も入るので、MediaSource とは言い切れない
   * - blob: blob: の場所で、中身を取り出せたもの。そろったデータ (Blob) なので、あとから増えない
   * - url: ファイルや一覧ファイルの場所
   * - none: 読み込めていない
   */
  from: "media-stream" | "media-source" | "blob" | "url" | "none";
  /** 再生しているものの場所 (currentSrc) */
  url: string;
  /** MediaStream の音声のトラックの数 */
  streamAudioTracks: number;
  /** 長さに終わりがない (duration が Infinity) */
  endless: boolean;
}

/**
 * ライブ配信かどうかを決める。
 *
 * duration が Infinity になるのは、ライブ配信に限らない。
 * 範囲の指定に応えないサーバーが配る ogg のように、ブラウザが長さを読み取れないだけのファイルでも Infinity になる。
 * seekable の範囲も、そのときは 0 から Infinity になり、区別に使えない (同梱の Chromium で確かめた)。
 * メディアの応答が続いていることも、手がかりにしない。
 * 長さを知らせない応答では、ブラウザが先読みを途中で止めるので、収録済みの大きなファイルでも応答が終わらない。
 * そこで、次のどれかがあるときに限って、ライブ配信らしいとする。
 * - MediaStream を再生していて、音声のトラックがある。
 * - 終わりを宣言していない配信の一覧ファイルを、ページが読み込んでいる。
 *
 * responseEnded は、その場所の応答が最後まで届いたかを返す。
 */
export function liveness(feed: MediaFeed, streams: StreamManifest[], responseEnded: (url: string) => boolean): Pick<MediaInfo, "live" | "liveSignal" | "lengthUnreadable"> {
  if (feed.from === "media-stream") {
    // 音声のトラックがなければ、ライブの音声はない。
    return feed.streamAudioTracks > 0 ? { live: true, liveSignal: "media-stream" } : { live: false };
  }
  // Blob は、あとから増えない。長さを読み取れなくても、終わりのあるデータ。
  if (feed.from === "blob") return feed.endless ? { live: false, lengthUnreadable: "finite" } : { live: false };
  const path = feed.url.replace(/[?#].*$/, "");
  const manifest = /\.(m3u8|mpd)$/i.test(path) || streams.some((stream) => stream.url === path);
  if (streams.some((stream) => stream.live)) {
    // スクリプトが再生する配信は、どの要素がどの一覧ファイルを使うかを、機械的に結びつけられない。
    if (feed.from === "media-source") return { live: true, liveSignal: "page-manifest" };
    // ブラウザが一覧ファイルをそのまま再生するときは、ライブ配信なら長さに終わりがない。
    if (feed.from === "url" && manifest && feed.endless) return { live: true, liveSignal: "manifest" };
  }
  if (!feed.endless) return { live: false };
  // 一覧ファイルの応答は、ライブ配信でもすぐに終わる。応答が終わったことを、終わりのあるファイルの印にしない。
  if (feed.from !== "url" || manifest) return { live: false, lengthUnreadable: "undetermined" };
  return { live: false, lengthUnreadable: responseEnded(feed.url) ? "finite" : "undetermined" };
}

/** メディアを、長さに対する割合の位置に動かす。動かせたら true を返す。 */
export async function seekMedia(page: Page, selector: string, fraction: number): Promise<boolean> {
  return page.evaluate(
    async ({ selector: target, fraction: at }) => {
      const el = document.querySelector<HTMLMediaElement>(target);
      if (!el || !Number.isFinite(el.duration) || el.duration <= 0) return false;
      el.pause();
      await new Promise<void>((resolve) => {
        const done = (): void => resolve();
        el.addEventListener("seeked", done, { once: true });
        el.currentTime = el.duration * at;
        setTimeout(done, 3000);
      });
      // 動かした先のコマが描かれるのを待つ。動画では、そのコマが合成されたことを requestVideoFrameCallback で確かめる。
      const video = el as HTMLVideoElement & { requestVideoFrameCallback?: (callback: () => void) => number };
      if (typeof video.requestVideoFrameCallback === "function") {
        await new Promise<void>((resolve) => {
          video.requestVideoFrameCallback!(() => resolve());
          setTimeout(resolve, 1000);
        });
      }
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      return true;
    },
    { selector, fraction },
  );
}

/** ブラウザ側で実行する。外側の変数は参照できない。 */
async function collectMedia({ limit, only, maxEmbeds }: { limit: number; only: string[] | null; maxEmbeds: number }): Promise<{
  media: (Omit<MediaInfo, "live" | "liveSignal" | "lengthUnreadable"> & { feed: MediaFeed })[];
  embeds: EmbeddedPlayer[];
  embedsTotal: number;
  otherFrames: number;
  skipped: number;
  inOpenShadowRoots: number;
}> {
  const kikori = window.__kikori;
  const clean = (value: string | null | undefined, max: number): string => (value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
  /**
   * blob: の場所が、そろったデータ (Blob) を指すかを返す。
   * Blob を指す場所は fetch で取り出せる。MediaSource を指す場所は取り出せない (同梱の Chromium で確かめた)。
   * 中身は読まない。応答が返ったところでやめる。
   */
  const isWholeBlob = async (url: string): Promise<boolean> => {
    try {
      const response = await Promise.race([fetch(url), wait(1500).then(() => null)]);
      if (response === null) return false;
      void response.body?.cancel().catch(() => undefined);
      return response.ok;
    } catch {
      return false;
    }
  };
  // どれかのイベントが来るか、時間が切れたら、付けたリスナーをすべて外す。時間切れのあとまで、ページの要素にリスナーを残さない。
  const once = (target: EventTarget, names: string[], ms: number): Promise<string> =>
    new Promise((resolve) => {
      const handlers = new Map<string, () => void>();
      const finish = (result: string): void => {
        clearTimeout(timer);
        for (const [name, handler] of handlers) target.removeEventListener(name, handler);
        resolve(result);
      };
      const timer = setTimeout(() => finish("timeout"), ms);
      for (const name of names) {
        const handler = (): void => finish(name);
        handlers.set(name, handler);
        target.addEventListener(name, handler, { once: true });
      }
    });

  const ALTERNATIVE =
    /transcript|text version|text alternative|audio descri|described version|captions?|subtitles?|書き起こし|文字起こし|テキスト版|字幕|音声解説|代替/i;

  const ALTERNATIVE_HEADING = /transcript|text version|text alternative|audio descri|書き起こし|文字起こし|テキスト版|音声解説/i;

  /** メディアの近くにある、書き起こしや代替らしいリンクと文章を探す。 */
  const alternativesNear = (el: Element): { alternatives: MediaAlternative[]; textAfter: string; textBefore: string; textHiddenFromAssistiveTech?: string } => {
    const container = window.__kikori.flatClosest(el, "figure, article, section, li, td, main") ?? window.__kikori.flatParent(el) ?? document.body;
    const { flatChildren, flatClosest, flatContains, flatParent, flatQuery, referencedBy, shownWords, wordsOf } = window.__kikori;
    const found: MediaAlternative[] = [];
    const seen = new Set<Element>();
    const add = (node: Element, text: string, href: string | null): void => {
      if (seen.has(node) || found.length >= 5) return;
      seen.add(node);
      found.push({ text: clean(text, 120), href });
    };
    // aria-describedby と aria-details で結びつけた内容は、位置にかかわらず代替の候補にする。
    for (const attribute of ["aria-describedby", "aria-details"]) {
      for (const target of referencedBy(el, attribute)) {
        add(target, wordsOf(target), target instanceof HTMLAnchorElement ? target.href : target instanceof SVGAElement ? URL.parse(target.href.baseVal, document.baseURI)?.href ?? null : null);
      }
    }
    for (const link of flatQuery<HTMLAnchorElement>(container, "a[href]")) {
      if (flatContains(el, link)) continue;
      const words = wordsOf(link);
      if (ALTERNATIVE.test(`${words} ${link.getAttribute("aria-label") ?? ""} ${link.getAttribute("href") ?? ""}`)) add(link, words.trim() || link.getAttribute("aria-label") || "", link.href);
    }
    // 見出しは、書き起こしや解説そのものを指す語があるものだけを拾う。「字幕のない動画」のような見出しは代替ではない。
    for (const heading of flatQuery(container, "h1, h2, h3, h4, h5, h6, summary")) {
      const words = wordsOf(heading);
      if (ALTERNATIVE_HEADING.test(words)) add(heading, words, null);
    }
    // メディアのあとに続く文章。書き起こしが見出しなしで置かれていることがある。
    // 支援技術から隠された文章は、代替として伝わらないので、別に分ける。
    let after = "";
    let before = "";
    let hidden = "";
    const take = (node: Element): string => {
      if (!(node instanceof HTMLElement) || /^(SCRIPT|STYLE|TEMPLATE)$/.test(node.tagName)) return "";
      if (flatClosest(node, "[aria-hidden='true']")) {
        hidden += ` ${shownWords(node)}`;
        return "";
      }
      return ` ${shownWords(node)}`;
    };
    const besides = (node: Element): { previous: Element[]; next: Element[] } => {
      const parent = flatParent(node);
      const all = parent ? flatChildren(parent).filter((child): child is Element => child instanceof Element) : [node];
      const at = all.indexOf(node);
      return { previous: all.slice(0, at).reverse(), next: all.slice(at + 1) };
    };
    for (let node: Element | null = el; node && node !== container && after.length < 300; node = flatParent(node)) {
      for (const next of besides(node).next) if (after.length < 300) after += take(next);
    }
    // メディアの前に置かれた文章。代替が先に書かれていることがある。
    for (let node: Element | null = el; node && node !== container && before.length < 300; node = flatParent(node)) {
      for (const previous of besides(node).previous) if (before.length < 300) before = `${take(previous)}${before}`;
    }
    const squeezed = before.replace(/\s+/g, " ").trim();
    return { alternatives: found, textAfter: clean(after, 300), textBefore: squeezed.slice(Math.max(0, squeezed.length - 300)), ...(clean(hidden, 300) ? { textHiddenFromAssistiveTech: clean(hidden, 300) } : {}) };
  };

  /** トラックのキューを読む。読み込みが要るときは、表示しない状態で読み込ませる。 */
  const readTracks = async (el: HTMLMediaElement): Promise<MediaTrack[]> => {
    const result: MediaTrack[] = [];
    const textOf = (cue: TextTrackCue): string => clean((cue as VTTCue).text, 120);
    const elements = new Map<TextTrack, HTMLTrackElement>(Array.from(el.querySelectorAll("track")).map((node) => [node.track, node]));
    for (const track of Array.from(el.textTracks).slice(0, 8)) {
      const node = elements.get(track);
      const previous = track.mode;
      if (track.mode === "disabled") track.mode = "hidden";
      // readyState: 0 は未読み込み、1 は読み込み中、2 は読み込み済み、3 は失敗。
      if (node && node.readyState < 2) await once(node, ["load", "error"], 2500);
      const failed = node ? node.readyState === 3 || node.readyState < 2 : false;
      const cues = failed || !track.cues ? null : Array.from(track.cues);
      result.push({
        kind: track.kind,
        lang: track.language || null,
        label: track.label || null,
        cueCount: cues ? cues.length : null,
        firstCues: cues ? cues.slice(0, 5).map(textOf) : [],
        // 字幕が最後まで台詞らしく続いているかを見られるよう、途中と最後のキューも渡す。
        middleCues: cues && cues.length > 11 ? cues.slice(Math.floor(cues.length / 2) - 1, Math.floor(cues.length / 2) + 2).map(textOf) : [],
        lastCues: cues ? cues.slice(Math.max(5, cues.length - 3)).map(textOf) : [],
        firstCueStart: cues && cues.length > 0 ? Math.round(Math.min(...cues.map((cue) => cue.startTime)) * 10) / 10 : null,
        lastCueEnd: cues && cues.length > 0 ? Math.round(Math.max(...cues.map((cue) => cue.endTime)) * 10) / 10 : null,
      });
      track.mode = previous;
    }
    return result;
  };

  /**
   * メディアのファイルを読み、音声を取り出して、無音かどうかを確かめる。
   * 全体を読んで展開するので、短くて小さいものだけを対象にする。別のオリジンで、読み取りが許されていないものは確かめられない。
   */
  // 1 ページで読む量にも上限を置く。大きなメディアが並ぶページで、何百 MB も読まないようにする。
  let budget = 60 * 1024 * 1024;
  const isSilent = async (source: string, duration: number): Promise<boolean | null> => {
    if (!source || duration > 300 || !/^https?:/.test(source)) return null;
    try {
      const LIMIT = Math.min(30 * 1024 * 1024, budget);
      if (LIMIT <= 0) return null;
      const response = await fetch(source, { signal: AbortSignal.timeout(8000) });
      if (!response.ok || !response.body || Number(response.headers.get("content-length") ?? "0") > LIMIT) return null;
      // 大きさが知らされないこともあるので、読みながら数え、上限を超えたらやめる。
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > LIMIT) {
          budget -= size;
          await reader.cancel();
          return null;
        }
        chunks.push(value);
      }
      budget -= size;
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.length;
      }
      const audio = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(bytes.buffer);
      for (let channel = 0; channel < audio.numberOfChannels; channel++) {
        const samples = audio.getChannelData(channel);
        // 聞こえる大きさの音が 1 か所でもあれば、無音ではない。-60 dB を境にする。
        for (let i = 0; i < samples.length; i += 5) if (Math.abs(samples[i]!) > 0.001) return false;
      }
      return true;
    } catch {
      return null;
    }
  };

  /**
   * すぐ前とすぐ後ろの要素にあたる、ほかの video と audio の要素。その要素の中にあるものも含める。
   * 同じ親の中でも、間に文章などの要素をはさむものは、近くとはみなさない。
   */
  const mediaNear = (el: HTMLMediaElement): HTMLMediaElement[] => {
    const near = new Set<HTMLMediaElement>();
    const collect = (node: Element | null | undefined): void => {
      if (!node) return;
      if (node instanceof HTMLMediaElement) near.add(node);
      for (const inner of Array.from(node.querySelectorAll<HTMLMediaElement>("video, audio")).slice(0, 2)) near.add(inner);
    };
    // figure のように、メディアだけを包む要素は、その外側の前後を見る。
    let anchor: Element = el;
    while (anchor.parentElement && anchor.parentElement !== document.body && anchor.parentElement.children.length === 1) anchor = anchor.parentElement;
    collect(anchor.previousElementSibling);
    collect(anchor.nextElementSibling);
    near.delete(el);
    return [...near].slice(0, 4);
  };
  const neighbours = new Map<string, HTMLMediaElement[]>();

  const media: (Omit<MediaInfo, "live" | "liveSignal" | "lengthUnreadable"> & { feed: MediaFeed })[] = [];
  const wanted = only?.map((selector) => document.querySelector(selector)) ?? null;
  const targets = Array.from(document.querySelectorAll<HTMLMediaElement>("video, audio")).filter((el) => wanted === null || wanted.includes(el));
  const skipped = Math.max(0, targets.length - limit);
  for (const el of targets.slice(0, limit)) {
    const tag = el.tagName.toLowerCase() as "video" | "audio";
    const box = el.getBoundingClientRect();
    const rendered = box.width > 0 && box.height > 0 && getComputedStyle(el).display !== "none";
    const shown = rendered && kikori.isVisible(el);
    const base = {
      selector: kikori.selector(el),
      tag,
      autoplay: el.autoplay,
      muted: el.muted,
      loop: el.loop,
      controls: el.controls,
      rendered,
      visible: shown,
      size: `${Math.round(box.width)}x${Math.round(box.height)}`,
      userCanStart: el.autoplay || (el.controls && shown),
      ...alternativesNear(el),
    };
    const near = mediaNear(el);
    if (near.length > 0) neighbours.set(base.selector, near);
    // 長さとトラックの有無を読むには、メタデータが要る。preload="none" の要素にも読み込ませる。
    if (el.readyState < 1 && !el.error) {
      if (el.preload === "none") {
        el.preload = "metadata";
        try {
          el.load();
        } catch {
          // 読み込めないときは、下で理由を返す。
        }
      }
      await once(el, ["loadedmetadata", "error"], 4000);
    }
    if (el.readyState < 1) {
      const source = el.currentSrc || el.querySelector("source")?.getAttribute("src");
      media.push({
        ...base,
        kind: "unknown",
        durationSeconds: null,
        feed: { from: "none", url: "", streamAudioTracks: 0, endless: false },
        hasAudioTrack: null,
        audioSilent: null,
        tracks: await readTracks(el),
        problem: !source ? "no source" : el.error ? `could not be loaded (media error ${el.error.code})` : "metadata did not load in time",
      });
      continue;
    }

    const provided = el.srcObject;
    const stream = typeof MediaStream !== "undefined" && provided instanceof MediaStream ? provided : null;
    const feed: MediaFeed = {
      from: stream ? "media-stream" : provided !== null ? "media-source" : !el.currentSrc.startsWith("blob:") ? "url" : (await isWholeBlob(el.currentSrc)) ? "blob" : "media-source",
      url: el.currentSrc,
      streamAudioTracks: stream ? stream.getAudioTracks().length : 0,
      endless: el.duration === Infinity,
    };
    const duration = Number.isFinite(el.duration) ? el.duration : null;
    // デコードした音声の量は、再生しなくても、位置を動かせば増える。0 のままなら音声トラックがない。
    const counter = el as HTMLMediaElement & { webkitAudioDecodedByteCount?: number };
    let hasAudioTrack: boolean | null = null;
    if (typeof counter.webkitAudioDecodedByteCount === "number") {
      if (counter.webkitAudioDecodedByteCount > 0) {
        hasAudioTrack = true;
      } else if (duration !== null && duration > 0) {
        const wasPaused = el.paused;
        const position = el.currentTime;
        let moved = 0;
        for (const fraction of [0.25, 0.5, 0.75]) {
          el.currentTime = duration * fraction;
          if ((await once(el, ["seeked", "error"], 2500)) === "seeked") moved++;
          if (counter.webkitAudioDecodedByteCount > 0) break;
        }
        // デコードが追いつくのを少し待つ。
        if (counter.webkitAudioDecodedByteCount === 0 && moved > 0) await wait(100);
        hasAudioTrack = counter.webkitAudioDecodedByteCount > 0 ? true : moved > 0 ? false : null;
        el.currentTime = position;
        await once(el, ["seeked", "error"], 1500);
        if (!wasPaused) void el.play().catch(() => undefined);
      }
    }
    const hasVideo = el instanceof HTMLVideoElement && el.videoWidth > 0;
    // 無音の音声トラックを持つ動画は多い。短いメディアなら、音声を取り出して、音が入っているかを確かめる。
    const audioSilent = hasAudioTrack === true && duration !== null ? await isSilent(el.currentSrc, duration) : null;
    const kind: MediaKind =
      tag === "audio" || (!hasVideo && hasAudioTrack === true)
        ? "audio-only"
        : hasAudioTrack === true && audioSilent !== true
          ? "video-with-audio-track"
          : (hasAudioTrack === false || audioSilent === true) && hasVideo
            ? "video-only"
            : "unknown";
    media.push({ ...base, kind, durationSeconds: duration === null ? null : Math.round(duration * 10) / 10, feed, hasAudioTrack, audioSilent, tracks: await readTracks(el) });
  }

  // 近くのメディアは、すべての要素の種類を調べ終えてから入れる。
  // 入れるのは、音のない動画と、音声だけのメディアが隣り合う組だけ。この組では、音声が動画の説明かもしれない。
  // 音声どうし、音のない動画どうしの組は、互いの代替にならないので入れない。種類を読めなかった要素は、どちらにもなりうるものとして扱う。
  const kinds = new Map(media.map((item) => [item.selector, item.kind]));
  const mayBe = (kind: MediaKind | undefined, wanted: MediaKind): boolean => kind === undefined || kind === "unknown" || kind === wanted;
  for (const item of media) {
    const self = document.querySelector(item.selector);
    const near = neighbours.get(item.selector);
    if (!near || !self) continue;
    const pairs = near
      .map((other) => ({ other, selector: kikori.selector(other) }))
      .map(({ other, selector }) => ({ other, selector, kind: kinds.get(selector) }))
      .filter(({ kind }) => (mayBe(item.kind, "video-only") && mayBe(kind, "audio-only")) || (mayBe(item.kind, "audio-only") && mayBe(kind, "video-only")));
    if (pairs.length === 0) continue;
    item.nearbyMedia = pairs.map(({ other, selector, kind }) => ({
      selector,
      tag: other.tagName.toLowerCase() as "video" | "audio",
      // 調べる対象から外れた要素は、種類が分からない。
      ...(kind ? { kind } : {}),
      position: self.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING ? ("after" as const) : ("before" as const),
    }));
  }

  const SERVICES: [RegExp, string][] = [
    [/(^|\.)youtube(-nocookie)?\.com$|(^|\.)youtu\.be$/, "YouTube"],
    [/(^|\.)vimeo\.com$/, "Vimeo"],
    [/(^|\.)dailymotion\.com$/, "Dailymotion"],
    [/(^|\.)twitch\.tv$/, "Twitch"],
    [/(^|\.)nicovideo\.jp$/, "niconico"],
    [/(^|\.)soundcloud\.com$/, "SoundCloud"],
    [/(^|\.)spotify\.com$/, "Spotify"],
    [/(^|\.)wistia\.(com|net)$/, "Wistia"],
    [/(^|\.)brightcove\.(com|net)$/, "Brightcove"],
    [/(^|\.)tiktok\.com$/, "TikTok"],
  ];
  const embeds: EmbeddedPlayer[] = [];
  let embedsTotal = 0;
  let otherFrames = 0;
  // 分類はすべての埋め込みに行い、数を正しく返す。結果に載せる埋め込みのプレーヤーだけを、先頭の maxEmbeds 件で切る。
  for (const el of Array.from(document.querySelectorAll("iframe, object, embed"))) {
    const raw = el.getAttribute("src") ?? el.getAttribute("data") ?? "";
    let host = "";
    try {
      host = new URL(raw, document.baseURI).hostname.toLowerCase();
    } catch {
      host = "";
    }
    const service = SERVICES.find(([pattern]) => pattern.test(host))?.[1] ?? null;
    const type = el.getAttribute("type") ?? "";
    // サービスが分からない埋め込みは、メディアの種類が書かれているものだけを数える。地図や広告の iframe を混ぜない。
    if (!service && !/^(video|audio)\//.test(type) && !/\.(mp4|webm|ogv|ogg|mp3|m4a|wav|m3u8)(\?|#|$)/i.test(raw)) {
      otherFrames++;
      continue;
    }
    embedsTotal++;
    if (embeds.length >= maxEmbeds) continue;
    embeds.push({ selector: kikori.selector(el), tag: el.tagName.toLowerCase(), service, host: host || null, title: clean(el.getAttribute("title") ?? el.getAttribute("aria-label"), 80) || null });
  }

  // 部品の開いた shadow root の中の、動画、音声、埋め込みを数える。document.querySelectorAll は shadow root の中に入らない。
  // 中の要素には、外から指すセレクターが作れないので、中身は調べない。
  let inOpenShadowRoots = 0;
  const visit = (root: Document | ShadowRoot): void => {
    for (const el of Array.from(root.querySelectorAll("*"))) {
      if (!el.shadowRoot) continue;
      inOpenShadowRoots += el.shadowRoot.querySelectorAll("video, audio, iframe, object, embed").length;
      visit(el.shadowRoot);
    }
  };
  if (only === null) visit(document);
  return { media, embeds, embedsTotal, otherFrames, skipped, inOpenShadowRoots };
}
