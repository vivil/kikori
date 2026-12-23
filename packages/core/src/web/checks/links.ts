import { criterion } from "../../criteria.js";
import { tr } from "../../i18n.js";
import { failure } from "../../findings.js";
import { summarize, type CheckResult, type Finding } from "../../types.js";
import { rereadWithClosedRoots } from "../closedRoots.js";
import { withPage } from "../page.js";

export interface LinkPurposeOptions {
  url: string;
  width?: number;
  height?: number;
  waitForSelector?: string;
  waitMs?: number;
}

/**
 * 判断材料で使っている、行き先を伝えない決まった文言。
 * evidence.ts の GENERIC と同じもの。片方を変えたら、もう片方も変える。
 */
const GENERIC = /^(こちら|ここ|詳細|詳しく|もっと見る|続きを読む|続き|クリック|click here|here|more|read more|learn more|details?)$/i;

const MAX_LINKS = 500;
const MAX_REPORTED = 30;

interface LinkFact {
  selector: string;
  name: string;
  /** 同じ文、段落、リスト項目、表のセルか見出し、aria-describedby のどれかが、名前以外の文脈を足している */
  context: boolean;
  /** 名前の計算が、影の DOM や生成内容で変わりうる */
  uncertainName: boolean;
  /** 文脈があるかどうかを、決められなかった */
  uncertainContext: boolean;
  /** 文脈は無いが、直前の見出しがこのリンクだけの目的を補っているかもしれないときの、その見出しの文言 */
  heading?: string;
  uncertain: string[];
}

interface LinkReport {
  /** アクセシビリティツリーに入り、空でない名前を持つリンクが一つでもある */
  applicable: boolean;
  /** 調べたリンクの数。上限で打ち切ったときは、その件数 */
  examined: number;
  links: LinkFact[];
  truncated: boolean;
  /**
   * リンクの文言を行き先の分かる文言に変える仕組み (G189、SCR30) に見える部品の、名前と選択子。
   * 見つからないときは持たない。
   */
  mechanism?: { selector: string; name: string };
}

/**
 * リンクの文言を変える仕組みに見える部品の名前。2.4.9 は、リンクの文言だけで目的が分かる仕組みがあればよい。
 * F84 も、そうした仕組みがページに無いときだけを不適合とする。名前が、リンクの文言そのものを指す部品を探す。
 * 「すべてのリンクを表示」や「リンク集」のように、リンクの一覧を指すだけの名前は、仕組みとはみなさない。
 * 名前が別の言い回しの仕組みは見つけられない。
 */
const MECHANISM = [
  /\blinks?\b.{0,20}\b(texts?|labels?|wording|names?)\b/i,
  /\b(descriptive|verbose|expanded)\s+links?\b/i,
  /リンクの?(文言|文字|テキスト|名前)/,
  /(詳しい|詳細な)リンク/,
];

/**
 * リンクの名前が決まった文言だけで、文脈も無いものを不適合にする。
 * 2.4.4 は、プログラムで決まるリンクの文脈 (同じ文か段落、リストの項目、表のセルかその見出し、aria-describedby) が無いとき。
 * 2.4.9 は、リンクの文言だけで目的が分かることを求めるので、文脈があっても不適合にする (ACT の aizyf1)。
 * ただし、リンクの文言を行き先の分かる文言に変える仕組みがあれば満たす (2.4.9 の本文、F84 の手順 3)。
 * そうした仕組みに見える部品がページにあるときは、2.4.9 を不適合にせず要確認にする。
 * 文脈や名前を決めきれないときは、不適合にせず要確認にする。
 * 直前の見出しは、プログラムで決まるリンクの文脈には入らない。ただし、見出しとあわせて目的を示す達成方法 (H80) があるので、
 * その見出しの下に、文脈の無い決まった文言のリンクがほかに無いときは、2.4.4 を不適合にせず要確認にする。
 */
export async function checkLinkPurpose(options: LinkPurposeOptions): Promise<CheckResult> {
  const viewport = { width: options.width ?? 1280, height: options.height ?? 720 };
  return withPage({ ...options, check: "link_purpose", viewport, mustStay: true, holdMoves: "note" }, async (page) => {
    const collect = (): Promise<LinkReport> => page.evaluate(collectLinkFacts, {
      pattern: GENERIC.source,
      flags: GENERIC.flags,
      maxLinks: MAX_LINKS,
      mechanisms: MECHANISM.map((each) => ({ source: each.source, flags: each.flags })),
    });
    let report = await collect();
    // 2.4.4 の不適合になるリンクがあるときだけ、読めない文脈 (閉じた shadow root の中の文字) がないかを調べて、集め直す。
    if (report.links.some((link) => !link.context && !link.uncertainName && !link.uncertainContext)) report = await rereadWithClosedRoots(page, report, collect);
    const findings: Finding[] = [];
    const notes: string[] = [];
    // 不適合を含むリンクと、要確認だけのリンクは、別々に上限で切る。要確認のリンクが上限を埋めて、不適合が報告から落ちないようにする。
    const judged = report.links.map((link) => ({ link, findings: findingsFor(link, report.mechanism) }));
    const failing = judged.filter((each) => each.findings.some((finding) => finding.severity === "fail"));
    const reviewOnly = judged.filter((each) => !failing.includes(each));
    const reported = new Set([...failing.slice(0, MAX_REPORTED), ...reviewOnly.slice(0, MAX_REPORTED)]);
    for (const each of judged) if (reported.has(each)) findings.push(...each.findings);
    if (report.truncated) {
      notes.push(
        tr(
          `リンクが多いため、先頭の ${MAX_LINKS} 件だけを調べました。残りのリンクは見ていないので、2.4.4 と 2.4.9 は確かめたことにしていません。`,
          `Too many links; only the first ${MAX_LINKS} were looked at. The other links were not looked at, so 2.4.4 and 2.4.9 are not counted as checked.`,
        ),
      );
    }
    for (const [kind, count] of [
      [tr("不適合を含むもの", "include a failure"), failing.length],
      [tr("要確認だけのもの", "are review items only"), reviewOnly.length],
    ] as const) {
      if (count > MAX_REPORTED) {
        notes.push(
          tr(
            `決まった文言のリンクのうち、${kind}は ${count} 件あり、文書の順に最初の ${MAX_REPORTED} 件だけを報告しています。`,
            `Of the links that use a generic phrase, ${count} ${kind}; only the first ${MAX_REPORTED} in document order are reported.`,
          ),
        );
      }
    }
    return {
      check: "link_purpose",
      url: options.url,
      viewport,
      summary: summarize(findings),
      findings,
      // 決まった文言以外のリンクは、ここでは決めない。該当しないとはしない。
      // 上限で打ち切ったときは、見ていないリンクが残るので、確かめたことにしない。
      checked: report.truncated ? [] : ["2.4.4", "2.4.9"],
      data: { applicable: report.applicable, examined: report.examined, generic: report.links.length },
      ...(notes.length > 0 ? { notes } : {}),
    };
  });
}

