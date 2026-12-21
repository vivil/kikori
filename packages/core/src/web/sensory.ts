import { tr } from "../i18n.js";
import { SC, type Finding } from "../types.js";

/** 感覚的な特徴に触れている文章。selector は要素、text は画面に見える文章。 */
export interface SensoryCandidate {
  selector: string;
  text: string;
}

/** 判断材料にする対象の名前。kind は要素か role、name は支援技術に伝わる名前の見積もり。 */
export interface SensoryTarget {
  kind: string;
  name: string;
}

export interface SensoryReport {
  /** パターンに当たった文章。判断の材料にする。名前でも対象を指しているものも含む。 */
  candidates: SensoryCandidate[];
  /**
   * 要確認にする文章。candidates のうち、同じ要素の文章が namedTargets の名前でも対象を指しているものを除く。
   * 名前での一致を確実と言えないときは、除かずに残す。
   */
  review: SensoryCandidate[];
  namedTargets: SensoryTarget[];
  /** パターンに当たった文章の総数。candidates は先頭の MAX_SENSORY_CANDIDATES 件まで。切ったときだけ付く */
  candidatesTotal?: number;
  /**
   * 見えている対象の、役割ごとの数。「ボタン」「ナビゲーション」のような役割の語で対象を 1 つに絞れるかを見るのに使う。
   * namedTargets と違い、40 件で切らずに数える。
   */
  roleCounts: Record<string, number>;
}

/**
 * 形、色、大きさ、位置、音に触れている文章を集める。ブラウザ側で実行する。外側の変数は参照できない。
 *
 * 感覚的な特徴だけで対象を示しているかは、文章の意味を見ないと決められない。ここでは要確認の候補を返すだけにする。
 * 同じ要素の文章が、ボタンや見出しなどの名前でも対象を指していて、その名前で対象を特定できるときは、要確認から外す。
 * 外すのは、次をすべて満たすときだけ。それ以外は、一致したと言い切れないので残す。
 * - 名前が、候補の要素自身のテキストノードに語句として含まれる。中のリンクやボタンの文言だけが一致しても、文章が対象を名前で指していることにはしない。
 * - その名前は、候補の要素以外の namedTargets の名前である。
 * - 英数字の名前は 4 文字以上で、語の境界で一致する。それより短い名前は、普通の語と重なる。
 * - 英数字以外を含む名前は 2 文字以上で、その並びが文章に含まれる。
 *
 * 拾う語は、位置や色を表す言い回しに絞る。この候補は audit_page の要確認になるので、「Copyright」の right や
 * 「以下の」「下記のとおり」のように、どのページにもある語を拾うと、1.3.3 がほとんどのページで要確認になってしまう。
 * underneath と beneath は、ACT ルール 9bd38c の visual reference words。「underneath the star」のような文を拾う。
 */
