/**
 * ページの文字と名前を読む、ただ 1 つの場所。window.__kikori に足す。
 *
 * 検査の中で textContent や innerText、aria-labelledby を直接読むと、部品 (カスタム要素) が開いた shadow root に描く文字や、
 * slot に入った文字を読み落とし、検査ごとに違う名前になる。読み方を変えるときは、ここだけを直す。
 * test/reader-guard.test.ts が、ほかのファイルで直接読んでいないことを確かめる。
 *
 * installReaders はブラウザ側で文字列化されて実行されるため、外側の変数を参照してはいけない。
 */

/** 名前の出どころ。none は、名前がないこと。 */
export type NameSource = "aria-labelledby" | "aria-label" | "label" | "value" | "text" | "image-alternative" | "title" | "placeholder" | "none";

/**
 * 名前の計算を決めきれない理由。名前を根拠に不適合を出す検査は、1 つでもあれば要確認にする。
 * - generated: CSS で足した文字が中にある
 * - embedded: 中の入力欄の値が名前に入る
 * - hidden: aria-labelledby の参照先が隠れている
 * - title: 文字のない子孫に title がある。ブラウザによって、名前に入るかが違う
 * - shadow: 子孫の部品の、開いた shadow root の中の文字か、CSS で足した文字が入る
 * - closed: 閉じた shadow root の中に文字がある。rereadWithClosedRoots から呼んだときだけ分かる
 */
export type NameDoubt = "generated" | "embedded" | "hidden" | "title" | "shadow" | "closed";

export interface AccessibleName {
  name: string;
  from: NameSource;
  doubts: NameDoubt[];
}

export interface ReadOptions {
  /** false なら、画像を数えず、文字だけを集める。 */
  images?: boolean;
  /** true なら、aria-hidden で隠された部分を除く。false のときも、そこにある画像は、代替テキストを足さず、代替のない画像として数える。 */
  forAssistiveTech?: boolean;
  /** 文字や画像が画面に見えているものだけを集める。 */
  shownOnly?: (el: Element) => boolean;
  /** true なら、表示されていない部分も集める。ほかの要素から名前として参照された要素に使う。 */
  evenHidden?: boolean;
  /** false なら、中の要素の aria-labelledby をたどらない。参照は 1 段だけたどる (accname 1.2 の手順 2B)。 */
  followReferences?: boolean;
  /**
   * true なら、名前を求めるときの扱いにする (accname 1.2)。::before と ::after の content と、中の要素の aria-label を使う。
   */
  forName?: boolean;
  /** true なら、中の入力欄を、その値か選んだ項目に置き換える。秘密の値を入力する欄と、名前を付ける要素そのもの (named) の値は、いつも足さない。 */
  values?: boolean;
  /** false なら、::before と ::after の content を足さない。あることは doubts に残す。 */
  generated?: boolean;
  /** true なら、::before と ::after の content のうち、文字や数字を含まない記号だけのもの (→ や » など) を足さない。 */
  wordsOnly?: boolean;
  /** 返す文字数の上限。 */
  max?: number;
  named?: Element;
  /** 決めきれない理由を入れる。 */
  doubts?: Set<NameDoubt>;
}

