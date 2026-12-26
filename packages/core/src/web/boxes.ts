import type { KikoriDom } from "./dom.js";

/**
 * 要素が見えるか、祖先に切り取られるか、操作できるかを決める、ただ 1 つの場所。window.__kikori に足す。
 *
 * 切り取りは、包含ブロックの連なりがその箱を通る子孫だけに効く (CSS 2 の 11.1.1、CSS Overflow)。検査ごとにたどり方を書くと、
 * 同じ要素が、ある検査では見え、別の検査では見えないことになる。決め方を変えるときは、ここだけを直す。
 * test/enclosure-table.test.ts が、囲み方と検査の組み合わせで、結果が変わらないことを確かめる。
 *
 * installBoxes はブラウザ側で文字列化されて実行されるため、外側の変数を参照してはいけない。
 */

/** 要素の文字を切り取るか、スクロールさせる箱 */
export interface Clipper {
  el: Element;
  box: DOMRect;
  x: boolean;
  y: boolean;
}

export interface KikoriBoxes {
  isVisible(el: Element): boolean;
  /** inert の中にあり、ポインタでもキーボードでも操作できないか。inert の中は、支援技術にも伝わらない (HTML の inert)。 */
  isInert(el: Element): boolean;
  /** inert か aria-hidden="true" の中にあり、支援技術に伝わらないか。 */
  isUnexposed(el: Element): boolean;
  /**
   * cover が、その下にある target を塗りつぶして隠すか。cover から、target を含む祖先の手前までをたどり、
   * 透けない背景色、背景画像、画像や動画などの要素があり、全体の不透明度が半分以上あるときに true。
   * 当たり判定 (elementFromPoint) は、背景のない透明な要素にも当たるので、それだけでは隠れているとは言えない。
   */
  paintsOver(cover: Element, target: Element): boolean;
  /** 色の不透明度。0 から 1。読めない書き方は 1 とする。 */
  alphaOf(color: string): number;
  /** 相対輝度 (WCAG の定義)。成分は 0 から 255 で、端数もある。Node 側の pixels.ts と同じ式を、ページの中で使う。 */
  luminance(r: number, g: number, b: number): number;
  /** 固定配置の要素の包含ブロックになるか。transform などを持つ要素は、絶対配置と固定配置の両方の包含ブロックになる (CSS Transforms、Filter Effects、CSS Containment)。 */
  holdsFixed(style: CSSStyleDeclaration): boolean;
  /**
   * contain: paint (strict と content も paint を含む) の箱か。この箱は、中身を両方の向きで、overflow: clip と同じく padding の箱で切り取る。
   * inline の要素、セル以外の表の内部の要素、ルビの要素には効かない (CSS Containment の paint containment)。
   * https://www.w3.org/TR/css-contain-2/#paint-containment
   */
  paintContains(style: CSSStyleDeclaration): boolean;
  /**
   * 要素自身か祖先の切り取りで、中身が 1px 以下しか残らず、見えないか。1px の箱でも、何も切り取らなければ、中身は見えるので数えない。
   * overflow は包含ブロックの連なりだけに効き、clip と clip-path は、すべての祖先のものが効く。
   */
  cutAway(el: Element): boolean;
  /** 要素の文字を切り取るか、スクロールさせる箱。内側から順に並べる。スクロールする箱の外へ出た文字は、描かれていないので、ほかの文字とは重ならない。 */
  clippers(el: Element): Clipper[];
  /** 文字の矩形が、祖先の overflow: hidden / clip の外にはみ出しているか。ビューポートの外の文字は、切れたとはみなさない。 */
  isClipped(el: Element, rect: DOMRect): boolean;
  /**
   * 見えないように切り取った要素か。スクリーンリーダー向けに隠したスキップリンク (Bootstrap の .sr-only など) は、
   * 画面に押せる範囲がないので、ターゲットにも、隣の部品にも数えない。フォーカスを受けると見えるものは、見えている間だけが対象になる。
   * 次のどれかにあたれば、切り取ったとみなす。
   * - 要素の箱が、どちらかの向きで 1px 以下 (isClipped が除く、1px の箱と同じ考え方)
   * - 要素か祖先の clip (絶対配置の要素に効く) が、1px 以下の範囲しか残さない
   * - 要素か祖先の clip-path: inset() が、1px 以下の範囲しか残さない
   * - 祖先が overflow: hidden か clip で、その箱が 1px 以下
   */
  hiddenByClip(node: Element): boolean;
  /**
   * 祖先の overflow: hidden か clip、または contain: paint に切り取られずに残る部分。1px 以下しか残らなければ null。
   * 祖先の外にはみ出した部分は描かれず、ポインターも届かないので、押せる範囲に入らない (Understanding 2.5.8 は、押せる範囲を測る)。
   * スライドを overflow: hidden のトラックに並べるカルーセルで、見えていないスライドのリンクがこれにあたる。
   * - 切り取るのは、その向きの overflow が hidden か clip の祖先と、その向きの overflow が visible で contain: paint の祖先の、padding の箱。
   * - 絶対配置の要素は、包含ブロックの外側の祖先にだけ切り取られる。固定配置の要素も同じで、transform などがなければビューポートが包含ブロックになる。
   * - auto か scroll の祖先の中は、スクロールすれば届くので、その向きでは、そこから外側の祖先で切り取らない。
   * - html の overflow は、ビューポートに移る。html が visible なら、body の overflow もビューポートに移るので、どちらでも切り取らない。
   * 見落とした包含ブロックがあれば、切り取らずに数える。これは変更の前と同じ扱いになる。
   */
  visiblePart(node: Element, rect: DOMRect, from?: { position: string; start: Element }): DOMRect | null;
  /**
   * 切り抜きで、文字が見えなくなっているか。sr-only や visually-hidden のクラスは、1px の箱と overflow: hidden、
   * clip: rect(0 0 0 0)、clip-path: inset(50%) で、支援技術には読ませたまま画面から消す (WCAG の技術 C7)。
   * isVisible は箱の大きさが 0 でないかだけを見るので、こうした文字を見えているものとして扱う。
   * 要素の箱ではなく、中の文字の範囲の矩形を、祖先の切り抜きと重ねて、残る幅か高さが 1px 以下なら見えないとする。
   */
  textHiddenByClip(el: Element): boolean;
}