function findingsFor(link: LinkFact, mechanism: LinkReport["mechanism"]): Finding[] {
  const findings: Finding[] = [];
  const name = link.name;
  if (link.uncertainName) {
    findings.push(review("2.4.4", link, tr(
      `リンクの名前「${name}」は、行き先が分からない決まった文言です。名前の計算か、同じ文、同じ段落、リストの項目、表のセルとその見出し、aria-describedby の文脈を、決めきれませんでした。確認してください。`,
      `The accessible name "${name}" is a generic phrase and does not give the purpose of the link. The accessible name, or the context from the same sentence or paragraph, a list item, the table cell or its header, or aria-describedby, could not be determined. Check it.`,
    )));
    findings.push(review("2.4.9", link, tr(
      `リンクの名前「${name}」は、行き先が分からない決まった文言に見えます。名前の計算を取り違えている可能性があるので、文言だけで目的が分かるかを確認してください。`,
      `The accessible name "${name}" looks like a generic phrase, but the accessible name may have been calculated incorrectly. Check whether the link text alone describes the purpose.`,
    )));
    return findings;
  }
  if (!link.context && !link.uncertainContext && link.heading) {
    findings.push(review("2.4.4", link, tr(
      `リンクの名前「${name}」は、行き先が分からない決まった文言です。同じ文、同じ段落、リストの項目、表のセルとその見出し、aria-describedby には、目的を補う文脈がありません。直前の見出し「${link.heading}」とあわせて目的が分かるかを確認してください。`,
      `The accessible name "${name}" is a generic phrase and does not give the purpose of the link. No context was found in the same sentence or paragraph, in a list item, in the table cell or its header, or in aria-describedby. Check whether the preceding heading "${link.heading}" makes the purpose clear.`,
    )));
  } else if (!link.context) {
    findings.push(link.uncertainContext
      ? review("2.4.4", link, tr(
          `リンクの名前「${name}」は、行き先が分からない決まった文言です。同じ文、同じ段落、リストの項目、表のセルとその見出し、aria-describedby に目的を補う文脈があるかは、決められませんでした。確認してください。`,
          `The accessible name "${name}" is a generic phrase and does not give the purpose of the link. Whether the same sentence or paragraph, a list item, the table cell or its header, or aria-describedby supplies context could not be determined. Check it.`,
        ))
      : fail("2.4.4", link, { noContext: !link.context && !link.heading, contextIsCertain: !link.uncertainContext }, tr(
          `リンクの名前「${name}」は、行き先が分からない決まった文言です。同じ文、同じ段落、リストの項目、表のセルとその見出し、aria-describedby のどれにも、目的を補う文脈がありません。`,
          `The accessible name "${name}" is a generic phrase and does not give the purpose of the link. No context was found in the same sentence or paragraph, in a list item, in the table cell or its header, or in aria-describedby.`,
        )));
  }
  // 2.4.9 は文言だけで目的が分かるかを問う。文脈があっても、決まった文言だけでは不適合。
  // ただし、リンクの文言を変える仕組みがあれば満たす。仕組みに見える部品があれば、それが働くかを確かめられないので要確認にする。
  if (mechanism) {
    findings.push({
      ...review("2.4.9", link, tr(
        `リンクの名前「${name}」は、行き先が分からない決まった文言です。ページには、リンクの文言を変える仕組みに見える部品「${mechanism.name}」があります。その部品で、このリンクの文言が行き先の分かる文言に変わるかを確認してください。変わらなければ、不適合です。`,
        `The accessible name "${name}" is a generic phrase and does not give the purpose of the link. The page has a control that looks like a way to change the link text, "${mechanism.name}". Check whether it changes the text of this link to one that describes its purpose. If it does not, this is a failure.`,
      )),
      details: { ...details(link), doubt: "link-text-mechanism", mechanism: mechanism.name, mechanismSelector: mechanism.selector },
    });
    return findings;
  }
  findings.push(fail("2.4.9", link, { noMechanism: !mechanism }, tr(
    `リンクの名前「${name}」は、行き先が分からない決まった文言です。この達成基準は、リンクの文言だけで目的が分かることを求めています。`,
    `The accessible name "${name}" is a generic phrase and does not give the purpose of the link. This criterion requires the link text alone to describe the purpose.`,
  )));
  return findings;
}

/** ruledOut は、不適合を妨げる事情のうち、その達成基準で、ないと確かめたもの。 */
function fail(id: "2.4.4" | "2.4.9", link: LinkFact, ruledOut: Record<string, boolean>, message: string): Finding {
  return failure({ basis: "read", confirmed: { genericPhrase: link.name, nameIsCertain: !link.uncertainName, ...ruledOut } }, { sc: criterion(id), selector: link.selector, message, details: details(link) });
}

function review(id: "2.4.4" | "2.4.9", link: LinkFact, message: string): Finding {
  return { sc: criterion(id), severity: "review", selector: link.selector, message, details: details(link) };
}

function details(link: LinkFact): Record<string, unknown> {
  return {
    name: link.name,
    context: link.context,
    ...(link.heading ? { heading: link.heading } : {}),
    ...(link.uncertain.length > 0 ? { uncertain: link.uncertain } : {}),
  };
}

