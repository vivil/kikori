/**
 * ページ内で使う共通関数。page.evaluate に渡して window.__kikori に登録する。
 * この関数はブラウザ側で文字列化されて実行されるため、外側の変数を参照してはいけない。
 */

import type { KikoriReaders } from "./readers.js";

export interface ElementInfo {
  selector: string;
  tag: string;
  role: string | null;
  text: string;
}

export interface TextMeasure {
  visible: boolean;
  /** 祖先の overflow: hidden / clip によって文字が切れているか */
  clipped: boolean;
  /** 文字そのものが占める矩形 (ビューポート座標) */
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 文字と名前を読む関数 (KikoriReaders) は、readers.ts の installReaders が足す。 */
export interface KikoriHelpers extends KikoriReaders {
  selector(el: Element): string;
  describe(el: Element): ElementInfo;
  isVisible(el: Element): boolean;
  /** id で指された要素を、指す側と同じ木 (文書か shadow root) の中で探す。id の参照は同じ木の中でだけ解決する (WAI-ARIA 1.2)。 */
  byId(from: Node, id: string): Element | null;
  /**
   * cover が、その下にある target を塗りつぶして隠すか。cover から、target を含む祖先の手前までをたどり、
   * 透けない背景色、背景画像、画像や動画などの要素があり、全体の不透明度が半分以上あるときに true。
   * 当たり判定 (elementFromPoint) は、背景のない透明な要素にも当たるので、それだけでは隠れているとは言えない。
   */
  paintsOver(cover: Element, target: Element): boolean;
  /** 文字を直接持つ要素を、limit 件まで集めて記憶し、件数を返す。limit を超えてまだあれば、textTruncated を立てる */
  collectText(limit: number): number;
  /** 直前の collectText が、上限を超えた要素を残したか。上限ちょうどで尽きたときは立てない */
  textTruncated: boolean;
  /** collectText で集めた要素を、同じ並びで測り直す */
  measureText(): TextMeasure[];
  /** collectText で集めた要素のうち、新しく重なった組を返す */
  overlappingPairs(): string[];
  /** collectText で集めた要素が、斜めに描かれているか。斜めの文字の矩形は、描かれた文字よりずっと広い。 */
  tilted(index: number): boolean;
  /** collectText で集めた 2 つの要素の、片方だけが画面に固定した層 (position: fixed か sticky) にあるか、別々の層にあるか。 */
  onOtherLayer(a: number, b: number): boolean;
  /**
   * 開いた shadow root もたどって、セレクタに合う要素を集め、文書の順に返す。shadow root の中身は、ホストの直後、ホストの子より前に置く。閉じた shadow root の中は見えない。
   * document.querySelectorAll は shadow root をまたがない (DOM の仕様)。
   */
  queryAll<T extends Element>(selector: string, root?: ParentNode): T[];
  /**
   * selector() が返した文字列を要素に戻す。shadow root をまたぐ " >> " は CSS のセレクタではないので、
   * document.querySelector では解決できない。木ごとに、その木の中のセレクタで探す。
   */
  find(selector: string): Element | null;
  textElement(index: number): Element | undefined;
  textElements: Element[];
  /**
   * 利用者が値を入力または選択する、見えていて操作できる欄。ボタンの類は含めない。
   * 欄そのものが見えなくても、結び付いたラベルが見えていれば含める (見た目を作り変えたチェックボックスなど)。
   */
  inputFields(): Element[];
  /**
   * 描かれる木 (flat tree) での子。開いた shadow root のある要素は shadow root の中を、shadow root の中の slot は割り当てられた要素を返す。
   * slot に入らない light DOM の子は描かれないので、含まれない。
   */
  flatChildren(node: Node): Node[];
  /** root の中のテキストノードを、描かれる木の順に返す。 */
  textNodes(root: Node): Text[];
  /** 描かれる木で、テキストノードを持つ要素。slot に入った文字は slot、shadow root の直下の文字はホストを返す。親の要素を返すと、部品の中の見出しに入った文字を、見出しの外の文字と取り違える。 */
  textOwner(node: Node): Element | null;
  /** 描かれる木での親。slot に入った要素は slot、shadow root の直下の要素はホスト。 */
  flatParent(el: Element): Element | null;
  /** 描かれる木での closest。要素自身から外側へ、shadow root の境界を越えてたどる。 */
  flatClosest(el: Element, selector: string): Element | null;
  /** 描かれる木で、outer が inner を含むか。同じ要素のときも true。 */
  flatContains(outer: Element, inner: Element): boolean;
  /**
   * 描かれる木での textContent。開いた shadow root の文字を含み、slot に入らない子と、スクリプトやスタイルの中身は含めない。隠れた文字は含める。
   * unread は、中に閉じた shadow root の文字があるか。rereadWithClosedRoots から呼んだときだけ分かり、ほかでは false になる。
   */
  flatText(root: Element): { text: string; unread: boolean };
  /**
   * 秘密の値を入力する欄か。パスワード、使い捨てのコード、カード番号などの欄にあたる。
   * 値を表示する切り替えで type="text" になった欄も、autocomplete で見分ける。この値は、結果にも材料にも載せない。
   */
  holdsSecret(el: Element): boolean;
  /** 入力欄を見分ける手がかり (種類、id、name、ラベル、placeholder、ラジオボタンの値)。描き直された欄が、前と同じ欄かを比べるために使う。手がかりがなければ空。 */
  fieldKey(el: Element): string;
  /**
   * Tab で止まるはずなのに、reached (Tab で届いた要素) に含まれない要素。見えていて、無効でなく、tabindex が負でない要素に限る。
   * - ラジオボタンは、同じ組のどれかに届いていれば数えない (組で 1 か所にしか止まらない)。
   * - 閉じた details の中身、編集できる領域の中のリンク、届いた iframe や object の中の要素、届いた要素を含む要素は、Tab では止まらないか、別の所で止まっているので数えない。
   */
  tabStopsLeft(reached: Element[]): Element[];
}

declare global {
  interface Window {
    __kikori: KikoriHelpers;
  }
}

export function installHelpers(): void {
  /**
   * 要素を指すセレクタ。shadow root の中の要素は、ホストを指すセレクタから順に、木ごとのセレクタを " >> " でつなぐ
   * (Playwright の locator が読める形)。木ごとのセレクタは、その木 (文書か shadow root) の中で解決する。
   * こうしないと、shadow root からの相対の道筋が、light DOM の別の要素に当たってしまう。
   * " >> " を含むセレクタは CSS として正しくないので、document.querySelector に渡すと例外になり、light DOM の要素には当たらない。
   */
  const selector = (el: Element): string => {
    /** ひとつの木の中での道筋。scope は、その木の根 (文書か shadow root)。 */
    const within = (start: Element, scope: Document | ShadowRoot): string => {
      const uniqueId = (e: Element): string | null => {
        if (!e.id) return null;
        const sel = `#${CSS.escape(e.id)}`;
        try {
          return scope.querySelectorAll(sel).length === 1 ? sel : null;
        } catch {
          return null;
        }
      };
      const parts: string[] = [];
      let cur: Element | null = start;
      while (cur && cur !== document.documentElement) {
        const id = uniqueId(cur);
        if (id) {
          parts.unshift(id);
          return parts.join(" > ");
        }
        let part = cur.tagName.toLowerCase();
        const parent: Element | null = cur.parentElement;
        // shadow root の直下の要素は、親が要素ではないので、shadow root の子どうしで数える。
        const siblings = parent ? parent.children : cur.parentNode === scope && scope !== document ? scope.children : null;
        if (siblings) {
          const tagName = cur.tagName;
          const same = Array.from(siblings).filter((c) => c.tagName === tagName);
          if (same.length > 1) part += `:nth-of-type(${same.indexOf(cur) + 1})`;
        }
        parts.unshift(part);
        cur = parent;
      }
      return parts.length > 0 ? parts.join(" > ") : "html";
    };
    const segments: string[] = [];
    let cur: Element = el;
    for (;;) {
      const root = cur.getRootNode();
      if (root instanceof ShadowRoot) {
        segments.unshift(within(cur, root));
        cur = root.host;
        continue;
      }
      segments.unshift(within(cur, root as Document));
      // iframe の中の要素は、その文書だけでは組み立てず、しまう側の iframe 要素から続ける。
      const frame = root === document ? null : ((root as Document).defaultView?.frameElement ?? null);
      if (!frame) break;
      cur = frame;
    }
    return segments.join(" >> ");
  };

  /** 親をたどる。shadow root の直下の要素は、その host へ進む。描画の木 (flat tree) では、shadow root の中身は host の子として並ぶ。 */
  const up = (el: Element): Element | null => {
    if (el.parentElement) return el.parentElement;
    const parent = el.parentNode;
    return parent instanceof ShadowRoot ? parent.host : null;
  };
  /** outer が inner を含むか。shadow root をまたいで、host の中身も含むとみなす。 */
  const containsAcross = (outer: Element, inner: Element): boolean => {
    for (let cur: Element | null = inner; cur; cur = up(cur)) if (cur === outer) return true;
    return false;
  };

  const isVisible = (el: Element): boolean => {
    const style = getComputedStyle(el);
    // visibility と display: none は、箱の有無より先に見る。display: contents は箱を持たないが、中身は見える (CSS Display)。
    if (style.visibility !== "visible" || style.display === "none") return false;
    if (style.display === "contents") {
      // opacity: 0 の祖先の中では、中身も見えない。祖先 (shadow root のホストを越えた先を含む) をたどる。
      // opacity は継承されず、箱のない display: contents の要素には効かない (CSS Color 4、CSS Display)。要素自身と、display: contents の祖先の opacity は数えない。
      for (let cur: Element | null = el; cur; cur = up(cur)) {
        const own = getComputedStyle(cur);
        if (own.display !== "contents" && parseFloat(own.opacity) === 0) return false;
      }
      // 要素自身の箱は空になる。見えているかは、直接の文字の範囲と、子の見え方で決める。
      // getBoundingClientRect が空でも、中の文字が画面にあれば、文章の材料から落とさない。
      const range = document.createRange();
      const inside = flatChildren(el);
      for (const node of inside) {
        if (!(node instanceof Text) || node.data.trim() === "") continue;
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) if (rect.width > 0 && rect.height > 0) return true;
      }
      for (const child of inside) if (child instanceof Element && isVisible(child)) return true;
      return false;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    if (typeof el.checkVisibility === "function") {
      return el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    }
    return true;
  };

  const flatChildren = (node: Node): Node[] => {
    if (node instanceof Element && node.shadowRoot) return Array.from(node.shadowRoot.childNodes);
    if (node instanceof HTMLSlotElement && node.getRootNode() instanceof ShadowRoot) {
      const assigned = node.assignedNodes();
      if (assigned.length > 0) return assigned;
    }
    return Array.from(node.childNodes);
  };
  const textNodes = (root: Node): Text[] => {
    const found: Text[] = [];
    const rest: Node[] = [root];
    for (let node = rest.pop(); node; node = rest.pop()) {
      if (node instanceof Text) found.push(node);
      else {
        const children = flatChildren(node);
        for (let i = children.length - 1; i >= 0; i--) rest.push(children[i]!);
      }
    }
    return found;
  };
  const textOwner = (node: Node): Element | null => (node instanceof Text ? node.assignedSlot : null) ?? node.parentElement ?? (node.parentNode instanceof ShadowRoot ? node.parentNode.host : null);
  const flatParent = (el: Element): Element | null => el.assignedSlot ?? textOwner(el);
  const flatClosest = (el: Element, wanted: string): Element | null => {
    for (let cur: Element | null = el; cur; cur = flatParent(cur)) if (cur.matches(wanted)) return cur;
    return null;
  };
  const flatContains = (outer: Element, inner: Element): boolean => {
    for (let cur: Element | null = inner; cur; cur = flatParent(cur)) if (cur === outer) return true;
    return false;
  };
  const flatText = (root: Element): { text: string; unread: boolean } => {
    const parts: string[] = [];
    let unread = false;
    const visit = (node: Node): void => {
      if (node instanceof Text) parts.push(node.data);
      if (!(node instanceof Element) || node.matches("script, style, noscript, template")) return;
      // 画像は、代替テキストを文字として読む。svg の title は、中の文字として下で読む。
      if (window.__kikori.isImage(node) && node.localName !== "svg") parts.push(` ${window.__kikori.imageName(node)} `);
      if (window.__kikoriClosedRoots?.text.has(node)) unread = true;
      for (const child of flatChildren(node)) visit(child);
    };
    visit(root);
    return { text: parts.join("").replace(/\s+/g, " ").trim(), unread };
  };

  const holdsSecret = (el: Element): boolean => {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) return false;
    if (el.type === "password") return true;
    // 「パスワードを表示」で文字の欄に変えたものや、API キーの設定欄は、欄の名前で見分ける。
    // redact.ts の namesSecret より狭い。文字の欄の state や code や session は、州名や商品の番号のような、ふつうの値のことが多い。
    if (!(el instanceof HTMLSelectElement) && !/^(?:submit|button|reset|image|checkbox|radio|range|color|file)$/.test(el.type)) {
      const words = (name: string): string => ` ${name.replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase().replace(/[^a-z\d]+/g, " ")} `;
      const SECRET_FIELD = /(?:password|passwd|passphrase|passcode|secret|token|(?:api|access|private|secret) ?key) | (?:pwd|jwt|otp|csrf|xsrf|credentials?|pass phrase) /;
      if ([el.getAttribute("name"), el.id].some((name) => SECRET_FIELD.test(words(name ?? "")))) return true;
    }
    const tokens = (el.getAttribute("autocomplete") ?? "").toLowerCase().split(/\s+/);
    return tokens.some((token) => ["current-password", "new-password", "one-time-code", "cc-number", "cc-csc", "cc-exp", "cc-exp-month", "cc-exp-year"].includes(token));
  };

