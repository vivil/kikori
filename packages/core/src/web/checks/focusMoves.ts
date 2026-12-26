import { sameDocument } from "../pageUrls.js";
import { tr } from "../../i18n.js";
import { failOrReview, failure } from "../../findings.js";
import { SC, type Finding } from "../../types.js";
import type { ElementInfo } from "../helpers.js";

/** 履歴を戻る呼び出しで、行き先の分からない移動か。行き先の代わりに、呼び出し (history.back() など) が入っている。 */
const historyMove = (to: string): boolean => /^history\.(back|go)\(/.test(to);

/** 止めた移動を、文の途中に置く形で述べる。行き先がいまのページなら、読み込み直しと述べる。 */
export function attemptedMove(to: string, from: string): string {
  if (historyMove(to)) return tr(`${to} で前のページへ戻ろうとしました (行き先は分かりません)`, `tried to go back with ${to} (the destination is not known)`);
  return sameDocument(to, from)
    ? tr("ページを読み込み直そうとしました", "tried to reload the page")
    : tr(`ページが ${to} へ移動しようとしました`, `tried to move the page to ${to}`);
}

/** 止めた移動を、ページを主語にして述べる。原因の操作を決められないときに使う。 */
export function pageAttemptedMove(to: string, from: string): string {
  if (historyMove(to)) return tr(`ページが ${to} で前のページへ戻ろうとしました (行き先は分かりません)`, `the page tried to go back with ${to} (the destination is not known)`);
  return sameDocument(to, from)
    ? tr("ページを読み込み直そうとしました", "the page tried to reload")
    : tr(`ページが ${to} へ移動しようとしました`, `the page tried to move to ${to}`);
}

/** 要素がフォーカスを受けた処理の中で、ページが移動しようとした。3.2.1 の不適合。 */
export function movedOnFocus(target: ElementInfo, to: string, from: string): Finding {
  const move = attemptedMove(to, from);
  return failure({ basis: "operated", confirmed: { destination: to } }, {
    sc: SC.onFocus,
    selector: target.selector,
    message: tr(
      `この要素にフォーカスを移しただけで、${move}。フォーカスだけでは状況を変えず、利用者の操作を待ってください。`,
      `Merely moving focus to this element ${move}. Focus alone must not change the context; wait for the user to act.`,
    ),
    details: { text: target.text, trigger: "focus", movedTo: to },
  });
}

/**
 * 要素がフォーカスを失った処理の中で、ページが移動しようとした。
 *
 * 失敗例 F9 は、フォームの部品からフォーカスを外すと状況が変わることを、3.2.5 の失敗に挙げる。
 * 手順は、欄から次の欄へ進んだときに、送信、新しいウィンドウ、別の画面への移動のどれかが起きるかを見る。例外は書かれていない。
 * https://www.w3.org/WAI/WCAG22/Techniques/failures/F9
 * そこで、フォームの部品では 3.2.5 の不適合にする。それ以外の要素は F9 の対象と言い切れないので、要確認にする。
 *
 * 3.2.1 は、要素がフォーカスを受け取ったときの変化を対象にする。3.2.1 の失敗例は F55 だけで、F55 はフォーカスを受けた要素が自らフォーカスを外すことを指す。
 * https://www.w3.org/WAI/WCAG22/Understanding/on-focus.html
 * フォーカスを外したことによる移動は、次の要素がフォーカスを受け取るのと同時に起きる。3.2.1 にもあたるかは解釈が分かれるので、要確認にする。
 */
export function movedOnBlur(target: ElementInfo, to: string, from: string): Finding[] {
  const move = attemptedMove(to, from);
  const formControl = ["input", "select", "textarea", "button"].includes(target.tag.toLowerCase());
  const details = { text: target.text, trigger: "blur", technique: "F9", movedTo: to };
  return [
    failOrReview({ basis: "operated", confirmed: { destination: to, formControl } }, (proven) => ({
      sc: SC.changeOnRequest,
      selector: target.selector,
      message: proven
        ? tr(
            `この欄からフォーカスを外しただけで、${move} (WCAG の失敗例 F9)。次の欄へ進むだけで状況が変わります。移動は、送信ボタンを押したときのように、利用者が求めたときに行ってください。`,
            `Merely moving focus away from this field ${move} (WCAG failure F9). Going on to the next field changes the context. Move only when the user asks for it, for example by pressing a submit button.`,
          )
        : tr(
            `この要素からフォーカスを外しただけで、${move}。失敗例 F9 は、フォームの部品からフォーカスを外すと状況が変わることを、3.2.5 の失敗に挙げています。この要素はフォームの部品ではないので、同じ失敗にあたるかを確認してください。`,
            `Merely moving focus away from this element ${move}. Failure F9 lists a change of context on removing focus from a form element under 3.2.5. This element is not a form element, so check whether the same failure applies.`,
          ),
      details,
    })),
    {
      sc: SC.onFocus,
      severity: "review",
      selector: target.selector,
      message: tr(
        `この要素からフォーカスを外すと、${move}。Tab キーで次の要素へ進むと、状況が変わります。失敗例 F9 は、これを 3.2.5 の失敗に挙げています。3.2.1 が対象にするのは、要素がフォーカスを受け取ったときの変化です。次の要素がフォーカスを受け取ったときの変化として 3.2.1 にもあたるかを、確認してください。`,
        `Moving focus away from this element ${move}, so going on to the next element with Tab changes the context. Failure F9 lists this under 3.2.5. 3.2.1 is about a change when a component receives focus. Check whether this also counts as one, since the next element receives focus at that moment.`,
      ),
      details,
    },
  ];
}
