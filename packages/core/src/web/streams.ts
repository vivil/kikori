import type { Page } from "playwright";

/**
 * ストリーミング配信 (HLS、DASH) の一覧ファイルから、字幕と音声解説の宣言を読む。
 *
 * プレーヤーによっては、字幕のトラックを動画の要素に足さない。ブラウザが HLS をそのまま再生するときも同じで、
 * 要素だけを見ると「字幕がない」ように見える。一覧ファイルには宣言があるので、そちらを読む。
 * 読むのは、ページが自分で読み込んだ応答だけ。ここから新しい要求は出さない。字幕の中身は読まない。
 */

export interface StreamTrack {
  /** captions、subtitles、descriptions のいずれか。descriptions は、音声解説の音声トラック */
  kind: "captions" | "subtitles" | "descriptions";
  lang: string | null;
  name: string | null;
}

export interface StreamManifest {
  /** 一覧ファイルの場所。クエリは落とす */
  url: string;
  format: "hls" | "dash";
  /** 一覧ファイルが宣言している、字幕と音声解説のトラック */
  tracks: StreamTrack[];
  /** 音声のトラックの数。宣言がなく、映像と一緒になっているときは null */
  audioTracks: number | null;
  /**
   * 一覧ファイルが、配信の終わりを宣言していないか。ライブ配信の手がかりになる。
   * HLS では、区間の一覧に EXT-X-ENDLIST がないとき。DASH では、MPD の type が dynamic のとき。
   */
  live: boolean;
}

/**
 * 読む一覧ファイルの数と大きさの上限。中身は検査しているページのものなので、信用しない。
 * 一覧ファイルは小さい。大きなものや、宣言の多すぎるものは、読まずに済ませる。
 */
const MAX_MANIFESTS = 8;
const MAX_BYTES = 256 * 1024;
const MAX_LINES = 5000;
const MAX_LINE_LENGTH = 4096;
const MAX_ADAPTATION_SETS = 200;
const MAX_TAGS = 20000;
const MAX_TAG_LENGTH = 2048;
/** 一覧ファイルの応答が届ききるのを待つ時間の上限 (ミリ秒)。終わらない応答に、検査を止めさせない。 */
const MANIFEST_DEADLINE_MS = 3000;

/**
 * HLS の属性の並び (RFC 8216 4.2) を、前から 1 回たどって読む。名前=値をコンマで区切り、値は引用符で囲むことがある。
 * 正規表現で名前を探すと、= のない長い行で、位置ごとに行の終わりまで読み直すことになり、時間が行の長さの 2 乗に伸びる。
 */
const attributes = (line: string): Record<string, string> => {
  const found: Record<string, string> = {};
  let at = 0;
  while (at < line.length) {
    const equals = line.indexOf("=", at);
    if (equals < 0) break;
    const name = line.slice(at, equals).trim();
    let value: string;
    let next: number;
    if (line[equals + 1] === '"') {
      const quote = line.indexOf('"', equals + 2);
      value = line.slice(equals + 2, quote < 0 ? line.length : quote);
      const comma = quote < 0 ? -1 : line.indexOf(",", quote + 1);
      next = comma < 0 ? line.length : comma + 1;
    } else {
      const comma = line.indexOf(",", equals + 1);
      value = line.slice(equals + 1, comma < 0 ? line.length : comma);
      next = comma < 0 ? line.length : comma + 1;
    }
    if (/^[A-Z0-9-]+$/.test(name)) found[name] = value;
    at = next;
  }
  return found;
};

/** HLS の一覧ファイル (.m3u8) を読む。字幕や音声の宣言は、全体の一覧 (マスタープレイリスト) にある。 */
export function parseHls(text: string): Pick<StreamManifest, "tracks" | "audioTracks" | "live"> | null {
  if (!text.trimStart().startsWith("#EXTM3U")) return null;
  const tracks: StreamTrack[] = [];
  let audio = 0;
  let declares = false;
  for (const line of text.split(/\r?\n/, MAX_LINES)) {
    // 属性は正規表現で読む。極端に長い行は、読まずに飛ばす。
    if (line.length > MAX_LINE_LENGTH) continue;
    if (line.startsWith("#EXT-X-STREAM-INF")) declares = true;
    if (!line.startsWith("#EXT-X-MEDIA:")) continue;
    declares = true;
    const a = attributes(line.slice("#EXT-X-MEDIA:".length));
    const lang = a.LANGUAGE || null;
    const name = a.NAME || null;
    if (a.TYPE === "SUBTITLES") {
      // 聴覚に障害のある人に向けた字幕は、その旨が宣言されている。
      tracks.push({ kind: /transcribes-spoken-dialog|describes-music-and-sound/.test(a.CHARACTERISTICS ?? "") ? "captions" : "subtitles", lang, name });
    } else if (a.TYPE === "CLOSED-CAPTIONS") {
      tracks.push({ kind: "captions", lang, name });
    } else if (a.TYPE === "AUDIO") {
      audio++;
      if (/describes-video/.test(a.CHARACTERISTICS ?? "")) tracks.push({ kind: "descriptions", lang, name });
    }
  }
  // 区間の一覧 (メディアプレイリスト) には、字幕や音声の宣言がない。分かるのは、配信が続いているかどうかだけ。
  // EXT-X-ENDLIST は、区間がこれ以上増えないことを示す (RFC 8216)。これがない一覧は、配信が続いている。
  // EXT-X-PLAYLIST-TYPE が VOD の一覧は、変わらない (同じ文書)。
  // EXT-X-ENDLIST は末尾にあるので、行数の上限にかからないよう、全体から探す。
  if (!declares) {
    const segments = /^#(EXT-X-TARGETDURATION|EXTINF):/m.test(text);
    const ended = /^#EXT-X-ENDLIST\s*$/m.test(text) || /^#EXT-X-PLAYLIST-TYPE:VOD\s*$/m.test(text);
    return segments && !ended ? { tracks: [], audioTracks: null, live: true } : null;
  }
  return { tracks, audioTracks: audio > 0 ? audio : null, live: false };
}

