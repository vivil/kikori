/**
 * 秘密の値の決まりを、1 か所に集める。
 *
 * - 判断: 名前と値から秘密かを決めるのは、installSecretRules の isSecret だけ。場所ごとの違いも、その中に書く。
 * - 分け方: 保存された値 (Cookie など) は、secretParts がいつも最小の部分に分け、部分ごとに isSecret で決める。
 * - 探し方: 文の中から値を探すのは、SecretSet.mask だけ。文と値の両方の書き方を戻し切ってから比べる。
 *
 * 書き方を戻し切った文 (toPlain) は、比べるためだけに使う。値の中の記号と区切りの記号が見分けられなくなるので、
 * JSON や URL として読むときと、でたらめな並びかを見るときには使わない。
 *
 * 新しい漏れや伏せすぎが見つかったら、別の決まりを足さずに、ここの決まりを直す。
 */

/**
 * 名前の付いた場所。どこにある名前かで、名前だけを信じてよいかが変わる。
 * url は URL の「名前=値」、field は文字の欄、hidden は隠し欄と meta、data は data 属性、stored は Cookie とローカルストレージ。
 */
export type SecretPlace = "url" | "field" | "hidden" | "data" | "stored";

export interface SecretRules {
  /** 名前がどれだけ確かに秘密の値を指すか */
  tierOf(name: string): "sure" | "likely" | "vague" | "none";
  isSecret(place: SecretPlace, name: string, value: string): boolean;
  /** 語をつないだ名前ではなく、でたらめに作った並びに見えるか */
  looksRandom(value: string): boolean;
  /** 値を結果に載せてはいけない欄か */
  holdsSecret(el: Element): boolean;
  /** 文書の中の、秘密かもしれない値を持つ欄と meta。elements を渡さなければ、文書と開いた shadow root を読む。 */
  valuesIn(elements?: Iterable<Element>): { name: string; value: string; sure: boolean }[];
}

declare global {
  interface Window {
    __kikoriSecrets?: SecretRules;
  }
  var __kikoriSecrets: SecretRules | undefined;
}

