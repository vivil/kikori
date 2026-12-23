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
  const labelOf = kikori.ariaName;

  // ランドマーク。role 属性があればそれを使い、なければ要素から決める。
  const ROLES = ["banner", "complementary", "contentinfo", "form", "main", "navigation", "region", "search"];
  const BY_TAG: Record<string, string> = { MAIN: "main", NAV: "navigation", ASIDE: "complementary", SEARCH: "search", HEADER: "banner", FOOTER: "contentinfo", SECTION: "region", FORM: "form" };
  // header と footer は、main と区分 (article、aside、nav、section と、その役割を持つ要素) の外のものだけがランドマークになる (HTML-AAM)。
  const SECTIONED = "article, aside, main, nav, section, [role='article'], [role='complementary'], [role='main'], [role='navigation'], [role='region']";
  /** 要素の外側に、selector に合う要素があるか */
  const inside = (el: Element, selector: string): boolean => {
    const parent = kikori.flatParent(el);
    return parent !== null && kikori.flatClosest(parent, selector) !== null;
  };
  const VALID = new Set(validRoles);
  const roleOf = (el: Element): string | null => {
    // role 属性は、空白で区切った語のうち、最初の正しい役割を使う。正しい役割がなければ、要素の役割になる (WAI-ARIA 1.2)。
    const explicit = (el.getAttribute("role") ?? "").trim().toLowerCase().split(/\s+/).find((token) => VALID.has(token));
    const role = explicit ? (ROLES.includes(explicit) ? explicit : null) : (BY_TAG[el.tagName] ?? null);
    if (!role) return null;
    if (!explicit && ["banner", "contentinfo"].includes(role) && inside(el, SECTIONED)) return null;
    // region と form は、名前があるときだけランドマークになる。
    if (["region", "form"].includes(role) && !labelOf(el)) return null;
    return role;
  };
  // ランドマークかどうかは、マークアップで決める。要素自身の箱の大きさでは決めない。
  // 中身を position: fixed で置いたヘッダーや、display: contents の main は、箱の大きさが 0 でもランドマークとして伝わる。
  const candidates = new Map<Element, string>();
  for (const el of kikori.queryAll("main, nav, aside, search, header, footer, section, form, [role]", root)) {
    const role = roleOf(el);
    if (role) candidates.set(el, role);
  }
  // 見えている内容を持つものだけを、ランドマークとして返す。文字は下の走査で見て、文字のないものは中の要素を見る。
  const landmarkElements = new Set<Element>();
  const known = new Map<Element, boolean>();
  const inLandmark = (el: Element): boolean => {
    const before = known.get(el);
    if (before !== undefined) return before;
    let result = false;
    for (let cur: Element | null = el; cur && cur !== root; cur = kikori.flatParent(cur)) {
      if (candidates.has(cur)) {
        // 外側のランドマークも、見えている内容を持つ。
        landmarkElements.add(cur);
        result = true;
      }
    }
    known.set(el, result);
    return result;
  };
  let charactersIn = 0;
  let charactersOut = 0;
  const outside = new Map<Element, string[]>();
  for (const node of kikori.textNodes(root)) {
    const parent = kikori.textOwner(node);
    const text = collapse(node.data);
    if (!parent || !text || SKIP_TEXT.includes(parent.tagName) || !kikori.isVisible(parent)) continue;
    if (inLandmark(parent)) {
      charactersIn += text.length;
      continue;
    }
    charactersOut += text.length;
    // body (body のない文書では html) の直下の要素ごとにまとめる。領域の単位に近い。
    let top: Element = parent;
    for (let next = kikori.flatParent(top); next && next !== root; next = kikori.flatParent(top)) top = next;
    outside.set(top, [...(outside.get(top) ?? []), text]);
  }
  for (const el of candidates.keys()) {
    if (landmarkElements.has(el)) continue;
    if (kikori.isVisible(el) || kikori.flatQuery(el, "*").some((inner) => kikori.isVisible(inner))) landmarkElements.add(el);
  }

  // アイコン。小さな画像と、アイコン用のクラスが付いた要素。
  const ICON_PX = 48;
  const ICON_CLASS = /(^|[\s_-])(icon|icons|fa|fas|far|fab|glyphicon|material-icons|bi)([\s_-]|$)/i;
  // リガチャで描くアイコンの書体 (Material Icons、Material Symbols)。中の文字はアイコンの名前 (home など) で、2 文字より長い。
  // その文字は支援技術にも読まれるので、アイコンの名前の見積もりにする。
  const LIGATURE_CLASS = /(^|\s)(material-icons(-outlined|-round|-sharp|-two-tone)?|material-symbols(-outlined|-rounded|-sharp)?)(\s|$)/i;
  const ligature = (el: Element): boolean => (el.tagName === "I" || el.tagName === "SPAN") && LIGATURE_CLASS.test(el.getAttribute("class") ?? "") && /^[a-z0-9_]{1,40}$/.test(collapse(kikori.wordsOf(el)));
  /** 画像、支援技術から隠した部分、リガチャのアイコンを除いた文字 */
  const wordsBeside = (el: Element): string =>
    collapse(
      kikori
        .textNodes(el)
        .filter((node) => {
          for (let cur = kikori.textOwner(node); cur && cur !== el; cur = kikori.flatParent(cur)) if (cur.matches("svg, img, [role='img'], [aria-hidden='true'], script, style, noscript, template, select, textarea") || ligature(cur)) return false;
          return true;
        })
        .map((node) => node.data)
        .join(""),
    );
  const CONTROL = "a[href], button, [role='button'], [role='link'], [role='menuitem'], [role='tab'], summary";
  const iconElements = kikori.queryAll<HTMLElement>("svg, img, [role='img'], i[class], span[class]", root).filter((el) => {
    if (!kikori.isVisible(el) || inside(el, "svg, [role='img']")) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0 || rect.width > ICON_PX || rect.height > ICON_PX) return false;
    if (ligature(el)) return true;
    if (el.tagName === "I" || el.tagName === "SPAN") return ICON_CLASS.test(el.getAttribute("class") ?? "") && collapse(kikori.wordsOf(el)).length <= 2;
    return true;
  });
  const icons = iconElements.slice(0, 30).map((el) => {
    const role = el.getAttribute("role");
    const control = kikori.flatClosest(el, CONTROL);
    // アイコンのほかに、部品の中にある文字や名前。
    const controlText = control ? labelOf(control) || wordsBeside(control) || collapse(control.getAttribute("title")) : "";
    // 部品の外のアイコンでは、そばの文字を返す。文字のある祖先を、3 つ上まで探す。
    let nearbyText = "";
    let holder: Element | null = control ? null : kikori.flatParent(el);
    for (let depth = 0; holder && holder !== root && depth < 3 && !nearbyText; depth++, holder = kikori.flatParent(holder)) {
      if (collapse(kikori.wordsOf(holder)).length > 2000) break;
      nearbyText = wordsBeside(holder).slice(0, 80);
    }
    return {
      selector: kikori.selector(el),
      tag: el.tagName.toLowerCase(),
      name: labelOf(el) || (ligature(el) ? collapse(kikori.wordsOf(el)) : "") || kikori.imageName(el) || null,
      hiddenFromAssistiveTech: kikori.flatClosest(el, "[aria-hidden='true']") !== null || role === "presentation" || role === "none" || el.getAttribute("alt") === "",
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
      name: kikori.nameOf(el),
      autocomplete: el.getAttribute("autocomplete"),
    };
  });

  const controls = kikori.queryAll<HTMLElement>("a[href], button, [role='button'], [role='link'], input[type='button'], input[type='submit'], input[type='reset'], input[type='image']", root).filter((el) => kikori.isVisible(el));
  // 中の画像に名前があれば、それが部品の名前になる。
  const nameless = controls.filter((el) => !kikori.nameOf(el));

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
