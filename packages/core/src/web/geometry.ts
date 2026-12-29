/**
 * 矩形の間隔、面積、重なりの計算。DOM を読まないので、ブラウザなしで試せる。
 * 要素の箱を集めるのは検査の側で、集めた箱が基準に届くかの計算は、ここだけに書く。
 */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
export interface Point {
  x: number;
  y: number;
}
/** ターゲットの押せる範囲の 1 つ。radii は、左上、右上、右下、左下の角の丸み (横と縦の半径)。なければ四角い。 */
export interface Part extends Box {
  radii?: readonly Point[];
}

export interface GeometryTools {
  centerOf(box: Box): Point;
  /** すべてを囲む矩形。箱が 1 つもなければ null。 */
  union(boxes: readonly Box[]): (Box & { width: number; height: number }) | null;
  /** 2 つの矩形の間の距離。接しているか、重なっていれば 0。 */
  gapBetween(a: Box, b: Box): number;
  /**
   * ターゲットの間隔が足りないか (2.5.8 の Spacing の例外)。target の中心に置いた直径 min の円が、相手に重なるかで決める。
   * 相手も min に届かなければ、相手の円との重なりを見る。parts は相手の押せる範囲で、折り返したリンクでは行ごとの、ラベルのある欄ではラベルと欄の矩形になる。
   * split は、相手の全体を囲む箱だけが min に届き、押せる範囲は届かないとき。相手の円と、押せる範囲の両方を見る。
   */
  crowds(target: Box, other: Box, parts: readonly Part[], min: number, split?: boolean): boolean;
  /** 箱を合わせた範囲の中に、1 辺が side の正方形が収まるか (Understanding 2.5.8 の「すき間のない 24 × 24px」)。 */
  holdsSquare(boxes: readonly Box[], side: number): boolean;
  /** border-radius の計算値 4 つ (左上から時計回り) を、箱の角の丸みに直す。隣り合う丸みが辺より長ければ、CSS と同じ比で縮める。 */
  cornerRadii(box: Box, corners: readonly string[]): Point[];
  /** 2 つの矩形が重なる横の長さと縦の長さ。離れていれば、離れた分だけ負になる。 */
  overlapX(a: Box, b: Box): number;
  overlapY(a: Box, b: Box): number;
  /** 2 つの矩形が、縦にも横にも px を超えて重なるか */
  overlapsBy(a: Box, b: Box, px: number): boolean;
  /**
   * 欄のそばにある文章、アイコン、ボタンが、その欄のものと言えるか (3.3.2)。run は、隣り合う欄のまとまりの左端と右端。
   * others は、まとまりの外にある欄。文章と欄を合わせた範囲にほかの欄があれば、その文章はほかの欄のものとみなす。
   */
  cuesField(cue: Box, kind: "text" | "button" | "icon", field: Box, run: { left: number; right: number }, others: readonly Box[], limits: { nearPx: number; iconPx: number }): boolean;
  /** 直径 min の円が、どれかの範囲に重なるか。丸い角の外側は、範囲に含めない。 */
  circleReaches(center: Point, boxes: readonly Part[], min: number): boolean;
  /** 縁のすぐ内側に引いた太さ 2px の線の面積 (2.4.13)。radii は 4 つの角の丸み。 */
  bandArea(width: number, height: number, radii: readonly number[]): number;
  /**
   * フォーカスのない部品の、太さ 2px の外周の面積 (2.4.13)。fragments は行や段で分かれた箱。分かれていなければ box を使う。
   * width と height は、1 行に並べた形の大きさ。corners は border-radius の計算値 4 つ。
   */
  perimeterArea(box: Box, fragments: readonly Box[], corners: readonly string[]): { width: number; height: number; area: number };
  /** 中身の範囲だけを部品と見たときの、太さ 2px の外周の面積。段で分かれていれば、段ごとの範囲を 1 つに戻す。中身がなければ null。 */
  contentsArea(contents: readonly Box[], fragments: readonly Box[]): number | null;
  /** 文字の矩形を行の高さに縮めた上端と下端。行の高さが読めなければ、そのまま返す。 */
  lineBand(top: number, bottom: number, lineHeight: string): [number, number];
  /** 文字の中心の位置を、行の高さの半分より離れたら別の行として数えた、行の数 */
  countLines(positions: readonly number[], lineHeight: number): number;
}