/** ページ内のリンクを調べる。ブラウザ側で動かすので、外の変数を参照しない。 */
function collectLinkFacts({ pattern, flags, maxLinks, mechanisms }: { pattern: string; flags: string; maxLinks: number; mechanisms: { source: string; flags: string }[] }): LinkReport {
  const generic = new RegExp(pattern, flags);
  const mechanismNames = mechanisms.map((each) => new RegExp(each.source, each.flags));
  const clean = (value: string | null | undefined): string => (value ?? "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
  const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  /** 名前の繰り返し以外に、文字か数字が残っているか */
  const addsContext = (text: string, name: string): boolean => {
    const stripped = name ? text.replace(new RegExp(escapeRegExp(name), "gi"), " ") : text;
    return /[\p{L}\p{N}]/u.test(stripped);
  };
  const VALID_ROLES = new Set([
    "alert", "alertdialog", "application", "article", "banner", "blockquote", "button", "caption", "cell", "checkbox", "code", "columnheader", "combobox", "complementary", "contentinfo", "definition", "deletion", "dialog", "directory", "document", "emphasis", "feed", "figure", "form", "generic", "grid", "gridcell", "group", "heading", "img", "insertion", "link", "list", "listbox", "listitem", "log", "main", "marquee", "math", "menu", "menubar", "menuitem", "menuitemcheckbox", "menuitemradio", "meter", "navigation", "none", "note", "option", "paragraph", "presentation", "progressbar", "radio", "radiogroup", "region", "row", "rowgroup", "rowheader", "scrollbar", "search", "searchbox", "separator", "slider", "spinbutton", "status", "strong", "subscript", "superscript", "switch", "tab", "table", "tablist", "tabpanel", "term", "textbox", "time", "timer", "toolbar", "tooltip", "tree", "treegrid", "treeitem",
    "doc-biblioref", "doc-glossref", "doc-noteref",
  ]);
  const LINK_ROLES = new Set(["link", "doc-biblioref", "doc-glossref", "doc-noteref"]);

  const explicitRole = (el: Element): string | null => {
    const attr = el.getAttribute("role");
    if (!attr) return null;
    for (const token of attr.toLowerCase().trim().split(/\s+/)) if (VALID_ROLES.has(token)) return token;
    return null;
  };
  const isNativeLink = (el: Element): boolean => (el.localName === "a" || el.localName === "area") && (el.hasAttribute("href") || el.hasAttributeNS("http://www.w3.org/1999/xlink", "href"));
  const isSemanticLink = (el: Element): boolean => {
    const role = explicitRole(el);
    if (role && LINK_ROLES.has(role)) return true;
    // フォーカスできる要素では、presentation は無視され、本来の役割が残る。
    if (role === "none" || role === "presentation") return isNativeLink(el);
    if (role) return false;
    return isNativeLink(el);
  };
  // 開いた shadow root の文字は、描かれる木 (flat tree) のとおりに支援技術へ伝わるので、light DOM に書いた文字と同じように文脈に数える。
  const kikori = window.__kikori;
  const { flatParent: parentOf, flatClosest: closestAcross, flatContains: containsAcross, flatText } = kikori;
  const closedText = window.__kikoriClosedRoots?.text ?? new Set<Element>();
  const NOT_TEXT = "script, style, noscript, template";
  const LINKS = "a[href], area[href], [role='link']";
  const SECTIONED = "article, aside, main, nav, section, [role='article'], [role='complementary'], [role='main'], [role='navigation'], [role='region']";
  const exposed = (el: Element): boolean => {
    // area は箱を持たないことが多く、表示の有無ではツリーから外さない。
    const area = el.localName === "area";
    const modal = document.querySelector(":modal");
    if (modal && !containsAcross(modal, el)) return false;
    if (closestAcross(el, "[inert], [aria-hidden='true']")) return false;
    for (let node: Element | null = el; node && node !== document.documentElement; node = parentOf(node)) {
      const style = getComputedStyle(node);
      // area 自身は箱を持たず、ブラウザが display を none にすることがある。祖先が隠していれば外す。
      if (style.display === "none" && !(area && node === el)) return false;
      if (style.contentVisibility === "hidden") return false;
    }
    if (getComputedStyle(el).visibility !== "visible") return false;
    return true;
  };
  // 文の流れでは、inline-block、inline-flex、inline-grid の要素も、行の中に並ぶインラインの箱として扱う。
  // 外から見れば文の一部であり、区切りにはならない (CSS Display 3 の inline-level box)。
  const isBlock = (el: Element): boolean => {
    const display = getComputedStyle(el).display;
    return ["block", "flow-root", "flex", "grid", "table", "list-item", "table-cell", "table-caption"].includes(display);
  };
  /** フレックスやグリッドの入れ物。中の項目は、インラインの要素でもブロックの箱になり、文の流れが項目ごとに切れる。 */
  const isLayoutContainer = (el: Element): boolean => ["flex", "grid", "inline-flex", "inline-grid"].includes(getComputedStyle(el).display);
  /**
   * リンクを項目として並べるフレックスやグリッドの入れ物のうち、リンクにいちばん近いもの。
   * 同じ行に並ぶ別の項目の文字は、見た目では文の続きとして読めることがあるが、文の流れからは決められない。
   * リンクを包む最も近いブロックが、それ自体フレックスやグリッドの項目のこともある (項目はブロックの箱になる。CSS Flexbox 1 と CSS Grid 1 の blockification)。
   * そのときは、ブロックから上へ、次のブロックに当たるまでの間にある入れ物を探す。それより外へは探さない。
   */
  const layoutContainer = (link: Element): Element | null => {
    let node = parentOf(link);
    for (; node && node !== document.documentElement; node = parentOf(node)) {
      if (isLayoutContainer(node)) return node;
      if (isBlock(node)) break;
    }
    if (!node || node === document.documentElement) return null;
    for (let up = parentOf(node); up && up !== document.documentElement; up = parentOf(up)) {
      if (isLayoutContainer(up)) return up;
      if (isBlock(up)) break;
    }
    return null;
  };
  const nearestBlock = (el: Element): Element => {
    for (let node = parentOf(el); node && node !== document.documentElement; node = parentOf(node)) if (isBlock(node)) return node;
    // body のない文書 (body を消したページなど) では、文書の根を使う。
    return document.body ?? document.documentElement;
  };
  /**
   * 文字が描かれないか (display: none の中、visibility が visible でない)。描かれない文字は、名前にも文脈にもならない (accname 1.2 の手順 2A)。
   * display: contents の要素は箱を持たないが、中身は描かれる。箱を持つ祖先で決める。
   * https://www.w3.org/TR/accname-1.2/#comp_hidden_not_referenced
   */
  const renderedCache = new Map<Element, boolean>();
  const notRendered = (el: Element): boolean => {
    const known = renderedCache.get(el);
    if (known !== undefined) return known;
    let result: boolean;
    if (getComputedStyle(el).visibility !== "visible") result = true;
    else {
      let box: Element | null = el;
      while (box && getComputedStyle(box).display === "contents") box = parentOf(box);
      result = box !== null && !box.checkVisibility();
    }
    renderedCache.set(el, result);
    return result;
  };
  /**
   * root の中の、link の外の文字。otherLinks が false なら、ほかのリンクの中の文字も省く。描かれない文字は省く。
   * 読めない文字があれば、unread に印を付ける。
   */
  const textExcept = (root: Element, link: Element, unread: { found: boolean }, otherLinks = true): string => {
    const parts: string[] = [];
    const visit = (node: Node, owner: Element): void => {
      if (node === link) return;
      if (node instanceof Text) {
        if (!notRendered(owner)) parts.push(node.data);
        return;
      }
      if (!(node instanceof Element) || node.matches(NOT_TEXT) || node.getAttribute("aria-hidden") === "true") return;
      if (!otherLinks && node.matches(LINKS)) return;
      if (closedText.has(node) && !notRendered(node)) unread.found = true;
      for (const child of kikori.flatChildren(node)) visit(child, node);
    };
    if (otherLinks || !closestAcross(root, LINKS)) for (const child of kikori.flatChildren(root)) visit(child, root);
    return clean(parts.join(" "));
  };
  /** ブロック直下のインラインの並び。現在のリンクは印にし、ほかのリンクの文字は省く。読めない文字があれば、unread に印を付ける。 */
  const inlineFlow = (container: Element, link: Element, unread: { found: boolean }): string => {
    const parts: string[] = [];
    const inLink = closestAcross(container, LINKS) !== null;
    const visit = (node: Node, owner: Element): void => {
      if (node === link) {
        parts.push("\u0000");
        return;
      }
      if (node instanceof Text) {
        if (!inLink && !notRendered(owner)) parts.push(node.data);
        return;
      }
      if (!(node instanceof Element) || node.matches(NOT_TEXT) || node.getAttribute("aria-hidden") === "true") return;
      if (node.matches(LINKS) || isBlock(node)) return;
      if (closedText.has(node) && !notRendered(node)) unread.found = true;
      for (const child of kikori.flatChildren(node)) visit(child, node);
    };
    for (const child of kikori.flatChildren(container)) visit(child, container);
    return parts.join("");
  };
  /**
   * 同じ文に、名前以外の文脈があるか。文の区切りを決めきれず、隣の文まで含めれば文脈があるときは null を返す。
   * 「Inc.」「U.S.」「Dr.」のような略語の点は、文の終わりではない。区切りの点の直前が、大文字で始まる 4 文字以下の語か 1 文字の語のとき、
   * 小文字で書くよく使う略語 (etc.、vol.、vs. など) の点も、略語の点かもしれないとみなす。点の後が小文字で始まるときも同じ。
   */
  const LOWER_ABBREVIATION = /(?:^|[^\p{L}])(?:etc|vs|vol|vols|cf|approx|fig|figs|al|no|nos|pp|incl|dept|ch|sec)\.$/u;
  const sentenceContext = (link: Element, name: string, unread: { found: boolean }): boolean | null => {
    const flow = inlineFlow(nearestBlock(link), link, unread);
    if (!flow.includes("\u0000")) return false;
    const parts = flow.split(/(?<=[.!?。！？])/);
    const at = parts.findIndex((part) => part.includes("\u0000"));
    const sentence = parts[at] ?? "";
    if (addsContext(sentence.replaceAll("\u0000", " "), name)) return true;
    const abbreviation = (before: string, after: string): boolean =>
      /(?:^|[^\p{L}])(?:\p{Lu}[\p{L}]{0,3}|\p{L})\.$/u.test(before.trimEnd()) || LOWER_ABBREVIATION.test(before.trimEnd()) || /^\s*\p{Ll}/u.test(after);
    const before = at > 0 && abbreviation(parts[at - 1]!, sentence) ? parts[at - 1]! : "";
    const after = at < parts.length - 1 && abbreviation(sentence, parts[at + 1]!) ? parts[at + 1]! : "";
    if ((before || after) && addsContext(`${before}${sentence}${after}`.replaceAll("\u0000", " "), name)) return null;
    return false;
  };
  const paragraphOf = (link: Element): Element | null => {
    const paragraph = closestAcross(link, "p, [role='paragraph']");
    if (!paragraph) return null;
    const role = explicitRole(paragraph);
    if (role === "paragraph") return paragraph;
    if (role) return null;
    return paragraph.localName === "p" ? paragraph : null;
  };
  const listContext = (link: Element, name: string, unread: { found: boolean }): boolean => {
    for (let node = parentOf(link); node && node !== document.documentElement; node = parentOf(node)) {
      const role = explicitRole(node);
      const item = role === "listitem" || (!role && node.localName === "li");
      if (item && addsContext(textExcept(node, link, unread), name)) return true;
    }
    return false;
  };
  /** リストごとの、リンクの外の文字。どのリンクから見ても同じなので、リストごとに 1 回だけ集める。 */
  const listTexts = new Map<Element, { text: string; unread: boolean }>();
  /** リンクを含む説明リスト (dl) か、リスト (ul、ol、role="list") の全体に、名前以外の文字があるか */
  const wholeListContext = (link: Element, name: string): boolean => {
    const list = closestAcross(link, "dl, ul, ol, [role='list']");
    if (!list) return false;
    const collect = (): { text: string; unread: boolean } => {
      const unread = { found: false };
      const text = textExcept(list, link, unread, false);
      return { text, unread: unread.found };
    };
    // textExcept は、ほかのリンクの文字を LINKS で見分ける。リンク自身がそれに当たらないときは、そのたびに集める。
    let known = link.matches(LINKS) ? listTexts.get(list) : undefined;
    if (!known) {
      known = collect();
      if (link.matches(LINKS)) listTexts.set(list, known);
    }
    return known.unread || addsContext(known.text, name);
  };
  /**
   * リンクを slot で受け取る、閉じた shadow root に文字があるか。リンクを囲む段落や項目が、その中にあるかもしれない。
   * リンクを囲む段落、項目、セル、区分がホストの手前にあれば、そこまでの文脈で決める。ページ全体を包むホストで、どのリンクも要確認にしないため。
   */
  const inClosedText = (link: Element): boolean => {
    for (let node = parentOf(link); node; node = parentOf(node)) {
      if (closedText.has(node)) return true;
      if (node.matches(`p, li, dt, dd, td, th, ${SECTIONED}, [role='paragraph'], [role='listitem'], [role='cell'], [role='gridcell']`)) return false;
    }
    return false;
  };
  const cellOf = (link: Element): Element | null => {
    const cell = closestAcross(link, "td, th, [role='cell'], [role='gridcell']");
    if (!cell) return null;
    const role = explicitRole(cell);
    if (role === "cell" || role === "gridcell") return cell;
    if (role) return null;
    return cell.localName === "td" || cell.localName === "th" ? cell : null;
  };
  const htmlHeaders = (cell: HTMLTableCellElement, unread: { found: boolean }): { texts: string[]; unresolved: boolean } => {
    const found = new Set<string>();
    const read = (header: Element): void => {
      const { text, unread: closed } = flatText(header);
      if (text) found.add(text);
      if (closed) unread.found = true;
    };
    let unresolved = false;
    const headerIds = (cell.getAttribute("headers") ?? "").split(/\s+/).filter((id) => id);
    for (const id of headerIds) {
      const target = window.__kikori.byId(cell, id);
      if (!target) {
        unresolved = true;
        continue;
      }
      read(target);
    }
    if (headerIds.length > 0) return { texts: [...found], unresolved };
    const table = cell.closest("table");
    if (!table) return { texts: [], unresolved: false };
    const rows = [...table.rows];
    const grid: HTMLTableCellElement[][] = rows.map(() => []);
    const place = new Map<HTMLTableCellElement, { top: number; bottom: number; left: number; right: number }>();
    rows.forEach((each, r) => {
      let c = 0;
      for (const item of each.cells) {
        const row = grid[r];
        if (!row) continue;
        while (row[c]) c++;
        const height = item.rowSpan === 0 ? rows.length - r : Math.max(1, item.rowSpan);
        const width = Math.max(1, item.colSpan);
        for (let dr = 0; dr < height && r + dr < rows.length; dr++) {
          for (let dc = 0; dc < width; dc++) {
            const line = grid[r + dr];
            if (line) line[c + dc] = item;
          }
        }
        place.set(item, { top: r, bottom: r + height, left: c, right: c + width });
        c += width;
      }
    });
    const here = place.get(cell);
    if (here) {
      for (const [item, at] of place) {
        if (item === cell || (item.tagName !== "TH" && explicitRole(item) !== "columnheader" && explicitRole(item) !== "rowheader")) continue;
        const sameRow = at.top < here.bottom && here.top < at.bottom;
        const sameColumn = at.left < here.right && here.left < at.right;
        if (sameRow || sameColumn) read(item);
      }
    }
    return { texts: [...found], unresolved: false };
  };
  const describedBy = (link: Element, unread: { found: boolean }): { text: string; unresolved: boolean } => {
    const ids = (link.getAttribute("aria-describedby") ?? "").split(/\s+/).filter((id) => id);
    if (ids.length === 0) return { text: "", unresolved: false };
    let unresolved = false;
    const parts: string[] = [];
    for (const id of ids) {
      const target = window.__kikori.byId(link, id);
      if (!target) {
        unresolved = true;
        continue;
      }
      const { text, unread: closed } = flatText(target);
      parts.push(text);
      if (closed) unread.found = true;
    }
    return { text: clean(parts.join(" ")), unresolved };
  };
  const generated = (el: Element, pseudo: "::before" | "::after"): boolean => {
    const value = getComputedStyle(el, pseudo).content;
    if (!value || value === "none" || value === "normal") return false;
    if (/url\(/i.test(value)) return true;
    const text = value.replace(/["']/g, "").trim();
    return /[\p{L}\p{N}]/u.test(text) || /\\/.test(value);
  };
  const hasGenerated = (root: Element): boolean | "too-many" => {
    const nodes = [root, ...root.querySelectorAll("*")];
    if (nodes.length > 400) return "too-many";
    return nodes.some((el) => generated(el, "::before") || generated(el, "::after"));
  };
  /** hasGenerated と同じことを、描かれる木で調べる。リンクのまわりの部品が、shadow root の中で足した文字も数える。 */
  const hasGeneratedAround = (root: Element): boolean => {
    const rest: Element[] = [root];
    let count = 0;
    for (let el = rest.pop(); el; el = rest.pop()) {
      if (++count > 400 || generated(el, "::before") || generated(el, "::after")) return true;
      for (const child of kikori.flatChildren(el)) if (child instanceof Element) rest.push(child);
    }
    return false;
  };
  /** shadow root の中の要素に、CSS で足した文字があるか。要素が多すぎて調べきれないときも、あるものとする。 */
  const hasGeneratedIn = (root: ShadowRoot): boolean => {
    const nodes = [...root.querySelectorAll("*")];
    return nodes.length > 400 || nodes.some((el) => generated(el, "::before") || generated(el, "::after"));
  };
  /** 参照先の中にあると、aria-label ではなく値や選んだ項目が名前に入る部品。kikori は値を正しく計算できないので、名前を決めきれないものにする。 */
  const EMBEDDED = "input:not([type='hidden']), select, textarea, [role='textbox'], [role='searchbox'], [role='combobox'], [role='listbox'], [role='spinbutton'], [role='slider'], [role='scrollbar'], [role='progressbar'], [role='meter']";
  /**
   * 子孫から名前の文字を集める。referenced は、aria-labelledby の参照先から集めるとき。
   * そのときは、名前の計算 (accname 1.2) の手順 2B のとおり、参照先の中の aria-labelledby はたどらない。
   * 隠れた子孫は除く (手順 2A)。参照先そのものが隠れているときだけ、参照先の中の隠れた子孫も名前に入る。
   */
  const contentsOf = (el: Element, referenced: { skipHidden: boolean } | null = null, found: { shadow: boolean; title?: boolean } | null = null): string => {
    const parts: string[] = [];
    const skipHidden = referenced ? referenced.skipHidden : true;
    const visit = (node: Node): void => {
      for (const child of node.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) {
          if (skipHidden && child.parentElement && getComputedStyle(child.parentElement).visibility !== "visible") continue;
          parts.push(child.textContent ?? "");
          continue;
        }
        if (child.nodeType !== Node.ELEMENT_NODE) continue;
        const childEl = child as Element;
        if (childEl.getAttribute("aria-hidden") === "true" || ["script", "style", "noscript", "template"].includes(childEl.localName)) continue;
        if (skipHidden && (getComputedStyle(childEl).display === "none" || (childEl instanceof HTMLElement && childEl.hidden))) continue;
        // 参照先の中の部品は、aria-label ではなく値が名前に入る (手順 2C、2E)。値のない部品は何も足さない。
        if (referenced && childEl.matches(EMBEDDED)) {
          if (childEl instanceof HTMLInputElement || childEl instanceof HTMLTextAreaElement) parts.push(childEl.value);
          continue;
        }
        if (childEl.localName === "img" || childEl.localName === "area") {
          const alt = childEl.getAttribute("alt");
          parts.push(alt !== null ? alt : (childEl.getAttribute("title") ?? ""));
          continue;
        }
        if (!referenced && childEl.hasAttribute("aria-labelledby")) {
          parts.push(clean(childEl.getAttribute("aria-labelledby")!.split(/\s+/).map((id) => window.__kikori.byId(childEl, id)?.textContent ?? "").join(" ")));
          continue;
        }
        // 空や空白だけの aria-label は、名前にならない (accname 1.2)。そのときは中身をたどる。
        if (clean(childEl.getAttribute("aria-label"))) {
          parts.push(childEl.getAttribute("aria-label")!);
          continue;
        }
        if (childEl.localName === "slot" && "assignedNodes" in childEl) {
          const assigned = (childEl as HTMLSlotElement).assignedNodes({ flatten: true });
          if (assigned.length > 0) {
            for (const item of assigned) visit(item);
            continue;
          }
        }
        const start = parts.length;
        // 開いた shadow root を持つ子は、描かれる木 (平らな木) のとおり、shadow root の中をたどる。light DOM の子は、slot に割り当てられたものだけが入る。
        // shadow root の中の文字は、CSS で隠したものや生成内容を確かめきれないので、文字を足したときは found に印を付ける。
        if (childEl.shadowRoot) {
          visit(childEl.shadowRoot);
          if (found && (clean(parts.slice(start).join(" ")) || hasGeneratedIn(childEl.shadowRoot))) found.shadow = true;
        } else {
          visit(childEl);
        }
        // 中から文字が得られなかった子は、title を使う (accname 1.2 の手順 2I)。Chromium は、画像の役割を持つ子の title だけを名前に入れ、
        // 空の span などの title は入れない。そうした子の title は名前に足さず、名前を決めきれないものとして found に印を付ける。
        const title = clean(parts.slice(start).join(" ")) ? "" : clean(childEl.getAttribute("title"));
        if (title && explicitRole(childEl) === "img") parts.push(title);
        else if (title && found) found.title = true;
      }
    };
    visit(el);
    return clean(parts.join(" "));
  };
  /**
   * aria-labelledby の参照先から、名前の計算 (accname 1.2 の手順 2B) のとおりに文字を集める。
   * 参照先の aria-label を先に使い (手順 2C)、なければ中身から、画像の代替テキストを含め、隠れた子孫を除いて集める。
   * 参照先の中の部品や、CSS で足した文字、隠れた参照先のように、計算を決めきれないものがあれば uncertain を立てる。
   */
  const referencedName = (target: Element): { text: string; uncertain: boolean } => {
    const label = clean(target.getAttribute("aria-label"));
    if (label) return { text: label, uncertain: false };
    if (target.localName === "img" || target.localName === "area") return { text: clean(target.getAttribute("alt") ?? target.getAttribute("title")), uncertain: false };
    if (target.matches(EMBEDDED)) return { text: "", uncertain: true };
    const hidden = !target.checkVisibility({ visibilityProperty: true });
    const found: { shadow: boolean; title?: boolean } = { shadow: false };
    const text = contentsOf(target, { skipHidden: !hidden }, found);
    const uncertain = hidden || found.shadow || found.title === true || target.querySelector(EMBEDDED) !== null || hasGenerated(target) !== false;
    return { text, uncertain };
  };
  const accessibleName = (el: Element): { name: string; source: "aria" | "contents" | "title" | "empty"; uncertain?: boolean; shadow?: boolean; childTitle?: boolean } => {
    if ((el.getAttribute("aria-labelledby") ?? "").trim()) {
      const parts = (el.getAttribute("aria-labelledby") ?? "")
        .split(/\s+/)
        .map((id) => (id ? window.__kikori.byId(el, id) : null))
        .filter((target): target is HTMLElement => target !== null)
        .map(referencedName);
      const text = clean(parts.map((part) => part.text).join(" "));
      // 参照先がどれも見つからなければ、aria-labelledby は使われず、次の手順へ進む。
      if (parts.length > 0) return { name: text, source: "aria", uncertain: parts.some((part) => part.uncertain) };
    }
    // 空や空白だけの aria-label は、名前にならない (accname 1.2)。次の手順へ進む。
    const label = clean(el.getAttribute("aria-label"));
    if (label) return { name: label, source: "aria" };
    // area の名前は、子孫ではなく要素自身の alt から採る。
    if (el.localName === "area" && el.hasAttribute("alt")) {
      const alt = clean(el.getAttribute("alt"));
      if (alt) return { name: alt, source: "contents" };
    }
    const found: { shadow: boolean; title?: boolean } = { shadow: false };
    const contents = contentsOf(el, null, found);
    if (contents) return { name: contents, source: "contents", ...(found.shadow ? { shadow: true } : {}), ...(found.title ? { childTitle: true } : {}) };
    const title = clean(el.getAttribute("title"));
    if (title) return { name: title, source: "title" };
    return { name: "", source: "empty" };
  };
  const selectorOf = (el: Element): string => {
    try {
      // selector() は shadow root のホストから順に " >> " でつないだセレクタを返す。
      return window.__kikori.selector(el);
    } catch {
      return el.id ? `#${CSS.escape(el.id)}` : el.localName;
    }
  };
  const elements: Element[] = [];
  const walk = (node: ParentNode): void => {
    for (const el of node.querySelectorAll("*")) {
      elements.push(el);
      if (el.shadowRoot) walk(el.shadowRoot);
    }
  };
  // body のない文書 (SVG など) では、文書の根から探す。リンクを見ないまま 2.4.4 と 2.4.9 を確かめたことにしない。
  walk(document.body ?? document.documentElement);
  const candidates = elements.filter((el) => isSemanticLink(el) && exposed(el));
  const isHeading = (el: Element): boolean => {
    const role = explicitRole(el);
    return role === "heading" || (!role && /^h[1-6]$/.test(el.localName));
  };
  const headings = elements.filter((el) => isHeading(el) && exposed(el));
  /**
   * 見出しやリンクがある、ページのランドマークの領域。header と footer は、区分 (article、aside、main、nav、section) の中に無いときだけ、
   * バナーとコンテンツ情報になる (HTML-AAM)。article の中の header や footer は、領域にしない。
   */
  const regionOf = (el: Element): Element | null => {
    for (let node: Element | null = el; node; node = parentOf(node)) {
      if (node.matches("nav, aside, [role='banner'], [role='contentinfo'], [role='navigation'], [role='complementary']")) return node;
      if (!node.matches("header, footer") || node.hasAttribute("role")) continue;
      const parent = parentOf(node);
      if (!parent || !closestAcross(parent, SECTIONED)) return node;
    }
    return null;
  };
  /** 見出しが話題を受け持つ範囲。見出しにいちばん近い区分か body とする。どちらも無ければ (body のない文書など)、文書の根とする。 */
  const SCOPES = `${SECTIONED}, body`;
  const scopeOf = (heading: Element): Element => closestAcross(heading, SCOPES) ?? document.documentElement;
  /** 描かれる木での並び順。木の違う要素の前後は compareDocumentPosition では決まらないので、並び順で比べる。描かれない要素 (slot に入らない子) は持たない。 */
  let order: Map<Element, number> | undefined;
  const orderOf = (el: Element): number => {
    if (!order) {
      order = new Map();
      const rest: Element[] = [document.documentElement];
      for (let node = rest.pop(); node; node = rest.pop()) {
        order.set(node, order.size);
        const children = kikori.flatChildren(node);
        for (let i = children.length - 1; i >= 0; i--) {
          const child = children[i];
          if (child instanceof Element) rest.push(child);
        }
      }
    }
    return order.get(el) ?? Infinity;
  };
  /**
   * リンクより前にある見出しのうち、リンクを範囲に含む、いちばん近いもの。
   * 区分の外の見出しや、ナビゲーションやページのフッターなどの別の領域にある見出しは、数えない。
   */
  let sorted: Element[] | undefined;
  const headingBefore = (link: Element): Element | null => {
    // 見出しの中にあるリンクは、その見出し自身の文言なので、前の見出しを文脈にしない。
    for (let node: Element | null = link; node; node = parentOf(node)) if (isHeading(node)) return null;
    sorted ??= headings.filter((heading) => orderOf(heading) !== Infinity).sort((a, b) => orderOf(b) - orderOf(a));
    const region = regionOf(link);
    for (const heading of sorted) {
      if (orderOf(heading) > orderOf(link)) continue;
      if (!containsAcross(scopeOf(heading), link)) continue;
      if (regionOf(heading) !== region) continue;
      return heading;
    }
    return null;
  };
  /** 見出しごとの、文脈の無い決まった文言のリンク */
  const underHeading = new Map<Element, { text: string; unread: boolean; facts: LinkFact[] }>();
  /** 見出しの下のリンクの行き先。href のないリンク (role="link" など) は、要素ごとに別の行き先とみなす */
  const destinationOf = new Map<LinkFact, string>();
  /** リンクの行き先の URL。SVG の a の href は SVGAnimatedString なので、baseVal を文書の基準 URL で解決する。解決できなければ空にする。 */
  const hrefOf = (link: Element): string => {
    if (link instanceof HTMLAnchorElement || link instanceof HTMLAreaElement) return link.href;
    if (link instanceof SVGAElement) {
      try {
        return new URL(link.href.baseVal, document.baseURI).href;
      } catch {
        return "";
      }
    }
    return "";
  };
  const withoutHash = (href: string): string => {
    try {
      const url = new URL(href);
      url.hash = "";
      return url.href;
    } catch {
      return href;
    }
  };
  /**
   * 行き先を比べる形。同じ文書の中のリンクは、フラグメントが指す場所が行き先なので、フラグメントを残す。
   * 別の文書へのリンクは、フラグメントを落とす。/report と /report#summary は、同じ文書を指す。
   */
  const thisDocument = withoutHash(document.URL);
  const destination = (href: string): string => (withoutHash(href) === thisDocument ? href : withoutHash(href));
  const truncated = candidates.length > maxLinks;
  const links: LinkFact[] = [];
  let applicable = truncated;
  for (const link of candidates.slice(0, maxLinks)) {
    const named = accessibleName(link);
    if (!named.name) continue;
    applicable = true;
    if (!generic.test(named.name)) continue;
    const uncertain: string[] = [];
    // 子孫の部品の shadow root から名前に文字が入ったときも、名前の計算を決めきれないものにする。
    const inShadow = link.getRootNode() instanceof ShadowRoot || link.shadowRoot !== null || named.shadow === true;
    const slotted = link.assignedSlot !== null;
    if (inShadow) uncertain.push("shadow");
    if (slotted) uncertain.push("slot");
    const generatedOnLink = hasGenerated(link);
    if (generatedOnLink && named.source !== "aria") uncertain.push("generated-name");
    if (named.uncertain) uncertain.push("labelledby");
    if (named.childTitle) uncertain.push("title");
    let context = false;
    const unread = { found: false };
    const paragraph = paragraphOf(link);
    if (paragraph && addsContext(textExcept(paragraph, link, unread), named.name)) context = true;
    const inSentence = context ? true : sentenceContext(link, named.name, unread);
    if (inSentence === true) context = true;
    // 略語の点で文を切ったかもしれず、隣の文まで含めれば文脈がある。不適合にせず要確認にする。
    if (inSentence === null) uncertain.push("sentence");
    if (!context && listContext(link, named.name, unread)) context = true;
    // 説明リスト (dl) の dt と dd、同じリストのほかの項目の文字は、リンクの文脈になるかを決めきれない。不適合にせず要確認にする。
    if (!context && wholeListContext(link, named.name)) uncertain.push("list");
    const cell = cellOf(link);
    if (!context && cell && addsContext(textExcept(cell, link, unread), named.name)) context = true;
    let unresolved = false;
    if (cell instanceof HTMLTableCellElement) {
      const headers = htmlHeaders(cell, unread);
      if (!context && headers.texts.some((text) => addsContext(text, named.name))) context = true;
      if (headers.unresolved) unresolved = true;
      const table = cell.closest("table");
      if (!context && !headers.unresolved && table?.querySelector("th, [role='columnheader'], [role='rowheader']") && headers.texts.length === 0) uncertain.push("table");
    } else if (cell && !context) {
      const table = cell.closest("[role='table'], [role='grid'], [role='treegrid'], table");
      if (table?.querySelector("th, [role='columnheader'], [role='rowheader']")) uncertain.push("table");
    }
    const described = describedBy(link, unread);
    if (!context && addsContext(described.text, named.name)) context = true;
    if (described.unresolved) unresolved = true;
    if (!context && unresolved) uncertain.push("reference");
    const blockGenerated = !context ? hasGeneratedAround(nearestBlock(link)) : false;
    if (!context && blockGenerated) uncertain.push("generated-context");
    // フレックスやグリッドの行で、ほかの項目に文字があれば、それが文脈になるかは決められない。不適合にせず要確認にする。
    // ほかのリンクの文字は、そのリンク自身の名前であり、このリンクの文脈にはならない (文の流れの inlineFlow と同じ扱い)。
    const container = !context ? layoutContainer(link) : null;
    if (container && addsContext(textExcept(container, link, unread, false), named.name)) uncertain.push("layout");
    // 文脈になりうる場所に、読めない文字 (閉じた shadow root の中の文字) がある。不適合にせず要確認にする。
    if (!context && (unread.found || inClosedText(link))) uncertain.push("closed-shadow");
    const uncertainName = uncertain.includes("shadow") || uncertain.includes("slot") || uncertain.includes("generated-name") || uncertain.includes("labelledby") || uncertain.includes("title");
    const uncertainContext = !context && uncertain.length > 0;
    const fact: LinkFact = { selector: selectorOf(link), name: named.name, context, uncertainName, uncertainContext, uncertain: [...new Set(uncertain)] };
    links.push(fact);
    if (!context) {
      const heading = headingBefore(link);
      const text = heading ? flatText(heading) : null;
      if (heading && text && (text.unread || addsContext(text.text, named.name))) {
        const under = underHeading.get(heading);
        if (under) under.facts.push(fact);
        else underHeading.set(heading, { text: text.text, unread: !addsContext(text.text, named.name), facts: [fact] });
        const href = hrefOf(link);
        destinationOf.set(fact, href ? destination(href) : `element:${fact.selector}`);
      }
    }
  }
  // リンクの文言を変える仕組みに見える部品を探す。決まった文言のリンクが無ければ、探さない。
  // 部品は、隠れたメニューの中にあることもあるので、表示の有無は問わない。名前は、名前の計算 (accname 1.2) の主な手順だけで、おおよそ求める。
  let mechanism: LinkReport["mechanism"];
  if (links.length > 0) {
    const CONTROLS = "button, input[type='button'], input[type='submit'], input[type='checkbox'], input[type='radio'], select, summary, a[href], [role='button'], [role='switch'], [role='checkbox'], [role='radio'], [role='menuitemcheckbox'], [role='menuitemradio'], [role='link'], [role='tab']";
    const controlName = (el: Element): string => {
      const labelledby = (el.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean).map((id) => {
        const target = kikori.byId(el, id);
        return target ? flatText(target).text : "";
      }).join(" ");
      if (clean(labelledby)) return clean(labelledby);
      const label = clean(el.getAttribute("aria-label"));
      if (label) return label;
      const labels = "labels" in el ? [...((el as HTMLInputElement).labels ?? [])].map((each) => flatText(each).text).join(" ") : "";
      if (clean(labels)) return clean(labels);
      const value = el instanceof HTMLInputElement && (el.type === "button" || el.type === "submit") ? clean(el.value) : "";
      return value || flatText(el).text || clean(el.getAttribute("title"));
    };
    for (const control of kikori.queryAll(CONTROLS)) {
      const name = controlName(control);
      if (!name || generic.test(name) || !mechanismNames.some((each) => each.test(name))) continue;
      mechanism = { selector: selectorOf(control), name: name.slice(0, 80) };
      break;
    }
  }
  // 同じ見出しの下に、文脈の無い決まった文言のリンクがいくつもあるときは、見出しではそれぞれの行き先を区別できない。
  // ただし、どれも行き先が同じなら、見出しで目的が分かるかもしれないので、それぞれ要確認にする。
  // 同じ文書の中でフラグメントだけが違うリンクは、行き先の場所が違うので、同じ行き先には数えない。
  // 別の文書へのリンクは、フラグメントを除いて比べる (destination)。
  for (const { text, unread, facts } of underHeading.values()) {
    const destinations = new Set(facts.map((fact) => destinationOf.get(fact)));
    if (destinations.size !== 1) continue;
    for (const fact of facts) {
      if (!unread) {
        fact.heading = text.slice(0, 80);
        continue;
      }
      // 見出しの文字が閉じた shadow root の中にあって読めない。目的を補うかを決められない。
      fact.uncertainContext = true;
      fact.uncertain.push("closed-shadow-heading");
    }
  }
  return { applicable, examined: Math.min(candidates.length, maxLinks), links, truncated, ...(mechanism ? { mechanism } : {}) };
}