  const tabStopsLeft = (reached: Element[]): Element[] => {
    const seen = new Set(reached);
    const CANDIDATES = "a[href], area[href], button, input:not([type='hidden']), select, textarea, summary, [tabindex], [contenteditable]:not([contenteditable='false']), audio[controls], video[controls]";
    const radioSeen = (radio: HTMLInputElement): boolean =>
      reached.some((el) => el instanceof HTMLInputElement && el.type === "radio" && el.name === radio.name && el.form === radio.form);
    const frames = reached.filter((el) => el.shadowRoot === null && el.matches("iframe, object, embed"));
    // 届いた要素を含む要素 (今のタブへフォーカスを渡す tablist など) は、受けたフォーカスを中へ渡していて、そこでは止まらない。
    const around = new Set<Element>();
    for (const el of reached) for (let cur = textOwner(el); cur && !around.has(cur); cur = textOwner(cur)) around.add(cur);
    return Array.from(document.querySelectorAll<HTMLElement>(CANDIDATES)).filter((el) => {
      if (seen.has(el) || around.has(el) || el.tabIndex < 0 || el.matches(":disabled") || el.closest("[inert]") || !isVisible(el)) return false;
      // 編集できる領域の中のリンクは、ブラウザがフォーカスを当てない。
      if (el.matches("a[href], area[href]") && (el.parentElement as HTMLElement | null)?.isContentEditable) return false;
      // 閉じた details の中身と、summary でない details の直下は、Tab では止まらない。
      const closed = el.closest("details:not([open])");
      if (closed && !(el.matches("summary") && el.parentElement === closed)) return false;
      if (el instanceof HTMLInputElement && el.type === "radio" && el.name && radioSeen(el)) return false;
      // フォーカスを受けた要素の中にある要素 (iframe の代わりの部品など) は、外側で止まっているので数えない。
      return !frames.some((host) => host !== el && host.contains(el));
    });
  };