/** Node とブラウザの両方で実行する。ブラウザ側では文字列にして渡すので、外側の変数は参照できない。 */
export function installSecretRules(): void {
  /** 名前のどこかの語がこれなら、どこにあっても秘密の値の名前とみなす。区切りのない名前 (privatekey、authtoken) は、語の終わりで見分ける。tokens は数のことが多いので、数えない。 */
  const SURE = /^(?:pwd|jwt|csrf|xsrf|otp|credentials?|apikey)$|(?:password|passwd|passphrase|passcode|secret|token|(?:api|access|private|secret)key)$/;
  /** 名前のどこかの語がこれなら、URL では秘密の値の名前とみなす。ほかの場所では、講演の session や券の ticket のような、ふつうの値のこともある。 */
  const LIKELY = /^(?:signature|sig|sid|sessionid|jsessionid|phpsessid|auth|authorization|authcode|ticket|nonce|session)$/;
  /** 名前の全体がこれなら、URL では秘密の値の名前とみなす。ほかの場所では、州名や一覧の番号のことが多い。 */
  const VAGUE = /^(?:code|state|key|pass)$/;

  const tierOf = (name: string): "sure" | "likely" | "vague" | "none" => {
    let plain = name;
    try {
      plain = decodeURIComponent(name.replace(/\+/g, " "));
    } catch {
      // 符号として読めない名前は、そのまま見る。
    }
    // 大文字の手前と記号を、語の切れ目にする (accessToken、X-Amz-Signature)。
    const words = plain.replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z\d]+/).filter(Boolean);
    const joined = words.map((word, i) => (words[i - 1] ?? "") + word);
    if (words.some((word) => SURE.test(word)) || joined.some((pair) => /^(?:(?:api|access|private|secret)key|passphrase)$/.test(pair))) return "sure";
    if (words.some((word) => LIKELY.test(word))) return "likely";
    return VAGUE.test(words.join("")) ? "vague" : "none";
  };

  const looksRandom = (value: string): boolean => {
    if (/^eyJ[\w-]{8,}/.test(value) || /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value)) return true;
    if (value.length < 12 || /\s/.test(value)) return false;
    // main.a1b2c3d4e5f6.js のような、中身から作った印の付いたファイル名
    if (/^[\w.@~-]+\.(?:[cm]?js|css|map|json|html?|png|jpe?g|gif|svg|webp|avif|ico|woff2?|pdf)$/i.test(value)) return false;
    // 大文字と 2〜7 の数字だけの base32 (確認コードのアプリに渡す鍵)。大文字の続きを、語と数えないようにする。
    // 終わりにだけ数字の付いた名前 (PRODUCTCATEGORY23) は除く。
    if (/^(?=.*\d.*\d)(?=.*\d[A-Z])[A-Z2-7]{16,}=*$/.test(value)) return true;
    const pieces = value.split(/[^A-Za-z0-9]+/).filter(Boolean);
    const letters = pieces.join("").length;
    /** 語らしい並びの長さ。toKebabCaseKeys や ArgumentError のような、大文字で語を区切る名前を数えるため。母音のない並びは、語とみなさない。 */
    const wordy = (piece: string): number => (piece.match(/[A-Z]?[a-z]{3,}|[A-Z]{5,}/g) ?? []).filter((word) => /[aeiouy]/i.test(word) && !/[^aeiouy]{5}/i.test(word)).reduce((sum, word) => sum + word.length, 0);
    // 英字と数字の混ざった、区切りのない長い並び。日付と時刻は除く。
    if (pieces.some((piece) => piece.length >= (value.length >= 16 ? 12 : 14) && /\d/.test(piece) && /[a-z]/i.test(piece) && !/^\d{8}T\d*Z?$/.test(piece) && wordy(piece) <= piece.length * 0.6)) return true;
    if (letters < 16) return false;
    // 記号で区切れた並びは、字の種類がどれだけ頻繁に切り替わるかで見る。
    const kind = (char: string): number => (/\d/.test(char) ? 0 : /[a-z]/.test(char) ? 1 : 2);
    let turns = 0;
    for (const piece of pieces) for (let i = 1; i < piece.length; i++) if (kind(piece[i]!) !== kind(piece[i - 1]!)) turns++;
    return turns >= letters / 3 && pieces.reduce((sum, piece) => sum + wordy(piece), 0) <= letters * 0.6;
  };

  const mixed = (value: string): boolean => !/\s/.test(value) && /\d/.test(value) && /[a-z]/i.test(value);

  const isSecret = (place: SecretPlace, name: string, value: string): boolean => {
    const tier = tierOf(name);
    if (place === "url") return tier !== "none";
    if (place === "field") return tier === "sure" || (tier !== "none" && looksRandom(value));
    if (value.length < 8) return false;
    if (tier === "sure") return true;
    // 保存された値の名前は、サイトの利用者には見えず、session や sid は、たいていログインの値である。
    if (tier === "likely") return place === "stored" || mixed(value);
    if (tier === "vague") return looksRandom(value);
    return place === "stored" && looksRandom(value);
  };

  const holdsSecret = (el: Element): boolean => {
    const tag = el.localName;
    if (tag !== "input" && tag !== "textarea" && tag !== "select") return false;
    const field = el as HTMLInputElement;
    if (field.type === "password") return true;
    const read = (name: string): string => Element.prototype.getAttribute.call(el, name) ?? "";
    // 「パスワードを表示」で文字の欄に変えたものや、API キーの設定欄は、欄の名前で見分ける。
    if (tag !== "select" && !/^(?:submit|button|reset|image|checkbox|radio|range|color|file)$/.test(field.type)) {
      const value = String(field.value ?? "");
      if ([read("name"), read("id")].some((name) => isSecret("field", name, value))) return true;
      // ラベルだけで分かる欄。「トークン数」や「Token name」のような欄を巻き込まないよう、値もでたらめに見えるときだけにする。
      if (looksRandom(value)) {
        const root = Node.prototype.getRootNode.call(el) as Document | ShadowRoot;
        const named = read("aria-labelledby").split(/\s+/).filter(Boolean).map((id) => root.getElementById?.(id)?.textContent ?? "");
        const labels = [read("aria-label"), read("placeholder"), ...named, ...Array.from(field.labels ?? [], (label) => label.textContent ?? "")];
        // 「Support ticket」や「Email signature」のような、ふつうの欄もあるので、確かな名前だけを見る。
        if (labels.some((label) => tierOf(label) === "sure" || /パスワード|暗証|トークン|秘密|シークレット|(?:API|アクセス)\s*キー/i.test(label))) return true;
      }
    }
    const tokens = read("autocomplete").toLowerCase().split(/\s+/);
    return tokens.some((token) => ["current-password", "new-password", "one-time-code", "cc-number", "cc-csc", "cc-exp", "cc-exp-month", "cc-exp-year"].includes(token));
  };

  const valuesIn: SecretRules["valuesIn"] = (elements) => {
    const found: { name: string; value: string; sure: boolean }[] = [];
    const visit = (el: Element): void => {
      if (el.localName === "meta") {
        const meta = el as HTMLMetaElement;
        if (meta.name && meta.content) found.push({ name: meta.name, value: meta.content, sure: false });
      } else if (el.localName === "input" || el.localName === "textarea") {
        const field = el as HTMLInputElement;
        const sure = field.value ? holdsSecret(field) : false;
        if (sure || (field.value && field.type === "hidden")) found.push({ name: field.name || field.id, value: field.value, sure });
      }
    };
    const walk = (root: Document | ShadowRoot): void => {
      for (const el of root.querySelectorAll("*")) {
        visit(el);
        if (el.shadowRoot) walk(el.shadowRoot);
      }
    };
    if (elements) for (const el of elements) visit(el);
    else walk(document);
    // 隠し欄が多いページでも、確かに秘密と言える値を、上限で落とさない。
    return [...found.filter((each) => each.sure), ...found.filter((each) => !each.sure)].slice(0, 500);
  };

  globalThis.__kikoriSecrets = { tierOf, isSecret, looksRandom, holdsSecret, valuesIn };
}

