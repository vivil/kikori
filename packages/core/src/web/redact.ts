import { AsyncLocalStorage } from "node:async_hooks";
import { tr } from "../i18n.js";
import { isSecret, isTokenUser, depthsOf, endOf, secretParts, SecretSet, startOf, toPlain, type Plain, type SecretRules } from "./secrets.js";

/**
 * 結果の出口で、秘密の値を伏せる。
 *
 * ツールの応答、エラーの文、進み具合の知らせ、残す目録は、どれもここを通ってから外へ出る (tools.ts と record.ts)。
 * 検査は、URL や HTML をそのまま扱ってよい。同じ URL かの比較や、材料の ID の計算は、伏せる前の値で行う。
 * 新しい検査が URL を文に入れても、何も書かずに伏せられるよう、既定を「伏せる」にする。
 * 何を秘密とみなすかと、値の探し方は、secrets.ts に集めてある。ここには、結果のどこを見るかだけを書く。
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
  /** 値そのものを見つけたら伏せるもの (Cookie、パスワードの欄の値など) */
  secrets: SecretSet;
  masks: Map<string, string>;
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
/** 相対 URL や、HTML とスクリプトの中のクエリの「名前=」。値の中にも URL が入るので、値は PAIR_VALUE で別に読む。 */
const PAIR_NAME = /([?&;]|#(?:[!/](?:[^\s"'<>=?&;#]*\/)?)?)([\w.[\]%-]+)=/g;
const PAIR_VALUE = /[^\s"'<>&#;)\\]*/y;
/** スキームのある URL や、引用符で囲んだ URL の中の値。「;」や「)」も値に入る。 */
const URL_PAIR_VALUE = /[^\s"'<>&#]*/y;
const JWT = /\beyJ[\w-]{8,}\.[\w-]{8,}(?:\.[\w-]*)?/g;
/** URL の中の「利用者名@」と「利用者名:パスワード@」 */
const CREDENTIALS = /:\/\/([^\s/@:?#"'<>]*)(?::([^\s/@"'<>]*))?@/g;
/** 伏せたあとの値。続く句読点は、値の一部とみなさない。 */
const MASKED = /^\*\*\*\d+[^\w%]*$/;

/** URL の「名前=値」の名前が、秘密の値のものか */
const namesSecret = (name: string): boolean => isSecret("url", name, "");

const pairOf = (name: string, value: string): string => `${decoded(name)}=${decoded(value)}`;

/** URL の「@」の前にある秘密の値。パスワードと、アクセストークンらしい利用者名。URL をそのまま見るときも、符号を戻して見るときも、これで決める。 */
const credentialsIn = (text: string): { from: number; value: string; all: string }[] =>
  [...text.matchAll(CREDENTIALS)].flatMap((match) => {
    const [all, user = "", password = ""] = match;
    const from = match.index + 3;
    return [
      ...(isTokenUser(user) ? [{ from, value: user, all }] : []),
      ...(password !== "" && !MASKED.test(password) ? [{ from: from + user.length + 1, value: password, all }] : []),
    ];
  });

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

/** 名前が秘密らしい「名前=値」。「?to=https://…?token=…」のような、値の中のものも見つける。 */
function namedIn(plain: Plain, source: string): { from: number; name: string; value: string }[] {
  const { text } = plain;
  const found: { from: number; name: string; value: string }[] = [];
  let done = 0;
  // 名前の手前にある、URL の始まりの区切りと「://」を、文の始めから順に追う。
  const marks = [...text.matchAll(/[\s"'<>]|:\/\//g)];
  let seen = 0;
  let opening = "";
  let absolute = false;
  for (const match of text.matchAll(PAIR_NAME)) {
    const [all, lead, name = ""] = match;
    for (; seen < marks.length && marks[seen]!.index < match.index; seen++) {
      absolute = marks[seen]![0] === "://";
      if (!absolute) opening = marks[seen]![0];
    }
    const from = match.index + all.length;
    // もう伏せると決めた値の中は、見なくてよい。
    if (match.index < done || !namesSecret(name)) continue;
    URL_PAIR_VALUE.lastIndex = PAIR_VALUE.lastIndex = from;
    let value = URL_PAIR_VALUE.exec(text)![0];
    const after = text[from + value.length] ?? "";
    // 引用符で囲んだ URL と、文字列の全体が相対 URL のものは、終わりが決まっている。
    const enclosed = opening === "" ? !absolute && after === "" : /["']/.test(opening) && after === opening;
    // 文の中の URL は、続く日本語の文と、終わりの句読点を外す。
    if (!enclosed && absolute) {
      let end = 0;
      while (end < value.length && !(value[end]! > "~" && source[startOf(plain, from + end)] === value[end])) end++;
      if (end > 0) value = trimUrl(value.slice(0, end));
    } else if (!enclosed) value = PAIR_VALUE.exec(text)![0];
    // 「/page;jsessionid=…/next?a=1」のように経路の途中に置いた値は、経路の区切りで終わる。
    if (lead === ";" && /^(?:jsessionid|sid|phpsessid)$/i.test(name)) value = value.replace(/[/?;].*$/s, "");
    if (value === "" || MASKED.test(value)) continue;
    found.push({ from, name, value });
    done = from + value.length;
  }
  return found;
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
  // 渡した URL の中に符号で入っている URL の値も、もう呼び出し側にある。
  const layers: string[] = [];
  for (const source of texts)
    for (const plain of depthsOf(source)) {
      layers.push(plain.text);
      for (const { name, value } of namedIn(plain, source)) given.add(pairOf(name, value));
    }
  return active.run({ given, givenText: [...texts, ...layers].join("\n"), published: new Set(), secrets: new SecretSet(), masks: new Map() }, run);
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

/** 値そのものが結果のどこに出ても伏せるものを届ける。stored は、ログイン済みの状態から読んだ値か。 */
export function registerSecrets(values: Iterable<string>, stored = false): void {
  const redaction = active.getStore();
  if (!redaction) return;
  for (const value of values) if (value.trim() !== "" && !redaction.givenText.includes(value.trim())) redaction.secrets.add(value, stored);
}

/** ログイン済みの状態から、伏せる値を選ぶ。theme=dark のような設定の値で、ページのふつうの語を伏せないようにする。 */
export function registerStorageState(state: { cookies?: unknown; origins?: unknown }): void {
  if (!active.getStore()) return;
  const entries = [state.cookies, ...(Array.isArray(state.origins) ? state.origins.map((origin) => (isRecord(origin) ? origin.localStorage : null)) : [])].flatMap((each) => (Array.isArray(each) ? (each as unknown[]) : []));
  registerSecrets(
    entries.flatMap((entry) => (isRecord(entry) && typeof entry.name === "string" && typeof entry.value === "string" ? secretParts("stored", entry.name, entry.value) : [])),
    true,
  );
}

/** installSecretRules を入れた文書で実行する。外側の変数は参照できない。ページにある秘密の値 (パスワードの欄、CSRF のトークンなど) を読む。 */
export function readPageSecrets(): ReturnType<SecretRules["valuesIn"]> {
  // iframe の中には、共通の関数を入れていない。
  const all = (window as Partial<Window>).__kikori?.queryAll("input, textarea, meta[name][content]");
  return window.__kikoriSecrets!.valuesIn(all);
}

/** readPageSecrets で読んだ値のうち、秘密と言えるものを届ける。 */
export function registerPageSecrets(found: ReturnType<SecretRules["valuesIn"]>): void {
  registerSecrets(found.flatMap((each) => (each.sure ? [each.value] : secretParts("hidden", each.name, each.value))));
}

function mask(redaction: Redaction, value: string): string {
  if (value === "" || MASKED.test(value)) return value;
  const key = toPlain(value).text.trim();
  const known = redaction.masks.get(key);
  if (known) return known;
  const made = `***${redaction.masks.size + 1}`;
  redaction.masks.set(key, made);
  return made;
}

/** 名前が秘密らしい「名前=値」、URL の「@」の前、JWT を、どの書き方で書かれていても伏せる (スクリプトの中の \u0026token=… など)。 */
function maskNamed(redaction: Redaction, source: string): string {
  let result = source;
  for (let again = /[=@%&\\]|eyJ/.test(source); again; ) {
    again = false;
    for (const plain of depthsOf(result)) {
      const { text } = plain;
      const found: { from: number; value: string }[] = [];
      for (const { from, name, value } of namedIn(plain, result)) if (!redaction.given.has(pairOf(name, value))) found.push({ from, value });
      for (const { from, value, all } of credentialsIn(text)) if (!redaction.givenText.includes(all)) found.push({ from, value });
      for (const match of text.matchAll(JWT)) if (!redaction.givenText.includes(match[0])) found.push({ from: match.index, value: match[0] });
      let out = "";
      let done = 0;
      for (const { from, value } of found.sort((a, b) => a.from - b.from)) {
        const start = startOf(plain, from);
        if (start < done || MASKED.test(value)) continue;
        out += result.slice(done, start) + mask(redaction, value);
        done = endOf(plain, from + value.length - 1);
      }
      if (done === 0) continue;
      // 置き換えると位置がずれるので、始めの深さからやり直す。伏せた所は、もう当てはまらない。
      result = out + result.slice(done);
      again = true;
      break;
    }
  }
  return result;
}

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
      if (eq < 0) return part.length >= 16 && (strict ? !redaction.published.has(pair) : isTokenUser(part)) ? mask(redaction, part) : part;
      if (value !== "" && (namesSecret(name) || (strict && !redaction.published.has(pair)))) return `${name}=${mask(redaction, value)}`;
      return part;
    })
    .join("&");
}

function maskUrl(redaction: Redaction, url: string, strict: boolean): string {
  const hashAt = url.indexOf("#");
  const before = hashAt < 0 ? url : url.slice(0, hashAt);
  const hash = hashAt < 0 ? null : url.slice(hashAt + 1);
  const queryAt = before.indexOf("?");
  let address = queryAt < 0 ? before : before.slice(0, queryAt);
  for (const { from, value, all } of credentialsIn(address).reverse()) if (!redaction.givenText.includes(all)) address = `${address.slice(0, from)}${mask(redaction, value)}${address.slice(from + value.length)}`;
  address = address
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
        return name.startsWith("data-") && isSecret("data", name.slice(5), value);
      };
      return `<${tag}${attributes.replace(ATTRIBUTE, (whole, space: string, name: string, equals: string, value: string) => {
        const [open, inner, close] = quoted(value);
        return hidden(name.toLowerCase(), inner) ? `${space}${name}${equals}${open}${mask(redaction, inner)}${close}` : whole;
      })}`;
    })
    .replace(/(<textarea\b(?:[^<>"']|"[^"]*"|'[^']*')*>)([^<]+)/gi, (_all, open: string, text: string) => `${open}${text.trim() === "" ? text : mask(redaction, text)}`);
}

function redactText(redaction: Redaction, text: string): string {
  let result = text;
  // HTML の断片にある URL は、ページに書かれたもの。欄の値が入る移動先とは違うので、名前が秘密らしい値だけを伏せる。
  const markup = /^\s*<[a-z!]/i.test(text);
  if (text.includes("<")) result = maskMarkup(redaction, result);
  // URL として先に読むと、書き方の途中で切って、残りが URL と分からなくなることがある。
  result = maskNamed(redaction, result);
  if (/:\/\//.test(result)) {
    result = result.replace(ABSOLUTE_URL, (raw) => {
      const url = trimUrl(raw);
      return `${maskUrl(redaction, url, !markup)}${raw.slice(url.length)}`;
    });
  }
  return redaction.secrets.mask(result, (value) => mask(redaction, value));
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
