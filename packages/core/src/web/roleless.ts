import { setRegion } from "./regions.js";
import type { CDPSession, Page } from "playwright";
import { tr } from "../i18n.js";
import { criterion } from "../criteria.js";
import { failure } from "../findings.js";
import type { Finding } from "../types.js";
import type { ElementInfo } from "./helpers.js";
import { rereadWithClosedRoots } from "./closedRoots.js";
import { collectListeners } from "./listeners.js";

/** 操作の処理とみなすイベント */
const ACTIVATION_EVENTS = ["click", "keydown", "keyup", "keypress"];
const MAX_REPORTED = 20;
/** 役割がないとみなす、計算後の役割。Chromium は、役割のない要素を generic とし、表に出さない要素を none とする。 */
const NO_COMPUTED_ROLE = new Set(["", "generic", "none", "presentation"]);
/**
 * 操作する部品の役割 (WAI-ARIA 1.2 の widget と composite の役割)。計算後の役割がこれらなら、支援技術は部品として伝えられる。
 * https://www.w3.org/TR/wai-aria-1.2/#widget_roles
 */
const WIDGET_ROLES = new Set([
  "button", "checkbox", "gridcell", "link", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "progressbar", "radio", "scrollbar", "searchbox", "separator", "slider", "spinbutton", "switch", "tab", "tabpanel", "textbox", "treeitem",
  "combobox", "grid", "listbox", "menu", "menubar", "radiogroup", "tablist", "tree", "treegrid",
]);
/** 役割を読めなかったときに、役割がないと言える要素。HTML の div と span には、暗黙の役割がない (generic)。 */
const ROLELESS_TAGS = new Set(["div", "span"]);

/**
 * tabindex でフォーカスできるようにし、クリックかキーの処理を付けたのに、役割 (role) のない要素を探す (WCAG の失敗例 F59)。
 * 支援技術は、その要素を操作部品として伝えられない。roots を渡すと、その中の要素だけを見る。
 */
