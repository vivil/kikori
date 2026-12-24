import { AsyncLocalStorage } from "node:async_hooks";
import { tr } from "../i18n.js";

/**
 * 結果の出口で、秘密の値を伏せる。
 *
 * ツールの応答、エラーの文、進み具合の知らせ、残す目録は、どれもここを通ってから外へ出る (tools.ts と record.ts)。
 * 検査は、URL や HTML をそのまま扱ってよい。同じ URL かの比較や、材料の ID の計算は、伏せる前の値で行う。
 * 新しい検査が URL を文に入れても、何も書かずに伏せられるよう、既定を「伏せる」にする。
 *
 * URL のクエリの値の扱いは、次の順で決める。
 * 1. 呼び出し側が渡した URL にある値は、残す。もう呼び出し側にあり、結果をどのページのものか決めるのにも要る。
 * 2. 名前が秘密らしい値 (token、sig、code など) と、値が JWT のものは、伏せる。
 * 3. ページに書かれた行き先として publishUrls で届けた値は、残す。行き先の比較や、次に開くページの選択に要る。
 * 4. ほかの値は、伏せる。フォームの送信で始まった移動の URL には、欄に入っていた値がそのまま入る。
 *
 * 伏せた値は *** と番号に置き換える。同じ値には同じ番号を付けるので、2 つの URL が同じかは、伏せたあとも分かる。
 */
interface Redaction {
  /** 呼び出し側が渡した「名前=値」 */
  given: Set<string>;
  /** 呼び出し側が渡した文字のすべて */
  givenText: string;
  /** ページに書かれた行き先の「名前=値」 */
  published: Set<string>;
  /** 値そのものを見つけたら伏せるもの (Cookie、パスワードの欄の値など) と、その探し方 */
  secrets: Map<string, SecretPattern>;
  masks: Map<string, string>;
}

/** 秘密の値を文の中から探す正規表現 */
interface SecretPattern {
  /** 値のうち、どう書き換えても形の変わらない部分。これがない文は、探すまでもない。 */
  hint: string;
  whole: RegExp;
  /** 文の終わりで切れた、値の前の部分 */
  cutEnd: { hint: string; pattern: RegExp } | null;
  /** 途中を省いた文の、「…」のあとに残った、値の後ろの部分 */
  cutStart: { hint: string; pattern: RegExp } | null;
}

const active = new AsyncLocalStorage<Redaction>();

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const decoded = (text: string): string => {
  try {
    return decodeURIComponent(text.replace(/\+/g, " "));
  } catch {
    return text;
  }
};

/** 文の中の絶対 URL。ブラウザが返す URL は ASCII だけなので、ASCII で切る。続く日本語の文を巻き込まないためである。 */
const ABSOLUTE_URL = /\b(?:https?|wss?|file):\/\/[!#-&(-;=?-~]+/gi;
/** 相対 URL や、HTML とスクリプトの中のクエリの「名前=値」 */
const LOOSE_PAIR = /([?&;]|#(?:[!/](?:[^\s"'<>=?&;#]*\/)?)?)([\w.[\]%-]+)=(?!\*\*\*\d)([^\s"'<>&#;)\\]+)/g;
const JWT = /\beyJ[\w-]{8,}\.[\w-]{8,}(?:\.[\w-]*)?/g;
const MASKED = /^\*\*\*\d+$/;

/** 名前のどこかの語がこれなら、秘密の値とみなす */
const SECRET_WORDS = new Set(["token", "secret", "password", "passwd", "pwd", "passcode", "signature", "sig", "jwt", "apikey", "csrf", "xsrf", "otp", "credential", "credentials", "sid", "sessionid", "jsessionid", "phpsessid", "auth", "authorization", "ticket", "nonce", "session"]);
/** 名前の全体がこれなら、秘密の値とみなす。country_code や sort_key のような、よくある別の名前を巻き込まない。 */
const SECRET_NAMES = new Set(["code", "state", "key", "pass", "accesskey", "accesstoken", "authcode"]);

/** 名前から、値が秘密らしいかを決める。大文字の手前と記号を、語の切れ目にする (accessToken、X-Amz-Signature)。 */
export function namesSecret(name: string): boolean {
  const words = decoded(name)
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z\d]+/)
    .filter(Boolean);
  if (words.some((word) => SECRET_WORDS.has(word)) || SECRET_NAMES.has(words.join(""))) return true;
  // 区切りのない名前 (privatekey、clientsecret、authtoken) は、語の終わりで見分ける。tokens (maxtokens など) は数のことが多いので、数えない。
  if (words.some((word) => /(?:password|passwd|passphrase|passcode|secret|token|(?:api|access|private|secret)key)$/.test(word))) return true;
  return words.some((word, i) => (word === "key" && ["api", "access", "private", "secret"].includes(words[i - 1] ?? "")) || (word === "phrase" && words[i - 1] === "pass"));
}

