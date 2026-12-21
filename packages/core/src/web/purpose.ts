import type { Page } from "playwright";

/**
 * 1.3.6 (目的の特定) の判断材料を集める。
 *
 * 1.3.6 は、操作部品、アイコン、領域の目的を、プログラムが読み取れることを求める。
 * W3C が挙げる達成方法は、領域をランドマークで示す ARIA11 である。部品やアイコンの目的を示す書き方は、まだ達成方法になっていない。
 * https://www.w3.org/WAI/WCAG22/Understanding/identify-purpose.html
 * そのため、ここでは材料を集めるだけにする。ランドマーク、その外にある内容、アイコンの名前、入力欄の autocomplete、名前のない部品を返す。
 */

export interface PurposeReport {
  landmarks: { role: string; name: string | null; selector: string }[];
  landmarksTotal: number;
  charactersInLandmarks: number;
  charactersOutsideLandmarks: number;
  /** ランドマークの外にある内容の、最初のいくつか */
  outsideLandmarks: { selector: string; text: string }[];
  icons: {
    selector: string;
    tag: string;
    /** 支援技術に伝わる名前の見積もり。なければ null */
    name: string | null;
    hiddenFromAssistiveTech: boolean;
    /** アイコンを含むリンクやボタンのセレクター */
    inControl: string | null;
    /** そのリンクやボタンの中の、アイコンのほかの文字や名前 */
    controlText: string | null;
    /** リンクやボタンの外にあるアイコンの、そばにある文字。部品の中のアイコンでは null */
    nearbyText: string | null;
  }[];
  iconsTotal: number;
  fields: { selector: string; kind: string; name: string; autocomplete: string | null }[];
  fieldsTotal: number;
  /** 名前も文字もないリンクとボタン */
  controlsWithoutName: { selector: string; tag: string }[];
  controlsTotal: number;
}

/** WAI-ARIA 1.2 の役割 (抽象的な役割を除く)。role 属性の語のうち、ここにある最初のものを使う。 */
const VALID_ROLES = [
  "alert", "alertdialog", "application", "article", "banner", "blockquote", "button", "caption", "cell", "checkbox", "code", "columnheader", "combobox", "complementary", "contentinfo", "definition", "deletion", "dialog", "directory", "document", "emphasis", "feed", "figure", "form", "generic", "grid", "gridcell", "group", "heading", "img", "insertion", "link", "list", "listbox", "listitem", "log", "main", "marquee", "math", "menu", "menubar", "menuitem", "menuitemcheckbox", "menuitemradio", "meter", "navigation", "none", "note", "option", "paragraph", "presentation", "progressbar", "radio", "radiogroup", "region", "row", "rowgroup", "rowheader", "scrollbar", "search", "searchbox", "separator", "slider", "spinbutton", "status", "strong", "subscript", "superscript", "switch", "tab", "table", "tablist", "tabpanel", "term", "textbox", "time", "timer", "toolbar", "tooltip", "tree", "treegrid", "treeitem",
];

export async function probePurpose(page: Page): Promise<PurposeReport> {
  return page.evaluate(collectPurpose, VALID_ROLES);
}

/** 領域、アイコン、操作部品のどれかがページにあるか。どれもなければ、1.3.6 を判断に回さない。 */
export function hasPurposeTargets(report: PurposeReport): boolean {
  return report.landmarks.length > 0 || report.iconsTotal > 0 || report.fieldsTotal > 0 || report.controlsTotal > 0;
}

