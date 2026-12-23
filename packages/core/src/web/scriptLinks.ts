import { randomBytes } from "node:crypto";
import type { Page } from "playwright";
import { takeEffects, trackEffects } from "./causes.js";
import { closeWebSockets, getPlatform, holdNavigations, openedWindows, withPage, type NavigationHold, type PageOptions } from "./page.js";
import { RISKY_LINK_NAME, safeToOpen } from "./riskyLinks.js";
import { getWebSettings } from "./settings.js";

/**
 * スクリプトで移動するリンクの行き先。href を持たない role="link" の要素や、href が javascript: のリンクが対象。
 * 行き先は、まず属性に書かれた処理の文字から読む。読めなければ、条件を絞って、ページを操作して確かめる。
 */

/** 行き先が分からないリンクのうち、1 ページで押してみる数の上限 */
export const MAX_CLICKED_LINKS = 4;
/** 押したあと、移動が始まるのを待つ長さ (ミリ秒) */
const CLICK_SETTLE_MS = 600;
/** 押したときの処理がタイマーで移動を遅らせているときに、待つ長さの上限 (ミリ秒) */
const DELAYED_SETTLE_MS = 1200;
/** 押したときの処理が終わるのを待つ長さの上限 (ミリ秒)。これを超えたら、残りのリンクは確かめない。 */
const CLICK_LIMIT_MS = 3000;

/** url をどこから得たか。href から得たリンクには付けない。 */
export type UrlFrom = "onclick" | "href-script" | "click-probe" | "not-found";

const QUOTED = String.raw`(?:'([^'\\]*)'|"([^"\\]*)"|` + "`([^`\\\\$]*)`)";
const LOCATION = String.raw`(?<![\w$.])(?:(?:window|document|self|top|parent)\s*\.\s*)*location`;
/** 文字列のあとに続いてよいもの。連結 (+) やメソッドの呼び出しが続くなら、文字列は行き先の全体ではない。 */
const END = String.raw`\s*(?=[;,)}]|$)`;
const FORMS: { pattern: RegExp; kind: "url" | "append" | "hash" }[] = [
  { pattern: new RegExp(`${LOCATION}(?:\\s*\\.\\s*href)?\\s*=(?!=)\\s*${QUOTED}${END}`, "g"), kind: "url" },
  { pattern: new RegExp(`${LOCATION}\\s*\\.\\s*(?:assign|replace)\\s*\\(\\s*${QUOTED}\\s*\\)`, "g"), kind: "url" },
  { pattern: new RegExp(String.raw`(?<![\w$.])(?:(?:window|self|top|parent)\s*\.\s*)*open\s*\(\s*${QUOTED}\s*(?=[,)])`, "g"), kind: "url" },
  { pattern: new RegExp(`${LOCATION}(?:\\s*\\.\\s*href)?\\s*\\+=\\s*${QUOTED}${END}`, "g"), kind: "append" },
  { pattern: new RegExp(`${LOCATION}\\s*\\.\\s*hash\\s*=(?!=)\\s*${QUOTED}${END}`, "g"), kind: "hash" },
];
/**
 * 移動を起こしうる書き方。上の形で読めたものより多ければ、読めなかった移動がある。
 * location への代入とメソッドの呼び出し (ほかのものの location も含む)、open()、履歴の書き換え、フォームの送信、click() の呼び出し。
 */