export function probeSensory(): SensoryReport {
  const kikori = window.__kikori;
  const clean = (value: string | null | undefined, max = 80): string => (value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  // 操作や表示の対象になる語。短い位置や色の語は、これが続くときだけ拾う。
  const UI = "(?:ボタン|リンク|メニュー|アイコン|画像|写真|図|表|フォーム|欄|ボックス|タブ|バナー|枠|ナビ|矢印|マーク|一覧|項目|文字|部分|箇所|印|線)";
  const SENSORY = new RegExp(
    [
      // 右側、左上、右端のように、それだけで位置を表す語。
      "[右左](?:側|上|下|端|隣|横)",
      // 「右の」「上にある」は、「以下の」「年上の」「ウェブ上の」と区別するため、前に漢字やカタカナが無く、対象の語が続くときだけ拾う。
      `(?<![\\p{Script=Han}\\p{Script=Katakana}ーA-Za-z0-9])[右左上下](?:の|にある|に表示)[^。、]{0,8}?${UI}`,
      // 「下記のとおり」は文章の中の参照なので拾わない。「下記のリンク」は拾う。
      `(?:上記|下記|右記|左記)の?${UI}`,
      `(?:赤|青|緑|黄|オレンジ|灰|グレー)(?:色の|色い|い|の)[^。、]{0,6}?${UI}`,
      "(?:赤|青|緑|黄)(?:色|字)で(?:表示|示|記|書)",
      "丸い|四角|三角|大きい(?:ボタン|文字)|音が(?:鳴|し)|ビープ",
      // left と right は、位置を表す言い回しのときだけ拾う。Copyright、the right to、items left、right angles は拾わない。
      "\\b(?:on|to|at|in|from) the (?:(?:far|top|bottom|upper|lower|very) )?(?:left|right)\\b(?![- ](?:track|place|way|time|path|direction|thing|person|people|order)\\b)",
      "\\b(?:top|bottom|upper|lower)[- ](?:left|right)\\b",
      "\\b(?:left|right)[- ](?:hand[- ])?(?:side|corner|column|pane|panel|sidebar|edge)\\b",
      "\\b(?:above|below)\\b",
      "\\b(?:red|green|blue|yellow|round|square|circular|triangle|triangular|rectangular)\\s+(?:button|icon|link|text|menu|tab|image|box|area|section)",
      "\\b(?:underneath|beneath)\\b",
    ].join("|"),
    "iu",
  );
  const TARGETS = "button, a[href], input[type='button'], input[type='submit'], [role='button'], [role='link'], nav, [role='navigation'], [role='menu'], [role='region'], iframe, h1, h2, h3, h4, h5, h6";
  const ROLE_ONLY = "nav, iframe, [role='navigation'], [role='menu'], [role='region']";
  // 名前は accname 1.2 の順に決める。aria-labelledby、aria-label、要素の値か中身 (画像の代替テキストを含む)、title の順。
  // 空や空白だけの aria-label は、名前にならない。ナビゲーションや iframe などは、中身から名前を取らない。
  const targetName = (el: HTMLElement): string => {
    const labelledBy = (el.getAttribute("aria-labelledby") ?? "")
      .split(/\s+/)
      .map((id) => (id ? (kikori.byId(el, id)?.textContent ?? "") : ""))
      .join(" ")
      .trim();
    const own = el.matches(ROLE_ONLY) ? "" : (el instanceof HTMLInputElement ? el.value : (el.innerText ?? el.textContent ?? "").trim() || el.querySelector("img[alt]")?.getAttribute("alt") || "");
    return clean(labelledBy || el.getAttribute("aria-label")?.trim() || own.trim() || el.getAttribute("title") || "", 60);
  };
  // 判断材料の namedTargets と同じく、見えているもののうち先頭の 40 件。
  const targets = Array.from(document.querySelectorAll<HTMLElement>(TARGETS)).filter((el) => kikori.isVisible(el)).slice(0, 40);
  const namedTargets = targets.map((el) => ({ kind: el.getAttribute("role") ?? el.tagName.toLowerCase(), name: targetName(el) }));
  // 役割の語と結び付けやすいように、要素の名前と role をまとめて数える。
  const roleOf = (el: HTMLElement): string => {
    const role = el.getAttribute("role");
    if (role) return role;
    const tag = el.tagName.toLowerCase();
    if (tag === "a") return "link";
    if (tag === "nav") return "navigation";
    if (tag === "input") return "button";
    if (/^h[1-6]$/.test(tag)) return "heading";
    return tag;
  };
  const roleCounts: Record<string, number> = {};
  for (const el of document.querySelectorAll<HTMLElement>(TARGETS)) {
    if (!kikori.isVisible(el)) continue;
    const role = roleOf(el);
    roleCounts[role] = (roleCounts[role] ?? 0) + 1;
  }

  const reliableName = (name: string): boolean => {
    if (!name) return false;
    if (/[^\u0000-\u007f]/.test(name)) return name.replace(/\s/g, "").length >= 2;
    return name.length >= 4;
  };
  const occursAsPhrase = (text: string, name: string): boolean => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (/[a-z0-9]/i.test(name)) return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, "i").test(text);
    return text.includes(name);
  };
  const namesTarget = (el: HTMLElement, own: string): boolean => {
    const folded = own.replace(/\s+/g, " ").trim().toLowerCase();
    return targets.some((target) => {
      if (target === el) return false;
      const name = targetName(target).toLowerCase();
      return reliableName(name) && occursAsPhrase(folded, name);
    });
  };

  // 候補は 20 件までにする。それより後も数えだけは続け、総数と切ったことを返す。黙って切らない。
  const MAX_CANDIDATES = 20;
  const candidates: SensoryCandidate[] = [];
  const review: SensoryCandidate[] = [];
  let total = 0;
  for (const el of (document.body ?? document.documentElement).querySelectorAll<HTMLElement>("p, li, dd, td, label, span, div")) {
    const own = Array.from(el.childNodes)
      .filter((n) => n.nodeType === Node.TEXT_NODE)
      .map((n) => n.textContent ?? "")
      .join(" ");
    if (!SENSORY.test(own) || !kikori.isVisible(el)) continue;
    total++;
    if (candidates.length >= MAX_CANDIDATES) continue;
    const item = { selector: kikori.selector(el), text: clean(el.innerText, 120) };
    candidates.push(item);
    if (!namesTarget(el, own)) review.push(item);
  }
  return { candidates, review, namedTargets, roleCounts, ...(total > candidates.length ? { candidatesTotal: total } : {}) };
}

/** 候補を上限で切ったときの補足。切っていなければ null。 */
export function sensoryCutNote(report: SensoryReport): string | null {
  if (report.candidatesTotal === undefined) return null;
  return tr(
    `1.3.3: 形、色、大きさ、位置、音に触れている文章は ${report.candidatesTotal} 件あり、調べたのは先頭の ${report.candidates.length} 件だけです。残りの文章は調べていません。`,
    `1.3.3: ${report.candidatesTotal} passages mention shape, color, size, position or sound, and only the first ${report.candidates.length} were examined. The others were not.`,
  );
}

/** 1.3.3 の要確認。不適合にはしない。感覚的な特徴だけで対象を示しているかは、人が文章を見て決める。 */
export function sensoryFindings(review: SensoryCandidate[]): Finding[] {
  return review.map((item) => ({
    sc: SC.sensoryCharacteristics,
    severity: "review",
    selector: item.selector,
    message: tr(
      "この文章は、形、色、大きさ、位置、音だけで対象を示しているかもしれません。操作や内容を理解するための指示であれば、対象が名前でも示されているかを確認してください。",
      "This sentence may identify a target only by its shape, color, size, position or sound. If it is an instruction for using or understanding the content, check whether the target is also identified by a name.",
    ),
    details: { text: item.text },
  }));
}