  const queryAll = <T extends Element>(selector: string, root: ParentNode = document): T[] => {
    const found: T[] = [];
    const visit = (scope: ParentNode): void => {
      let matches: T[] = [];
      try {
        matches = Array.from(scope.querySelectorAll<T>(selector));
      } catch {
        // セレクタとして読めない文字列は、その木では何も返さない。
      }
      // shadow root のホストは、閉じたものを除いて、ここで見つかる。
      const hosts = Array.from(scope.querySelectorAll("*")).filter((el) => el.shadowRoot);
      let next = 0;
      for (const host of hosts) {
        // ホスト自身か、ホストより前の一致を先に置き、そのあとに shadow root の中を置く。
        while (next < matches.length && (matches[next] === host || matches[next]!.compareDocumentPosition(host) & Node.DOCUMENT_POSITION_FOLLOWING)) found.push(matches[next++]!);
        visit(host.shadowRoot!);
      }
      for (; next < matches.length; next++) found.push(matches[next]!);
    };
    visit(root);
    return found;
  };

  const find = (wanted: string): Element | null => {
    const parts = wanted.split(" >> ");
    try {
      if (parts.length === 1) return document.querySelector(wanted);
      let found: Element | null = null;
      for (let i = 0; i < parts.length; i++) {
        const scope: Document | ShadowRoot | null = found ? found.shadowRoot : document;
        if (!scope) return null;
        const path = parts.slice(0, i + 1).join(" >> ");
        found = Array.from(scope.querySelectorAll(parts[i]!)).find((match) => selector(match) === path) ?? null;
        if (!found) return null;
      }
      return found;
    } catch {
      return null;
    }
  };