/** DASH の一覧ファイル (.mpd) を読む。 */
export function parseDash(text: string): Pick<StreamManifest, "tracks" | "audioTracks" | "live"> | null {
  // 名前空間の接頭辞が付いた要素 (<mpd:MPD>) も読む。
  if (!/<(?:[A-Za-z_][\w.-]*:)?MPD[\s>]/.test(text)) return null;
  const tracks: StreamTrack[] = [];
  let audio = 0;
  let live = false;
  // タグを前から順に 1 つずつ切り出す。属性は、長さを限った 1 つのタグの中だけで探す。
  // 全体や、開始から終了までの中身に正規表現をかけると、壊れた入力で処理が極端に遅くなる。
  // 属性の値は、二重引用符でも一重引用符でも囲める。= の前後には空白を置ける (XML 1.0)。
  const attributeOf = (tag: string, name: string): string | null => {
    const found = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag);
    return found ? (found[1] ?? found[2] ?? null) : null;
  };
  interface Open {
    contentType: string;
    mimeType: string;
    codecs: string;
    lang: string | null;
    roles: string[];
    label: string | null;
    described: boolean;
  }
  let open: Open | null = null;
  let sets = 0;
  const close = (set: Open): void => {
    const type = `${set.contentType} ${set.mimeType}`;
    if (/\btext\b|text\/vtt|application\/ttml|stpp|wvtt/.test(`${type} ${set.codecs}`)) {
      tracks.push({ kind: set.roles.includes("caption") ? "captions" : "subtitles", lang: set.lang, name: set.label });
    } else if (/\baudio\b/.test(type)) {
      audio++;
      // 音声解説は、役割が description のもの。視覚に障害のある人に向けた音声としての宣言もある。
      if (set.roles.includes("description") || set.described) tracks.push({ kind: "descriptions", lang: set.lang, name: set.label });
    }
  };
  let at = 0;
  for (let count = 0; count < MAX_TAGS && sets <= MAX_ADAPTATION_SETS; count++) {
    const start = text.indexOf("<", at);
    if (start === -1) break;
    const end = text.indexOf(">", start);
    if (end === -1) break;
    at = end + 1;
    // 極端に長いタグは、読まずに飛ばす。
    if (end - start > MAX_TAG_LENGTH) continue;
    const tag = text.slice(start + 1, end);
    // 要素の名前は、名前空間の接頭辞 (mpd: など) を除いて比べる。
    const name = (/^\/?[A-Za-z_][\w.:-]*/.exec(tag)?.[0] ?? "").replace(/^(\/?)[A-Za-z_][\w.-]*:/, "$1");
    // MPD の type は static か dynamic。dynamic は、配信が続いていて一覧が更新されることを示す (ISO/IEC 23009-1)。
    if (name === "MPD") {
      live = attributeOf(tag, "type") === "dynamic";
    } else if (name === "AdaptationSet") {
      if (++sets > MAX_ADAPTATION_SETS) break;
      const set: Open = { contentType: attributeOf(tag, "contentType") ?? "", mimeType: attributeOf(tag, "mimeType") ?? "", codecs: attributeOf(tag, "codecs") ?? "", lang: attributeOf(tag, "lang"), roles: [], label: null, described: false };
      if (tag.endsWith("/")) close(set);
      else open = set;
    } else if (name === "/AdaptationSet") {
      if (open) close(open);
      open = null;
    } else if (open) {
      if (name === "Role") {
        const value = attributeOf(tag, "value");
        if (value) open.roles.push(value);
      } else if (name === "Representation") {
        if (!open.mimeType) open.mimeType = attributeOf(tag, "mimeType") ?? "";
        if (!open.codecs) open.codecs = attributeOf(tag, "codecs") ?? "";
      } else if (name === "Accessibility") {
        if (attributeOf(tag, "schemeIdUri") === "urn:tva:metadata:cs:AudioPurposeCS:2007" && attributeOf(tag, "value") === "1") open.described = true;
      } else if (name === "Label" && open.label === null) {
        const next = text.indexOf("<", at);
        if (next !== -1 && next - at <= 200) open.label = text.slice(at, next).trim() || null;
      }
    }
  }
  return { tracks, audioTracks: audio > 0 ? audio : null, live };
}

