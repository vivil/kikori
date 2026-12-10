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
 * underneath、beneath、star は、ACT ルール 9bd38c の visual reference words のうち、以前のパターンが拾わなかった語。
 * 「underneath the star」のように、位置と形だけで対象を示す文を拾う。
 */
export function probeSensory(): SensoryReport {
  const kikori = window.__kikori;
  const clean = (value: string | null | undefined, max = 80): string => (value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  const SENSORY = /(右|左|上|下)(側|記|の|に(ある|表示))|(赤|青|緑|黄|オレンジ|灰|グレー)(色|い|の)|丸い|四角|三角|大きい(ボタン|文字)|音が(鳴|し)|ビープ|(on the |to the )?(left|right)\b|\b(above|below)\b|\b(red|green|blue|yellow|round|square|circular|triangle|triangular|rectangular)\s+(button|icon|link|text|menu|tab|image|box|area|section)|\b(underneath|beneath)\b|\bstar\b/i;
  const TARGETS = "button, a[href], input[type='button'], input[type='submit'], [role='button'], [role='link'], nav, [role='navigation'], [role='menu'], [role='region'], iframe, h1, h2, h3, h4, h5, h6";
  const ROLE_ONLY = "nav, iframe, [role='navigation'], [role='menu'], [role='region']";
  const targetName = (el: HTMLElement): string => clean(el.getAttribute("aria-label") ?? el.getAttribute("title") ?? (el.matches(ROLE_ONLY) ? "" : ((el as HTMLInputElement).value || el.innerText)), 60);
  // 判断材料の namedTargets と同じく、見えているもののうち先頭の 40 件。
  const targets = Array.from(document.querySelectorAll<HTMLElement>(TARGETS)).filter((el) => kikori.isVisible(el)).slice(0, 40);
  const namedTargets = targets.map((el) => ({ kind: el.getAttribute("role") ?? el.tagName.toLowerCase(), name: targetName(el) }));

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

  const candidates: SensoryCandidate[] = [];
  const review: SensoryCandidate[] = [];
  for (const el of document.body.querySelectorAll<HTMLElement>("p, li, dd, td, label, span, div")) {
    if (candidates.length >= 20 || !kikori.isVisible(el)) continue;
    const own = Array.from(el.childNodes)
      .filter((n) => n.nodeType === Node.TEXT_NODE)
      .map((n) => n.textContent ?? "")
      .join(" ");
    if (!SENSORY.test(own)) continue;
    const item = { selector: kikori.selector(el), text: clean(el.innerText, 120) };
    candidates.push(item);
    if (!namesTarget(el, own)) review.push(item);
  }
  return { candidates, review, namedTargets };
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
