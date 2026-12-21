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
  const collapse = (value: string | null | undefined): string => (value ?? "").replace(/\s+/g, " ").trim();
  /** 子孫の文字。画像の alt と SVG の title も、名前の一部として入れる (accname 1.2 の手順 2F)。隠れた子孫は除く (手順 2A)。 */
  const contents = (node: Node): string => {
    const parts: string[] = [];
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        parts.push(child.textContent ?? "");
        continue;
      }
      if (!(child instanceof Element) || child.getAttribute("aria-hidden") === "true") continue;
      if (getComputedStyle(child).display === "none" || getComputedStyle(child).visibility === "hidden") continue;
      // 空や空白だけの aria-label は、名前にならない (accname 1.2)。
      const label = collapse(child.getAttribute("aria-label"));
      if (label) parts.push(label);
      else if (child instanceof HTMLImageElement) parts.push(child.alt);
      else if (child.localName === "svg") parts.push(collapse(child.querySelector(":scope > title")?.textContent));
      else parts.push(contents(child));
    }
    return parts.join(" ");
  };
  /**
   * 操作部品の名前。アイコンや画像だけのボタン (「削除」の画像など) も名前で拾えるよう、accname 1.2 の主な手順をたどる。
   * aria-labelledby、aria-label、input の value か画像ボタンの alt、子孫の文字、title の順。
   * https://www.w3.org/TR/accname-1.2/
   */
  const nameOf = (el: Element): string => {
    const labelledBy = collapse(
      (el.getAttribute("aria-labelledby") ?? "")
        .split(/\s+/)
        .map((id) => (id ? (document.getElementById(id)?.textContent ?? "") : ""))
        .join(" "),
    );
    if (labelledBy) return labelledBy;
    const label = collapse(el.getAttribute("aria-label"));
    if (label) return label;
    if (el instanceof HTMLInputElement) return collapse(el.type === "image" ? el.alt || el.value : el.value) || collapse(el.title);
    return collapse(contents(el)) || collapse(el.getAttribute("title"));
  };
  const found: ConsequentialAction[] = [];
  for (const el of document.querySelectorAll("button, input[type='submit'], input[type='button'], input[type='image'], [role='button'], a[href]")) {
    if (!kikori.isVisible(el)) continue;
    const name = nameOf(el);
    if (name.length === 0 || name.length > 60 || !WORDS.test(name)) continue;
    found.push({ selector: kikori.describe(el).selector, name });
    if (found.length >= 10) break;
  }
  return found;
}
