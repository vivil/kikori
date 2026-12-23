/**
 * 3.2.2 で、値を変えると何が起きるかを事前に知らせる文章 (達成方法 G13) になりうるものを、欄ごとに集める。
 *
 * 知らせかどうかは、文章の意味を読まないと決められない。集めた文章は、人やモデルが確かめるための材料として、要確認の指摘に添える。
 * 1 つも見つからなくても、不適合にはしない。知らせの置き方は決まっておらず、ここで集め漏らすことがある。
 * 候補から外すのは、欄やリンクの短い名前のように、知らせではないと言い切れるものに限る。
 */
export interface FieldNotice {
  mark: string;
  /** aria-describedby と aria-description で、欄か、欄を囲む要素に結び付いた説明 */
  described: string;
  /** 知らせになりうる文章。1 つもなければ空文字列、欄が見えず位置を確かめられなければ null */
  nearby: string | null;
  /** 欄の近くか、ページのどこかに、文章があっても読めない部分 (画像、読み取り専用の欄、見えている iframe、閉じた shadow root) があるか */
  unread: boolean;
}

/** ブラウザ側で実行する。外側の変数は参照できない。marks は、欄に付けた印 (data-kikori-probe) の値。 */
export function collectNotices({ marks, closedShadow }: { marks: string[]; closedShadow: boolean }): FieldNotice[] {
  const kikori = window.__kikori;
  const clean = (text: string | null | undefined): string => (text ?? "").replace(/\s+/g, " ").trim();
  const count = (text: string, pattern: RegExp): number => (text.match(pattern) ?? []).length;
  const hasWord = (text: string): boolean => /[\p{L}\p{N}]/u.test(text);

  // ---- 文章の見分け ----
  /** 移動、読み込み直し、送信などに触れているか。触れていれば、短くても、離れた場所にあっても、候補に残す。外すためには使わない。 */
  const MOVE =
    /reload|refresh|redirect|submit|navigat|automatic|\bjumps?\b|\bopens?\b|\b(?:takes?|brings?|sends?) you\b|\bgo(?:es)? to\b|\bnew (?:page|window|tab)\b|immediately|at once|straight away|読み込み|移動|移り|移る|遷移|切り替|自動|すぐに|送信|更新|開き|開く|ジャンプ|跳转|跳轉|刷新|自动|自動|이동|새로\s?고침|자동/i;
  const words = (text: string): number => count(text, /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu);
  /** 語の間を空けない文字 (漢字、かな、ハングル、タイ文字など) の数。ハングルは語を空けるが、1 語が長いので合わせて数える。 */
  const dense = (text: string): number => count(text, /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Tibetan}ー々]/gu);
  /** 欄の短い名前 (「言語」「都道府県」「Display language」) ではなく、知らせになりうる文字か */
  const tells = (text: string): boolean => /[。、．，.,;；:：!?！？()（）[\]［］【】「」『』–—→…]/.test(text) || dense(text) >= 5 || words(text) >= 3 || MOVE.test(text);
  /** リンクやボタンの名前は、欄の名前より長い (「Add to basket」「お気に入りに追加」)。それよりも長い、文の形のものか */
  const tellsInControl = (text: string): boolean => dense(text) >= 8 || words(text) >= 4 || MOVE.test(text);

  // ---- 木のたどり方 ----
  const SKIP = "script, style, template, noscript, select, textarea, option, optgroup, datalist";
  const CONTROL = "a[href], button, summary, [role='link'], [role='button'], [role='menuitem'], [role='menuitemcheckbox'], [role='menuitemradio'], [role='tab'], [role='option']";
  const HEADING = "h1, h2, h3, h4, h5, h6, [role='heading']";
  const IMAGE = "img, area, svg, [role='img']";
  const LANDMARK = "main, header, footer, nav, aside, article, section, form, [role='main' i], [role='banner' i], [role='contentinfo' i], [role='navigation' i], [role='complementary' i], [role='region' i], [role='search' i]";
  /** 画面の並びでの親。slot に入った要素は slot、shadow root の直下の要素はホスト。 */
  const parentOf = (el: Element): Element | null => el.assignedSlot ?? kikori.textOwner(el);
  const chains = new Map<Element, Set<Element>>();
  /** 要素自身から外側へ順に並べた、先祖の集まり */
  const chain = (el: Element): Set<Element> => {
    let found = chains.get(el);
    if (!found) {
      found = new Set();
      for (let cur: Element | null = el; cur; cur = parentOf(cur)) found.add(cur);
      chains.set(el, found);
    }
    return found;
  };
  const languageOf = (el: Element): string => [...chain(el)].find((each) => each.hasAttribute("lang"))?.getAttribute("lang") ?? "";
  const shown = new Map<Element, boolean>();
  const seen = (el: Element): boolean => {
    let visible = shown.get(el);
    if (visible === undefined) shown.set(el, (visible = kikori.isVisible(el)));
    return visible;
  };
  /** ::before、::after、リストの印に、スタイルシートで書いた文字 */
  const generated = (el: Element, which: "::before" | "::after" | "marker"): string => {
    const style = getComputedStyle(el, which === "marker" ? null : which);
    const source = which === "marker" ? (style.display === "list-item" ? style.listStyleType : "") : style.content;
    const strings = source.replace(/url\("(?:[^"\\]|\\.)*"\)/g, "").matchAll(/"((?:[^"\\]|\\.)*)"/g);
    const text = clean(Array.from(strings, (each) => each[1]!.replace(/\\(.)/g, "$1")).join(""));
    // アイコンフォントの合字 (menu、refresh など) を除くため、ラテン文字だけの 1 語は数えない。
    return /^\p{Script=Latin}+$/u.test(text) ? "" : text;
  };
  const referenced = (el: Element, attribute: string): Element[] =>
    (el.getAttribute(attribute) ?? "")
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => kikori.byId(el, id))
      .filter((each): each is Element => each !== null);
  /**
   * 要素の中の文字。隠れている文字、画像の代替テキスト、スタイルシートの文字、開いた shadow root の中も含める。except の中と、選択肢は含めない。
   * 画像の aria-labelledby は、follow のときだけたどる。参照先の中でもたどると、互いを指す画像で終わらなくなる (accname 1.2 も、1 段だけたどる)。
   */
  const textIn = (root: Element, except: Element | null = null, follow = true): string => {
    const parts: string[] = [];
    const visit = (node: Node): void => {
      if (node === except) return;
      if (node instanceof Text) parts.push(node.data);
      if (!(node instanceof Element) || node.matches(SKIP)) return;
      if (node.matches(IMAGE)) parts.push(...namesOf(node, follow));
      parts.push(generated(node, "::before"));
      if (!node.matches("svg")) for (const child of kikori.flatChildren(node)) visit(child);
      parts.push(generated(node, "::after"));
    };
    visit(root);
    return clean(parts.filter(Boolean).join(" "));
  };
  /** 画像に付いた文字 */
  const namesOf = (image: Element, follow = true): string[] => {
    const inside = image.matches("svg") ? Array.from(image.querySelectorAll("title, desc, text"), (each) => clean(kikori.wordsOf(each))) : [];
    const refs = !follow ? [] : referenced(image, "aria-labelledby").filter((each) => !chain(each).has(image) && !chain(image).has(each));
    return [clean(image.getAttribute("alt")), clean(image.getAttribute("aria-label")), clean(refs.map((each) => textIn(each, null, false)).join(" ")), ...inside].filter(Boolean);
  };

  // ---- 文書を 1 回だけたどって、文字を並べる ----
  /**
   * text: 画面の文章。hint: title やツールチップ、長いリンクの文字のような、文章ではない所に書かれた文字。unread: 文字があっても、読めないか、結果に写さない部分 (画像、読み取り専用の欄)。
   * zone は、見出しを通るたびに増える番号。同じ番号のものは、見出しで区切られた同じ区画にある。
   */
  type Item = { owner: Element; text: string; zone: number; kind: "text" | "hint" | "unread"; index: number };
  const items: Item[] = [];
  const fields = new Map<Element, { at: number; zone: number }>();
  const probed = new Set(Array.from(document.querySelectorAll("[data-kikori-probe]")));
  let zone = 0;
  const push = (owner: Element, text: string, kind: Item["kind"]): void => {
    if (hasWord(text)) items.push({ owner, text, zone, kind, index: items.length });
  };
  const unreadable = (owner: Element): void => {
    items.push({ owner, text: "", zone, kind: "unread", index: items.length });
  };
  const walk = (node: Node, inControl: boolean, inTip: boolean): void => {
    if (node instanceof Text) {
      const owner = kikori.textOwner(node);
      const text = clean(node.data);
      if (!owner || inControl) return;
      if (inTip ? tells(text) : seen(owner)) push(owner, text, inTip ? "hint" : "text");
      return;
    }
    if (!(node instanceof Element)) return;
    if (probed.has(node)) fields.set(node, { at: items.length, zone });
    const visible = seen(node);
    // 読み取り専用の欄に案内を書くこともある。ただし、API キーのように人に見せない値も入るので、値は写さず、読めない部分として扱う。
    if (visible && node instanceof HTMLInputElement && node.readOnly && tells(clean(node.value))) unreadable(node);
    if (node.matches(SKIP)) return;
    // ツールチップは、欄にフォーカスかポインタが来てから現れることがある。いまは見えていなくても、候補に数える。
    const tip = inTip || node.matches("[role='tooltip'], [popover]");
    // 描かれていない要素の中には、見える文章がない。
    if (!tip && !node.checkVisibility() && getComputedStyle(node).display !== "contents") return;
    const control = inControl || node.matches(CONTROL);
    if (control && !inControl && visible) {
      const name = clean([textIn(node), clean(node.getAttribute("aria-label"))].join(" "));
      // ページの中へ移るリンク (「本文へ移動」「Skip to main content」など) は、行き先の名前なので、長くても数えない。ほかの動きに触れているときだけ数える。
      const inPage = node.matches("a[href^='#']");
      if (inPage ? MOVE.test(name.replace(/\b(?:go|jump|skip)s? to\b|へ?(?:移動|ジャンプ|スキップ)(?:する|します)?$/gi, "")) : tellsInControl(name)) push(node, name, "hint");
      // 開閉する説明の見出し (summary) は、中に知らせがあるかもしれないので、短くても文章として扱う。
      else if (node.matches("summary")) push(node, name, "text");
    }
    const heading = node.matches(HEADING);
    if (heading) zone++;
    if (visible) {
      const title = clean(node.getAttribute("title"));
      if (tells(title)) push(node, title, "hint");
      const label = clean(node.getAttribute("aria-label"));
      // ランドマークの aria-label は、領域の名前なので数えない。
      if (!control && !node.matches(`${LANDMARK}, ${IMAGE}`) && tells(label)) push(node, label, "hint");
      if (!control) {
        if (node.matches(IMAGE)) for (const name of namesOf(node)) if (tells(name)) push(node, name, "text");
        const box = node.getBoundingClientRect();
        const drawn = node.matches("img, svg, canvas, object, embed, video") || getComputedStyle(node).backgroundImage.includes("url(");
        // 文の入る大きさの画像だけを数える。小さなアイコンに、文は描けない。
        if (drawn && box.width >= 60 && box.height >= 10) unreadable(node);
        for (const which of ["marker", "::before"] as const) {
          const text = generated(node, which);
          if (tells(text)) push(node, text, "text");
        }
      }
    }
    if (!node.matches("svg") || !control) for (const child of kikori.flatChildren(node)) walk(child, control, tip);
    if (visible && !control) {
      const text = generated(node, "::after");
      if (tells(text)) push(node, text, "text");
    }
    if (heading) zone++;
  };
  const top = document.body ?? document.documentElement;
  if (top) walk(top, false, false);
  const unreadPage = closedShadow || kikori.queryAll("iframe, frame").some(seen);

  const parts = new Map<Element, Element | null>();
  /** ページ全体のヘッダー、フッター、ナビ。欄がその中になければ、欄の近くとはみなさない。 */
  const pagePart = (el: Element): Element | null => {
    let part = parts.get(el);
    if (part === undefined) {
      const up = [...chain(el)];
      part = up.find((each, i) => each.matches("nav, [role='navigation' i], [role='banner' i], [role='contentinfo' i]") || (each.matches("header, footer") && !up.slice(i + 1).some((outer) => outer.matches("article, aside, main, nav, section")))) ?? null;
      parts.set(el, part);
    }
    return part;
  };

  return marks.map((mark): FieldNotice => {
    const el = document.querySelector<HTMLElement>(`[data-kikori-probe="${mark}"]`);
    if (!el) return { mark, described: "", nearby: null, unread: true };
    const around = chain(el);
    const described = clean([...around].flatMap((each) => [...referenced(each, "aria-describedby").map((ref) => textIn(ref, el)), clean(each.getAttribute("aria-description"))]).join(" "));
    const place = fields.get(el);
    // 欄がたどった中になかった (描かれていない祖先の中など) か、欄そのものが見えないときは、候補がないとは言えない。
    if (!place || !seen(el)) return { mark, described, nearby: null, unread: unreadPage };

    // 欄のラベルと、aria-labelledby が最初に指す要素は、欄の名前である。短ければ知らせではない。
    // aria-labelledby の 2 つめ以降は、名前に足した説明のことがある (「言語」「選ぶとページが移ります」)。
    const labels = Array.from((el as HTMLInputElement).labels ?? []);
    const [first, ...others] = referenced(el, "aria-labelledby").filter((each) => !around.has(each));
    const own = new Set<Element>([...labels, ...(first ? [first] : [])]);
    const isOwn = (item: Item): boolean => item.kind === "text" && [...own].some((each) => chain(item.owner).has(each));
    const names = [clean([...own].map((each) => textIn(each, el)).join(" ")), clean(el.getAttribute("aria-label")), ...others.map((each) => textIn(each, el))].filter(tells);
    const options = el instanceof HTMLSelectElement ? el : null;
    const start = options?.options[0];
    // 値が空の最初の選択肢 (value 属性がない <option disabled selected> を含む) は、選び方の案内に使われる。ふつうの選択肢の名前は、長くても知らせではない。いま表示している選択肢が、ページやサイトを開くと書いているときだけ数える (「日本語のページを表示する」)。
    const prompt = start && (start.value === "" || (!start.hasAttribute("value") && start.disabled && (start.defaultSelected || start.selected))) ? clean(start.text) : "";
    const choices = [clean(options?.selectedOptions[0]?.text), ...Array.from(options?.querySelectorAll("optgroup") ?? [], (each) => clean(each.label))].filter((text) => MOVE.test(text) || /\b(?:page|site)s?\b|ページ|サイト/i.test(text));
    const attributes = [clean(el.getAttribute("title")), clean(el.getAttribute("placeholder"))].filter(hasWord);
    const self = [...new Set([...names, ...attributes, ...(tells(prompt) ? [prompt] : []), ...choices])];

    /** 欄と同じ区画 (前の見出しから次の見出しまで) にあるか */
    const inZone = (item: Item): boolean => {
      const part = pagePart(item.owner);
      return item.zone === place.zone && (part === null || around.has(part));
    };
    const holdsField = (item: Item): boolean => around.has(item.owner);
    // 同じ form や fieldset、role="group" / "radiogroup" の中の文章は、見出しをはさんでいても、欄と一緒に読まれる。
    const form = (el as HTMLInputElement).form;
    const groups = [...around].filter((each) => each.matches("form, fieldset, [role='group' i], [role='radiogroup' i]"));
    if (form && !groups.includes(form)) groups.push(form);
    const bottom = el.getBoundingClientRect().bottom;
    const near = (item: Item): boolean => {
      if (item.kind === "hint") return inZone(item) || holdsField(item);
      const up = chain(item.owner);
      if (groups.some((group) => up.has(group))) return true;
      // 同じ区画の、ほかの欄の短いラベルは、その欄の名前である。
      if (inZone(item) && (tells(item.text) || ![...up].some((each) => each.matches("label")))) return true;
      // 並べ替えた表示や横並びでは、文書では後ろの文章が、画面では欄の上や横に見える。
      if (item.owner.getBoundingClientRect().top < bottom || MOVE.test(item.text)) return true;
      // 離れた場所の文章は、動きに触れているかを言葉で見分ける。言葉を知らない言語の文章では見分けられないので、候補に残す。
      return !/^(?:en|ja|zh|ko)\b/i.test(languageOf(item.owner)) && tells(item.text);
    };
    const readable = items.filter((item) => item.kind !== "unread" && !isOwn(item));
    const before = readable.filter((item) => item.index < place.at && (item.kind === "text" || near(item))).map((item) => item.text);
    const after = readable.filter((item) => item.index >= place.at && near(item)).map((item) => item.text);
    // 結果に添えるのは、欄にいちばん近い文章を中心にした 200 文字まで。
    const text = clean([...before.slice(-8), ...self, ...after.slice(0, 4)].join(" "));
    const unread = unreadPage || items.some((item) => item.kind === "unread" && inZone(item) && !holdsField(item));
    return { mark, described, nearby: text.length > 200 ? `…${text.slice(-200)}` : text, unread };
  });
}