installSecretRules();
export const { tierOf, isSecret, looksRandom } = globalThis.__kikoriSecrets!;

/** 書き方を戻した文。at 番目の字が、元の文のどこからどこまでかは、startOf と endOf で引く。 */
export interface Plain {
  text: string;
  /** 元の文の位置。null なら、元の文と同じ。 */
  spans: { starts: number[]; ends: number[] } | null;
}
export const startOf = (plain: Plain, at: number): number => (plain.spans ? plain.spans.starts[at]! : at);
/** at 番目の字の終わり */
export const endOf = (plain: Plain, at: number): number => (plain.spans ? plain.spans.ends[at]! : at + 1);

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
/** HTML と JSON の書き方。JSON のものは小文字だけで、パスワードの中の「\N」などは、そのまま残す。 */
const SYNTAX = /&(?:(amp|lt|gt|quot|apos|nbsp)|#0*(\d{1,7})|#[xX]0*([\da-fA-F]{1,6}));|\\(?:u([\da-fA-F]{4})|x([\da-fA-F]{2})|(["'\\/bfnrt]))/g;
const PERCENT = /(?:%[\da-f]{2})+/gi;
/** 書き方を戻す回数の上限。URL の中の URL のように、2、3 回重なることはある。 */
const MAX_LAYERS = 5;

interface Replacement {
  out: string;
  /** out の 1 字ずつが、置き換える前の並びのどこからどこまでか */
  spans: [number, number][];
}

/** 当てはまる並びを置き換えた写しを作る。1 つも変わらなければ null。 */
function rewrite(from: Plain, pattern: RegExp, replace: (match: RegExpMatchArray) => Replacement | null): Plain | null {
  const parts: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  let done = 0;
  let changed = false;
  const keep = (to: number): void => {
    parts.push(from.text.slice(done, to));
    for (let i = done; i < to; i++) {
      starts.push(startOf(from, i));
      ends.push(endOf(from, i));
    }
    done = to;
  };
  for (const match of from.text.matchAll(pattern)) {
    const made = replace(match);
    if (!made) continue;
    changed = true;
    keep(match.index!);
    parts.push(made.out);
    for (const [first, last] of made.spans) {
      starts.push(startOf(from, match.index! + first));
      ends.push(endOf(from, match.index! + last - 1));
    }
    done = match.index! + match[0].length;
  }
  if (!changed) return null;
  keep(from.text.length);
  return { text: parts.join(""), spans: { starts, ends } };
}

const whole = (out: string, length: number): Replacement => ({ out, spans: Array.from({ length: out.length }, () => [0, length]) });

/** HTML と JSON の書き方を 1 回戻す。 */
const undoSyntax = (from: Plain): Plain | null =>
  /[&\\]/.test(from.text)
    ? rewrite(from, SYNTAX, ([all, named, decimal, hex, unicode, byte, simple]) => {
        if (named) return whole(ENTITIES[named]!, all.length);
        if (simple) return whole(/[bfnrt]/.test(simple) ? " " : simple, all.length);
        const code = decimal ? Number(decimal) : parseInt(hex ?? unicode ?? byte!, 16);
        return code <= 0x10ffff ? whole(String.fromCodePoint(code), all.length) : null;
      })
    : null;

/** URL の符号を 1 回戻す。 */
const undoPercent = (from: Plain): Plain | null =>
  from.text.includes("%")
    ? rewrite(from, PERCENT, ([all]) => {
        const bytes = Buffer.from(all.replace(/%/g, ""), "hex");
        let out = "";
        const spans: [number, number][] = [];
        for (let i = 0; i < bytes.length; ) {
          const lead = bytes[i]!;
          const expected = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc2 ? 2 : 1;
          // UTF-8 として読めない並び (Shift_JIS など) は、1 バイトずつ進む。続く字を巻き込まないためである。
          const following = bytes.subarray(i + 1, i + expected);
          const size = following.length === expected - 1 && following.every((each) => each >= 0x80 && each <= 0xbf) ? expected : 1;
          const char = bytes.subarray(i, i + size).toString("utf8");
          out += char;
          for (let n = 0; n < char.length; n++) spans.push([i * 3, (i + size) * 3]);
          i += size;
        }
        return { out, spans };
      })
    : null;

/**
 * 区切りを探すための文を、URL の符号の深さごとに返す。HTML と JSON の書き方は、どの深さでも戻し切ってある。
 * 「?token=a%20b」の %20 は値の一部で、「%3Ftoken%3Da%20b」の %20 は値の終わりである。URL の符号とほかの書き方を一緒に戻すと、この 2 つを見分けられない。
 */
export function* depthsOf(source: string): Generator<Plain> {
  let plain: Plain = { text: source, spans: null };
  for (let depth = 0; depth <= MAX_LAYERS; depth++) {
    for (let layer = 0, next; layer < MAX_LAYERS && (next = undoSyntax(plain)); layer++) plain = next;
    yield plain;
    const next = undoPercent(plain);
    if (!next) return;
    plain = next;
  }
}

/** 書き方を、変わらなくなるまで戻す。空白と「+」は、そのまま残す。 */
function unescaped(source: string): Plain {
  let plain: Plain = { text: source, spans: null };
  for (let layer = 0; layer < MAX_LAYERS; layer++) {
    const syntax = undoSyntax(plain);
    const next = undoPercent(syntax ?? plain) ?? syntax;
    if (!next) break;
    plain = next;
  }
  return plain;
}

/**
 * 比べるための形。書き方を変わらなくなるまで戻し、空白の続きと「+」を、1 つの空白とみなす。
 * 値と文の両方をこれに通してから比べるので、どの書き方が何回重なっていても、同じ値は同じ並びになる。
 */
export function toPlain(source: string): Plain {
  const plain = unescaped(source);
  if (!/[+\t\n\v\f\r\u00a0]|\s\s/.test(plain.text)) return plain;
  return rewrite(plain, /[\s+]+/g, (match) => (match[0] === " " ? null : whole(" ", match[0].length))) ?? plain;
}
const plainOf = (source: string): string => toPlain(source).text.trim();
/** でたらめな並びかは、「+」を空白にする前の字で見る。base64 には「+」が入る。 */
const isRandom = (source: string): boolean => looksRandom(unescaped(source).text.trim());

/** URL の符号を 1 回だけ戻す。UTF-8 として読めない部分は、そのまま残す。 */
const decodedOnce = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text.replace(/%[0-7][\da-f]/gi, (each) => String.fromCharCode(parseInt(each.slice(1), 16)));
  }
};