/** ブラウザ側で実行する。外側の変数は参照できない。 */
function collectPurpose(validRoles: string[]): PurposeReport {
  const kikori = window.__kikori;
  // body のない文書 (body を消したページなど) では、文書の根を body の代わりにする。
  const root = document.body ?? document.documentElement;
  const SKIP_TEXT = ["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "OPTION", "TEXTAREA"];
  const collapse = (value: string | null | undefined): string => (value ?? "").replace(/\s+/g, " ").trim();
  const labelOf = (el: Element): string =>
    collapse((el.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((id) => (id ? kikori.byId(el, id)?.textContent ?? "" : "")).join(" ")) || collapse(el.getAttribute("aria-label"));

  // ランドマーク。role 属性があればそれを使い、なければ要素から決める。
  const ROLES = ["banner", "complementary", "contentinfo", "form", "main", "navigation", "region", "search"];
  const BY_TAG: Record<string, string> = { MAIN: "main", NAV: "navigation", ASIDE: "complementary", SEARCH: "search", HEADER: "banner", FOOTER: "contentinfo", SECTION: "region", FORM: "form" };
  // header と footer は、main と区分 (article、aside、nav、section と、その役割を持つ要素) の外のものだけがランドマークになる (HTML-AAM)。
  const SECTIONED = "article, aside, main, nav, section, [role='article'], [role='complementary'], [role='main'], [role='navigation'], [role='region']";
  const VALID = new Set(validRoles);
  const roleOf = (el: Element): string | null => {
    // role 属性は、空白で区切った語のうち、最初の正しい役割を使う。正しい役割がなければ、要素の役割になる (WAI-ARIA 1.2)。
    const explicit = (el.getAttribute("role") ?? "").trim().toLowerCase().split(/\s+/).find((token) => VALID.has(token));
    const role = explicit ? (ROLES.includes(explicit) ? explicit : null) : (BY_TAG[el.tagName] ?? null);
    if (!role) return null;
    if (!explicit && ["banner", "contentinfo"].includes(role) && el.parentElement?.closest(SECTIONED)) return null;
    // region と form は、名前があるときだけランドマークになる。
    if (["region", "form"].includes(role) && !labelOf(el)) return null;
    return role;
  };
  // ランドマークかどうかは、マークアップで決める。要素自身の箱の大きさでは決めない。
  // 中身を position: fixed で置いたヘッダーや、display: contents の main は、箱の大きさが 0 でもランドマークとして伝わる。
  const candidates = new Map<Element, string>();
  for (const el of root.querySelectorAll("main, nav, aside, search, header, footer, section, form, [role]")) {
    const role = roleOf(el);
    if (role) candidates.set(el, role);
  }
  // 見えている内容を持つものだけを、ランドマークとして返す。文字は下の走査で見て、文字のないものは中の要素を見る。
  const landmarkElements = new Set<Element>();
  const inside = new Map<Element, boolean>();
  const inLandmark = (el: Element): boolean => {
    const known = inside.get(el);
    if (known !== undefined) return known;
    let result = false;
    for (let cur: Element | null = el; cur && cur !== root; cur = cur.parentElement) {
      if (candidates.has(cur)) {
        // 外側のランドマークも、見えている内容を持つ。
        landmarkElements.add(cur);
        result = true;
      }
    }
    inside.set(el, result);
    return result;
  };
  let charactersIn = 0;
  let charactersOut = 0;
  const outside = new Map<Element, string[]>();
  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    const parent = node.parentElement;
    const text = collapse(node.textContent);
    if (!parent || !text || SKIP_TEXT.includes(parent.tagName) || !kikori.isVisible(parent)) continue;
    if (inLandmark(parent)) {
      charactersIn += text.length;
      continue;
    }
    charactersOut += text.length;
    // body (body のない文書では html) の直下の要素ごとにまとめる。領域の単位に近い。
    let top: Element = parent;
    while (top.parentElement && top.parentElement !== root) top = top.parentElement;
    outside.set(top, [...(outside.get(top) ?? []), text]);
  }
  for (const el of candidates.keys()) {
    if (landmarkElements.has(el)) continue;
    if (kikori.isVisible(el) || Array.from(el.querySelectorAll("*")).some((inner) => kikori.isVisible(inner))) landmarkElements.add(el);
  }

  // アイコン。小さな画像と、アイコン用のクラスが付いた要素。
  const ICON_PX = 48;
  const ICON_CLASS = /(^|[\s_-])(icon|icons|fa|fas|far|fab|glyphicon|material-icons|bi)([\s_-]|$)/i;
  // リガチャで描くアイコンの書体 (Material Icons、Material Symbols)。中の文字はアイコンの名前 (home など) で、2 文字より長い。
  // その文字は支援技術にも読まれるので、アイコンの名前の見積もりにする。
  const LIGATURE_CLASS = /(^|\s)(material-icons(-outlined|-round|-sharp|-two-tone)?|material-symbols(-outlined|-rounded|-sharp)?)(\s|$)/i;
  const ligature = (el: Element): boolean => (el.tagName === "I" || el.tagName === "SPAN") && LIGATURE_CLASS.test(el.getAttribute("class") ?? "") && /^[a-z0-9_]{1,40}$/.test(collapse(el.textContent));
  const CONTROL = "a[href], button, [role='button'], [role='link'], [role='menuitem'], [role='tab'], summary";
  const iconElements = Array.from(root.querySelectorAll<HTMLElement>("svg, img, [role='img'], i[class], span[class]")).filter((el) => {
    if (!kikori.isVisible(el) || el.parentElement?.closest("svg, [role='img']")) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0 || rect.width > ICON_PX || rect.height > ICON_PX) return false;
    if (ligature(el)) return true;
    if (el.tagName === "I" || el.tagName === "SPAN") return ICON_CLASS.test(el.getAttribute("class") ?? "") && collapse(el.textContent).length <= 2;
    return true;
  });
  const icons = iconElements.slice(0, 30).map((el) => {
    const role = el.getAttribute("role");
    const control = el.closest(CONTROL);
    let controlText = "";
    if (control) {
      // アイコンのほかに、部品の中にある文字や名前。
      const copy = control.cloneNode(true) as Element;
      for (const hidden of copy.querySelectorAll("svg, img, [role='img'], [aria-hidden='true']")) hidden.remove();
      for (const icon of copy.querySelectorAll("i, span")) if (ligature(icon)) icon.remove();
      controlText = labelOf(control) || collapse(copy.textContent) || collapse(control.getAttribute("title"));
    }
    // 部品の外のアイコンでは、そばの文字を返す。文字のある祖先を、3 つ上まで探す。
    let nearbyText = "";
    let holder: Element | null = control ? null : el.parentElement;
    for (let depth = 0; holder && holder !== root && depth < 3 && !nearbyText; depth++, holder = holder.parentElement) {
      if (collapse(holder.textContent).length > 2000) break;
      const copy = holder.cloneNode(true) as Element;
      for (const hidden of copy.querySelectorAll("svg, img, [role='img'], [aria-hidden='true'], script, style")) hidden.remove();
      nearbyText = collapse(copy.textContent).slice(0, 80);
    }
    return {
      selector: kikori.selector(el),
      tag: el.tagName.toLowerCase(),
      name: labelOf(el) || collapse(el.getAttribute("alt")) || collapse(el.querySelector(":scope > title")?.textContent) || (ligature(el) ? collapse(el.textContent) : "") || collapse(el.getAttribute("title")) || null,
      hiddenFromAssistiveTech: el.closest("[aria-hidden='true']") !== null || role === "presentation" || role === "none" || el.getAttribute("alt") === "",
      inControl: control ? kikori.selector(control) : null,
      controlText: controlText || null,
      nearbyText: nearbyText || null,
    };
  });

  const allFields = kikori.inputFields();
  const fields = allFields.slice(0, 40).map((el) => {
    const field = el as HTMLInputElement;
    const native = el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement;
    return {
      selector: kikori.selector(el),
      kind: el instanceof HTMLInputElement ? `input[type=${field.type}]` : native ? el.tagName.toLowerCase() : el.getAttribute("role") ? `role=${el.getAttribute("role")}` : "contenteditable",
      name: labelOf(el) || collapse(native ? Array.from(field.labels ?? []).map((label) => label.textContent ?? "").join(" ") : "") || collapse(el.getAttribute("title")) || collapse(el.getAttribute("placeholder")),
      autocomplete: el.getAttribute("autocomplete"),
    };
  });

  const controls = Array.from(root.querySelectorAll<HTMLElement>("a[href], button, [role='button'], [role='link'], input[type='button'], input[type='submit'], input[type='reset'], input[type='image']")).filter((el) => kikori.isVisible(el));
  const nameless = controls.filter((el) => {
    if (labelOf(el) || collapse(el.getAttribute("title")) || collapse(el.textContent)) return false;
    if (el instanceof HTMLInputElement) return !collapse(el.value) && !collapse(el.alt) && el.type !== "submit" && el.type !== "reset";
    // 中の画像に名前があれば、それが部品の名前になる。
    return !Array.from(el.querySelectorAll("img[alt], svg, [role='img'], [aria-label]")).some(
      (inner) => inner.closest("[aria-hidden='true']") === null && (labelOf(inner) || collapse(inner.getAttribute("alt")) || collapse(inner.querySelector(":scope > title")?.textContent)),
    );
  });

  return {
    landmarks: [...candidates]
      .filter(([el]) => landmarkElements.has(el))
      .slice(0, 30)
      .map(([el, role]) => ({ role, name: labelOf(el) || null, selector: kikori.selector(el) })),
    landmarksTotal: landmarkElements.size,
    charactersInLandmarks: charactersIn,
    charactersOutsideLandmarks: charactersOut,
    outsideLandmarks: [...outside].slice(0, 6).map(([el, parts]) => ({ selector: kikori.selector(el), text: parts.join(" ").slice(0, 80) })),
    icons,
    iconsTotal: iconElements.length,
    fields,
    fieldsTotal: allFields.length,
    controlsWithoutName: nameless.slice(0, 20).map((el) => ({ selector: kikori.selector(el), tag: el.tagName.toLowerCase() })),
    controlsTotal: controls.length,
  };
}
