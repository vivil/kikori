/**
 * 3.3.4 にかかわる操作の候補を探す。ブラウザ側で実行する。
 * 3.3.4 は、入力欄のあるフォームだけでなく、利用者が保存したデータを削除する操作や、支払いや注文を確定する操作も対象にする。
 * 入力欄がなくても、こうした名前のボタンがあれば、「該当しない」とは推定しない。
 * 名前だけで拾うので、関係のないボタンも含まれる。判断の材料にとどめ、指摘にはしない。
 * https://www.w3.org/WAI/WCAG22/Understanding/error-prevention-legal-financial-data.html
 */
export interface ConsequentialAction {
  selector: string;
  name: string;
}

export function findConsequentialActions(): ConsequentialAction[] {
  const kikori = window.__kikori;
  const WORDS =
    /\b(delete|remove|erase|discard|pay|pay now|payment|purchase|buy now|place (my |your )?order|checkout|transfer|send money|confirm (payment|order|purchase|transfer)|submit (answers|assessment|test|exam|application)|cancel (my |your )?(subscription|account|order|booking))\b|削除|消去|解約|退会|支払|決済|購入|注文を確定|注文する|送金|振り込|振込|申し込みを確定|申込を確定|回答を送信|解答を送信/i;
  const found: ConsequentialAction[] = [];
  for (const el of document.querySelectorAll("button, input[type='submit'], input[type='button'], [role='button'], a[href]")) {
    if (!kikori.isVisible(el)) continue;
    // 空や空白だけの aria-label は、名前にならない (accname 1.2)。
    const name = (el.getAttribute("aria-label")?.trim() || (el instanceof HTMLInputElement ? el.value : el.textContent) || "").replace(/\s+/g, " ").trim();
    if (name.length === 0 || name.length > 60 || !WORDS.test(name)) continue;
    found.push({ selector: kikori.describe(el).selector, name });
    if (found.length >= 10) break;
  }
  return found;
}