/** スキームのないホスト名。点でつないだトークン (abc.def.sig) と見分けるため、終わりは、国の 2 文字か、よく使われるものに限る。 */
const HOST = /^(?:[a-z\d-]+\.)+(?:[a-z]{2}|com|net|org|edu|gov|info|biz|name|dev|app|shop|store|online|site|cloud|tech|tokyo|example|test|local|localhost|internal)(?::\d+)?(?=$|[/?#])/i;

const PATH = /^\/(?:[\w.~%!$'()*,;:@-]+(?:\/|$|(?=[?#])))*(?:[?#]|$)/;
/** 名前の終わりがこれなら、秘密らしい語が入っていても、値は行き先である (auth_redirect、session_host など)。 */
const NAMES_ADDRESS = /(?:url|uri|href|link|redirect|return|return_?to|next|path|host|hostname|domain|origin|page|referr?er|callback|location|endpoint|issuer)$/i;

/** JSON として読む。文字列の中に入れた JSON ({\"a\":1}) も読む。 */
function jsonIn(text: string): unknown {
  for (const read of [() => JSON.parse(text) as unknown, () => JSON.parse(JSON.parse(`"${text}"`) as string) as unknown]) {
    try {
      return read();
    } catch {
      // 次の読み方を試す。
    }
  }
  // 途中で切れたものなど。読める「"名前":"値"」だけを拾う。
  const pairs = [...text.matchAll(/"((?:[^"\\]|\\.)*)"\s*:\s*(?:"((?:[^"\\]|\\.)*)|(\d+))/gs)].map((match) => ({ [match[1]!]: match[2] ?? match[3]! }));
  return pairs.length > 0 ? pairs : undefined;
}

/**
 * 保存された値を、URL、JSON、「a=1&b=2」のどれであっても最小の部分に分け、秘密の部分だけを返す。
 * URL を丸ごと伏せる値にすると、同じサイトの URL がどれも読めなくなる。URL ではないとみなした値を丸ごと返すと、中のトークンだけがページに出たときに見落とす。
 * 形は、符号を 1 回戻すたびに確かめる。戻し切ると、値の中の記号と区切りの記号が見分けられなくなるからである。
 */
export function secretParts(place: "stored" | "hidden", name: string, value: string, depth = 0): string[] {
  if (value.trim() === "" || depth > 6) return [];
  let text = value.trim();
  for (let layer = 0; layer <= MAX_LAYERS; layer++) {
    const parts = partsOf(place, name, text, depth);
    if (parts) return parts;
    const next = decodedOnce(text).trim();
    if (next === text) break;
    text = next;
  }
  // ログイン済みの状態の値は、名前や形によらず、長ければ伏せる。ページに出れば、利用者に固有の値だからである。
  return isSecret(place, name, unescaped(text).text) || (place === "stored" && depth === 0 && text.length >= 16) ? [text] : [];
}

/** 決まった形の値を分ける。どの形でもなければ null。 */
function partsOf(place: "stored" | "hidden", name: string, text: string, depth: number): string[] | null {
  const within = (innerName: string, inner: string): string[] => secretParts(place, innerName, inner, depth + 1);
  // JSON。express の Cookie のように、「j:」が前に付くこともある。
  const json = /^(?:j:)?\s*[[{"]/.test(text) ? jsonIn(text.replace(/^j:/, "")) : undefined;
  // 引用符で囲んだだけの値は、中身を同じ深さの値として扱う。
  if (typeof json === "string") return secretParts(place, name, json, depth);
  if (json !== undefined) {
    const parts: string[] = [];
    // 深く入れ子になった値でも落ちないよう、再帰せずにたどる。
    const waiting: [string, unknown][] = [[name, json]];
    for (let next; (next = waiting.pop()); ) {
      const [key, node] = next;
      if (typeof node === "string" || typeof node === "number") parts.push(...within(key, String(node)));
      else if (Array.isArray(node)) for (const item of node) waiting.push([key, item]);
      else if (typeof node === "object" && node !== null) for (const [innerKey, item] of Object.entries(node))
          // {"token":{"value":"…"}} のように、入れ物だけが名前を持つことがある。
          waiting.push([/^(?:value|raw|data)$/i.test(innerKey) ? key : innerKey, item]);
    }
    return parts;
  }
  // 名前で秘密と決まる値は、経路やホスト名に見えても (/abc、v1.abc.sig)、丸ごと伏せる。スキームのある URL だけは、分けた部分で決める。
  const tier = tierOf(name);
  const whole = (tier === "sure" || tier === "likely") && isSecret(place, name, text) && !NAMES_ADDRESS.test(name) ? [text] : [];
  const absolute = /^https?:\/\//i.test(text);
  if (absolute || PATH.test(text)) {
    const [, authority = "", path = "", rest = ""] = /^(?:https?:\/\/([^/?#]*))?([^?#]*)(.*)$/is.exec(text) ?? [];
    const parts: string[] = absolute ? [] : [...whole];
    const at = authority.lastIndexOf("@");
    if (at >= 0) {
      const colon = authority.indexOf(":");
      const user = plainOf(authority.slice(0, colon >= 0 && colon < at ? colon : at));
      if (isTokenUser(user)) parts.push(user);
      if (colon >= 0 && colon < at) parts.push(authority.slice(colon + 1, at));
    }
    const segments = [...path.split(/[/;=]/)];
    for (const part of rest.split(/[?&#;]/)) {
      const equals = part.indexOf("=");
      if (equals < 0) segments.push(...part.split("/"));
      else parts.push(...within(part.slice(0, equals).replace(/^.*\//, ""), part.slice(equals + 1)));
    }
    // 「/」で始まる base64 は、経路と見分けられない。区切りごとに見て、でたらめな並びなら、短い部分も残さないよう全体も伏せる。
    if (!absolute && rest === "" && looksRandom(text.replace(/\//g, ""))) parts.push(text);
    return [...parts, ...segments.filter(isRandom)];
  }
  // スキームのないホスト名
  const host = HOST.exec(text)?.[0];
  if (host && !looksRandom(host)) return whole.length > 0 ? whole : within(name, `https://${text}`);
  if (/^[\w.[\]-]+=[^&]*(?:&[\w.[\]-]+=[^&]*)+$/.test(text))
    return [...whole, ...text.split("&").flatMap((pair) => within(pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)))];
  return null;
}

/** URL の利用者名の位置に置いた、アクセストークンらしい長い並び。ふつうの利用者名は残す。 */
export const isTokenUser = (user: string): boolean => user.length >= 16 && /\d/.test(user) && /[a-z]/i.test(user);

/** これより短い値は、ふつうの語や数と見分けられないので、値そのものを探しては伏せない。 */
const MIN_SECRET = 6;
/** この長さからは、ほかの語とつながっていても、その値とみなす。 */
const STANDS_OUT = 12;
/** 値の一部を見分ける、続いた字の数 */
const GRAM = 8;
/** 同じ 8 文字を持つ所を、いくつまで覚えるか。同じ字の続く値で、時間がかかりすぎないようにする。 */
const MAX_PLACES = 64;
/** 名前や形で秘密と決められない値の一部は、英字と数字が混ざっていなければ、この長さから伏せる。 */
const MIN_CUT = 16;

/** 文の終わりで切れた、書きかけの符号。10 文字までを渡す。 */
const UNFINISHED = /^(?=.{1,9}$)(?:%[\da-f]?|&[#a-z\d]*|\\(?:u[\da-f]{0,3})?)$/i;

interface Known {
  value: string;
  random: boolean;
  /** ログイン済みの状態から読んだ値。日付のような、ふつうの字で始まることがある。 */
  stored: boolean;
}

/** 文の中から探す、秘密の値の集まり */
export class SecretSet {
  private readonly known = new Map<string, Known>();
  /** 続いた 8 文字から、それを含む値と、値の中の位置を引く。2 つの値が同じ 8 文字を持つことも、1 つの値に 2 回出ることもある。 */
  private grams: Map<string, { value: Known; at: number }[]> | null = null;

  add(source: string, stored: boolean): void {
    const value = plainOf(source);
    if (value.length < MIN_SECRET || this.known.has(value)) return;
    this.known.set(value, { value, random: isRandom(source), stored });
    this.grams = null;
  }

  private index(): Map<string, { value: Known; at: number }[]> {
    if (this.grams) return this.grams;
    this.grams = new Map();
    for (const value of [...this.known.values()].sort((a, b) => b.value.length - a.value.length))
      for (let at = 0; at + GRAM <= value.value.length; at++) {
        const gram = value.value.slice(at, at + GRAM);
        const places = this.grams.get(gram);
        if (!places) this.grams.set(gram, [{ value, at }]);
        else if (places.length < MAX_PLACES) places.push({ value, at });
      }
    return this.grams;
  }

  /** 値の全体か、値の一部と言える並びを、すべて replace に置き換える。 */
  mask(source: string, replace: (value: string) => string): string {
    if (this.known.size === 0 || source.length < MIN_SECRET) return source;
    const plain = toPlain(source);
    const { text } = plain;
    const found: { from: number; to: number; value: string }[] = [];
    /** i の手前で語が切れているか。表のセルのように、離れた文字をつないだ文では、小文字か数字のあとの大文字も切れ目とみなす。 */
    const breaksAt = (i: number): boolean => !/[A-Za-z0-9]/.test(text[i - 1] ?? "") || !/[A-Za-z0-9]/.test(text[i] ?? "") || /[a-z0-9][A-Z]/.test(text.slice(i - 1, i + 1));
    // ほかの語の一部 (hunter2x と hunter2xyz) は、その値ではない。長い値とでたらめな値は、偶然には出ないので、語の切れ目によらない。
    const standsOut = (value: Known): boolean => value.random || value.value.length >= STANDS_OUT;

    for (const each of this.known.values()) {
      const { value } = each;
      for (let from = text.indexOf(value); from >= 0; from = text.indexOf(value, from + value.length)) {
        if (standsOut(each) || (breaksAt(from) && breaksAt(from + value.length))) found.push({ from, to: from + value.length, value });
      }
    }

    const grams = this.index();
    for (let i = 0; i + GRAM <= text.length; i++) {
      for (const { value: each, at } of grams.get(text.slice(i, i + GRAM)) ?? []) {
        const { value } = each;
        // 1 つ手前から続く並びは、もう調べた。
        if (i > 0 && at > 0 && text[i - 1] === value[at - 1]) continue;
        let length = GRAM;
        while (at + length < value.length && text[i + length] === value[at + length]) length++;
        const to = i + length;
        if (this.isPart(text, i, to, each) && (standsOut(each) || ((at > 0 || breaksAt(i)) && (at + length < value.length || breaksAt(to))))) found.push({ from: i, to, value });
      }
    }
    if (found.length === 0) return source;

    // 長いものを先に採り、重なりは 1 つにまとめる。
    found.sort((a, b) => a.from - b.from || b.to - a.to);
    let out = "";
    let done = 0;
    let covered = -1;
    for (const { from, to, value } of found) {
      if (to <= covered) continue;
      const start = Math.max(startOf(plain, from), done);
      if (from >= covered) out += source.slice(done, start) + replace(value);
      covered = to;
      done = endOf(plain, to - 1);
      // 切れた所に残った、書きかけの符号 (%2 や &am) も一緒に除く。
      done += UNFINISHED.exec(source.slice(done, done + 10))?.[0].length ?? 0;
    }
    return out + source.slice(done);
  }

  /** 値の一部だけが出ている並びを、伏せてよいか。 */
  private isPart(text: string, from: number, to: number, value: Known): boolean {
    const part = text.slice(from, to);
    const mixed = /\d/.test(part) && /[a-z]/i.test(part);
    // でたらめな値の一部は、どこにあってもふつうの文ではない。
    if (value.random && mixed) return true;
    // ほかの値の一部は、ふつうの語のこともある。kikori が文を切った所 (文の終わり、「…」、引用の終わり) に続くときだけにする。
    const after = text.slice(to, to + 20);
    const cut = /^\s*(?:$|[…"'”’」』])/.test(after) || UNFINISHED.test(after.slice(0, 10)) || /…\s*$/.test(text.slice(Math.max(0, from - 3), from));
    return cut && (part.trim().length >= MIN_CUT || (mixed && !value.stored));
  }
}
