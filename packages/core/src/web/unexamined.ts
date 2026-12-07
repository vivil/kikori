import { tr } from "../i18n.js";
import type { Unexamined } from "../types.js";
import { isExperimental, type Experimental } from "./settings.js";

/**
 * ページにあるのに既定の検査が見ていない範囲を、達成基準ごとに挙げる。
 * 実験的な検査 feature を有効にしているときは、その検査が調べるので、何も返さない。
 * ja と en には、何を見ていないかを 1 文で書く。どの検査で調べられるかは、ここで書き足す。
 */
export function unexamined(feature: Experimental, ids: string[], ja: string, en: string): Unexamined[] {
  if (isExperimental(feature)) return [];
  const what = tr(`${ja}実験的な検査 ${feature} を有効にすると調べます (--experimental ${feature})。`, `${en} The experimental check ${feature} looks at this (--experimental ${feature}).`);
  return ids.map((id) => ({ id, feature, what }));
}