export interface KikoriReaders {
  /** 数を # に置き換える。数だけが変わる文字 (「残り 5 秒」など) を、同じものとして比べるときに使う。 */
  gist(text: string): string;
  /** 空白をまとめ、前後の空白を除く。 */
  squeeze(value: string | null | undefined, max?: number): string;
  /** 描かれる木 (flat tree) の、root の下のすべての要素と文字を、並び順に返す。root は含まない。 */
  flatNodes(root: Node): Node[];
  /**
   * 要素の中の文字。描かれる木をたどり、隠れた文字も含める。スクリプトと、入力欄の中身 (入力済みの値や選択肢) は、
   * ラベルでも説明でもなく、秘密の値も入りうるので除く。
   */
  wordsOf(el: Element | null | undefined): string;
  /** 要素が直接持つ文字。slot に入った文字のノードも含む。separator でつなぐ。 */
  ownWords(el: Element, separator?: string): string;
  /** 描かれる木で、root の下にある、selector に合う要素。root は含まない。 */
  flatQuery<T extends Element>(root: Element, selector: string): T[];
  /** 画面に描かれる文字。描かれる木での innerText にあたる。shadow root も slot もなければ、innerText と同じになる。 */
  shownWords(el: Element | null | undefined): string;
  /** 要素の中身を文字にする。画像は、その代替テキストに置き換える。count には、中の画像の数と、文字を足さなかった画像の数を入れる。 */
  contentText(root: Element, options?: ReadOptions, count?: { images: number; withoutTextAlternative: number }): string;
  /** 属性 (aria-labelledby、aria-describedby など) が、同じ木の中で指す要素。見つからない id は飛ばす。 */
  referencedBy(el: Element, attribute: string): Element[];
  /** aria-labelledby などが指す 1 つの要素の文字。 */
  referencedNodeText(target: Element, options?: Pick<ReadOptions, "max" | "named" | "values" | "generated" | "doubts">): string;
  /** aria-labelledby などが指す要素の文字を、指された順につなげたもの。 */
  referencedText(el: Element, attribute: string, options?: Pick<ReadOptions, "max" | "values" | "generated" | "doubts">): string;
  isImage(el: Element): boolean;
  /** 画像の、支援技術に伝わる名前。参照先、aria-label、alt、svg の title、title 属性の順。 */
  imageName(el: Element, followReferences?: boolean): string;
  /** aria-label か aria-labelledby で名前を付けた要素か。followReferences が false のときは、参照先があるかだけを見る。 */
  namedByAria(el: Element, followReferences?: boolean): boolean;
  /** aria-labelledby、なければ aria-label で付けた名前。ランドマークのように、中身から名前を取らない要素に使う。 */
  ariaName(el: Element): string;
  /** 欄に結び付いた label 要素の文字。 */
  labelWords(el: Element): string;
  /**
   * 支援技術に伝わる名前。accname 1.2 と HTML-AAM の順に、aria-labelledby、aria-label、label 要素、ボタンの value や alt、中身、title、placeholder を見る。
   * 中身を使うのは、中身から名前を取る部品と、役割の分からない要素だけ。要素そのものが隠れていれば、隠れた中身も使う。
   */
  accessibleName(el: Element, options?: Pick<ReadOptions, "max" | "values" | "generated" | "wordsOnly">): AccessibleName;
  /** accessibleName の名前だけ。 */
  nameOf(el: Element, max?: number): string;
  /** 押す前に危ない部品かを見分けるための文字。ARIA とラベルで付けた名前がなければ、画面に描かれる文字を先に使う。aria-hidden で隠した文字も拾う。 */
  callName(el: Element, max?: number): string;
  /**
   * その要素か文字に効いている lang 属性を持つ要素。shadow root の直下ではホストから受け継ぐ。slot に入った要素は、slot ではなく、
   * もとの木の親から受け継ぐ (HTML の「要素の言語」)。https://html.spec.whatwg.org/multipage/dom.html#language
   */
  langOwner(node: Node): Element | null;
  /** いちばん近いブロックを求める関数を作る。display が inline でも contents でもない要素か、float した要素。答えは、作った関数ごとに覚える。 */
  blockFinder(): (el: Element) => Element;
}