export async function findRolelessControls(page: Page, roots?: string[]): Promise<{ findings: Finding[]; delegated: boolean; notes: string[] }> {
  const listeners = await collectListeners(page, ACTIVATION_EVENTS).catch(() => null);
  const selectors = [...new Set((listeners?.listeners ?? []).map((l) => l.selector))];
  const clicks = [...new Set((listeners?.listeners ?? []).filter((l) => l.type === "click").map((l) => l.selector))];
  const collect = (): Promise<Roleless[]> => page.evaluate(rolelessIn, { selectors, clicks, roots: roots ?? null });
  let found = await collect();
  // 処理を持つ部品があるときだけ、閉じた shadow root の中に標準の部品がないかを調べて、集め直す。
  if (found.some(({ handledBy, keyOnly, inner }) => handledBy === null && !keyOnly && !inner)) found = await rereadWithClosedRoots(page, found, collect);
  // role 属性がなくても、要素そのものの役割 (td の gridcell、li の listitem など) や、ElementInternals で決めた役割がある。
  // 不適合にするのは、ブラウザが計算した役割がないときだけにする。
  const roles = await computedRoles(page, found.length);
  const all = found.flatMap(({ info, handledBy, keyOnly, inner, region }, index): Finding[] => {
    const role = roles[index] ?? null;
    if (role !== null && WIDGET_ROLES.has(role)) return [];
    if (role === null ? !ROLELESS_TAGS.has(info.tag) : !NO_COMPUTED_ROLE.has(role)) return [setRegion(implicitRole(info, role), region)];
    if (inner && handledBy === null) return [setRegion(wrapsControl(info), region)];
    return [setRegion(plain(info, handledBy, keyOnly), region)];
  });
  const notes: string[] = [];
  if (!listeners) {
    notes.push(
      tr(
        "4.1.2 (F59): イベントの処理を読めなかったため、on で始まる属性の処理だけを調べました。addEventListener で付けた処理を持つ、役割 (role) のない部品を見落としているかもしれません。",
        "4.1.2 (F59): Event handlers could not be read, so only handlers in on* attributes were examined. Controls without a role whose handlers were added with addEventListener may have been missed.",
      ),
    );
  }
  if (listeners && listeners.unread > 0) {
    notes.push(
      tr(
        `4.1.2 (F59): イベントの処理のうち ${listeners.unread} 個は、付いている要素を読めませんでした。その処理を持つ、役割 (role) のない部品を見落としているかもしれません。`,
        `4.1.2 (F59): For ${listeners.unread} event handlers, the element they are attached to could not be read. Controls without a role that have those handlers may have been missed.`,
      ),
    );
  }
  if (listeners && listeners.inFrames > 0) {
    notes.push(
      tr(
        "4.1.2 (F59): iframe の中の文書に付いた処理は読んでいません。iframe の中の部品は調べていません。",
        "4.1.2 (F59): Handlers in documents inside iframes were not read, and controls inside iframes were not examined.",
      ),
    );
  }
  // 候補は light DOM の tabindex 付きの要素から集める。shadow root の中にある範囲を渡されても、その中の部品は調べていない。
  const inShadow = (roots ?? []).filter((root) => root.includes(" >> "));
  if (inShadow.length > 0) {
    notes.push(
      tr(
        `4.1.2 (F59): ${inShadow.join("、")} は Shadow DOM の中にあります。Shadow DOM の中の、役割 (role) のない部品は調べていません。`,
        `4.1.2 (F59): ${inShadow.join(", ")} is inside a Shadow DOM. Controls without a role inside Shadow DOM were not examined.`,
      ),
    );
  }
  // 処理が多すぎて読み切れなかったときは、処理を持つ要素を見落としているかもしれない。
  // 不適合は、要素そのものに処理があると読めたものだけなので、読まなかった処理があっても変わらない。
  if (listeners?.truncated) {
    notes.push(
      tr(
        "4.1.2 (F59): ページにはイベントの処理が多く、すべては読んでいません。読まなかった処理を持つ、役割 (role) のない部品を見落としているかもしれません。",
        "4.1.2 (F59): The page has too many event handlers for all of them to be read. Controls without a role whose handlers were not read may have been missed.",
      ),
    );
  }
  // 不適合と要確認は、別々に上限で切る。要確認が上限を埋めて、不適合が報告から落ちないようにする。
  const fails = all.filter((f) => f.severity === "fail");
  const reviews = all.filter((f) => f.severity !== "fail");
  for (const [kind, count] of [
    [tr("不適合", "failures"), fails.length],
    [tr("要確認", "review items"), reviews.length],
  ] as const) {
    if (count > MAX_REPORTED) {
      notes.push(
        tr(
          `4.1.2 (F59): 役割 (role) のない部品のうち、${kind}は ${count} 件あり、文書の順に最初の ${MAX_REPORTED} 件だけを報告しています。`,
          `4.1.2 (F59): Of the controls without a role, ${count} are ${kind}; only the first ${MAX_REPORTED} in document order are reported.`,
        ),
      );
    }
  }
  return { delegated: listeners?.delegated ?? false, findings: [...fails.slice(0, MAX_REPORTED), ...reviews.slice(0, MAX_REPORTED)], notes };
}

/**
 * rolelessIn が見つけた要素の、ブラウザが計算した役割を、見つけた順に返す。読めなかった要素は null にする。
 * 要素は rolelessIn が window.__kikoriRoleless に置いている。
 */
