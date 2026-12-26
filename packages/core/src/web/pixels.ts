import { inflateSync } from "node:zlib";

/** 画素の並び。1 画素は RGBA の 4 バイト。 */
export interface Bitmap {
  width: number;
  height: number;
  data: Uint8Array;
}

/**
 * ブラウザが撮ったスクリーンショット (PNG) を、画素の並びに戻す。
 * 対象は 8 ビットの RGB と RGBA で、インターレースのないものに限る。
 */
export function decodePng(png: Buffer): Bitmap {
  if (png.readUInt32BE(0) !== 0x89504e47) throw new Error("not a PNG");
  let width = 0;
  let height = 0;
  let channels = 0;
  const chunks: Buffer[] = [];
  for (let offset = 8; offset < png.length; ) {
    const length = png.readUInt32BE(offset);
    const type = png.toString("latin1", offset + 4, offset + 8);
    const body = png.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const colorType = body[9];
      if (body[8] !== 8 || (colorType !== 2 && colorType !== 6) || body[12] !== 0) throw new Error("unsupported PNG format");
      channels = colorType === 6 ? 4 : 3;
    } else if (type === "IDAT") {
      chunks.push(body);
    }
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(chunks));
  const stride = width * channels;
  const data = new Uint8Array(width * height * 4);
  let previous = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const line = new Uint8Array(raw.buffer, raw.byteOffset + y * (stride + 1) + 1, stride).slice();
    // 行ごとに掛かっているフィルターを外す。
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? line[x - channels]! : 0;
      const up = previous[x]!;
      const upLeft = x >= channels ? previous[x - channels]! : 0;
      let add = 0;
      if (filter === 1) add = left;
      else if (filter === 2) add = up;
      else if (filter === 3) add = (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        add = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      }
      line[x] = (line[x]! + add) & 0xff;
    }
    for (let x = 0; x < width; x++) {
      const from = x * channels;
      const to = (y * width + x) * 4;
      data[to] = line[from]!;
      data[to + 1] = line[from + 1]!;
      data[to + 2] = line[from + 2]!;
      data[to + 3] = channels === 4 ? line[from + 3]! : 255;
    }
    previous = line;
  }
  return { width, height, data };
}

export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 2 枚の画像を升目に区切って比べ、変化した升目に印を付ける。大きさは同じでなければならない。 */
function changedCells(a: Bitmap, b: Bitmap, cell: number, tolerance: number): { columns: number; rows: number; changed: Uint8Array } {
  const columns = Math.ceil(a.width / cell);
  const rows = Math.ceil(a.height / cell);
  const changed = new Uint8Array(columns * rows);
  for (let y = 0; y < a.height; y++) {
    for (let x = 0; x < a.width; x++) {
      const i = (y * a.width + x) * 4;
      if (Math.abs(a.data[i]! - b.data[i]!) > tolerance || Math.abs(a.data[i + 1]! - b.data[i + 1]!) > tolerance || Math.abs(a.data[i + 2]! - b.data[i + 2]!) > tolerance) {
        changed[Math.floor(y / cell) * columns + Math.floor(x / cell)] = 1;
        // この升目は変化したと分かったので、次の升目まで飛ばす。
        x = (Math.floor(x / cell) + 1) * cell - 1;
      }
    }
  }
  return { columns, rows, changed };
}

/**
 * 1 枚目と 2 枚目の違いのうち、もともと動き続けている部分を除いたものが残るかを返す。
 * moving には、同じ状態で続けて撮った 2 枚を渡す。その 2 枚の間で変わった升目と、その隣の升目は、比較から外す。
 */
export function changedOutsideMotion(a: Bitmap, b: Bitmap, moving: [Bitmap, Bitmap], cell = 8, tolerance = 12): boolean {
  if (a.width !== b.width || a.height !== b.height) return true;
  const difference = changedCells(a, b, cell, tolerance);
  const noise = changedCells(moving[0], moving[1], cell, tolerance);
  const { columns, rows } = difference;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      if (!difference.changed[y * columns + x]) continue;
      let nearNoise = false;
      for (let dy = -1; dy <= 1 && !nearNoise; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < columns && ny < rows && noise.changed[ny * columns + nx]) {
            nearNoise = true;
            break;
          }
        }
      }
      if (!nearNoise) return true;
    }
  }
  return false;
}

/**
 * フォーカスがあるときだけ変わる画素があるか。フォーカスのない画像どうしではどれも同じで、フォーカスのある画像では、どれもそれと違う画素を探す。
 * 動き続ける部分は、フォーカスのない画像の間でも変わるので当たらない。フォーカスがある間だけ動く表示は、どの画像でも違って見えるので当たる。
 * 画像の大きさがそろわなければ、変わったとみなす。
 */
export function changedWhenFocused(focused: Bitmap[], blurred: Bitmap[]): boolean {
  const [still, ...others] = blurred;
  if (!still || focused.length === 0) return false;
  if ([...others, ...focused].some((image) => image.width !== still.width || image.height !== still.height)) return true;
  for (let i = 0; i < still.data.length; i += 4) {
    const same = (image: Bitmap): boolean => image.data[i] === still.data[i] && image.data[i + 1] === still.data[i + 1] && image.data[i + 2] === still.data[i + 2];
    if (!focused.some(same) && others.every(same)) return true;
  }
  return false;
}

/**
 * 2 枚の画像を升目に区切って比べ、変化した升目をつながりごとにまとめて返す。
 * tolerance は、色の成分ごとに見逃す差の大きさ。圧縮や描画のゆらぎを拾わないためのもの。
 */