export function installReaders(): void {
  const kikori = window.__kikori;
  const { byId, flatChildren, flatClosest, flatParent, textOwner, textNodes, holdsSecret } = kikori;
  const NO_CONTENT = "script, style, noscript, template";
  const FIELD_TEXT = `${NO_CONTENT}, select, textarea`;
  /** 値を持つ部品。名前の中にあると、aria-label ではなく値が名前に入る (accname 1.2 の手順 2C、2E)。 */
  const EMBEDDED = "input:not([type='hidden']), select, textarea, [role='textbox'], [role='searchbox'], [role='combobox'], [role='listbox'], [role='spinbutton'], [role='slider'], [role='scrollbar'], [role='progressbar'], [role='meter']";
  /** 中身から名前を取らない要素 (WAI-ARIA 1.2 の nameFrom: author)。role があれば、role で決める。 */
  const AUTHOR_NAMED = "nav, main, aside, header, footer, section, article, search, form, iframe, dialog, fieldset, table, ul, ol, dl, input, select, textarea, video, audio, img, canvas, object, embed, area";
  const AUTHOR_NAMED_ROLES = /^(navigation|main|complementary|banner|contentinfo|region|article|search|form|dialog|alertdialog|group|radiogroup|table|grid|treegrid|list|listbox|menu|menubar|tablist|tabpanel|toolbar|tree|textbox|searchbox|combobox|spinbutton|slider|scrollbar|progressbar|meter|img|application|document|feed|figure|log|status|alert|timer|marquee|math|note)$/;

  const gist = (text: string): string => text.replace(/\d+/g, "#");
  const squeeze = (value: string | null | undefined, max = Infinity): string => (value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

  const flatNodes = (root: Node): Node[] => {
    const found: Node[] = [];
    const rest: Node[] = flatChildren(root).reverse();
    for (let node = rest.pop(); node; node = rest.pop()) {
      found.push(node);
      const children = flatChildren(node);
      for (let i = children.length - 1; i >= 0; i--) rest.push(children[i]!);
    }
    return found;
  };

  const wordsOf = (el: Element | null | undefined): string => {
    if (!el) return "";
    const parts: string[] = [];
    const visit = (node: Node): void => {
      if (node instanceof Text) parts.push(node.data);
      else if (node instanceof Element && !node.matches(FIELD_TEXT)) for (const child of flatChildren(node)) visit(child);
    };
    visit(el);
    return parts.join("");
  };

  const ownWords = (el: Element, separator = ""): string => {
    const parts: string[] = [];
    const visit = (node: Node): void => {
      for (const child of flatChildren(node)) {
        if (child instanceof Text) parts.push(child.data);
        else if (child instanceof HTMLSlotElement) visit(child);
      }
    };
    visit(el);
    return parts.join(separator);
  };
  const flatQuery = <T extends Element>(root: Element, selector: string): T[] => flatNodes(root).filter((node): node is T => node instanceof Element && node.matches(selector));

  /** innerText では読めない文字が、中にありうるか。innerText は、shadow root の中も、slot に割り当てられた文字も読まない。 */
  const composed = (el: Element): boolean => {
    if (el.shadowRoot || (el instanceof HTMLSlotElement && el.assignedNodes().length > 0)) return true;
    for (const each of el.querySelectorAll("*")) if (each.shadowRoot || (each instanceof HTMLSlotElement && each.assignedNodes().length > 0)) return true;
    return false;
  };
  const shownWords = (el: Element | null | undefined): string => {
    if (!el) return "";
    if (!composed(el)) return el instanceof HTMLElement ? el.innerText : wordsOf(el);
    const parts: string[] = [];
    const visit = (node: Node, inherited: CSSStyleDeclaration | null): void => {
      if (node instanceof Text) {
        if (!inherited || inherited.visibility !== "visible") return;
        const text = /^(pre|break-spaces)/.test(inherited.whiteSpace) ? node.data : node.data.replace(/\s+/g, " ");
        const change = inherited.textTransform;
        parts.push(change === "uppercase" ? text.toUpperCase() : change === "lowercase" ? text.toLowerCase() : change === "capitalize" ? text.replace(/(^|[^\p{L}\p{N}'’])(\p{L})/gu, (_, before: string, first: string) => before + first.toUpperCase()) : text);
        return;
      }
      if (!(node instanceof Element) || node.matches(`${NO_CONTENT}, textarea, video, audio, canvas, iframe, object`)) return;
      if (node.localName === "br") {
        parts.push("\n");
        return;
      }
      const style = getComputedStyle(node);
      if (style.display === "none") return;
      const edge = /^(inline|contents)/.test(style.display) ? "" : style.display === "table-cell" ? "\t" : node.localName === "p" ? "\n\n" : "\n";
      if (edge) parts.push(edge);
      // 閉じた details で描かれるのは、summary だけである。
      const closed = node instanceof HTMLDetailsElement && !node.open;
      for (const child of flatChildren(node)) if (!closed || child === node.querySelector(":scope > summary")) visit(child, style);
      if (edge) parts.push(edge);
    };
    visit(el, null);
    return parts
      .join("")
      .replace(/ *([\n\t]) */g, "$1")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  };

  const referencedBy = (el: Element, attribute: string): Element[] =>
    (el.getAttribute(attribute) ?? "")
      .split(/\s+/)
      .map((id) => byId(el, id))
      .filter((target): target is Element => target !== null);

  /**
   * 疑似要素 (::before、::after) の content が足す文字。accname 1.2 は、CSS で足した文字も名前に含める。
   * - 文字列だけを読む。counter() や attr()、url() の画像のような関数の値は、取り除いてから読む。
   * - 代替の文字 (content: "★" / "お気に入り") があれば、そちらを使う。空の代替は、何も足さない。
   * - 私用領域の文字は、アイコンの字形に使われ、読み上げても意味を持たないので除く。
   */
  const generatedText = (style: CSSStyleDeclaration): string => {
    const value = style.content;
    if (!value || value === "none" || value === "normal" || style.display === "none") return "";
    const bare = value.replace(/[a-z-]+\((?:[^()"]|"(?:[^"\\]|\\.)*")*\)/gi, "");
    const strings = (part: string): string[] => Array.from(part.matchAll(/"((?:[^"\\]|\\.)*)"/g), (match) => match[1]!.replace(/\\(.)/g, "$1"));
    // 引用符の外にある / で、内容と代替の文字を分ける。
    let quoted = false;
    let slash = -1;
    for (let i = 0; i < bare.length; i++) {
      const char = bare[i]!;
      if (char === "\\") i++;
      else if (char === '"') quoted = !quoted;
      else if (char === "/" && !quoted) slash = i;
    }
    const text = (slash >= 0 ? strings(bare.slice(slash + 1)) : strings(bare)).join("");
    return text.replace(/[\uE000-\uF8FF\u{F0000}-\u{FFFFD}\u{100000}-\u{10FFFD}]/gu, "");
  };

  const isImage = (el: Element): boolean => ["IMG", "SVG", "CANVAS"].includes(el.tagName.toUpperCase()) || el.getAttribute("role") === "img" || (el instanceof HTMLInputElement && el.type === "image");
  const svgTitle = (el: Element): string => squeeze(wordsOf(el.querySelector(":scope > title")));
  const imageName = (el: Element, followReferences = true): string =>
    (followReferences ? referencedText(el, "aria-labelledby") : "") || squeeze(el.getAttribute("aria-label")) || squeeze(el.getAttribute("alt")) || svgTitle(el) || squeeze(el.getAttribute("title"));
  // WAI-ARIA 1.2 の「Presentational Roles Conflict Resolution」により、名前を付けた画像は、role が presentation や none でも装飾にならず、名前が伝わる。
  const namedByAria = (el: Element, followReferences = true): boolean =>
    squeeze(el.getAttribute("aria-label")) !== "" || (followReferences ? referencedText(el, "aria-labelledby") !== "" : referencedBy(el, "aria-labelledby").length > 0);

  const contentText: KikoriReaders["contentText"] = (root, options = {}, count) => {
    const parts: string[] = [];
    const { doubts } = options;
    /** 疑似要素の文字。inline でない疑似要素は、前後の文字とつながらないようにする。 */
    const pushGenerated = (el: Element, which: "::before" | "::after"): void => {
      if (!options.forName || (options.shownOnly && !options.shownOnly(el))) return;
      const style = getComputedStyle(el, which);
      if (!options.evenHidden && style.visibility !== "visible") return;
      const text = generatedText(style);
      // 矢印のような記号だけなら、名前の意味は変わらない。
      if (/[\p{L}\p{N}]/u.test(text) || /url\(/i.test(style.content)) doubts?.add("generated");
      if (!text || options.generated === false || (options.wordsOnly && !/[\p{L}\p{N}]/u.test(text))) return;
      parts.push(style.display.startsWith("inline") ? text : ` ${text} `);
    };
    // visibility は子が上書きできる。そのため、部分木を丸ごと外すのは display: none のときだけにして、visibility は文字と画像ごとに見る。
    const invisible = (el: Element): boolean => !options.evenHidden && getComputedStyle(el).visibility !== "visible";
    const visitChildren = (node: Element, insideHidden: boolean): void => {
      const start = parts.length;
      pushGenerated(node, "::before");
      // 閉じた details の中身は、画面に見えない。見えているのは summary だけである。
      const closed = options.shownOnly !== undefined && node instanceof HTMLDetailsElement && !node.open;
      for (const child of flatChildren(node)) if (!closed || child === node.querySelector(":scope > summary")) visit(child, insideHidden);
      pushGenerated(node, "::after");
      if (window.__kikoriClosedRoots?.text.has(node)) doubts?.add("closed");
      if (doubts && node !== root) {
        const read = squeeze(parts.slice(start).join(""));
        if (node.shadowRoot && read) doubts.add("shadow");
        if (options.forName && !read && squeeze(node.getAttribute("title"))) doubts.add("title");
      }
    };
    const visit = (node: Node, insideHidden: boolean): void => {
      if (node.nodeType === Node.TEXT_NODE) {
        const parent = textOwner(node);
        if (parent && invisible(parent)) return;
        if (!options.shownOnly || (parent && options.shownOnly(parent))) parts.push((node as Text).data);
        return;
      }
      if (!(node instanceof Element) || node.matches(NO_CONTENT)) return;
      const hiddenFromAssistiveTech = insideHidden || node.getAttribute("aria-hidden") === "true";
      if (options.forAssistiveTech && hiddenFromAssistiveTech) return;
      const style = getComputedStyle(node);
      if (style.display === "none" && !options.evenHidden) return;
      if (options.forName && node.matches(EMBEDDED)) {
        if (node === options.named) return;
        doubts?.add("embedded");
        if (node instanceof HTMLSelectElement || node instanceof HTMLTextAreaElement || node instanceof HTMLInputElement) {
          if (!options.values || holdsSecret(node)) return;
          if (node instanceof HTMLSelectElement) parts.push(` ${Array.from(node.selectedOptions, (option) => option.text).join(" ")} `);
          else if (node instanceof HTMLTextAreaElement || !["checkbox", "radio", "file", "image", "submit", "reset", "button", "color"].includes(node.type)) parts.push(` ${node.value} `);
          return;
        }
      }
      // 名前を求めるのでないときは、欄の中身と選択肢は、まわりの文章ではないので読まない。
      if (node instanceof HTMLSelectElement || node instanceof HTMLTextAreaElement) return;
      const follow = options.followReferences !== false;
      if (isImage(node)) {
        if (invisible(node)) return;
        if (options.images === false || (options.shownOnly && !options.shownOnly(node))) return;
        const role = node.getAttribute("role");
        const presentational = (role === "presentation" || role === "none") && !namedByAria(node, follow);
        const name = hiddenFromAssistiveTech || presentational ? "" : imageName(node, follow);
        if (count) {
          count.images++;
          if (!name) count.withoutTextAlternative++;
        }
        if (name) parts.push(` ${name} `);
        // 名前のない svg の中の文字は、そのまま読み上げられる。
        else if (options.forName && node.localName === "svg" && !presentational) visitChildren(node, hiddenFromAssistiveTech);
        return;
      }
      // 名前を求めるときは、中の要素に付けた名前を、その中身の代わりに使う (accname 1.2 の手順 2B、2D)。
      if (options.forName) {
        const named = (follow ? referencedText(node, "aria-labelledby", { values: options.values, generated: options.generated, ...(doubts ? { doubts } : {}) }) : "") || squeeze(node.getAttribute("aria-label"));
        if (named) {
          if (!invisible(node) && (!options.shownOnly || options.shownOnly(node))) parts.push(` ${named} `);
          return;
        }
      }
      // 改行と、インラインでない要素の前後では、文字がつながらないようにする。
      const breaks = node.tagName === "BR" || !/^(inline|contents)/.test(style.display);
      if (breaks) parts.push(" ");
      visitChildren(node, hiddenFromAssistiveTech);
      if (breaks) parts.push(" ");
    };
    // 描かれる木をたどる。部品 (カスタム要素) が開いた shadow root に描く文字も、支援技術に伝わる名前に入る。
    const rootHidden = !options.evenHidden && flatClosest(root, "[aria-hidden='true']") !== null;
    if (options.forAssistiveTech && rootHidden) return "";
    visitChildren(root, rootHidden);
    return squeeze(parts.join(""), options.max);
  };

  /** 要素が、いま描かれていないか、支援技術から隠されているか。 */
  const isHidden = (el: Element): boolean =>
    flatClosest(el, "[aria-hidden='true']") !== null ||
    (typeof el.checkVisibility === "function" && getComputedStyle(el).display !== "contents" ? !el.checkVisibility({ visibilityProperty: true }) : el.getClientRects().length === 0 && getComputedStyle(el).display !== "contents");

  /**
   * aria-labelledby や aria-describedby が指す 1 つの要素の文字。accname 1.2 の名前の求め方に、おおよそ従う。
   * - 指された要素が画像なら、その代替テキスト。空白だけでない aria-label があれば、それを使う。
   * - 指された要素そのものが隠れていれば、中身をすべて使う。見えている要素なら、中の隠れた部分は除く。
   * 指された先からさらに参照をたどることはしない。
   */
  const referencedNodeText: KikoriReaders["referencedNodeText"] = (target, options = {}) => {
    const { max = Infinity, named, doubts } = options;
    if (isImage(target)) return imageName(target, false).slice(0, max);
    // 欄に aria-label があっても、欄の値のほうを名前に使うブラウザがある。名前を付ける欄自身を指すときは、その値を使わない。
    if (target !== named && target.matches(EMBEDDED)) doubts?.add("embedded");
    const label = squeeze(target.getAttribute("aria-label"), max);
    if (label) return label;
    // 指された要素が入力欄そのもののときも、中にある入力欄と同じ扱いにする。名前を付ける欄自身の値と、秘密の値は、文字に含めない。
    if (target.matches("input, select, textarea")) {
      if (!options.values || holdsSecret(target) || target === named) return "";
      if (target instanceof HTMLSelectElement) return squeeze(target.selectedOptions[0]?.text, max);
      return target instanceof HTMLInputElement && ["checkbox", "radio", "file", "color"].includes(target.type) ? "" : squeeze((target as HTMLInputElement).value, max);
    }
    const hidden = isHidden(target);
    if (hidden) doubts?.add("hidden");
    const text = contentText(target, { evenHidden: hidden, forAssistiveTech: !hidden, followReferences: false, forName: true, max, ...options });
    if (text && target.shadowRoot) doubts?.add("shadow");
    return text;
  };
  const referencedText: KikoriReaders["referencedText"] = (el, attribute, options = {}) =>
    squeeze(
      referencedBy(el, attribute)
        .map((target) => referencedNodeText(target, { ...options, named: el }))
        .join(" "),
      options.max,
    );

  const ariaName = (el: Element): string => referencedText(el, "aria-labelledby") || squeeze(el.getAttribute("aria-label"));
  const labelsOf = (el: Element): Element[] => ("labels" in el ? Array.from((el as HTMLInputElement).labels ?? []) : []);
  const labelWords = (el: Element): string => squeeze(labelsOf(el).map((label) => referencedNodeText(label, { named: el })).join(" "));

  const accessibleName: KikoriReaders["accessibleName"] = (el, options = {}) => {
    const max = options.max;
    const doubts = new Set<NameDoubt>();
    const read = { values: options.values, generated: options.generated, wordsOnly: options.wordsOnly, doubts };
    const result = (name: string, from: NameSource): AccessibleName => ({ name: name.slice(0, max), from, doubts: [...doubts] });
    const byReference = referencedText(el, "aria-labelledby", read);
    if (byReference) return result(byReference, "aria-labelledby");
    const label = squeeze(el.getAttribute("aria-label"));
    if (label) return result(label, "aria-label");
    const labels = squeeze(labelsOf(el).map((each) => referencedNodeText(each, { ...read, named: el })).join(" "));
    if (labels) return result(labels, "label");
    if (isImage(el) || el.localName === "area") {
      const own = imageName(el, false) || (el instanceof HTMLInputElement ? squeeze(el.value) : "");
      return result(own, own ? "image-alternative" : "none");
    }
    if (el instanceof HTMLInputElement && ["button", "submit", "reset"].includes(el.type)) {
      // value のない送信とリセットのボタンには、ブラウザが決まった文字を表示する (HTML-AAM)。
      const value = squeeze(el.value) || (el.type === "submit" ? "Submit" : el.type === "reset" ? "Reset" : squeeze(el.title));
      return result(value, value ? "value" : "none");
    }
    const legend = el instanceof HTMLFieldSetElement ? el.querySelector(":scope > legend") : null;
    if (legend) {
      const text = referencedNodeText(legend, read);
      if (text) return result(text, "text");
    }
    const role = (el.getAttribute("role") ?? "").trim().toLowerCase().split(/\s+/)[0]!;
    if (role ? !AUTHOR_NAMED_ROLES.test(role) : !el.matches(AUTHOR_NAMED)) {
      const hidden = isHidden(el);
      const content = contentText(el, { ...read, forName: true, named: el, evenHidden: hidden, forAssistiveTech: !hidden });
      if (content) {
        const words = contentText(el, { ...read, forName: true, named: el, evenHidden: hidden, forAssistiveTech: !hidden, images: false });
        return result(content, words ? "text" : "image-alternative");
      }
    }
    const title = squeeze(el.getAttribute("title"));
    if (title) return result(title, "title");
    const placeholder = squeeze(el.getAttribute("placeholder") ?? el.getAttribute("aria-placeholder"));
    return result(placeholder, placeholder ? "placeholder" : "none");
  };
  const nameOf = (el: Element, max?: number): string => accessibleName(el).name.slice(0, max);
  const callName = (el: Element, max?: number): string => {
    const { name, from } = accessibleName(el);
    if (["aria-labelledby", "aria-label", "label", "value"].includes(from)) return name.slice(0, max);
    return (squeeze(shownWords(el)) || name || squeeze(wordsOf(el))).slice(0, max);
  };

  const langOwner = (node: Node): Element | null => {
    for (let cur: Node | null = node; cur; cur = cur instanceof ShadowRoot ? cur.host : cur.parentNode) if (cur instanceof Element && cur.hasAttribute("lang")) return cur;
    return null;
  };

  const blockFinder = (): ((el: Element) => Element) => {
    const known = new Map<Element, Element>();
    return (el) => {
      const before = known.get(el);
      if (before) return before;
      let cur = el;
      for (let next = flatParent(cur); cur !== document.body && next; next = flatParent(cur)) {
        const style = getComputedStyle(cur);
        if (!/^(inline$|contents$|ruby)/.test(style.display) || style.float !== "none") break;
        cur = next;
      }
      known.set(el, cur);
      return cur;
    };
  };

  const readers: KikoriReaders = { gist, squeeze, flatNodes, wordsOf, ownWords, flatQuery, shownWords, contentText, referencedBy, referencedNodeText, referencedText, isImage, imageName, namedByAria, ariaName, labelWords, accessibleName, nameOf, callName, langOwner, blockFinder };
  Object.assign(kikori, readers);
}