  const paintsOver = (cover: Element, target: Element): boolean => {
    let opacity = 1;
    let solid = false;
    for (let cur: Element | null = cover; cur && !cur.contains(target); cur = cur.parentElement) {
      const style = getComputedStyle(cur);
      opacity *= Number(style.opacity);
      if (solid) continue;
      const color = style.backgroundColor;
      const alpha = color === "transparent" ? 0 : Number(/^rgba\(.*,\s*([\d.]+)\)$/.exec(color)?.[1] ?? /\/\s*([\d.]+)\)$/.exec(color)?.[1] ?? 1);
      if (alpha >= 0.5 || style.backgroundImage !== "none" || cur.matches("img, picture, video, canvas, svg, iframe, object, embed")) solid = true;
    }
    return solid && opacity >= 0.5;
  };

  const describe = (el: Element): ElementInfo => {
    // 空や空白だけの aria-label は、名前にならない (accname 1.2)。そのときは中の文字を使う。
    const label = el.getAttribute("aria-label")?.trim() || window.__kikori.shownWords(el);
    return {
      selector: selector(el),
      tag: el.tagName.toLowerCase(),
      role: el.getAttribute("role"),
      text: label.replace(/\s+/g, " ").trim().slice(0, 80),
    };
  };

  const hasDirectText = (el: Element): boolean => {
    for (const node of el.childNodes) {
      if (node instanceof Text && node.data.trim() !== "") return true;
    }
    return false;
  };

  /** 要素が直接持つテキストノードの矩形。折り返した文字は、行ごとに別の矩形になる。 */
  const textLines = (el: Element): DOMRect[] => {
    const lines: DOMRect[] = [];
    const range = document.createRange();
    for (const node of el.childNodes) {
      if (!(node instanceof Text) || node.data.trim() === "") continue;
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) {
        if (r.width === 0 || r.height === 0) continue;
        lines.push(r);
      }
    }
    return lines;
  };

  /** 要素が直接持つテキストノードだけを囲む矩形 */
  const textRect = (el: Element): DOMRect | null => {
    const lines = textLines(el);
    if (lines.length === 0) return null;
    const left = Math.min(...lines.map((r) => r.left));
    const top = Math.min(...lines.map((r) => r.top));
    const right = Math.max(...lines.map((r) => r.right));
    const bottom = Math.max(...lines.map((r) => r.bottom));
    return new DOMRect(left, top, right - left, bottom - top);
  };

  /** 2 つの矩形が、縦にも横にも 2px を超えて重なるか */
  const overlaps = (a: DOMRect, b: DOMRect): boolean =>
    Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2;

  /**
   * 要素が、行の中に並ぶ箱 (流れに沿った display: inline の要素) だけを通って入っている、いちばん近いブロックコンテナー。
   * 同じブロックコンテナーの行に並ぶ文字は、行の組み立て (CSS Inline Layout) で並べられるので、互いに重ならない。
   * 要素そのものや途中の要素が inline でない (inline-block など) か、位置をずらしている (position や float) なら null。
   */
  const lineContainer = (el: Element): Element | null => {
    let inline = false;
    for (let cur: Element | null = el; cur; cur = up(cur)) {
      const style = getComputedStyle(cur);
      if (style.display === "contents") continue;
      if (style.display !== "inline") return inline ? cur : null;
      if (style.position !== "static" || style.float !== "none") return null;
      inline = true;
    }
    return null;
  };

  const isClipping = (value: string): boolean => value === "hidden" || value === "clip";
  const isScrolling = (value: string): boolean => value === "auto" || value === "scroll";

  /** 固定配置の要素の包含ブロックになるか。transform などを持つ要素は、絶対配置と固定配置の両方の包含ブロックになる (CSS Transforms、Filter Effects、CSS Containment)。 */
  const holdsFixed = (style: CSSStyleDeclaration): boolean =>
    style.transform !== "none" ||
    style.perspective !== "none" ||
    style.filter !== "none" ||
    (style.backdropFilter ?? "none") !== "none" ||
    /paint|layout|strict|content/.test(style.contain) ||
    // content-visibility の auto と hidden は、layout containment もかける。計算値の contain には現れない。
    /^(auto|hidden)$/.test(style.contentVisibility ?? "") ||
    /transform|perspective|filter/.test(style.willChange);

  /**
   * 文字の矩形が、祖先の overflow: hidden / clip の外にはみ出しているか。
   * overflow が切り取るのは、包含ブロックの連なりがその箱を通る子孫だけ (CSS 2 の 11.1.1、CSS Overflow)。
   * - 絶対配置の要素は、位置を決めた祖先 (position が static でないか、transform などを持つ祖先) に着くまで、間の祖先に切り取られない。
   * - 固定配置の要素は、transform などを持つ祖先に着くまで、間の祖先に切り取られない。なければビューポートが包含ブロックになる。
   * - html の overflow は、ビューポートに移る。html が visible なら、body の overflow もビューポートに移る。ビューポートの外の文字は、切れたとはみなさない。
   * presentation.ts の visiblePart と同じたどり方をする。ただし、ここでは shadow root の中の文字も集めるので、shadow root で止めずに host へ進む。
   */
  /**
   * 要素の文字を切り取るか、スクロールさせる箱。内側から順に並べる。
   * スクロールする箱の外へ出た文字は、描かれていないので、ほかの文字とは重ならない。slot に入れた文字は、slot のある箱に切り取られる。
   */
  const clippers = (el: Element): { el: Element; box: DOMRect; x: boolean; y: boolean }[] => {
    const found: { el: Element; box: DOMRect; x: boolean; y: boolean }[] = [];
    const root = getComputedStyle(document.documentElement);
    const rootOverflowVisible = root.overflowX === "visible" && root.overflowY === "visible";
    let position: string | null = null;
    for (let cur: Element | null = el; cur; cur = flatParent(cur)) {
      if (cur === document.documentElement || (cur === document.body && rootOverflowVisible)) break;
      const style = getComputedStyle(cur);
      if (style.display === "contents") continue;
      // 包含ブロックでない祖先は、切り取らない。isClipped と同じたどり方にする。
      if (position === "absolute" && style.position === "static" && !holdsFixed(style)) continue;
      if (position === "fixed" && !holdsFixed(style)) continue;
      position = style.position;
      if (style.display === "inline") continue;
      const [x, y] = [style.overflowX, style.overflowY].map((value) => isClipping(value) || isScrolling(value)) as [boolean, boolean];
      if (x || y) found.push({ el: cur, box: cur.getBoundingClientRect(), x, y });
    }
    return found;
  };

  const isClipped = (el: Element, rect: DOMRect): boolean => {
    let checkX = true;
    let checkY = true;
    const root = getComputedStyle(document.documentElement);
    const rootOverflowVisible = root.overflowX === "visible" && root.overflowY === "visible";
    // たどっている途中の要素の position。要素自身の overflow は、自分の文字を切り取るので、要素自身は飛ばさない。
    let position: string | null = null;
    // shadow root の中の要素は、host とその祖先の overflow で切り取られる。shadow root で止めず、host へ進む。
    for (let cur: Element | null = el; cur && (checkX || checkY); cur = up(cur)) {
      if (cur === document.documentElement || (cur === document.body && rootOverflowVisible)) break;
      const style = getComputedStyle(cur);
      // display: contents の要素は箱を持たない。大きさ 0 の箱を、視覚的に隠すための箱と取り違えないよう、飛ばして外側を見る (CSS Display)。
      // 包含ブロックにもならない。
      if (style.display === "contents") continue;
      if (position === "absolute" && style.position === "static" && !holdsFixed(style)) continue;
      if (position === "fixed" && !holdsFixed(style)) continue;
      position = style.position;
      if (style.display === "inline") continue;
      const box = cur.getBoundingClientRect();
      // 視覚的に隠すための 1px の箱 (sr-only など) は対象外にする。そうした箱は、自分で中身を切り取る (overflow か clip か clip-path)。
      // 切り取らない 1px 以下の箱 (高さ 0 の囲みなど) は、中身がはみ出して見えているので、止まらずに外側の祖先を見る。
      if ((box.width <= 1 || box.height <= 1) && (isClipping(style.overflowX) || isClipping(style.overflowY) || style.clipPath !== "none" || (style.clip !== "" && style.clip !== "auto"))) return false;
      if (box.width <= 1 || box.height <= 1) {
        if (isScrolling(style.overflowX)) checkX = false;
        if (isScrolling(style.overflowY)) checkY = false;
        continue;
      }
      if (checkX) {
        if (isClipping(style.overflowX) && (rect.right > box.right + 1 || rect.left < box.left - 1)) return true;
        if (isScrolling(style.overflowX)) checkX = false;
      }
      if (checkY) {
        if (isClipping(style.overflowY) && (rect.bottom > box.bottom + 1 || rect.top < box.top - 1)) return true;
        if (isScrolling(style.overflowY)) checkY = false;
      }
    }
    return false;
  };

  const helpers: Omit<KikoriHelpers, keyof KikoriReaders> = {
    selector,
    byId(from, id) {
      if (!id) return null;
      const root = from.getRootNode();
      return root instanceof ShadowRoot || root instanceof Document ? root.getElementById(id) : document.getElementById(id);
    },
    describe,
    isVisible,
    paintsOver,
    textElements: [],
    textTruncated: false,
    collectText(limit) {
      const found: Element[] = [];
      // SVG のように body のない文書では、文書の根から探す。開いた shadow root の中の文字も、同じ上限で数える。
      const root = document.body ?? document.documentElement;
      // 上限で打ち切ったかは、上限の次の 1 件があるかで決める。上限ちょうどで尽きたときは、すべてを調べている。
      let truncated = false;
      for (const el of queryAll<Element>("*", root)) {
        if (["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE"].includes(el.tagName)) continue;
        if (!hasDirectText(el) || !isVisible(el)) continue;
        if (found.length >= limit) {
          truncated = true;
          break;
        }
        found.push(el);
      }
      helpers.textElements = found;
      helpers.textTruncated = truncated;
      return found.length;
    },
    measureText() {
      return helpers.textElements.map((el) => {
        const rect = el.isConnected && isVisible(el) ? textRect(el) : null;
        if (!rect) return { visible: false, clipped: false, x: 0, y: 0, w: 0, h: 0 };
        return { visible: true, clipped: isClipped(el, rect), x: rect.x, y: rect.y, w: rect.width, h: rect.height };
      });
    },
    overlappingPairs() {
      const els = helpers.textElements;
      const rects = els.map((el) => (el.isConnected && isVisible(el) ? textRect(el) : null));
      // 行ごとの矩形と、行を並べる箱は、まとめた矩形が重なった組についてだけ求める。
      const lines = new Map<number, DOMRect[]>();
      const linesOf = (i: number): DOMRect[] => lines.get(i) ?? (lines.set(i, textLines(els[i]!)), lines.get(i)!);
      const containers = new Map<number, Element | null>();
      const containerOf = (i: number): Element | null => (containers.has(i) ? containers.get(i)! : (containers.set(i, lineContainer(els[i]!)), containers.get(i)!));
      const boxes = new Map<number, ReturnType<typeof clippers>>();
      const drawn = (i: number, el: Element, other: Element): DOMRect[] => {
        const own = (boxes.get(i) ?? (boxes.set(i, clippers(el)), boxes.get(i)!)).filter((each) => !flatContains(each.el, other));
        if (own.length === 0) return linesOf(i);
        return linesOf(i).map((line) => {
          let { left, top, right, bottom } = line;
          for (const { box, x, y } of own) {
            if (x) [left, right] = [Math.max(left, box.left), Math.min(right, box.right)];
            if (y) [top, bottom] = [Math.max(top, box.top), Math.min(bottom, box.bottom)];
          }
          return new DOMRect(left, top, Math.max(0, right - left), Math.max(0, bottom - top));
        });
      };
      const pairs: string[] = [];
      for (let i = 0; i < els.length; i++) {
        const a = rects[i];
        if (!a) continue;
        for (let j = i + 1; j < els.length; j++) {
          const b = rects[j];
          if (!b || !overlaps(a, b)) continue;
          const ea = els[i]!;
          const eb = els[j]!;
          if (containsAcross(ea, eb) || containsAcross(eb, ea)) continue;
          // 同じ段落の行に並ぶインライン要素どうしは、重ならない。
          const box = containerOf(i);
          if (box && box === containerOf(j)) continue;
          // 折り返した要素をまとめた矩形は、ほかの行の文字まで覆う。実際に重なるかは、行ごとの矩形で比べる。
          // 片方だけを切り取る箱があれば、その外へ出た部分は比べない。両方が入っている箱の中の重なりは、スクロールすれば見える。
          const linesB = drawn(j, eb, ea);
          if (!drawn(i, ea, eb).some((la) => linesB.some((lb) => overlaps(la, lb)))) continue;
          pairs.push(`${i}:${j}`);
        }
      }
      return pairs;
    },
    tilted(index) {
      const el = helpers.textElements[index];
      let total = new DOMMatrix();
      for (let cur: Element | null = el ?? null; cur; cur = up(cur)) {
        const style = getComputedStyle(cur);
        let own = new DOMMatrix(style.transform === "none" ? "" : style.transform);
        if (style.rotate !== "none") {
          // 軸を指定した回転は「x 45deg」のように書かれる。向きを計算せず、斜めとみなす。
          if (!/^-?[\d.e-]+deg$/.test(style.rotate)) return true;
          own = new DOMMatrix(`rotate(${style.rotate})`).multiply(own);
        }
        total = own.multiply(total);
      }
      const near = (value: number): boolean => Math.abs(value) < 0.001;
      // 90 度ごとの回転と反転では、矩形は文字とそろう。
      return !((near(total.m12) && near(total.m21)) || (near(total.m11) && near(total.m22)));
    },
    onOtherLayer(a, b) {
      const layer = (index: number): Element | null => {
        for (let cur: Element | null = helpers.textElements[index] ?? null; cur; cur = up(cur)) if (/fixed|sticky/.test(getComputedStyle(cur).position)) return cur;
        return null;
      };
      return layer(a) !== layer(b);
    },
    textElement(index) {
      return helpers.textElements[index];
    },
    queryAll,
    find,
    flatChildren,
    textNodes,
    textOwner,
    flatParent,
    flatClosest,
    flatContains,
    flatText,
    holdsSecret,
    fieldKey(el) {
      const read = (name: string): string => Element.prototype.getAttribute.call(el, name) ?? "";
      const input = el as HTMLInputElement;
      const named = read("aria-labelledby").split(/\s+/).map((id) => (id ? window.__kikori.byId(el, id) : null));
      const texts = [...(input.labels ?? []), ...named].map((label) => window.__kikori.wordsOf(label).replace(/\s+/g, " ").trim());
      const clues = [read("id"), read("name"), read("aria-label"), read("placeholder"), ...texts];
      if (clues.every((clue) => clue === "")) return "";
      return JSON.stringify([el.localName, el.localName === "input" ? input.type : "", input.type === "radio" ? read("value") : "", ...clues]);
    },
    tabStopsLeft,
    inputFields() {
      const ROLES = ["textbox", "searchbox", "combobox", "listbox", "spinbutton", "slider", "checkbox", "radio", "switch"];
      const query = ["input", "select", "textarea", "[contenteditable]", ...ROLES.map((role) => `[role="${role}"]`)].join(", ");
      const found: Element[] = [];
      const scope = document.body ?? document.documentElement;
      for (const el of queryAll(query, scope)) {
        if (el instanceof HTMLInputElement && ["hidden", "submit", "reset", "button", "image"].includes(el.type)) continue;
        const native = el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement;
        // contenteditable は、編集できる範囲のいちばん外側だけを数える。
        if (!native && !ROLES.includes(el.getAttribute("role") ?? "")) {
          if (!(el as HTMLElement).isContentEditable || (el.parentElement as HTMLElement | null)?.isContentEditable) continue;
        }
        if (el.matches(":disabled") || el.getAttribute("aria-disabled") === "true" || el.closest("[inert]")) continue;
        if ((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && el.readOnly && !["checkbox", "radio"].includes(el.type)) continue;
        const labels = native ? Array.from((el as HTMLInputElement).labels ?? []) : [];
        if (!isVisible(el) && !labels.some((label) => isVisible(label))) continue;
        found.push(el);
      }
      return found;
    },
  };
  window.__kikori = helpers as KikoriHelpers;
}