export function changedRegions(a: Bitmap, b: Bitmap, cell = 16, tolerance = 12): Region[] {
  if (a.width !== b.width || a.height !== b.height) return [{ x: 0, y: 0, width: Math.min(a.width, b.width), height: Math.min(a.height, b.height) }];
  const { columns, rows, changed } = changedCells(a, b, cell, tolerance);
  // 隣り合う升目を 1 つの範囲にまとめる。
  const regions: Region[] = [];
  const seen = new Uint8Array(columns * rows);
  for (let start = 0; start < changed.length; start++) {
    if (!changed[start] || seen[start]) continue;
    let minX = columns;
    let minY = rows;
    let maxX = 0;
    let maxY = 0;
    const stack = [start];
    seen[start] = 1;
    while (stack.length > 0) {
      const index = stack.pop()!;
      const cx = index % columns;
      const cy = Math.floor(index / columns);
      minX = Math.min(minX, cx);
      maxX = Math.max(maxX, cx);
      minY = Math.min(minY, cy);
      maxY = Math.max(maxY, cy);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]] as const) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= columns || ny >= rows) continue;
        const next = ny * columns + nx;
        if (changed[next] && !seen[next]) {
          seen[next] = 1;
          stack.push(next);
        }
      }
    }
    regions.push({ x: minX * cell, y: minY * cell, width: Math.min(a.width, (maxX + 1) * cell) - minX * cell, height: Math.min(a.height, (maxY + 1) * cell) - minY * cell });
  }
  return regions;
}

/** 2 枚の画像の間で変わった画素の数え分け。数は画像の画素数で表す。 */
export interface ChangeMeasure {
  /** 色が少しでも変わった画素 */
  changed: number;
  /** 2 枚の間のコントラスト比が基準以上の画素 */
  strong: number;
  /** 変化が基準に届かず、基準以上の画素に隣り合う画素。輪郭をなめらかにする中間色は、ここに入る。 */
  fringe: number;
  /** fringe のうち、ink の色で塗れば基準以上変わるはずの画素。ink を渡さなければ 0。 */
  inked: number;
  /** 変わった画素の中で最も大きいコントラスト比。変化がなければ 1。 */
  maxContrast: number;
}

// sRGB の成分 (0 から 255) を、相対輝度の計算に使う値へ直す表。WCAG の relative luminance の定義に従う。
// https://www.w3.org/TR/WCAG22/#dfn-relative-luminance
const LINEAR = Float64Array.from({ length: 256 }, (_, value) => {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

/** 相対輝度 (WCAG の定義)。成分は 0 から 255。 */
export const luminance = (r: number, g: number, b: number): number => 0.2126 * LINEAR[r]! + 0.7152 * LINEAR[g]! + 0.0722 * LINEAR[b]!;

/** 画像の、バイト位置 i から始まる画素の相対輝度。 */
export function luminanceAt(data: Uint8Array, i: number): number {
  return luminance(data[i]!, data[i + 1]!, data[i + 2]!);
}

/**
 * 同じ位置の画素を 2 枚の間で比べ、コントラスト比が ratio 以上変わった画素を数える。
 * 2.4.13 は、フォーカスの有無で同じ画素が 3:1 以上変わる部分の面積を求めている。
 * https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html
 * 大きさの違う画像は比べられないので null を返す。
 *
 * a にフォーカス中の画像、b にフォーカスのない画像を渡す。
 * ink は、作成者が指定した表示の色。コントラストは指定された色で計算してよく、輪郭をなめらかにする画素は無視してよい (2.4.13 の注記 3)。
 * そこで、濃い画素に隣り合う淡い画素のうち、ink で塗れば b から ratio 以上変わるものを inked に数える。
 */
export function measureChange(a: Bitmap, b: Bitmap, ratio = 3, ink?: readonly [number, number, number]): ChangeMeasure | null {
  if (a.width !== b.width || a.height !== b.height) return null;
  const { width, height } = a;
  // 0 は変化なし、1 は基準に届かない変化、2 は基準以上の変化。
  const kind = new Uint8Array(width * height);
  let changed = 0;
  let strong = 0;
  let maxContrast = 1;
  for (let p = 0; p < kind.length; p++) {
    const i = p * 4;
    if (a.data[i] === b.data[i] && a.data[i + 1] === b.data[i + 1] && a.data[i + 2] === b.data[i + 2]) continue;
    changed++;
    const la = luminanceAt(a.data, i);
    const lb = luminanceAt(b.data, i);
    const contrast = (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
    if (contrast > maxContrast) maxContrast = contrast;
    if (contrast >= ratio) {
      kind[p] = 2;
      strong++;
    } else {
      kind[p] = 1;
    }
  }
  const inkLuminance = ink ? luminanceAt(Uint8Array.from(ink), 0) : null;
  let fringe = 0;
  let inked = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (kind[y * width + x] !== 1) continue;
      let touches = false;
      for (let dy = -1; dy <= 1 && !touches; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < width && ny < height && kind[ny * width + nx] === 2) {
            touches = true;
            break;
          }
        }
      }
      if (!touches) continue;
      fringe++;
      if (inkLuminance === null) continue;
      const lb = luminanceAt(b.data, (y * width + x) * 4);
      if ((Math.max(inkLuminance, lb) + 0.05) / (Math.min(inkLuminance, lb) + 0.05) >= ratio) inked++;
    }
  }
  return { changed, strong, fringe, inked, maxContrast };
}