async function computedRoles(page: Page, count: number): Promise<(string | null)[]> {
  const roles: (string | null)[] = Array.from({ length: count }, () => null);
  if (count === 0) return roles;
  let cdp: CDPSession | null = null;
  try {
    cdp = await page.context().newCDPSession(page);
    for (let index = 0; index < count; index++) {
      const { result } = await cdp.send("Runtime.evaluate", { expression: `window.__kikoriRoleless?.[${index}]`, objectGroup: "kikori-roleless" });
      if (!result.objectId) continue;
      const tree = await cdp.send("Accessibility.getPartialAXTree", { objectId: result.objectId, fetchRelatives: false }).catch(() => null);
      const value = tree?.nodes[0]?.role?.value;
      if (typeof value === "string") roles[index] = value.toLowerCase();
    }
  } catch {
    // 読めなかった要素は null のまま。役割がないとは言い切らない。
  } finally {
    await cdp?.send("Runtime.releaseObjectGroup", { objectGroup: "kikori-roleless" }).catch(() => undefined);
    await cdp?.detach().catch(() => undefined);
    await page.evaluate(() => delete (window as unknown as { __kikoriRoleless?: Element[] }).__kikoriRoleless).catch(() => undefined);
  }
  return roles;
}

/** 役割 (role) 属性はないが、要素そのものに、操作する部品ではない役割がある (または役割を読めなかった) ときの、要確認の指摘。 */
function implicitRole(info: ElementInfo, role: string | null): Finding {
  return {
    sc: criterion("4.1.2"),
    severity: "review",
    selector: info.selector,
    message:
      role === null
        ? tr(
            `tabindex でフォーカスできるようにした要素で、この要素かすぐ外側の要素に、クリックかキー操作の処理があります。役割 (role) 属性はありませんが、${info.tag} 要素がブラウザから受け取る役割を確かめられませんでした。操作できる部品なら、支援技術がそれを部品として伝えられるか、確認してください (WCAG の失敗例 F59)。`,
            `This element is made focusable with tabindex, and it or an element just outside it has a click or key handler. It has no role attribute, and the role that the browser gives this ${info.tag} element could not be read. If it is a control, check that assistive technologies can tell users so (WCAG failure F59).`,
          )
        : tr(
            `tabindex でフォーカスできるようにした要素で、この要素かすぐ外側の要素に、クリックかキー操作の処理があります。役割 (role) 属性はありませんが、要素そのものの役割 (${role}) があります。これは操作する部品の役割ではありません。操作できる部品なら、スクリーンリーダーは部品として伝えられないので、button などのネイティブの要素を使うか、合う role を付けてください (WCAG の失敗例 F59)。`,
            `This element is made focusable with tabindex, and it or an element just outside it has a click or key handler. It has no role attribute, but it has the role ${role} from its own semantics, which is not the role of a control. If it is a control, screen readers cannot tell users so; use a native element such as button, or add a role that fits (WCAG failure F59).`,
          ),
    details: { text: info.text, tag: info.tag, technique: "F59", role, doubt: role === null ? "role-unread" : "implicit-role" },
  };
}

/** ブラウザ側で見つけた要素。inner は、中 (shadow root の中も含む) にボタンやリンクなどの部品があるか。region は、渡した範囲の何番めの中か (範囲を渡さなければ -1)。 */
type Roleless = { info: ElementInfo; handledBy: string | null; keyOnly: boolean; inner: boolean; region: number };

/**
 * 役割のない入れ物で、中にボタンやリンクなどの部品があるときの、要確認の指摘 (押せるカードなど)。
 * 入れ物を押したときと同じ働きをする部品が中にあれば、役割は中の部品から伝わる。入れ物だけの働きがあれば F59 にあたる。どちらかは機械では決められない。
 */
function wrapsControl(info: ElementInfo): Finding {
  return {
    sc: criterion("4.1.2"),
    severity: "review",
    selector: info.selector,
    message: tr(
      `tabindex でフォーカスできるようにし、クリックかキー操作の処理を付けた、役割 (role) のない要素です。中に、ボタンやリンクなどの部品があります。中の部品で同じことができるなら、この要素の tabindex は要りません。この要素を押したときにしか起きないことがあるなら、スクリーンリーダーはそれを部品として伝えられないので、その働きをするリンクかボタンを中に置いてください (WCAG の失敗例 F59)。`,
      `This element is made focusable with tabindex and has a click or key handler, but it has no role. It holds a control such as a button or a link. If that control does the same thing, the tabindex on this element is not needed. If pressing this element does something that no control inside it does, screen readers cannot tell users that it is a control, so put a link or button that does it inside (WCAG failure F59).`,
    ),
    details: { text: info.text, tag: info.tag, technique: "F59", doubt: "control-inside" },
  };
}

