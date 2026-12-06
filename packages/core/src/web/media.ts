import type { Page } from "playwright";
import { criterion } from "../criteria.js";
import { tr } from "../i18n.js";
import type { Finding } from "../types.js";
import { streamsOf, type StreamManifest } from "./streams.js";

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
  /** 長さ (秒)。読めないときは null。終わりのない配信は live が true になる */
  durationSeconds: number | null;
  live: boolean;
  /** 音声トラックがあるか。確かめられなかったときは null。無音のトラックでも true になる */
  hasAudioTrack: boolean | null;
  /** 音声トラックが無音か。音声を取り出して確かめられたときだけ true か false になり、確かめられなければ null */
  audioSilent: boolean | null;
  autoplay: boolean;
  muted: boolean;
  loop: boolean;
  controls: boolean;
  tracks: MediaTrack[];
  /** 近くにある、書き起こしや代替らしいリンクと文章 */
  alternatives: MediaAlternative[];
  /** メディアのすぐあとに続く文章の冒頭 */
  textAfter: string;
  /** メディアのすぐ前にある文章の末尾 */
  textBefore: string;
  /** 前後の文章のうち、支援技術から隠されているもの。あるときだけ持つ */
  textHiddenFromAssistiveTech?: string;
  /** 読み込めなかった理由 */
  problem?: string;
}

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
  /**
   * ページが読み込んだ、ストリーミング配信の一覧ファイル。字幕や音声解説のトラックの宣言が入っている。
   * プレーヤーによっては、ここに宣言のある字幕が、動画の要素のトラックには現れない。
   */
  streams: StreamManifest[];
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
  if (media.length === 0) {
    if (embeds.length > 0) notes.push(embedNote(embeds));
    return { findings, needsJudgment: [], inapplicable: [], notes };
  }

  for (const item of media) {
    // 種類が分からないメディアは、どちらの達成基準にも当たりうる。
    if (item.kind === "audio-only" || item.kind === "video-only" || item.kind === "unknown") needs.add("1.2.1");
    if (item.kind === "video-with-audio-track" || (item.kind === "unknown" && item.tag === "video")) for (const id of ["1.2.2", "1.2.3", "1.2.5"]) needs.add(id);
    // 映像のあるメディアは、全体を文章で伝える代替 (1.2.8) の対象になる。
    if (item.kind === "video-with-audio-track" || item.kind === "video-only" || (item.kind === "unknown" && item.tag === "video")) needs.add("1.2.8");

    if (item.live) {
      const id = item.tag === "audio" || item.kind === "audio-only" ? "1.2.9" : "1.2.4";
      findings.push({
        sc: criterion(id),
        severity: "review",
        selector: item.selector,
        message: tr(
          "長さに終わりがなく、ライブ配信のようです。ライブの音声に字幕や代替があるかは、この検査では確かめられません。人が確認してください。",
          "The media has no end, so it looks like a live stream. Whether live audio has captions or an alternative cannot be checked here. A person needs to check.",
        ),
      });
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
  if (embeds.length > 0) notes.push(embedNote(embeds));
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
  const onlyElements = embeds.length === 0 && report.otherFrames === 0;
  const live = media.some((item) => item.live);
  const inapplicable = onlyElements ? [...["1.2.1", "1.2.2", "1.2.3", "1.2.5", "1.2.8"].filter((id) => !needs.has(id)), ...(live ? [] : ["1.2.4", "1.2.9"])] : [];
  return { findings, needsJudgment: [...needs].sort(), inapplicable, notes };
}

function embedNote(embeds: EmbeddedPlayer[]): string {
  const names = [...new Set(embeds.map((embed) => embed.service ?? embed.tag))].join(tr("、", ", "));
  return tr(
    `埋め込みのプレーヤーが ${embeds.length} 件あります (${names})。プレーヤーの中は別のサイトなので、字幕や代替の有無は確かめられません。`,
    `There are ${embeds.length} embedded player(s) (${names}). The inside of a player is another site, so whether it has captions or alternatives cannot be checked.`,
  );
}

/** 1 ページで調べるメディアの数の上限 */
const MAX_MEDIA = 10;

/**
 * ページの動画と音声を調べる。
 * only にセレクターを渡すと、その要素だけを調べる。ほかの要素は読み込まず、位置も動かさない。配信の一覧も取りにいかない。
 */
export async function probeMedia(page: Page, only?: string[]): Promise<MediaReport> {
  return { ...(await page.evaluate(collectMedia, { limit: MAX_MEDIA, only: only ?? null })), streams: only ? [] : await streamsOf(page) };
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
      // 動かした先のコマが描かれるのを待つ。
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      return true;
    },
    { selector, fraction },
  );
}