/** 覚えておくメディアの応答の数の上限 */
const MAX_MEDIA_RESPONSES = 200;

/** 最後まで届いたメディアの応答の場所 */
const ended = new WeakMap<Page, Set<string>>();

const withoutHash = (url: string): string => url.replace(/#.*$/, "");

/**
 * メディアの応答が、最後まで届いたかを返す。届いていれば、終わりのあるファイル。watchStreams を呼んでいたページでだけ分かる。
 * 届いていないことは、ライブ配信の手がかりにならない。
 * 長さを知らせない応答では、ブラウザが先読みを途中で止めるので、収録済みのファイルでも応答が終わらない。
 */
export function mediaResponseEnded(page: Page, url: string): boolean {
  return ended.get(page)?.has(withoutHash(url)) ?? false;
}

const collected = new WeakMap<Page, Promise<StreamManifest | null>[]>();

/**
 * ページが読み込む一覧ファイルを覚えておく。ページを読み込む前に呼ぶ。
 * 応答を横から読むだけで、要求を足したり変えたりはしない。
 */
export function watchStreams(page: Page): void {
  const pending: Promise<StreamManifest | null>[] = [];
  collected.set(page, pending);
  const finished = new Set<string>();
  ended.set(page, finished);
  let remembered = 0;
  page.on("response", (response) => {
    const type = (response.headers()["content-type"] ?? "").toLowerCase();
    const status = response.status();
    // 一覧ファイルの応答は、ライブ配信でもすぐに終わるので、覚えない。
    const listing = /\.(m3u8|mpd)([?#]|$)/i.test(response.url()) || /mpegurl|dash\+xml/.test(type);
    if (!listing && remembered < MAX_MEDIA_RESPONSES && status >= 200 && status < 300 && (response.request().resourceType() === "media" || /^(audio|video)\/|application\/ogg/.test(type))) {
      remembered++;
      // 転送されたときは、最初に求めた場所で覚える。要素の currentSrc は、転送の前の場所を指す。
      let first = response.request();
      for (let hops = 0; hops < 20; hops++) {
        const previous = first.redirectedFrom();
        if (!previous) break;
        first = previous;
      }
      const key = withoutHash(first.url());
      void response
        .finished()
        .then((error) => {
          if (error === null) finished.add(key);
        })
        .catch(() => undefined);
    }
    if (pending.length >= MAX_MANIFESTS) return;
    let url: URL;
    try {
      url = new URL(response.url());
    } catch {
      return;
    }
    const hls = /\.m3u8$/i.test(url.pathname) || /mpegurl/.test(type);
    const dash = /\.mpd$/i.test(url.pathname) || /dash\+xml/.test(type);
    if ((!hls && !dash) || !response.ok()) return;
    // 大きさが宣言されていて、上限を超えるものは、読み始めない。
    const declared = Number(response.headers()["content-length"] ?? "0");
    if (declared > MAX_BYTES) return;
    const read = response
        .finished()
        // 宣言のない応答は、届いた大きさを先に確かめる。中身をこちらへ写すのは、小さいと分かってから。
        .then(() => response.request().sizes())
        .then((sizes) => (sizes.responseBodySize > MAX_BYTES ? null : response.body()))
        .then((body) => {
          if (body === null || body.length > MAX_BYTES) return null;
          const parsed = hls ? parseHls(body.toString("utf8")) : parseDash(body.toString("utf8"));
          return parsed ? { url: url.origin + url.pathname, format: hls ? ("hls" as const) : ("dash" as const), ...parsed } : null;
        })
        .catch(() => null);
    // 届ききらない応答は、待たずにあきらめる。
    pending.push(Promise.race([read, new Promise<null>((resolve) => setTimeout(() => resolve(null), MANIFEST_DEADLINE_MS).unref())]));
  });
}

/** 覚えておいた一覧ファイルを返す。同じ場所のものは 1 つにまとめる。 */
export async function streamsOf(page: Page): Promise<StreamManifest[]> {
  const found = (await Promise.all(collected.get(page) ?? [])).filter((manifest): manifest is StreamManifest => manifest !== null);
  return found.filter((manifest, index) => found.findIndex((other) => other.url === manifest.url) === index);
}