/** 計算後の役割もない要素の指摘。要素そのものに処理があれば不適合、キーの処理だけか、処理が外側にあれば要確認にする。 */
function plain(info: ElementInfo, handledBy: string | null, keyOnly: boolean): Finding {
  return handledBy === null && keyOnly
      ? {
          sc: criterion("4.1.2"),
          severity: "review" as const,
          selector: info.selector,
          message: tr(
            `tabindex でフォーカスできるようにし、キー操作の処理を付けていますが、役割 (role) がなく、クリックの処理もありません。矢印キーで動かす領域のように、部品ではないものかもしれません。操作できる部品なら、スクリーンリーダーはそれを伝えられないので、button などのネイティブの要素を使うか、合う role を付けてください (WCAG の失敗例 F59)。`,
            `This element is made focusable with tabindex and has a key handler, but it has no role and no click handler. It may not be a control, such as an area moved with the arrow keys. If it is a control, screen readers cannot tell users so; use a native element such as button, or add a role that fits (WCAG failure F59).`,
          ),
          details: { text: info.text, tag: info.tag, technique: "F59", keyOnly: true },
        }
      : handledBy === null
      ? failure({ basis: "read", confirmed: { noOuterHandler: handledBy === null, hasClickHandler: !keyOnly } }, {
          sc: criterion("4.1.2"),
          selector: info.selector,
          message: tr(
            `tabindex でフォーカスできるようにし、クリックかキー操作の処理を付けていますが、役割 (role) がありません。スクリーンリーダーは、これを操作できる部品として伝えられません。button などのネイティブの要素を使うか、合う role を付けてください (WCAG の失敗例 F59)。`,
            `This element is made focusable with tabindex and has a click or key handler, but it has no role. Screen readers cannot tell users that it is a control. Use a native element such as button, or add a role that fits (WCAG failure F59).`,
          ),
          details: { text: info.text, tag: info.tag, technique: "F59" },
        })
      : {
          sc: criterion("4.1.2"),
          severity: "review" as const,
          selector: info.selector,
          message: tr(
            `tabindex でフォーカスできるようにした、役割 (role) のない要素です。すぐ外側の ${handledBy} に、クリックかキー操作の処理があります。この処理がこの要素を操作できる部品にしているなら、スクリーンリーダーはそれを伝えられません。操作できる部品なら、button などのネイティブの要素を使うか、合う role を付けてください (WCAG の失敗例 F59)。`,
            `This element is made focusable with tabindex and has no role. ${handledBy}, just outside it, has a click or key handler. If that handler makes this element a control, screen readers cannot tell users so. If it is a control, use a native element such as button, or add a role that fits (WCAG failure F59).`,
          ),
          details: { text: info.text, tag: info.tag, technique: "F59", handledBy },
        };
}

