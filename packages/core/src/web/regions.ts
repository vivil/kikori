/**
 * 範囲を区切って調べたときに、見つけたもの (指摘や部品の記録) が、渡した範囲の何番めの中にあったか。
 * セレクタだけでは、要素が消えたり作り直されたりしたあとに、どの範囲のものか分からなくなる。そこで、見つけたときに覚える。
 * 分からなかったものは入れない。結果に出る値ではないので、指摘そのものには足さない。
 */
const regions = new WeakMap<object, number>();

/** 見つけたものに、範囲の番号を付ける。分からないとき (null、undefined、負の数) は付けない。 */
export function setRegion<T extends object>(found: T, region: number | null | undefined): T {
  if (region !== null && region !== undefined && region >= 0) regions.set(found, region);
  return found;
}

/** 見つけたものがあった範囲の番号。分からなければ null */
export function regionOf(found: object): number | null {
  return regions.get(found) ?? null;
}
