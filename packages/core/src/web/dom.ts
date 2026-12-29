/**
 * ページの要素をたどり、探す、ただ 1 つの場所。window.__kikori を作る。
 *
 * parentElement や closest は shadow root と slot の境界で止まり、document.querySelectorAll は shadow root の中を見ない。
 * 検査ごとにたどり方を書くと、同じページで答えが分かれる。たどり方を変えるときは、ここだけを直す。
 *
 * installDom はブラウザ側で文字列化されて実行されるため、外側の変数を参照してはいけない。
 */

export interface KikoriDom {
  selector(el: Element): string;
  /** id で指された要素を、指す側と同じ木 (文書か shadow root) の中で探す。id の参照は同じ木の中でだけ解決する (WAI-ARIA 1.2)。 */
  byId(from: Node, id: string): Element | null;
  /**
   * 開いた shadow root もたどって、セレクタに合う要素を集め、文書の順に返す。shadow root の中身は、ホストの直後、ホストの子より前に置く。閉じた shadow root の中は見えない。
   * document.querySelectorAll は shadow root をまたがない (DOM の仕様)。
   */
  queryAll<T extends Element>(selector: string, root?: ParentNode): T[];
  /**
   * 入れ物の中にある、ボタンやリンクなどの部品。標準の部品と、部品の role を付けて tabindex でフォーカスできるようにした要素で、開いた shadow root の中も含む。
   * 入れ物に付いた操作の処理が、中の部品のためのものかもしれないかを、見分けるために使う。
   */
  controlsIn(el: Element): HTMLElement[];
  /** root の中の、開いた shadow root をすべて返す。入れ子のものも含む。root 自身がホストなら、その shadow root も含む。 */
  openRoots(root?: ParentNode): ShadowRoot[];
  /**
   * selector() が返した文字列を要素に戻す。shadow root をまたぐ " >> " は CSS のセレクタではないので、
   * document.querySelector では解決できない。木ごとに、その木の中のセレクタで探す。
   */
  find(selector: string): Element | null;
  /**
   * 描かれる木 (flat tree) での子。開いた shadow root のある要素は shadow root の中を、shadow root の中の slot は割り当てられた要素を返す。
   * slot に入らない light DOM の子は描かれないので、含まれない。
   */
  flatChildren(node: Node): Node[];
  /** root の中のテキストノードを、描かれる木の順に返す。 */
  textNodes(root: Node): Text[];
  /** 描かれる木で、テキストノードを持つ要素。slot に入った文字は slot、shadow root の直下の文字はホストを返す。親の要素を返すと、部品の中の見出しに入った文字を、見出しの外の文字と取り違える。 */
  textOwner(node: Node): Element | null;
  /** ノードを受け持つ要素。要素は自身、shadow root はホスト、文字は textOwner と同じ。変化の記録 (MutationRecord) の対象を、要素に直すために使う。 */
  ownerOf(node: Node): Element | null;
  /** 描かれる木での親。slot に入った要素は slot、shadow root の直下の要素はホスト。 */
  flatParent(el: Element): Element | null;
  /** 描かれる木での closest。要素自身から外側へ、shadow root の境界を越えてたどる。 */
  flatClosest(el: Element, selector: string): Element | null;
  /** 描かれる木で、outer が inner を含むか。同じ要素のときも true。 */
  flatContains(outer: Element, inner: Element): boolean;
  /**
   * 描かれる木での親に加えて、iframe の中の文書の根からは、その iframe 要素へ出る。
   * iframe の中の要素は別の realm のもので、instanceof は常に false になる。iframe の中も扱うときは、flatParent ではなくこれを使う。
   */
  pageParent(node: Node): Node | null;
  /** リンクの行き先の URL。リンクでないか、URL として読めなければ null。SVG の a の href は文字列ではないので、文書の基準 URL で解決する。 */
  hrefOf(el: Element): string | null;
  /** 画面の点でいちばん手前にある要素。開いた shadow root の中までたどる。document.elementFromPoint は、いちばん外側のホストを返す。 */
  hitAt(x: number, y: number): Element | null;
}

export function installDom(): void {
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
  const ownerOf = (node: Node): Element | null => (node instanceof Element ? node : node instanceof ShadowRoot ? node.host : textOwner(node));
  const flatParent = (el: Element): Element | null => el.assignedSlot ?? textOwner(el);
  const flatClosest = (el: Element, wanted: string): Element | null => {
    for (let cur: Element | null = el; cur; cur = flatParent(cur)) if (cur.matches(wanted)) return cur;
    return null;
  };
  const flatContains = (outer: Element, inner: Element): boolean => {
    for (let cur: Element | null = inner; cur; cur = flatParent(cur)) if (cur === outer) return true;
    return false;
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

  const openRoots = (root: ParentNode = document): ShadowRoot[] => {
    const own = root instanceof Element ? root.shadowRoot : null;
    return [...(own ? [own, ...openRoots(own)] : []), ...queryAll("*", root).flatMap((el) => el.shadowRoot ?? [])];
  };
  const controlsIn = (el: Element): HTMLElement[] => {
    // SVG のリンクは、xlink:href でもリンクになる。
    const NATIVE = 'a[*|href], button, input, select, textarea, summary, details, label, option, audio[controls], video[controls], [contenteditable]:not([contenteditable="false" i])';
    const ROLES = ["button", "checkbox", "combobox", "link", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "radio", "searchbox", "slider", "spinbutton", "switch", "tab", "textbox", "treeitem"];
    const wanted = [NATIVE, ...ROLES.map((role) => `[role~="${role}" i][tabindex]`)].join(", ");
    return [...(el.shadowRoot ? queryAll<HTMLElement>(wanted, el.shadowRoot) : []), ...queryAll<HTMLElement>(wanted, el)];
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

  const hrefOf = (el: Element): string | null => {
    if (el instanceof HTMLAnchorElement || el instanceof HTMLAreaElement) return el.href;
    return el instanceof SVGAElement ? (URL.parse(el.href.baseVal, document.baseURI)?.href ?? null) : null;
  };
  const hitAt = (x: number, y: number): Element | null => {
    let hit = document.elementFromPoint(x, y);
    while (hit?.shadowRoot) {
      const inner = hit.shadowRoot.elementFromPoint(x, y);
      // 中に何もない点では、外側の要素が返ることがある。外へ戻ると、同じところを回り続ける。
      if (!inner || inner === hit || !(hit.shadowRoot.contains(inner) || hit.contains(inner))) break;
      hit = inner;
    }
    return hit;
  };
  const pageParent = (node: Node): Node | null => {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as Element;
      if (el.assignedSlot) return el.assignedSlot;
      if (el.parentElement) return el.parentElement;
    }
    const parent = node.parentNode;
    if (!parent) return null;
    if (parent.nodeType === Node.DOCUMENT_FRAGMENT_NODE && "host" in parent) return (parent as ShadowRoot).host;
    if (parent.nodeType === Node.DOCUMENT_NODE) return (parent as Document).defaultView?.frameElement ?? null;
    return null;
  };

  const dom: KikoriDom = {
    selector,
    byId(from, id) {
      if (!id) return null;
      const root = from.getRootNode();
      return root instanceof ShadowRoot || root instanceof Document ? root.getElementById(id) : document.getElementById(id);
    },
    queryAll,
    openRoots,
    controlsIn,
    find,
    flatChildren,
    textNodes,
    textOwner,
    ownerOf,
    flatParent,
    flatClosest,
    flatContains,
    pageParent,
    hrefOf,
    hitAt,
  };
  window.__kikori = dom as unknown as typeof window.__kikori;
}