/** ブラウザ側で実行する。外側の変数は参照できない。 */
function rolelessIn({ selectors, clicks, roots }: { selectors: string[]; clicks: string[]; roots: string[] | null }): Roleless[] {
  const kikori = window.__kikori;
  const NATIVE = "a[href], button, input, select, textarea, summary, details, label, option, audio[controls], video[controls], [contenteditable]:not([contenteditable='false'])";
  const NO_ROLE = new Set(["", "generic", "presentation", "none"]);
  // 閉じた shadow root の中の要素や、セレクタとして使えない文字列 (document、window など) は null になる。
  const { find } = kikori;
  const candidates = new Set<Element>(document.querySelectorAll("[onclick], [onkeydown], [onkeyup], [onkeypress]"));
  for (const selector of selectors) {
    const el = find(selector);
    if (el && el !== document.body && el !== document.documentElement) candidates.add(el);
  }
  // クリックの処理を持つ要素。キー操作の処理だけの要素は、部品でないこともあるので、要確認にとどめる。
  const clickable = new Set<Element>(document.querySelectorAll("[onclick]"));
  for (const selector of clicks) {
    const el = find(selector);
    if (el) clickable.add(el);
  }
  const scopes = roots?.map((r) => find(r)) ?? null;
  const regionOf = (el: Element): number => scopes?.findIndex((scope) => scope?.contains(el)) ?? -1;
  // 処理をまとめて親で受ける作り (イベントの委譲) もある。すぐ外側 (3 階層まで) の要素が処理を持てば、要確認として拾う。
  // ページ全体を包む要素の処理は、何にでも当てはまってしまうので数えない。
  const WRAPPERS = new Set(["BODY", "HTML", "MAIN", "HEADER", "FOOTER", "ARTICLE", "SECTION", "FORM"]);
  const handlerAbove = (el: Element): Element | null => {
    let cur = el.parentElement;
    for (let depth = 0; cur && depth < 3; depth++, cur = cur.parentElement) {
      if (WRAPPERS.has(cur.tagName)) return null;
      if (candidates.has(cur)) return cur;
    }
    return null;
  };
  /** スクロールする領域は、キーボードで動かせるよう tabindex="0" を付けるのが正しい作りなので除く。 */
  const scrolls = (el: Element): boolean => {
    const style = getComputedStyle(el);
    return (/(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 1) || (/(auto|scroll)/.test(style.overflowX) && el.scrollWidth > el.clientWidth + 1);
  };
  /** delegatesFocus のホストは、中にフォーカスできるものがあれば、自身ではフォーカスを受けず、中の部品へ渡す (HTML の「focusable area」)。 */
  const passesFocus = (el: Element): boolean =>
    el.shadowRoot?.delegatesFocus === true && kikori.queryAll<HTMLElement>(NATIVE, el.shadowRoot).some((inner) => inner.tabIndex >= 0 && !inner.matches(":disabled") && kikori.isVisible(inner));
  const matched = Array.from(document.querySelectorAll("[tabindex]"))
    .filter((el) => {
      // tabindex は HTML の整数の読み方で読む (空の値や数でない値は無効で、フォーカスできない)。ブラウザが読んだ値 (tabIndex) を使う。
      // https://html.spec.whatwg.org/multipage/interaction.html#attr-tabindex
      if (!(el instanceof HTMLElement || el instanceof SVGElement) || el.tabIndex < 0) return false;
      if (!NO_ROLE.has((el.getAttribute("role") ?? "").trim().toLowerCase())) return false;
      if (el.matches(NATIVE) || passesFocus(el) || scrolls(el)) return false;
      // 標準の部品を light DOM に持つ入れ物は、自分でクリックを受けるときだけ調べる。キー操作の処理だけなら、中の部品の間を矢印キーで動く作りのことが多い。
      // ページや区画の全体を包む要素の処理は、中の部品のためのものとみなす。
      if (el.querySelector(NATIVE) !== null && (!clickable.has(el) || WRAPPERS.has(el.tagName))) return false;
      if (!kikori.isVisible(el) || kikori.isUnexposed(el)) return false;
      if (scopes && regionOf(el) < 0) return false;
      return candidates.has(el) || handlerAbove(el) !== null;
    });
  // ブラウザが計算した役割を、呼び出し側が Chromium のデバッグ用プロトコルで読むために、見つけた要素を順に置いておく。
  (window as unknown as { __kikoriRoleless?: Element[] }).__kikoriRoleless = matched;
  return matched.map((el) => {
    const above = candidates.has(el) ? null : handlerAbove(el);
    return { info: kikori.describe(el), handledBy: above ? kikori.selector(above) : null, keyOnly: above === null && !clickable.has(el), inner: kikori.controlsIn(el).length > 0 || window.__kikoriClosedRoots?.controls.has(el) === true, region: regionOf(el) };
  });
}
