/**
 * ページ内で使う共通関数。page.evaluate に渡して window.__kikori に登録する。
 * この関数はブラウザ側で文字列化されて実行されるため、外側の変数を参照してはいけない。
 */

import type { KikoriBoxes } from "./boxes.js";
import type { KikoriDom } from "./dom.js";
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

/** 要素をたどる関数は dom.ts、見えるかを決める関数は boxes.ts、文字と名前を読む関数は readers.ts が、それぞれ足す。 */
export interface KikoriHelpers extends KikoriDom, KikoriBoxes, KikoriReaders {
  describe(el: Element): ElementInfo;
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
  textElement(index: number): Element | undefined;
  textElements: Element[];
  /**
   * 利用者が値を入力または選択する、見えていて操作できる欄。ボタンの類は含めない。
   * 欄そのものが見えなくても、結び付いたラベルが見えていれば含める (見た目を作り変えたチェックボックスなど)。
   */
  inputFields(): Element[];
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
  const { clippers, flatChildren, flatContains, hostParent, isClipped, isVisible, queryAll, selector, textOwner } = window.__kikori;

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

  // 秘密の決まりは secrets.ts に集めてある。
  const holdsSecret = (el: Element): boolean => window.__kikoriSecrets!.holdsSecret(el);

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

  /** outer が inner を含むか。shadow root をまたいで、host の中身も含むとみなす。 */
  const containsAcross = (outer: Element, inner: Element): boolean => {
    for (let cur: Element | null = inner; cur; cur = hostParent(cur)) if (cur === outer) return true;
    return false;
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
    for (let cur: Element | null = el; cur; cur = hostParent(cur)) {
      const style = getComputedStyle(cur);
      if (style.display === "contents") continue;
      if (style.display !== "inline") return inline ? cur : null;
      if (style.position !== "static" || style.float !== "none") return null;
      inline = true;
    }
    return null;
  };

  const helpers: Omit<KikoriHelpers, keyof KikoriDom | keyof KikoriBoxes | keyof KikoriReaders> = {
    describe,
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
      for (let cur: Element | null = el ?? null; cur; cur = hostParent(cur)) {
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
        for (let cur: Element | null = helpers.textElements[index] ?? null; cur; cur = hostParent(cur)) if (/fixed|sticky/.test(getComputedStyle(cur).position)) return cur;
        return null;
      };
      return layer(a) !== layer(b);
    },
    textElement(index) {
      return helpers.textElements[index];
    },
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
  Object.assign(window.__kikori, helpers);
  // 記憶した要素は、この後も helpers に入れ替えて入る。window.__kikori からも同じものが読めるようにする。
  for (const key of ["textElements", "textTruncated"] as const)
    Object.defineProperty(window.__kikori, key, { get: () => helpers[key], configurable: true });
}