/** ブラウザ側で実行する。外側の変数は参照できない。 */
async function collectMedia({ limit, only }: { limit: number; only: string[] | null }): Promise<Omit<MediaReport, "streams">> {
  const kikori = window.__kikori;
  const clean = (value: string | null | undefined, max: number): string => (value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
  const once = (target: EventTarget, names: string[], ms: number): Promise<string> =>
    new Promise((resolve) => {
      const timer = setTimeout(() => resolve("timeout"), ms);
      for (const name of names) {
        target.addEventListener(
          name,
          () => {
            clearTimeout(timer);
            resolve(name);
          },
          { once: true },
        );
      }
    });

  const ALTERNATIVE =
    /transcript|text version|text alternative|audio descri|described version|captions?|subtitles?|書き起こし|文字起こし|テキスト版|字幕|音声解説|代替/i;

  const ALTERNATIVE_HEADING = /transcript|text version|text alternative|audio descri|書き起こし|文字起こし|テキスト版|音声解説/i;

  /** メディアの近くにある、書き起こしや代替らしいリンクと文章を探す。 */
  const alternativesNear = (el: Element): { alternatives: MediaAlternative[]; textAfter: string; textBefore: string; textHiddenFromAssistiveTech?: string } => {
    const container = el.closest("figure, article, section, li, td, main") ?? el.parentElement ?? document.body;
    const found: MediaAlternative[] = [];
    const seen = new Set<Element>();
    const add = (node: Element, text: string, href: string | null): void => {
      if (seen.has(node) || found.length >= 5) return;
      seen.add(node);
      found.push({ text: clean(text, 120), href });
    };
    // aria-describedby と aria-details で結びつけた内容は、位置にかかわらず代替の候補にする。
    for (const attribute of ["aria-describedby", "aria-details"]) {
      for (const id of (el.getAttribute(attribute) ?? "").split(/\s+/).filter(Boolean)) {
        const target = document.getElementById(id);
        if (target) add(target, target.textContent ?? "", target instanceof HTMLAnchorElement ? target.href : null);
      }
    }
    for (const link of Array.from(container.querySelectorAll<HTMLAnchorElement>("a[href]"))) {
      if (el.contains(link)) continue;
      if (ALTERNATIVE.test(`${link.textContent ?? ""} ${link.getAttribute("aria-label") ?? ""} ${link.getAttribute("href") ?? ""}`)) add(link, link.textContent || link.getAttribute("aria-label") || "", link.href);
    }
    // 見出しは、書き起こしや解説そのものを指す語があるものだけを拾う。「字幕のない動画」のような見出しは代替ではない。
    for (const heading of Array.from(container.querySelectorAll("h1, h2, h3, h4, h5, h6, summary"))) {
      if (ALTERNATIVE_HEADING.test(heading.textContent ?? "")) add(heading, heading.textContent ?? "", null);
    }
    // メディアのあとに続く文章。書き起こしが見出しなしで置かれていることがある。
    // 支援技術から隠された文章は、代替として伝わらないので、別に分ける。
    let after = "";
    let before = "";
    let hidden = "";
    const take = (node: Element): string => {
      if (!(node instanceof HTMLElement) || /^(SCRIPT|STYLE|TEMPLATE)$/.test(node.tagName)) return "";
      if (node.closest("[aria-hidden='true']")) {
        hidden += ` ${node.innerText ?? ""}`;
        return "";
      }
      return ` ${node.innerText ?? ""}`;
    };
    for (let node: Element | null = el; node && node !== container && after.length < 300; node = node.parentElement) {
      for (let next = node.nextElementSibling; next && after.length < 300; next = next.nextElementSibling) after += take(next);
    }
    // メディアの前に置かれた文章。代替が先に書かれていることがある。
    for (let node: Element | null = el; node && node !== container && before.length < 300; node = node.parentElement) {
      for (let previous = node.previousElementSibling; previous && before.length < 300; previous = previous.previousElementSibling) before = `${take(previous)}${before}`;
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

  const media: MediaInfo[] = [];
  const wanted = only?.map((selector) => document.querySelector(selector)) ?? null;
  const targets = Array.from(document.querySelectorAll<HTMLMediaElement>("video, audio")).filter((el) => wanted === null || wanted.includes(el));
  for (const el of targets.slice(0, limit)) {
    const tag = el.tagName.toLowerCase() as "video" | "audio";
    const base = {
      selector: kikori.selector(el),
      tag,
      autoplay: el.autoplay,
      muted: el.muted,
      loop: el.loop,
      controls: el.controls,
      ...alternativesNear(el),
    };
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
        live: false,
        hasAudioTrack: null,
        audioSilent: null,
        tracks: await readTracks(el),
        problem: !source ? "no source" : el.error ? `could not be loaded (media error ${el.error.code})` : "metadata did not load in time",
      });
      continue;
    }

    const live = el.duration === Infinity;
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
    media.push({ ...base, kind, durationSeconds: duration === null ? null : Math.round(duration * 10) / 10, live, hasAudioTrack, audioSilent, tracks: await readTracks(el) });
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
  let otherFrames = 0;
  for (const el of Array.from(document.querySelectorAll("iframe, object, embed")).slice(0, 20)) {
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
    embeds.push({ selector: kikori.selector(el), tag: el.tagName.toLowerCase(), service, host: host || null, title: clean(el.getAttribute("title") ?? el.getAttribute("aria-label"), 80) || null });
  }
  return { media, embeds, otherFrames };
}