export function installBoxes(): void {
  const { flatChildren, flatClosest, flatContains, flatParent } = window.__kikori as KikoriDom;

  const isVisible = (el: Element): boolean => {
    const style = getComputedStyle(el);
    // visibility と display: none は、箱の有無より先に見る。display: contents は箱を持たないが、中身は見える (CSS Display)。
    if (style.visibility !== "visible" || style.display === "none") return false;
    if (style.display === "contents") {
      // opacity: 0 の祖先の中では、中身も見えない。祖先 (shadow root のホストを越えた先を含む) をたどる。
      // opacity は継承されず、箱のない display: contents の要素には効かない (CSS Color 4、CSS Display)。要素自身と、display: contents の祖先の opacity は数えない。
      for (let cur: Element | null = el; cur; cur = flatParent(cur)) {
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

  const isInert = (el: Element): boolean => flatClosest(el, "[inert]") !== null;
  const isUnexposed = (el: Element): boolean => flatClosest(el, "[inert], [aria-hidden='true']") !== null;

  const alphaOf = (color: string): number =>
    color === "transparent" ? 0 : Number(/^rgba\(.*,\s*([\d.]+)\)$/.exec(color)?.[1] ?? /\/\s*([\d.]+)\)$/.exec(color)?.[1] ?? 1);

  const luminance = (r: number, g: number, b: number): number => {
    const linear = (value: number): number => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4);
    return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  };

  const paintsOver = (cover: Element, target: Element): boolean => {
    let opacity = 1;
    let solid = false;
    for (let cur: Element | null = cover; cur && !flatContains(cur, target); cur = flatParent(cur)) {
      const style = getComputedStyle(cur);
      opacity *= Number(style.opacity);
      if (solid) continue;
      if (alphaOf(style.backgroundColor) >= 0.5 || style.backgroundImage !== "none" || cur.matches("img, picture, video, canvas, svg, iframe, object, embed")) solid = true;
    }
    return solid && opacity >= 0.5;
  };

  const isClipping = (value: string): boolean => value === "hidden" || value === "clip";
  const isScrolling = (value: string): boolean => value === "auto" || value === "scroll";

  const holdsFixed = (style: CSSStyleDeclaration): boolean =>
    style.transform !== "none" ||
    style.perspective !== "none" ||
    style.filter !== "none" ||
    (style.backdropFilter ?? "none") !== "none" ||
    /paint|layout|strict|content/.test(style.contain) ||
    // content-visibility の auto と hidden は、layout containment もかける。計算値の contain には現れない。
    /^(auto|hidden)$/.test(style.contentVisibility ?? "") ||
    /transform|perspective|filter/.test(style.willChange);

  const paintContains = (style: CSSStyleDeclaration): boolean =>
    // content-visibility の auto と hidden も、paint containment をかける (CSS Containment の content-visibility)。計算値の contain には現れない。
    (/\b(paint|strict|content)\b/.test(style.contain) || /^(auto|hidden)$/.test(style.contentVisibility ?? "")) &&
    !/^(inline|contents|none|ruby|ruby-base|ruby-text|ruby-base-container|ruby-text-container)$|^table-(row|row-group|header-group|footer-group|column|column-group)$/.test(style.display);

  /** この向きで、箱が中身を切り取るか。contain: paint の箱は、overflow が visible の向きでも切り取る。auto と scroll の向きは、スクロールで届くので含めない。 */
  const cutsX = (style: CSSStyleDeclaration): boolean => isClipping(style.overflowX) || (style.overflowX === "visible" && paintContains(style));
  const cutsY = (style: CSSStyleDeclaration): boolean => isClipping(style.overflowY) || (style.overflowY === "visible" && paintContains(style));
  /** 切り取る箱の外側に、描いてよい余白 (CSS Overflow 4 の overflow-clip-margin)。hidden には効かない。 */
  const clipMargin = (style: CSSStyleDeclaration, overflow: string): number => (overflow === "hidden" ? 0 : Number(/([\d.]+)px/.exec(style.getPropertyValue("overflow-clip-margin"))?.[1] ?? 0));

  /**
   * start から外へ、切り取りうる箱を順に返す。position は、start の内側にある要素の position で、なければ start 自身から始める。
   * - 絶対配置の要素は、位置を決めた祖先 (position が static でないか、transform などを持つ祖先) に着くまで、間の祖先に切り取られない。
   * - 固定配置の要素は、transform などを持つ祖先に着くまで、間の祖先に切り取られない。なければビューポートが包含ブロックになる。
   * - display: contents の要素は箱を持たず、包含ブロックにもならない。inline の箱には overflow が効かない (CSS Display、CSS Overflow)。
   * - html の overflow は、ビューポートに移る。html が visible なら、body の overflow もビューポートに移るので、そこで止める。
   */
  const boxesAround = function* (start: Element | null, position: string | null): Generator<{ el: Element; style: CSSStyleDeclaration }> {
    const root = getComputedStyle(document.documentElement);
    const rootOverflowVisible = root.overflowX === "visible" && root.overflowY === "visible";
    for (let cur = start; cur; cur = flatParent(cur)) {
      if (cur === document.documentElement || (cur === document.body && rootOverflowVisible)) return;
      const style = getComputedStyle(cur);
      if (style.display === "contents") continue;
      if (position === "absolute" && style.position === "static" && !holdsFixed(style)) continue;
      if (position === "fixed" && !holdsFixed(style)) continue;
      position = style.position;
      if (style.display !== "inline") yield { el: cur, style };
    }
  };

  const clippers = (el: Element): Clipper[] => {
    const found: Clipper[] = [];
    for (const { el: cur, style } of boxesAround(el, null)) {
      const [x, y] = [style.overflowX, style.overflowY].map((value) => isClipping(value) || isScrolling(value)) as [boolean, boolean];
      if (x || y) found.push({ el: cur, box: cur.getBoundingClientRect(), x, y });
    }
    return found;
  };

  const isClipped = (el: Element, rect: DOMRect): boolean => crossesClip(el, rect) && !cutAway(el);
  /** overflow で切り取る箱から、はみ出しているか。contain: paint だけが切り取る箱は、reflow.ts が別の理由 (paintClipped) で要確認にするので、ここでは数えない。 */
  const crossesClip = (el: Element, rect: DOMRect): boolean => {
    let checkX = true;
    let checkY = true;
    for (const { el: cur, style } of boxesAround(el, null)) {
      const box = cur.getBoundingClientRect();
      // 切り取らない 1px 以下の箱 (高さ 0 の囲みなど) は、中身がはみ出して見えているので、止まらずに外側の祖先を見る。
      // 中身を切り取って画面から消す 1px の箱 (sr-only など) は、isClipped が cutAway で除く。
      if (box.width <= 1 || box.height <= 1) {
        if (isScrolling(style.overflowX)) checkX = false;
        if (isScrolling(style.overflowY)) checkY = false;
        if (!checkX && !checkY) return false;
        continue;
      }
      if (checkX) {
        const slack = 1 + clipMargin(style, style.overflowX);
        if (isClipping(style.overflowX) && (rect.right > box.right + slack || rect.left < box.left - slack)) return true;
        if (isScrolling(style.overflowX)) checkX = false;
      }
      if (checkY) {
        const slack = 1 + clipMargin(style, style.overflowY);
        if (isClipping(style.overflowY) && (rect.bottom > box.bottom + slack || rect.top < box.top - slack)) return true;
        if (isScrolling(style.overflowY)) checkY = false;
      }
      if (!checkX && !checkY) return false;
    }
    return false;
  };

  /** 長さの指定を px に直す。% は基準の長さに対する割合。読めなければ null。 */
  const lengthOf = (value: string, base: number): number | null => {
    const number = parseFloat(value);
    if (Number.isNaN(number)) return null;
    return value.trim().endsWith("%") ? (number / 100) * base : number;
  };
  /** clip: rect(上, 右, 下, 左)。absolute か fixed の要素だけに効く (CSS 2.2 の 11.1.2)。どれも箱の左上からの位置で、auto は null。 */
  const clipRectOf = (style: CSSStyleDeclaration): (number | null)[] | null => {
    const rect = /^rect\((.*)\)$/.exec(style.clip);
    if (!rect || (style.position !== "absolute" && style.position !== "fixed")) return null;
    return rect[1]!.split(/\s*,\s*|\s+/).map((part) => (part === "auto" ? null : parseFloat(part)));
  };
  /** clip-path: inset(上 右 下 左 round ...) で、箱の各辺から内へ切る長さ。値の数が少ないときは、margin と同じ規則で補う。round の角は見ない (CSS Masking 1)。 */
  const insetOf = (style: CSSStyleDeclaration, box: DOMRect): (number | null)[] | null => {
    const inset = /^inset\(([^)]*)\)/.exec(style.clipPath);
    if (!inset) return null;
    const [top = "0", right = top, bottom = top, left = right] = inset[1]!.split(/\s+round\s+/)[0]!.trim().split(/\s+/);
    return [lengthOf(top, box.height), lengthOf(right, box.width), lengthOf(bottom, box.height), lengthOf(left, box.width)];
  };

  const hiddenByClip = (node: Element): boolean => {
    const own = node.getBoundingClientRect();
    return own.width <= 1 || own.height <= 1 || cutAway(node);
  };
  const cutAway = (node: Element): boolean => {
    for (const { el: cur, style } of boxesAround(node, null)) {
      const box = cur.getBoundingClientRect();
      if ((cutsX(style) && box.width + clipMargin(style, style.overflowX) <= 1) || (cutsY(style) && box.height + clipMargin(style, style.overflowY) <= 1)) return true;
    }
    for (let cur: Element | null = node; cur; cur = flatParent(cur)) {
      const style = getComputedStyle(cur);
      // display: contents の要素は箱を持たない。clip も clip-path も効かないので、切り取りに数えない (CSS Display)。
      if (style.display === "contents" || (style.clip === "auto" && style.clipPath === "none")) continue;
      const box = cur.getBoundingClientRect();
      if (style.clipPath !== "none" && (box.width <= 1 || box.height <= 1)) return true;
      const rect = clipRectOf(style);
      if (rect) {
        const [top, right, bottom, left] = rect;
        if ((right ?? box.width) - (left ?? 0) <= 1 || (bottom ?? box.height) - (top ?? 0) <= 1) return true;
      }
      const inset = insetOf(style, box);
      if (inset && inset.every((length) => length !== null)) {
        const [top, right, bottom, left] = inset as [number, number, number, number];
        if (box.width - left - right <= 1 || box.height - top - bottom <= 1) return true;
      }
    }
    return false;
  };

  const visiblePart = (node: Element, rect: DOMRect, from?: { position: string; start: Element }): DOMRect | null => {
    let { left, top, right, bottom } = rect;
    let clipX = true;
    let clipY = true;
    // 疑似要素の範囲は、疑似要素の position で、その要素自身から切り取りを調べる。
    const position = from?.position ?? getComputedStyle(node).position;
    for (const { el: cur, style } of boxesAround(from ? from.start : flatParent(node), position)) {
      const box = cur.getBoundingClientRect();
      // padding の箱は、枠の内側。拡大や縮小のかかった祖先では、枠の太さも同じ割合で変わる。
      // offsetWidth と offsetHeight は整数に丸めた値なので、端数のある大きさの箱では比が 1 から少しずれる。そのずれは拡大とみなさない。
      const html = cur instanceof HTMLElement ? cur : null;
      const scaleOf = (rendered: number, layout: number | undefined): number => {
        const scale = layout ? rendered / layout : 1;
        return Math.abs(scale - 1) < 0.02 ? 1 : scale;
      };
      const scaleX = scaleOf(box.width, html?.offsetWidth);
      const scaleY = scaleOf(box.height, html?.offsetHeight);
      if (clipX && cutsX(style)) {
        const margin = clipMargin(style, style.overflowX) * scaleX;
        left = Math.max(left, box.left + parseFloat(style.borderLeftWidth) * scaleX - margin);
        right = Math.min(right, box.right - parseFloat(style.borderRightWidth) * scaleX + margin);
      } else if (style.overflowX === "auto" || style.overflowX === "scroll") clipX = false;
      if (clipY && cutsY(style)) {
        const margin = clipMargin(style, style.overflowY) * scaleY;
        top = Math.max(top, box.top + parseFloat(style.borderTopWidth) * scaleY - margin);
        bottom = Math.min(bottom, box.bottom - parseFloat(style.borderBottomWidth) * scaleY + margin);
      } else if (style.overflowY === "auto" || style.overflowY === "scroll") clipY = false;
      if (right - left <= 1 || bottom - top <= 1) return null;
      if (!clipX && !clipY) break;
    }
    return left === rect.left && top === rect.top && right === rect.right && bottom === rect.bottom ? rect : new DOMRect(left, top, right - left, bottom - top);
  };

  const textHiddenByClip = (el: Element): boolean => {
    const range = document.createRange();
    range.selectNodeContents(el);
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const r of range.getClientRects()) {
      if (r.width === 0 || r.height === 0) continue;
      left = Math.min(left, r.left);
      top = Math.min(top, r.top);
      right = Math.max(right, r.right);
      bottom = Math.max(bottom, r.bottom);
    }
    // 文字の矩形がないものは、ここでは決めない (箱のない要素は isVisible が見る)。
    if (left === Infinity) return false;
    // 見るのは切り取る向きだけ。auto と scroll の外にある文字は、利用者がスクロールすれば見える。
    for (const { el: cur, style } of boxesAround(el, null)) {
      const box = cur.getBoundingClientRect();
      if (cutsX(style)) {
        const margin = clipMargin(style, style.overflowX);
        left = Math.max(left, box.left - margin);
        right = Math.min(right, box.right + margin);
      }
      if (cutsY(style)) {
        const margin = clipMargin(style, style.overflowY);
        top = Math.max(top, box.top - margin);
        bottom = Math.min(bottom, box.bottom + margin);
      }
    }
    // clip と clip-path は、位置の基準によらず、子孫をすべて切る。
    for (let cur: Element | null = el; cur; cur = flatParent(cur)) {
      const style = getComputedStyle(cur);
      if (style.display === "contents") continue;
      const box = cur.getBoundingClientRect();
      const rect = clipRectOf(style);
      if (rect) {
        const [t, r, b, l] = rect;
        if (t != null) top = Math.max(top, box.top + t);
        if (r != null) right = Math.min(right, box.left + r);
        if (b != null) bottom = Math.min(bottom, box.top + b);
        if (l != null) left = Math.max(left, box.left + l);
      }
      const inset = insetOf(style, box);
      if (inset) {
        top = Math.max(top, box.top + (inset[0] ?? 0));
        right = Math.min(right, box.right - (inset[1] ?? 0));
        bottom = Math.min(bottom, box.bottom - (inset[2] ?? 0));
        left = Math.max(left, box.left + (inset[3] ?? 0));
      }
    }
    return right - left <= 1 || bottom - top <= 1;
  };

  const boxes: KikoriBoxes = { isVisible, isInert, isUnexposed, paintsOver, alphaOf, luminance, holdsFixed, paintContains, cutAway, clippers, isClipped, hiddenByClip, visiblePart, textHiddenByClip };
  Object.assign(window.__kikori, boxes);
}
