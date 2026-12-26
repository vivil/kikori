/**
 * URL の比べ方。何を同じとみなすかは、目的によって 3 通りある。
 * - 文書 (documentUrl): フラグメントを除く。ページを読み込み直すかどうかと同じ区切り。
 * - 画面 (screenUrl): SPA の画面を指すフラグメント (#/a、#!b) は残す。同じ文書でも、画面が違えば中身が違う。
 * - ページ (urlKey): 画面の比べ方に加えて、末尾のスラッシュ、計測用のクエリ、クエリの並び順の違いも無視する。
 */
export interface UrlTools {
  /** フラグメントを除いた URL。URL として読めない文字列も、# の手前までにする。 */
  documentUrl(href: string): string;
  sameDocument(a: string, b: string): boolean;
}

declare global {
  interface Window {
    __kikoriUrls: UrlTools;
  }
  var __kikoriUrls: UrlTools;
}

/** Node とブラウザの両方で実行する。ブラウザ側では文字列にして渡すので、外側の変数は参照できない。 */
export function installUrls(): void {
  const documentUrl = (href: string): string => {
    try {
      const url = new URL(href);
      url.hash = "";
      return url.href;
    } catch {
      return href.replace(/#[^]*$/, "");
    }
  };
  globalThis.__kikoriUrls = { documentUrl, sameDocument: (a, b) => documentUrl(a) === documentUrl(b) };
}

installUrls();
export const { documentUrl, sameDocument } = globalThis.__kikoriUrls;

/** 広告や計測のためのクエリ。ページの内容を変えないので、同じページとみなす。 */
const TRACKING = /^(utm_[a-z0-9_]+|gclid|fbclid|msclkid|yclid|mc_cid|mc_eid|_ga)$/i;

/** SPA の画面を指すフラグメントか。#/ や #! で始まるものは、画面の指定とみなす。 */
const isRoute = (hash: string): boolean => hash.startsWith("#/") || hash.startsWith("#!");

/** 開くときに使う形にそろえる。画面の指定でないフラグメントを落とす。URL として読めなければ null。 */
export function screenUrl(href: string): string | null {
  try {
    const url = new URL(href);
    if (!isRoute(url.hash)) url.hash = "";
    return url.href;
  } catch {
    return null;
  }
}

/** 候補として見せる形にそろえる。開くときの形から、計測用のクエリも落とす。 */
export function tidyUrl(href: string): string | null {
  const cleaned = screenUrl(href);
  if (!cleaned) return null;
  const url = new URL(cleaned);
  for (const name of [...new Set(url.searchParams.keys())]) if (TRACKING.test(name)) url.searchParams.delete(name);
  return url.href;
}

/**
 * 同じページを同じ文字列にそろえた、見分けるための鍵。
 * 末尾のスラッシュ、計測用のクエリ、クエリの並び順、画面の指定でないフラグメントの違いを無視する。
 */
export function urlKey(href: string): string {
  const url = new URL(href);
  if (!isRoute(url.hash)) url.hash = "";
  if (url.pathname.length > 1 && url.pathname.endsWith("/")) url.pathname = url.pathname.slice(0, -1);
  const kept = [...url.searchParams.entries()].filter(([name]) => !TRACKING.test(name));
  kept.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  url.search = "";
  for (const [name, value] of kept) url.searchParams.append(name, value);
  return url.href;
}

/** パスの形。数字だけの部分、UUID、長い 16 進の並びを {id} に、クエリの値を {…} に置き換える。 */
export function patternOf(href: string): string {
  const url = new URL(href);
  const ID = /^(\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,}|\d{4}-\d{2}-\d{2})$/i;
  const path = url.pathname
    .split("/")
    .map((part) => (ID.test(part) ? "{id}" : part))
    .join("/");
  const names = [...new Set([...url.searchParams.keys()].filter((name) => !TRACKING.test(name)))].sort();
  const query = names.length > 0 ? `?${names.map((name) => `${name}={…}`).join("&")}` : "";
  return `${path}${query}${isRoute(url.hash) ? url.hash : ""}`;
}