declare global {
  interface Window {
    __kikoriGeometry: GeometryTools;
  }
  var __kikoriGeometry: GeometryTools;
}

/** Node とブラウザの両方で実行する。ブラウザ側では文字列にして渡すので、外側の変数は参照できない。 */
export function installGeometry(): void {
  const centerOf: GeometryTools["centerOf"] = (box) => ({ x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 });
  const union: GeometryTools["union"] = (boxes) => {
    if (boxes.length === 0) return null;
    const left = Math.min(...boxes.map((box) => box.left));
    const top = Math.min(...boxes.map((box) => box.top));
    const right = Math.max(...boxes.map((box) => box.right));
    const bottom = Math.max(...boxes.map((box) => box.bottom));
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  };
  const gapBetween: GeometryTools["gapBetween"] = (a, b) =>
    Math.hypot(Math.max(0, a.left - b.right, b.left - a.right), Math.max(0, a.top - b.bottom, b.top - a.bottom));

  const overlapX: GeometryTools["overlapX"] = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const overlapY: GeometryTools["overlapY"] = (a, b) => Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  const overlapsBy: GeometryTools["overlapsBy"] = (a, b, px) => overlapX(a, b) > px && overlapY(a, b) > px;

  const cuesField: GeometryTools["cuesField"] = (cue, kind, field, run, others, { nearPx, iconPx }) => {
    const sameRow = overlapY(cue, field) > 0;
    // アイコンは、同じ行で、欄に重なるか、すぐ隣にあるものだけを数える。
    if (kind === "icon") return sameRow && cue.left < field.right + iconPx && cue.right > field.left - iconPx;
    const horizontal = sameRow && (cue.right <= field.left + 2 || cue.left >= field.right - 2);
    const vertical = !horizontal && overlapX(cue, field) > 0 && (cue.bottom <= field.top + 2 || cue.top >= field.bottom - 2);
    // ボタンは、同じ行で隣にあるものだけを数える。フォームの下の送信ボタンは、どの欄のことかを示さない。
    if (!horizontal && (!vertical || kind === "button")) return false;
    // 横の距離は、隣り合う欄のまとまりの端から測る。
    const gap = horizontal ? Math.max(cue.left - run.right, run.left - cue.right, 0) : Math.max(cue.top - field.bottom, field.top - cue.bottom);
    if (gap > nearPx) return false;
    const both = union([cue, field])!;
    return !others.some((o) =>
      horizontal
        ? o.left >= Math.min(cue.right, field.right) - 2 && o.right <= Math.max(cue.left, field.left) + 2 && overlapY(o, both) > 0
        : o.top >= Math.min(cue.bottom, field.bottom) - 2 && o.bottom <= Math.max(cue.top, field.top) + 2 && overlapX(o, both) > 0,
    );
  };

  const px = (part: string, base: number): number => (part.endsWith("%") ? (parseFloat(part) / 100) * base : parseFloat(part)) || 0;
  const cornerRadii: GeometryTools["cornerRadii"] = (box, corners) => {
    const [width, height] = [box.right - box.left, box.bottom - box.top];
    const radii = corners.map((value) => {
      const [first = "0", second = first] = value.split(" ");
      return { x: px(first, width), y: px(second, height) };
    });
    const [tl, tr, br, bl] = radii as [Point, Point, Point, Point];
    // https://www.w3.org/TR/css-backgrounds-3/#corner-overlap
    const shrink = Math.min(1, ...[[width, tl.x + tr.x], [width, bl.x + br.x], [height, tl.y + bl.y], [height, tr.y + br.y]].map(([side = 0, sum = 0]) => (sum > 0 ? side / sum : 1)));
    return radii.map(({ x, y }) => ({ x: x * shrink, y: y * shrink }));
  };
  /** 点から、だ円 (中心は原点、半径は rx と ry) までの距離。点は、だ円の外の、右下の側にある。近い点の角度を、2 分して探す。 */
  const gapToEllipse = (x: number, y: number, rx: number, ry: number): number => {
    let [low, high] = [0, Math.PI / 2];
    for (let i = 0; i < 40; i++) {
      const t = (low + high) / 2;
      const slope = (rx * Math.cos(t) - x) * -rx * Math.sin(t) + (ry * Math.sin(t) - y) * ry * Math.cos(t);
      if (slope < 0) low = t;
      else high = t;
    }
    return Math.hypot(rx * Math.cos(low) - x, ry * Math.sin(low) - y);
  };
  /** 点から、角の丸い矩形までの距離。中にあれば 0。 */
  const gapToPart = ({ x, y }: Point, part: Part): number => {
    const corners = part.radii ?? [];
    for (const [index, r] of corners.entries()) {
      if (r.x <= 0 || r.y <= 0) continue;
      const right = index === 1 || index === 2;
      const bottom = index >= 2;
      // 角の丸みの中心から、角へ向かう向きを正とした位置。
      const dx = right ? x - (part.right - r.x) : part.left + r.x - x;
      const dy = bottom ? y - (part.bottom - r.y) : part.top + r.y - y;
      if (dx <= 0 || dy <= 0) continue;
      return (dx / r.x) ** 2 + (dy / r.y) ** 2 <= 1 ? 0 : gapToEllipse(dx, dy, r.x, r.y);
    }
    return gapBetween({ left: x, right: x, top: y, bottom: y }, part);
  };
  const circleReaches: GeometryTools["circleReaches"] = (center, boxes, min) => boxes.some((box) => gapToPart(center, box) < min / 2);
  const crowds: GeometryTools["crowds"] = (target, other, parts, min, split = false) => {
    const c = centerOf(target);
    const o = centerOf(other);
    const circles = Math.hypot(c.x - o.x, c.y - o.y) < min;
    if (other.right - other.left < min || other.bottom - other.top < min) return circles;
    return circleReaches(c, [other], min) && ((split && circles) || circleReaches(c, parts, min));
  };
  const holdsSquare: GeometryTools["holdsSquare"] = (boxes, side) => {
    // 収まる正方形は、左と上へ寄せていくと、どれかの箱の左端と上端で止まる。そこだけを試す。slack は、小数の計算の誤差のための余裕。
    const slack = 0.01;
    const covered = (left: number, top: number): boolean => {
      const [right, bottom] = [left + side, top + side];
      const cuts = (from: number, to: number, edges: number[]): number[] => [...new Set([from, to, ...edges.filter((edge) => edge > from && edge < to)])].sort((a, b) => a - b);
      const xs = cuts(left, right, boxes.flatMap((box) => [box.left, box.right]));
      const ys = cuts(top, bottom, boxes.flatMap((box) => [box.top, box.bottom]));
      return xs.slice(1).every((x, i) => ys.slice(1).every((y, j) => boxes.some((box) => box.left <= xs[i]! + slack && box.right >= x - slack && box.top <= ys[j]! + slack && box.bottom >= y - slack)));
    };
    return boxes.some(({ left }) => boxes.some(({ top }) => covered(left, top)));
  };

  // Understanding は、長方形を 4h + 4w、角の丸い長方形を 4h + 4w - (16 - 4π)r としている。
  // 一方で、外周と呼べる最も小さい表示は、部品の縁のすぐ内側に引いた太さ 2px の実線だとも述べている。
  // その線の面積は、長方形なら 4h + 4w - 16 で、上の式より小さい。この線を不足と報告しないよう、こちらを基準にする。
  // 縁からさらに内側へ離れた太さ 2px の線は、これに届かない (Understanding の Figure 4)。
  // https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html
  const bandArea: GeometryTools["bandArea"] = (width, height, radii) => {
    if (width <= 4 || height <= 4) return width * height;
    // 角 1 つにつき、外側の丸みで欠ける面積から、内側の丸みで欠ける面積を引く。
    return 4 * width + 4 * height - 16 - (1 - Math.PI / 4) * radii.reduce((sum, r) => sum + r ** 2 - Math.max(r - 2, 0) ** 2, 0);
  };
  const cornerRadius = (value: string, width: number, height: number): number => {
    const [first = "0", second = first] = value.split(" ");
    // 楕円の角は、大きいほうの半径で丸い角とみなす。必要な面積を小さめに見積もることになる。
    return Math.min(Math.max(px(first, width), px(second, height)), Math.min(width, height) / 2);
  };
  /**
   * 行の長方形を合わせた形の、境界線の長さ。
   * 外周 (perimeter) の定義は、形の境界線と、1 行に並べた形を囲む長方形のうち、短いほうである。
   * 境界線には、行と行が接して共有する部分を含めない。
   * https://www.w3.org/TR/WCAG22/#dfn-perimeter
   * 何を部品の形と見るかは、見た目による (2.4.13 の注記 1)。行の間に隙間があっても、続く行はひとまとまりの形に見える。
   * ブラウザも、行ごとの枠が触れ合うと、まとめて外側の輪郭だけを描く。そこで、各行を次の行の上端まで伸ばして合わせる。
   */
  const boundaryLength = (fragments: readonly Box[]): number => {
    const tops = [...new Set(fragments.map((r) => r.top))].sort((a, b) => a - b);
    const lines = fragments.map((r) => ({ left: r.left, right: r.right, top: r.top, bottom: Math.max(r.bottom, tops.find((t) => t > r.top) ?? r.bottom) }));
    const xs = [...new Set(lines.flatMap((r) => [r.left, r.right]))].sort((a, b) => a - b);
    const ys = [...new Set(lines.flatMap((r) => [r.top, r.bottom]))].sort((a, b) => a - b);
    const filled = (i: number, j: number): boolean =>
      i >= 0 && j >= 0 && i < xs.length - 1 && j < ys.length - 1 && lines.some((r) => r.left <= xs[i]! && r.right >= xs[i + 1]! && r.top <= ys[j]! && r.bottom >= ys[j + 1]!);
    let length = 0;
    for (let i = 0; i < xs.length - 1; i++) {
      for (let j = 0; j < ys.length - 1; j++) {
        if (!filled(i, j)) continue;
        const [w, h] = [xs[i + 1]! - xs[i]!, ys[j + 1]! - ys[j]!];
        length += (filled(i - 1, j) ? 0 : h) + (filled(i + 1, j) ? 0 : h) + (filled(i, j - 1) ? 0 : w) + (filled(i, j + 1) ? 0 : w);
      }
    }
    return length;
  };
  const perimeterArea: GeometryTools["perimeterArea"] = (box, fragments, corners) => {
    const pieces = fragments.length > 1 ? fragments : [box];
    // ブラウザは要素の縁を画素の境目に合わせて描くので、描かれた幅と高さは端数の分だけ小さくなることがある。
    // 不足と報告しないよう、幅と高さは切り捨てて使う。
    // 行をまたいで折り返すリンクは、1 行に並べた形で測ってよい (minimum bounding box の定義)。
    const width = pieces.reduce((sum, r) => sum + Math.floor(r.right - r.left), 0);
    const height = Math.floor(Math.max(...pieces.map((r) => r.bottom - r.top)));
    const area = bandArea(width, height, corners.map((corner) => cornerRadius(corner, width, height)));
    if (pieces.length === 1) return { width, height, area };
    // 境界線のすぐ内側に引いた太さ 2px の線の面積は、つながった形 1 つにつき、長さの 2 倍より 16 小さい。
    // 形の数は行の数を超えないので、行の数で引いておく。画素の境目に合わせる端数の分として、1 行につき長さ 2px も引く。
    return { width, height, area: Math.min(area, Math.max(0, 2 * (boundaryLength(pieces) - 2 * pieces.length) - 16 * pieces.length)) };
  };
  const contentsArea: GeometryTools["contentsArea"] = (contents, fragments) => {
    const spans = (fragments.length > 1 ? fragments : [null]).flatMap((piece) => {
      const inside = contents.filter((r) => {
        const { x, y } = centerOf(r);
        return !piece || (x >= piece.left && x <= piece.right && y >= piece.top && y <= piece.bottom);
      });
      return union(inside) ?? [];
    });
    if (spans.length === 0) return null;
    return bandArea(Math.floor(Math.max(...spans.map((each) => each.width))), Math.floor(spans.reduce((sum, each) => sum + each.height, 0)), []);
  };

  const lineBand: GeometryTools["lineBand"] = (top, bottom, lineHeight) => {
    const over = Math.max(0, (bottom - top - (parseFloat(lineHeight) || Infinity)) / 2);
    return [top + over, bottom - over];
  };
  const countLines: GeometryTools["countLines"] = (positions, lineHeight) => {
    let lines = 0;
    let last = -Infinity;
    for (const position of [...positions].sort((a, b) => a - b)) {
      if (position - last > lineHeight / 2) lines++;
      last = position;
    }
    return lines;
  };

  globalThis.__kikoriGeometry = { centerOf, union, gapBetween, overlapX, overlapY, overlapsBy, cuesField, crowds, holdsSquare, cornerRadii, circleReaches, bandArea, perimeterArea, contentsArea, lineBand, countLines };
}

installGeometry();
export const geometry: GeometryTools = globalThis.__kikoriGeometry;
