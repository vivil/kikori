import { tr } from "../i18n.js";
import type { Unexamined } from "../types.js";
import { enableOption, isExperimental, PROMOTED, type Experimental } from "./settings.js";

/**
 * ページにあるのに既定の検査が見ていない範囲を、達成基準ごとに挙げる。
 * 実験的な検査 feature を有効にしているときは、その検査が調べるので、何も返さない。
 * ja と en には、何を見ていないかを 1 文で書く。どの検査で調べられるかは、ここで書き足す。
 */
export function unexamined(feature: Experimental, ids: string[], ja: string, en: string): Unexamined[] {
  if (isExperimental(feature)) return [];
  const option = enableOption(feature);
  const what =
    feature in PROMOTED
      ? tr(`${ja}検査 ${feature} を有効にすると調べます (${option})。`, `${en} The check ${feature} looks at this (${option}).`)
      : tr(`${ja}実験的な検査 ${feature} を有効にすると調べます (${option})。`, `${en} The experimental check ${feature} looks at this (${option}).`);
  return ids.map((id) => ({ id, feature, what }));
}

/** 確かめた達成基準のうち、条件の一部だけを見ていないことを補足する。調べた所の結果は残すので、checked からは外さない (外すときは Scope.missed)。 */
export function partly(check: string, ids: string[], what: string): Unexamined[] {
  return ids.map((id) => ({ id, feature: check, what }));
}