const SINKS = /(?<![\w$])location(?:\s*\.\s*[\w$]+)?\s*(?:[-+*/%|&^]?=(?!=)|\()|(?<![\w$])location\s*\[|(?<![\w$])open\s*\(|(?<![\w$])(?:pushState|replaceState|submit|requestSubmit|click|navigate)\s*\(/g;

/**
 * 属性に書かれた処理の文字から、移動先の URL を読む。コードは実行しない。文字列がそのまま書かれた、よくある形だけを読む。
 * location='…'、location.href='…'、window.location / document.location、location.assign('…')、location.replace('…')、
 * window.open('…')、同じ文書の中へ移る document.location+='#x' と location.hash='x'。
 * 行き先が 1 つに決まらないとき (条件で分かれるなど) は、null を返す。読めない移動が 1 つでも書かれているときも、null を返す。
 * base は相対 URL の基準 (document.baseURI)、page はページの URL。ページ内の位置だけを変える形は、base 要素があっても、ページの URL が基準になる。
 */
export function scriptDestination(code: string, base: string, page: string = base): string | null {
  const found = new Set<string>();
  let read = 0;
  for (const { pattern, kind } of FORMS) {
    for (const match of code.matchAll(pattern)) {
      read++;
      const literal = match[1] ?? match[2] ?? match[3] ?? "";
      let raw: string;
      if (kind === "url") raw = literal;
      // いまの URL に文字を足す形は、ページ内の位置を足すものだけを読む。
      else if (kind === "append") {
        if (!literal.startsWith("#")) return null;
        raw = literal;
      } else raw = `#${literal.replace(/^#/, "")}`;
      if (raw.trim() === "") return null;
      try {
        const url = new URL(raw, kind === "url" ? base : page);
        // about:blank のように、文書の場所でないものは、行き先として読まない。
        if (!/^(https?|file):$/.test(url.protocol)) return null;
        found.add(url.href);
      } catch {
        return null;
      }
    }
  }
  // 変数で決まる行き先や、開いたウィンドウをあとから移動させる書き方が混じっていると、読めた行き先に着くとは限らない。
  if ((code.match(SINKS)?.length ?? 0) > read) return null;
  return found.size === 1 ? [...found][0]! : null;
}

export interface ScriptLink {
  selector: string;
  name: string;
  ignoredByAssistiveTech: boolean;
  url: string | null;
  /** 行き先を読む手がかりになる処理の文字。読む順に並ぶ。href を使えるリンクにはない。材料には入れない。 */
  scripts?: { from: "onclick" | "href"; code: string }[] | null;
  urlFrom?: UrlFrom;
  /** url から落としたページ内の位置 (#…) */
  fragment?: string;
  /** 行き先が見つからなかったときに、押してみたかどうか */
  clickTried?: boolean;
}

/** 行き先を url (# より前) と fragment に分けて、リンクに書き込む。 */
function setDestination(link: ScriptLink, destination: string, from: UrlFrom): void {
  const at = destination.indexOf("#");
  link.url = at < 0 ? destination : destination.slice(0, at);
  link.urlFrom = from;
  if (at >= 0 && destination.length > at + 1) link.fragment = destination.slice(at);
}

/** 属性の文字から行き先を読む。読めなかったリンクは、行き先が見つからないものとして印を付ける。 */
export function readScriptDestinations(links: ScriptLink[], base: string, page: string = base): void {
  for (const link of links) {
    if (!link.scripts) continue;
    const read = link.scripts.map((script) => ({ from: script.from, destination: scriptDestination(script.code, base, page) })).find((each) => each.destination !== null);
    if (read?.destination) {
      setDestination(link, read.destination, read.from === "href" ? "href-script" : "onclick");
    } else {
      link.url = null;
      link.urlFrom = "not-found";
      link.clickTried = false;
    }
  }
}

/** 押すと取り返しのつかない操作になりかねない文言。こうした文言のリンクは押さない。語は riskyLinks.ts で決める。 */
const RISKY = RISKY_LINK_NAME;

export { safeToOpen };

const TIMED_OUT = Symbol("timed out");
/** 処理が終わるのを、決めた長さまで待つ。ページの処理が返らないと、ページへの問い合わせも返らないため。 */
function within<T>(work: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([work, new Promise<typeof TIMED_OUT>((resolve) => (timer = setTimeout(() => resolve(TIMED_OUT), ms)))]).finally(() => clearTimeout(timer));
}

/**
 * 押して行き先を確かめるリンク。行き先が見つかっていないリンクのうち、同じ文言のリンクがほかにあるものだけ。
 * 行き先を比べるのは同じ文言のリンクどうしなので、それ以外の行き先は、分からなくても判断に響かない。
 */
export function clickCandidates(links: ScriptLink[]): ScriptLink[] {
  const counts = new Map<string, number>();
  const counted = links.filter((link) => link.name && !link.ignoredByAssistiveTech);
  for (const link of counted) counts.set(link.name.toLowerCase(), (counts.get(link.name.toLowerCase()) ?? 0) + 1);
  return counted
    .filter((link) => link.urlFrom === "not-found" && (counts.get(link.name.toLowerCase()) ?? 0) > 1 && !RISKY.test(link.name))
    .slice(0, MAX_CLICKED_LINKS);
}

/** window.open() で開こうとした先。known は、押した処理の中で開こうとしたと分かるか。 */
interface OpenRecord {
  url: string;
  known: boolean;
}

/**
 * ブラウザ側で実行する。外側の変数は参照できない。
 * window.open() を、ウィンドウを開かずに、開こうとした先を覚えるものに置き換える。
 * 空のウィンドウを開いてから location を書き換える処理は、ウィンドウができたあとでは要求を止められない。そこで、ウィンドウを作らせない。
 * 返すのは、location への代入と assign()、replace() を覚えるだけの、見かけのウィンドウ。いまのページを移動させる呼び出し (_self など) は、元の open() に任せる。
 */
function recordOpens(key: string): void {
  const records: OpenRecord[] = [];
  Object.defineProperty(window, key, { value: records, configurable: true });
  const open = window.open;
  const resolve = (value: unknown): string => {
    try {
      return value === undefined || value === null || String(value) === "" ? "" : new URL(String(value), document.baseURI).href;
    } catch {
      return "";
    }
  };
  window.open = function (this: Window, url?: string | URL, target?: string, features?: string): WindowProxy | null {
    if (typeof target === "string" && /^_(self|top|parent)$/i.test(target)) return open.call(this, url, target, features);
    const record: OpenRecord = { url: resolve(url), known: window.__kikoriCauses?.current()?.type === "click" };
    records.push(record);
    const move = (value: unknown): void => {
      record.url = resolve(value);
    };
    const location = new Proxy(
      {},
      {
        get: (_target, name) => (name === "href" ? record.url || "about:blank" : name === "assign" || name === "replace" ? move : name === "toString" ? () => record.url || "about:blank" : undefined),
        set: (_target, name, value) => {
          if (name === "href") move(value);
          return true;
        },
      },
    );
    const blank = document.implementation.createHTMLDocument("");
    return new Proxy(
      {},
      {
        get: (_target, name) => (name === "location" ? location : name === "document" ? blank : name === "closed" ? false : name === "close" || name === "focus" || name === "blur" || name === "postMessage" ? () => undefined : undefined),
        set: (_target, name, value) => {
          if (name === "location") move(value);
          return true;
        },
      },
    ) as WindowProxy;
  };
}

/**
 * ページがどこかへ移ろうとするのを待ち、行き先を返す。known は、押した処理が始めたと記録から分かる行き先。guess は、原因の分からない行き先。
 * known が見つかれば、そこで待つのをやめる。guess は、押したことと関係のないタイマーが始めたものかもしれないので、呼んだ側で確かめる。
 */
async function awaitDestination(page: Page, hold: NavigationHold, since: { attempts: number; windows: number; home: string }, opens: string, waitMs = CLICK_SETTLE_MS): Promise<{ known: string | null; guess: string | null; took: number }> {
  const began = Date.now();
  let until = 0;
  let guess: string | null = null;
  const goes = (url: string): boolean => url !== "" && url !== "about:blank";
  for (;;) {
    await page.waitForTimeout(50);
    // 別の文書へ移ろうとした。フォームの送信 (POST) は、リンクの行き先として数えない。
    // 押したこと以外のイベントが原因だと分かっている移動も、数えない。
    const attempts = hold.attempts.slice(since.attempts).filter((each) => each.method === "GET" && (each.trigger === null || each.trigger === "click"));
    // 新しいウィンドウも同じ。フォームの送信で開いたものは、数えない。
    const opened = openedWindows(page)
      .slice(since.windows)
      .find((each) => goes(each.url) && each.method === "GET");
    // window.open() で開こうとした先。空のまま開いて、あとから移動させたものは、移動させた先。
    const wanted = (await page.evaluate((key) => (window as unknown as Record<string, OpenRecord[] | undefined>)[key] ?? [], opens)).filter((each) => goes(each.url));
    // 同じ文書の中での移動 (ページ内の位置、history.pushState)。
    const moves = (await takeEffects(page, "url")).filter((each) => each.from === null || each.from.type === "click");
    const known = attempts.find((each) => each.trigger === "click")?.url ?? wanted.find((each) => each.known)?.url ?? moves.findLast((each) => each.from !== null)?.url ?? null;
    guess ??= attempts[0]?.url ?? opened?.url ?? wanted[0]?.url ?? moves.at(-1)?.url ?? (page.url() !== since.home ? page.url() : null);
    const took = Date.now() - began;
    if (known !== null) return { known, guess, took };
    // 押したときの処理が、タイマーで移動を遅らせていれば、それが動くまで待つ。動いたあと、移動の知らせが届くまでにも少しかかる。
    if ((await page.evaluate(() => window.__kikoriCauses?.delayedMs() ?? 0)) > 0) until = Math.min(DELAYED_SETTLE_MS, took + 200);
    if (took >= Math.max(waitMs, until)) return { known, guess, took };
  }
}

/**
 * 属性から行き先を読めなかったリンクを、専用に開いたページで押して、移動しようとした先を記録する。
 * 材料を集めているページには触れないので、ほかの材料は変わらない。
 * 別の文書への移動は取り消し、GET 以外の要求は止める。window.open() では、ウィンドウを開かせずに、開こうとした先だけを覚える。
 * ほかの方法 (target="_blank" のフォームなど) で開いたウィンドウは、読み込ませずに閉じる。押すのは 1 つのリンクにつき 1 回。
 * ここでは、移動しようとした先を開かない。記録した行き先は、同じ文言のリンクと行き先が違うときに、内容を比べるために collectEvidence が開くことがある。
 * 押す前に、要素の文言が材料を集めたときと同じかを確かめる。押すたびにページを開き直すので、前に押したリンクの影響は残らない。
 * 押したときの処理が返らなければ、そこでやめる。
 * ここで何が起きても、例外は外へ出さない。確かめられなかったリンクは、行き先が見つからないままになる。
 */
export async function probeScriptLinks(options: Omit<PageOptions, "viewport">, links: ScriptLink[]): Promise<void> {
  // ログイン状態を読み込んでいるときは、押さない。本人の権限で何かが実行されるのを防ぐため。
  if (getWebSettings().storageState !== null) return;
  if (getPlatform().unsupported.has("check_interaction")) return;
  const candidates = clickCandidates(links);
  if (candidates.length === 0) return;
  try {
    await withPage({ ...options, viewport: { width: 1280, height: 720 } }, async (page) => {
      const hold = await holdNavigations(page, { blockWrites: true });
      // WebSocket のメッセージは、GET 以外の要求と同じく、サーバー側のデータを変えうる。押す前に閉じる。
      await closeWebSockets(page);
      // 開こうとした先を覚える配列の名前。ページのスクリプトが先回りして書けないよう、毎回変える。
      const opens = `__kikoriOpens_${randomBytes(8).toString("hex")}`;
      for (const [index, link] of candidates.entries()) {
        try {
          const home = page.url();
          const attemptsBefore = hold.attempts.length;
          const windowsBefore = openedWindows(page).length;
          // 押すのは、材料を集めたときと同じ、href のないリンクの役割の要素だけ。ボタンや入力欄は押さない。
          // セレクタは最初に読み込んだページのものなので、同じ文言の要素を指していなければ、押さない。
          await trackEffects(page);
          await page.evaluate(recordOpens, opens);
          const click = page.evaluate(
            ({ selector, name }) => {
              const el = document.querySelector<HTMLElement>(selector);
              if (!el || !el.matches("[role='link'], a[href]")) return false;
              const href = el.getAttribute("href");
              if (href && !/^\s*javascript:/i.test(href)) return false;
              if (el instanceof HTMLButtonElement || el instanceof HTMLInputElement || el.closest("button, input, label, summary")) return false;
              // 空白だけの aria-label は名前にならない。材料の名前は ::before や ::after の文字、画像の代替テキストを含むので、見えている文字がその一部であればよい。
              const shown = window.__kikori.squeeze(el.getAttribute("aria-label")?.trim() || window.__kikori.shownWords(el) || window.__kikori.wordsOf(el), 80);
              if (shown === "" || (shown !== name && !name.includes(shown))) return false;
              el.click();
              return true;
            },
            { selector: link.selector, name: link.name },
          );
          // 待つのをやめたあとで失敗しても、拾う相手がいない。
          click.catch(() => undefined);
          const clicked = await within(click, CLICK_LIMIT_MS);
          if (clicked === TIMED_OUT) {
            // 処理が返らない間は、ページへの問い合わせも返らない。ページを閉じて、残りは確かめない。
            link.clickTried = true;
            await within(page.close().catch(() => undefined), CLICK_LIMIT_MS);
            break;
          }
          if (!clicked) continue;
          link.clickTried = true;
          const found = await awaitDestination(page, hold, { attempts: attemptsBefore, windows: windowsBefore, home }, opens);
          let destination = found.known ?? found.guess;
          if (found.known === null && found.guess !== null) {
            // 押したことが原因とは、記録から分からない。開き直して、押さずに同じ長さだけ待つ。それでも移るなら、行き先ではない。
            if (!(await hold.reopen())) break;
            await trackEffects(page);
            await page.evaluate(recordOpens, opens);
            const alone = await awaitDestination(page, hold, { attempts: hold.attempts.length, windows: openedWindows(page).length, home: page.url() }, opens, found.took);
            if (alone.known !== null || alone.guess !== null) destination = null;
          }
          if (destination !== null && /^(https?|file):/.test(destination)) setDestination(link, destination, "click-probe");
          // 押すと、移動しなくてもページの中身が変わることがある。次のリンクは、読み込んだときのままのページで押す。開き直せなければ、残りは確かめない。
          if (index < candidates.length - 1 && !(await hold.reopen())) break;
        } catch {
          if (page.isClosed() || !(await hold.reopen().catch(() => false))) break;
        }
      }
    });
  } catch {
    // 確かめられなかっただけなので、材料はそのまま返す。
  }
}