/** data 属性の名前。data-state や data-key は、表示の状態や一覧の番号のことが多いので、名前の全体で決める語は数えない。 */
const namesSecretData = (name: string): boolean => !SECRET_NAMES.has(name.replace(/-/g, "")) && namesSecret(name);

const pairOf = (name: string, value: string): string => `${decoded(name)}=${decoded(value)}`;

/** 文の終わりの句読点や、文が開いた括弧の閉じ括弧を、URL から外す。 */
function trimUrl(raw: string): string {
  // 開いた数より多い閉じ括弧だけを、末尾から外す。長い URL でも 1 回の読みで終わるよう、残りの数を持って進む。
  const extra: Record<string, number> = { ")": 0, "]": 0 };
  for (const each of raw) {
    if (each === ")" || each === "]") extra[each]!++;
    else if (each === "(") extra[")"]!--;
    else if (each === "[") extra["]"]!--;
  }
  let end = raw.length;
  for (; end > 0; end--) {
    const last = raw[end - 1]!;
    if (".,;:!".includes(last)) continue;
    if (!(extra[last]! > 0)) break;
    extra[last]!--;
  }
  return raw.slice(0, end);
}

/** URL のクエリと、クエリの形をしたフラグメントを「名前=値」に分ける。 */
function pairsIn(url: string): string[] {
  const at = url.search(/[?#]/);
  if (at < 0) return [];
  return url
    .slice(at + 1)
    .split(/[?&#]/)
    .flatMap((part) => {
      const eq = part.indexOf("=");
      return eq > 0 ? [pairOf(part.slice(0, eq), part.slice(eq + 1))] : part ? [pairOf(part, "")] : [];
    });
}

const urlsIn = (text: string): string[] => (text.match(ABSOLUTE_URL) ?? []).map(trimUrl);

/** ツールを 1 回実行する間、出口で伏せるための値を集める。args は、呼び出し側が渡した引数。 */
export function withRedaction<T>(args: unknown, run: () => Promise<T>): Promise<T> {
  const texts: string[] = [];
  const visit = (value: unknown): void => {
    if (typeof value === "string") texts.push(value);
    else if (typeof value === "object" && value !== null) Object.values(value).forEach(visit);
  };
  visit(args);
  const given = new Set(texts.flatMap((text) => [...urlsIn(text), ...(URL.canParse(text) ? [text, new URL(text).href] : [])]).flatMap(pairsIn));
  return active.run({ given, givenText: texts.join("\n"), published: new Set(), secrets: new Map(), masks: new Map() }, run);
}

/** 伏せるための値を集めているか。検査の関数を直接呼んだときは集めない。 */
export const isRedacting = (): boolean => active.getStore() !== undefined;

const PUBLISHED_KEYS = new Set(["href", "url", "finalUrl", "landedAt", "internalLinks", "helpLinks"]);

/**
 * ページに書かれた行き先や、kikori が開いたページの URL として、値を残してよいものを届ける。
 * 文字列はそのまま、オブジェクトは中をたどって href や url などの項目を読む。名前が秘密らしい値は、届けても伏せる。
 * フォームやスクリプトが作った移動先は、届けない。リンクを押して調べた行き先 (urlFrom が click-probe) も、スクリプトが作ったものである。
 */
export function publishUrls(source: unknown): void {
  const redaction = active.getStore();
  if (!redaction) return;
  const visit = (value: unknown, take: boolean): void => {
    if (typeof value === "string") {
      if (take) for (const pair of pairsIn(value)) redaction.published.add(pair);
    } else if (Array.isArray(value)) for (const each of value) visit(each, take);
    else if (isRecord(value) && value.urlFrom !== "click-probe") for (const [key, each] of Object.entries(value)) visit(each, PUBLISHED_KEYS.has(key));
  };
  visit(source, true);
}

/** これより短い値は、ふつうの語や数と見分けられないので、値そのものを探しては伏せない。 */
const MIN_SECRET = 6;

/** 途中で切れた値を伏せる、いちばん短い長さ。Cookie などの値は、日付のようなふつうの字で始まることがあるので、長くする。 */
const MIN_CUT = 8;
const MIN_STORED_CUT = 16;

/** 値そのものが結果のどこに出ても伏せるものを届ける。 */
export function registerSecrets(values: Iterable<string>, minCut = MIN_CUT): void {
  const redaction = active.getStore();
  if (!redaction) return;
  for (const value of values) {
    const trimmed = value.trim();
    if (trimmed.length >= MIN_SECRET && !redaction.givenText.includes(trimmed) && !redaction.secrets.has(trimmed)) redaction.secrets.set(trimmed, secretPattern(trimmed, minCut));
  }
}

/** 区切りのない英数字の長い並びか UUID。URL の経路では、ページの名前ではなく、トークンのことが多い。 */
const TOKEN_SEGMENT = /^(?=.*\d)(?=.*[a-z])(?:[a-z\d]{16,}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/i;

/**
 * 値が URL なら、その中の秘密らしい部分だけを返す。URL でなければ null。
 * 戻り先のページの URL などを丸ごと伏せる値にすると、同じサイトの URL がどれも伏せられ、どのページの結果か分からなくなる。
 */
function secretsInUrl(value: string): string[] | null {
  const url = decoded(value).trim().replace(/^"(.*)"$/, "$1");
  if (!/^https?:\/\/[^\s]+$/i.test(url)) {
    // 経路だけの値。「/」で始まる base64 などの値と見分けられないときは、URL とみなさない。
    if (!/^(?:\/[\w.~-]+)+\/?(?:[?#][^\s]*)?$/.test(url) || url.split(/[/?#]/).some((part) => TOKEN_SEGMENT.test(part))) return null;
  }
  const [address = ""] = url.split(/[?#]/);
  const password = /^https?:\/\/[^/@:]*:([^/@]+)@/i.exec(address)?.[1];
  const pairs = pairsIn(url).map((pair) => [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)] as const);
  return [
    ...(password ? [password] : []),
    ...address.split("/").filter((part) => TOKEN_SEGMENT.test(part)),
    ...pairs.flatMap(([name, inner]) => secretsInUrl(inner) ?? (inner.length >= 16 || (inner.length >= 8 && namesSecret(name)) ? [inner] : [])),
  ];
}

/** ログイン済みの状態から、伏せる値を選ぶ。theme=dark のような設定の値で、ページのふつうの語を伏せないようにする。 */
export function registerStorageState(state: { cookies?: unknown; origins?: unknown }): void {
  if (!active.getStore()) return;
  const secret = (name: string, value: string): boolean => value.length >= 16 || (value.length >= 8 && namesSecret(name));
  const values: string[] = [];
  const take = (entry: unknown): void => {
    if (isRecord(entry) && typeof entry.name === "string" && typeof entry.value === "string" && secret(entry.name, entry.value)) values.push(...(secretsInUrl(entry.value) ?? [entry.value, decoded(entry.value)]));
  };
  if (Array.isArray(state.cookies)) state.cookies.forEach(take);
  if (Array.isArray(state.origins)) for (const origin of state.origins) if (isRecord(origin) && Array.isArray(origin.localStorage)) origin.localStorage.forEach(take);
  registerSecrets(values, MIN_STORED_CUT);
}

/** ブラウザ側で実行する。外側の変数は参照できない。ページにある秘密の値 (パスワードの欄、CSRF のトークンなど) を読む。 */
export function readPageSecrets(): { name: string; value: string; sure: boolean }[] {
  const kikori = window.__kikori;
  const found: { name: string; value: string; sure: boolean }[] = [];
  for (const el of kikori.queryAll<HTMLInputElement>("input, textarea")) {
    if (!el.value) continue;
    const sure = kikori.holdsSecret(el);
    if (sure || el.type === "hidden") found.push({ name: el.name || el.id, value: el.value, sure });
  }
  for (const meta of document.querySelectorAll<HTMLMetaElement>("meta[name][content]")) found.push({ name: meta.name, value: meta.content, sure: false });
  // 隠し欄が多いページでも、確かに秘密と言える値を、上限で落とさない。
  return [...found.filter((each) => each.sure), ...found.filter((each) => !each.sure)].slice(0, 500);
}

/** readPageSecrets で読んだ値のうち、秘密と言えるものを届ける。 */
export function registerPageSecrets(found: { name: string; value: string; sure: boolean }[]): void {
  registerSecrets(found.flatMap((each) => (each.sure ? [each.value] : each.value.length >= 8 && namesSecret(each.name) ? (secretsInUrl(each.value) ?? [each.value]) : [])));
}

function mask(redaction: Redaction, value: string): string {
  if (value === "" || MASKED.test(value)) return value;
  const key = decoded(value);
  const known = redaction.masks.get(key);
  if (known) return known;
  const made = `***${redaction.masks.size + 1}`;
  redaction.masks.set(key, made);
  return made;
}

/** 値の中に、秘密らしい名前のクエリを持つ URL が入っているか (redirect=https%3A%2F%2F…%3Ftoken%3D… など)。 */
const nestsSecret = (value: string): boolean => [...decoded(value).matchAll(LOOSE_PAIR)].some((match) => namesSecret(match[2]!) && !MASKED.test(match[3]!));

function maskPairs(redaction: Redaction, query: string, strict: boolean): string {
  return query
    .split("&")
    .map((part) => {
      const eq = part.indexOf("=");
      const name = eq < 0 ? part : part.slice(0, eq);
      const value = eq < 0 ? "" : part.slice(eq + 1);
      const pair = pairOf(name, value);
      if (redaction.given.has(pair)) return part;
      // 「=」のない長い並びは、名前ではなく、値だけを置いたもの (?eyJ… など) とみなす。
      if (eq < 0) return part.length >= 16 && (strict ? !redaction.published.has(pair) : /\d/.test(part) && /[a-z]/i.test(part)) ? mask(redaction, part) : part;
      if (value !== "" && (namesSecret(name) || nestsSecret(value) || (strict && !redaction.published.has(pair)))) return `${name}=${mask(redaction, value)}`;
      return part;
    })
    .join("&");
}

/** URL の利用者名の位置に置いた、アクセストークンらしい長い並び。ふつうの利用者名は残す。 */
const looksLikeToken = (user: string): boolean => user.length >= 16 && /\d/.test(user) && /[a-z]/i.test(user);

function maskUrl(redaction: Redaction, url: string, strict: boolean): string {
  const hashAt = url.indexOf("#");
  const before = hashAt < 0 ? url : url.slice(0, hashAt);
  const hash = hashAt < 0 ? null : url.slice(hashAt + 1);
  const queryAt = before.indexOf("?");
  let address = queryAt < 0 ? before : before.slice(0, queryAt);
  address = address
    .replace(/^([a-z]+:\/\/)([^/@:]*)(?::([^/@]*))?@/i, (all, scheme: string, user: string, password: string | undefined) =>
      redaction.givenText.includes(all) ? all : `${scheme}${looksLikeToken(user) ? mask(redaction, user) : user}${password === undefined ? "" : `:${mask(redaction, password)}`}@`,
    )
    .replace(/;(jsessionid|sid|phpsessid)=([^/;]+)/gi, (all, name: string, value: string) => (redaction.givenText.includes(all) ? all : `;${name}=${mask(redaction, value)}`));
  const query = queryAt < 0 ? "" : `?${maskPairs(redaction, before.slice(queryAt + 1), strict)}`;
  let fragment = "";
  if (hash !== null) {
    const routeQuery = hash.indexOf("?");
    if (/^[/!]/.test(hash)) {
      // 画面の経路。「#!access_token=…」のように、経路の所に「名前=値」を置くページもある。経路はページの住所なので、名前が秘密らしい値だけを伏せる。
      const route = routeQuery < 0 ? hash : hash.slice(0, routeQuery);
      fragment = `#${route.includes("=") ? maskPairs(redaction, route, false) : route}${routeQuery < 0 ? "" : `?${maskPairs(redaction, hash.slice(routeQuery + 1), strict)}`}`;
    }
    else fragment = `#${hash.includes("=") ? maskPairs(redaction, hash, strict) : hash}`;
  }
  return `${address}${query}${fragment}`;
}

/** 入力欄のうち、value が作者の書いたラベルや選択肢で、利用者の値ではないもの */
const AUTHORED_VALUE = /^(?:submit|button|reset|checkbox|radio|image)$/i;
const TAG = /<([a-z][^\s/>]*)((?:\s+[^\s=>"']+(?:\s*=\s*(?:"[^"]*(?:"|$)|'[^']*(?:'|$)|[^\s"'>]+))?)*)/gi;
const ATTRIBUTE = /(\s+)([^\s=>"']+)(\s*=\s*)("[^"]*(?:"|$)|'[^']*(?:'|$)|[^\s"'>]+)/g;

/** HTML の断片 (axe が返す要素の HTML など) で、欄に入っている値とトークンを伏せる。途中で切れた断片も扱う。 */
function maskMarkup(redaction: Redaction, html: string): string {
  const quoted = (value: string): [string, string, string] => {
    const quote = /^["']/.test(value) ? value[0]! : "";
    if (!quote) return ["", value, ""];
    const closed = value.length > 1 && value.endsWith(quote);
    return [quote, value.slice(1, closed ? -1 : undefined), closed ? quote : ""];
  };
  return html
    .replace(TAG, (_all, tag: string, attributes: string) => {
      const attribute = (name: string): string => {
        for (const match of attributes.matchAll(ATTRIBUTE)) if (match[2]!.toLowerCase() === name) return quoted(match[4]!)[1];
        return "";
      };
      const lower = tag.toLowerCase();
      const hidden = (name: string, value: string): boolean => {
        if (lower === "input" && (name === "value" || name === "aria-valuetext")) return !AUTHORED_VALUE.test(attribute("type"));
        if (lower === "meta" && name === "content") return namesSecret(attribute("name") || attribute("property"));
        return name.startsWith("data-") && value.length >= 8 && (/token|secret|passw|csrf|xsrf|signature|jwt|api-?key/.test(name) || (namesSecretData(name.slice(5)) && /\d/.test(value) && /[a-z]/i.test(value)));
      };
      return `<${tag}${attributes.replace(ATTRIBUTE, (whole, space: string, name: string, equals: string, value: string) => {
        const [open, inner, close] = quoted(value);
        return hidden(name.toLowerCase(), inner) ? `${space}${name}${equals}${open}${mask(redaction, inner)}${close}` : whole;
      })}`;
    })
    .replace(/(<textarea\b(?:[^<>"']|"[^"]*"|'[^']*')*>)([^<]+)/gi, (_all, open: string, text: string) => `${open}${text.trim() === "" ? text : mask(redaction, text)}`);
}

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 1 文字が、HTML や URL の中で取りうる書き方。値の全体を 1 通りに書き換えて探すと、書き方が混ざった文を見落とす。 */
function spellings(char: string): string {
  if (/[A-Za-z0-9]/.test(char)) return char;
  if (/\s/.test(char)) return "(?:\\s+|\\+|%20|%0[aAdD]|&nbsp;)";
  const named: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" };
  const code = char.codePointAt(0)!;
  let bytes = "";
  try {
    // encodeURIComponent が変えない記号 (! ' ( ) * など) も、フォームの送信では符号になる。
    const encoded = encodeURIComponent(char);
    bytes = (encoded === char ? `%${code.toString(16).padStart(2, "0")}` : encoded).replace(/[a-f]/gi, (hex) => `[${hex.toLowerCase()}${hex.toUpperCase()}]`);
  } catch {
    // 対のないサロゲートは、符号にできない。
  }
  // 「&」は、「&amp;」を先に試す。先に「&」だけに当たると、続きが合わなくなる。
  return `(?:${[named[char] ?? "", `&#0*${code};`, `&#[xX]0*${code.toString(16).replace(/[a-f]/g, (hex) => `[${hex}${hex.toUpperCase()}]`)};`, bytes, escaped(char)].filter(Boolean).join("|")})`;
}

const longestRun = (chars: string[]): string => (chars.join("").match(/[A-Za-z0-9]+/g) ?? []).reduce((best, each) => (each.length > best.length ? each : best), "");

// URL の中では、%20 のような符号の最後の字が英数字なので、符号の直後も語の始まりとみなす。
const WORD_START = "(?<=^|[^A-Za-z0-9]|%[0-9A-Fa-f]{2})";
/** 切れた文を伏せるために見る長さ。これより長く残った値は、先頭の 16 文字で見つかる。 */
const MAX_CUT = 200;

/** 切れて残った部分が、ふつうの語ではなく、値の一部と言えるか。password のような 1 語は、ページのふつうの語のことがある。 */
const tellsApart = (part: string[]): boolean => part.length >= 16 || (/[a-z]/i.test(part.join("")) && /[^a-z]/i.test(part.join("")));

function secretPattern(secret: string, minCut: number): SecretPattern {
  const chars = [...secret.replace(/\s+/g, " ")];
  const each = chars.slice(0, MAX_CUT).map(spellings);
  const all = chars.length > MAX_CUT ? chars.map(spellings).join("") : each.join("");
  // 長い値は、途中で切って文の中に載せることがある。先頭が合えば、続きの字の並びごと伏せる。
  const long = chars.length >= 24 && !/\s/.test(secret) ? `|${each.slice(0, 16).join("")}[\\w.+/=%~-]*` : "";
  const least = (parts: string[]): number => {
    for (let n = minCut; n < Math.min(parts.length, MAX_CUT); n++) if (tellsApart(parts.slice(0, n))) return n;
    return 0;
  };
  const head = least(chars);
  const reversed = [...chars].reverse();
  const tail = least(reversed);
  const tailEach = reversed.slice(0, MAX_CUT).map(spellings);
  return {
    hint: longestRun(chars.length >= 24 ? chars.slice(0, 16) : chars),
    whole: new RegExp(`${WORD_START}(?:${all}${long})(?![A-Za-z0-9])`, "g"),
    cutEnd: head
      ? { hint: longestRun(chars.slice(0, head)), pattern: new RegExp(`${WORD_START}${each.slice(0, head).join("")}${each.slice(head).reduceRight((rest, one) => `(?:${one}${rest})?`, "")}(?:%[0-9A-Fa-f]?|&[#a-z0-9]*)?(?=\\s*(?:$|…))`, "g") }
      : null,
    cutStart: tail
      ? { hint: longestRun(reversed.slice(0, tail).reverse()), pattern: new RegExp(`(?<=…\\s*)${tailEach.slice(tail).reduceRight((rest, one) => `(?:${rest}${one})?`, "")}${tailEach.slice(0, tail).reverse().join("")}(?![A-Za-z0-9])`, "g") }
      : null,
  };
}

function maskSecrets(redaction: Redaction, text: string): string {
  let result = text;
  for (const [secret, { hint, whole, cutEnd, cutStart }] of [...redaction.secrets].sort(([a], [b]) => b.length - a.length)) {
    if (result.includes(hint)) result = result.replace(whole, () => mask(redaction, secret));
    if (cutEnd && result.includes(cutEnd.hint)) result = result.replace(cutEnd.pattern, () => mask(redaction, secret));
    if (cutStart && result.includes("…") && result.includes(cutStart.hint)) result = result.replace(cutStart.pattern, () => mask(redaction, secret));
  }
  return result;
}

function redactText(redaction: Redaction, text: string): string {
  let result = text;
  // HTML の断片にある URL は、ページに書かれたもの。欄の値が入る移動先とは違うので、名前が秘密らしい値だけを伏せる。
  const markup = /^\s*<[a-z!]/i.test(text);
  if (text.includes("<")) result = maskMarkup(redaction, result);
  if (/:\/\//.test(result)) {
    result = result.replace(ABSOLUTE_URL, (raw) => {
      const url = trimUrl(raw);
      return `${maskUrl(redaction, url, !markup)}${raw.slice(url.length)}`;
    });
  }
  if (result.includes("=")) {
    result = result.replace(LOOSE_PAIR, (all, lead: string, name: string, value: string) =>
      !MASKED.test(value) && (namesSecret(name) || nestsSecret(value)) && !redaction.given.has(pairOf(name, value)) ? `${lead}${name}=${mask(redaction, value)}` : all,
    );
  }
  if (result.includes("eyJ")) result = result.replace(JWT, (token) => (redaction.givenText.includes(token) ? token : mask(redaction, token)));
  return redaction.secrets.size > 0 ? maskSecrets(redaction, result) : result;
}

/** 外へ出す値の中の文字列を、すべて伏せた写しを返す。元の値は変えない。 */
export function redact<T>(value: T): T {
  const redaction = active.getStore();
  if (!redaction) return value;
  const visit = (each: unknown): unknown => {
    if (typeof each === "string") return redactText(redaction, each);
    if (Array.isArray(each)) return each.map(visit);
    if (isRecord(each)) return Object.fromEntries(Object.entries(each).map(([key, inner]) => [redactText(redaction, key), visit(inner)]));
    return each;
  };
  return visit(value) as T;
}

/** 結果の全体を伏せる。伏せた値があれば、*** の読み方を notes に足す。 */
export function redactBody<T>(body: T): T {
  const result = redact(body);
  if ((active.getStore()?.masks.size ?? 0) === 0 || !isRecord(result) || !JSON.stringify(result).includes("***")) return result;
  const note = tr(
    "URL や HTML にあった値のうち、秘密かもしれないものを、*** と番号に置き換えました。番号が同じものは、同じ値です。",
    "Values in URLs and HTML that may be secret were replaced with *** and a number. The same number stands for the same value.",
  );
  return { ...result, notes: [...(Array.isArray(result.notes) ? (result.notes as unknown[]) : []), note] };
}
