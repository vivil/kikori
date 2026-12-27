import { setRegion } from "../regions.js";
import { lang, tr } from "../../i18n.js";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import type { Page } from "playwright";
import { withPage } from "../page.js";
import { findCriterion, inVersion, withinLevel, type Level, type SuccessCriterion, type WcagVersion } from "../../criteria.js";
import { failure } from "../../findings.js";
import { summarize, type CheckResult, type Finding } from "../../types.js";
import { isExperimental } from "../settings.js";
import { publishUrls } from "../redact.js";
import { partly, unexamined } from "../unexamined.js";

/**
 * axe のルールが対象外だったときに、達成基準も対象外と言えるもの。ルールの対象の範囲が、達成基準の対象の範囲と同じ場合に限る。
 * ほかの達成基準では、ルールが対象にする要素がなくても、達成基準の対象がないとは言えない。たとえば meta-refresh が対象外でも、
 * スクリプトによる時間制限 (2.2.1) はありうる。どの達成基準をどう扱うかと、その根拠は docs/criteria-implications.md にある。
 */
const INAPPLICABLE_MEANS_NOTHING_TO_CHECK = ["2.4.2", "3.1.1"];

/**
 * axe のルールが合格しても、達成基準を確かめたことにはならないもの。達成基準ごとに、そうしたルールを挙げる。
 * 合格したルールがすべてここに挙がっていれば、その達成基準は確かめたことにしない。違反と要確認は、これまでどおり数える。
 * form-field-multiple-labels は、欄に label 要素が複数付いていないことだけを見る。ラベルや説明があるかは見ない。
 */
const PASS_SAYS_NOTHING: Record<string, string[]> = { "3.3.2": ["form-field-multiple-labels"] };

/**
 * axe のルールの違反を、ルールのタグにない達成基準にも要確認として記録するもの。
 * meta-refresh は、0 秒より長く 20 時間以下の meta refresh を違反にする。axe のタグは 2.2.1 だけを指す。
 * 失敗例 F40 と F41 は、時間をおいて移動や再読み込みをする meta refresh を、2.2.1、2.2.4、3.2.5 の失敗に挙げる。
 * ACT ルール bisz58 も、待ち時間が 0 でない meta refresh を 2.2.4 と 3.2.5 の不適合に対応づける。
 * ただし F40 と F41 は、利用者が再読み込みを止めたり遅らせたりできる場合を、失敗から除く (手順の 4)。
 * 3.2.5 の本文も、変化を止める仕組みがあれば満たされるとする。2.2.4 の本文は、緊急の割り込みを除く。
 * こうした手段がページにあるかは機械的に確かめられないので、不適合ではなく要確認にする。
 * 20 時間を超える場合は、axe の meta-refresh-no-exceptions が 2.2.4 と 3.2.5 に記録する。0 秒の場合は、どのルールも違反にしない。
 * F40 は、0 秒の移動を、状況の変化と受け取られないものとして認めている。
 * これは達成基準どうしの含意ではない。meta refresh という 1 つの原因が、3 つの達成基準の失敗例にあたる。
 * https://www.w3.org/WAI/WCAG22/Techniques/failures/F40
 * https://www.w3.org/WAI/WCAG22/Techniques/failures/F41
 * https://www.w3.org/WAI/standards-guidelines/act/rules/bisz58/
 */
const ALSO_REVIEW: Record<string, Record<string, () => string>> = {
  "meta-refresh": {
    "2.2.4": () =>
      tr(
        "meta refresh が、時間をおいてページを読み込み直すか、別のページへ移します。読んでいる途中の利用者への割り込みにあたります (失敗例 F40、F41)。利用者がこの動きを止めたり遅らせたりできる場合と、緊急の知らせである場合は、失敗にあたりません。どちらかにあたるかを確かめてください。",
        "A meta refresh reloads the page or moves to another page after a delay. This interrupts a user who is still reading (failures F40 and F41). It is not a failure when the user can turn the refresh off or postpone it, or when the interruption involves an emergency. Check whether either applies.",
      ),
    "3.2.5": () =>
      tr(
        "meta refresh が、時間をおいてページを読み込み直すか、別のページへ移します。利用者が求めていない状況の変化にあたります (失敗例 F40、F41)。この変化を利用者が止める手段がページにある場合は、失敗にあたりません。その手段があるかを確かめてください。",
        "A meta refresh reloads the page or moves to another page after a delay. This is a change of context that the user did not ask for (failures F40 and F41). It is not a failure when the page gives the user a way to turn the change off. Check whether it does.",
      ),
  },
};

/**
 * axe のルールの違反を、不適合ではなく要確認として記録するもの。
 * meta-refresh-no-exceptions は、20 時間を超える meta refresh を 2.2.4 と 3.2.5 の違反にする (ACT ルール bisz58)。
 * ただし 3.2.5 の本文は、変化を止める仕組みがあれば満たされるとし、F40 と F41 も、利用者が止めたり遅らせたりできる場合を失敗から除く。
 * 止める手段がページにあるかは機械的に確かめられないので、20 時間以下の場合 (ALSO_REVIEW) と同じく要確認にする。
 * https://www.w3.org/WAI/WCAG22/Understanding/change-on-request.html
 */
const REVIEW_ONLY: Record<string, () => string> = {
  "meta-refresh-no-exceptions": () =>
    tr(
      "meta refresh が、20 時間を超える時間をおいて、ページを読み込み直すか別のページへ移します。利用者が求めていない割り込みや状況の変化にあたりえます (ACT ルール bisz58)。利用者がこの動きを止めたり遅らせたりできる場合と、緊急の知らせである場合は、失敗にあたりません (失敗例 F40、F41)。その手段があるかを確かめてください。",
      "A meta refresh reloads the page or moves to another page after more than 20 hours. This may be an interruption or a change of context that the user did not ask for (ACT rule bisz58). It is not a failure when the user can turn the refresh off or postpone it, or when the interruption involves an emergency (failures F40 and F41). Check whether such a way exists.",
    ),
};

export interface AxeOptions {
  url: string;
  /** 目標とする適合レベル。既定値は AA。 */
  level?: Level;
  /** 対象とする WCAG のバージョン。既定値は 2.2。 */
  wcag?: WcagVersion;
  width?: number;
  height?: number;
  waitForSelector?: string;
  waitMs?: number;
}

interface AxeNode {
  target: unknown[];
  failureSummary?: string;
  html: string;
  /** include を渡したときに、その何番めの中にあるか。分からなければ -1 */
  region?: number;
}

interface AxeRuleResult {
  id: string;
  tags: string[];
  help: string;
  helpUrl: string;
  impact?: string | null;
  nodes: AxeNode[];
}

export interface AxeResults {
  violations: AxeRuleResult[];
  incomplete: AxeRuleResult[];
  passes: AxeRuleResult[];
  inapplicable: AxeRuleResult[];
}

const TAGS: Record<Level, string[]> = {
  A: ["wcag2a", "wcag21a"],
  AA: ["wcag2a", "wcag21a", "wcag2aa", "wcag21aa"],
  AAA: ["wcag2a", "wcag21a", "wcag2aa", "wcag21aa", "wcag2aaa"],
};

/**
 * 達成基準に対応しているが、既定では無効になっている試験的なルール。
 * 試験的なルールは、誤検出が残っていることを axe 自身が認めている。違反と言われても、不適合ではなく要確認にする。
 * たとえば css-orientation-lock は、画面の向きが欠かせない内容 (1.3.4 の例外) を見分けない。
 */
const EXPERIMENTAL_RULES = ["css-orientation-lock", "p-as-heading", "table-fake-caption", "td-has-header"];

/** axe のタグか、上の一覧で、試験的とされたルールか */
const isExperimentalRule = (rule: AxeRuleResult): boolean => rule.tags.includes("experimental") || EXPERIMENTAL_RULES.includes(rule.id);

const MAX_NODES_PER_RULE = 10;

const require = createRequire(import.meta.url);

/** axe のタグ (wcag143 など) を達成基準に変換する。 */
export function criteriaFromTags(tags: string[]): SuccessCriterion[] {
  const found: SuccessCriterion[] = [];
  for (const tag of tags) {
    const match = /^wcag(\d)(\d)(\d+)$/.exec(tag);
    if (!match) continue;
    const sc = findCriterion(`${match[1]}.${match[2]}.${match[3]}`);
    if (sc) found.push(sc);
  }
  return found;
}

export interface AxeRun {
  findings: Finding[];
  notes: string[];
  checked: string[];
  inapplicable: string[];
  rulesRun: number;
}

/**
 * 開いてあるページに axe をかける。include を渡すと、そのセレクタの要素の中だけを調べる。
 * 操作のあとで現れた内容のように、ページの一部だけを調べたいときに使う。
 */
export async function runAxe(page: Page, options: { level: Level; wcag: WcagVersion; include?: string[] }): Promise<AxeRun> {
  const { level, wcag: version } = options;
  // WCAG 2.2 で追加されたルールは、レベル AA 以上を対象にしたときだけ加える。
  const tags = [...TAGS[level], ...(version === "2.2" && level !== "A" ? ["wcag22aa"] : [])];
  // axe の文面は英語が既定。日本語のときだけ、同梱の訳を読み込む。
  const locale = lang() === "ja" ? (JSON.parse(await readFile(require.resolve("axe-core/locales/ja.json"), "utf8")) as unknown) : null;

  // スタイルシートのない XML 文書を開くと、ブラウザは文書の代わりに、自前の表示用の HTML を描く。
  // その HTML への指摘は、ブラウザの部品への指摘で、文書の作者が直せるものではない。調べずに、そのことを伝える。
  if (await page.evaluate(showsBrowserXmlViewer)) {
    return {
      findings: [],
      notes: [
        tr(
          "この URL は XML 文書で、ブラウザが自前の表示に置き換えています。HTML のページではないので、axe はかけていません。",
          "This URL is an XML document, and the browser shows its own viewer in its place. It is not an HTML page, so axe was not run.",
        ),
      ],
      checked: [],
      inapplicable: [],
      rulesRun: 0,
    };
  }

  // script 要素として差し込むと、ページの Content Security Policy に止められることがある。
  // ページの保護を外さずに済むよう、デバッグ用の経路で直接評価する。
  await page.evaluate(await readFile(require.resolve("axe-core/axe.min.js"), "utf8"));
  const results = (await page.evaluate(
    async ({ locale, tags, experimental, include, scopeSelectors }) => {
      // axe はページに読み込んだスクリプトが定義する。
      const axe = (window as unknown as { axe: { configure(o: unknown): void; run(c: unknown, o: unknown): Promise<unknown> } }).axe;
      if (locale) axe.configure({ locale });
      const scopes = scopeSelectors?.map((selector) => window.__kikori.find(selector)) ?? null;
      const results = (await axe.run(include ? { include } : document, {
        runOnly: { type: "tag", values: tags },
        rules: Object.fromEntries(experimental.map((id) => [id, { enabled: true }])),
        resultTypes: ["violations", "incomplete"],
        elementRef: true,
      })) as Record<string, unknown>;
      // axe は、短い属性の値を使ってセレクタを作る。欄に入っている値や、クエリのある URL は、秘密かもしれない。
      // 出口で伏せると要素を指せなくなるので、kikori のセレクタに置き換える。作者が書いたラベル (送信ボタンの value など) は、そのまま使う。
      const AUTHORED = ["submit", "button", "reset", "checkbox", "radio", "image"];
      for (const group of ["violations", "incomplete", "passes", "inapplicable"]) {
        for (const rule of (results[group] ?? []) as { nodes: { target: unknown[]; element?: Element; region?: number }[] }[]) {
          for (const node of rule.nodes) {
            const { element } = node;
            delete node.element;
            if (scopes) node.region = element instanceof Element ? scopes.findIndex((scope) => scope !== null && window.__kikori.flatContains(scope, element)) : -1;
            const target = JSON.stringify(node.target);
            const quotesValue = /\[(?:value|aria-valuetext)[\^$*~|]?=/i.test(target) && !(element instanceof HTMLInputElement && AUTHORED.includes(element.type));
            const quotesAddress = /\?[^\]]*=/.test(target);
            const quotesToken = /\[(?:data-[\w-]*(?:token|secret|passw|csrf|xsrf|signature|jwt|api-?key)[\w-]*|content|nonce)[\^$*~|]?=/i.test(target);
            if (element instanceof Element && (quotesValue || quotesAddress || quotesToken)) node.target = [window.__kikori.selector(element)];
          }
        }
      }
      return results;
    },
    {
      locale,
      tags,
      experimental: EXPERIMENTAL_RULES,
      scopeSelectors: options.include ?? null,
      // kikori のセレクタは、shadow root をまたぐとき " >> " で木をつなぐ。axe は、shadow root の中を指すとき、木ごとのセレクタの配列を fromShadowDom で受け取る。
      // 文字列のまま渡すと CSS のセレクタとして読めず、axe が例外を投げて、開いた内容を何も調べない。
      include: options.include?.map((selector) => (selector.includes(" >> ") ? { fromShadowDom: selector.split(" >> ") } : selector)) ?? null,
    },
  )) as unknown as AxeResults;
  // axe の document-title と html-has-lang は、最上位の要素が HTML の html のときだけを対象にする。
  // SVG 文書などでは対象がないので inapplicable になるが、それは題名や言語を持たなくてよいという意味ではない。
  const htmlRoot = await page.evaluate(() => {
    const root = document.documentElement;
    return root?.namespaceURI === "http://www.w3.org/1999/xhtml" && root.localName === "html";
  });
  return readAxeResults(results, level, version, htmlRoot);
}

/**
 * ブラウザ側で実行する。開いた文書が HTML でも SVG でもない XML で、ブラウザが自前の表示 (XML のツリー) に
 * 置き換えているかどうか。Chromium は、もとの文書を webkit-xml-viewer-source-xml という id の要素に残す。
 */
function showsBrowserXmlViewer(): boolean {
  const html = /^(text\/html|application\/xhtml\+xml)$/i.test(document.contentType);
  return !html && document.getElementById("webkit-xml-viewer-source-xml") !== null;
}

/**
 * axe の結果を、達成基準ごとの指摘と、確かめた達成基準の一覧に直す。ブラウザは使わない。
 * htmlRoot は、文書の最上位の要素が HTML の html か。そうでない文書 (SVG など) では、ルールの対象がないことから、達成基準の対象がないとは言わない。
 */
export function readAxeResults(results: AxeResults, level: Level, version: WcagVersion, htmlRoot = true): AxeRun {
  const inScope = (sc: SuccessCriterion): boolean => withinLevel(sc, level) && inVersion(sc, version);
  const findings: Finding[] = [];
  const notes: string[] = [];
  // ルールのタグがすでに指している達成基準には、何も加えない。axe がタグを増やしたときに、
  // axe の不適合が要確認に置き換わったり、同じ要素の指摘が重なったりしないようにする。
  const alsoReview = (rule: AxeRuleResult): SuccessCriterion[] => {
    const tagged = criteriaFromTags(rule.tags);
    return Object.keys(ALSO_REVIEW[rule.id] ?? {})
      .map(findCriterion)
      .filter((sc): sc is SuccessCriterion => sc !== undefined && !tagged.includes(sc))
      .filter(inScope);
  };
  const push = (rule: AxeRuleResult, verdict: "fail" | "review"): void => {
    // axe の説明のページの URL は、クエリも含めて axe が決めたもの。
    publishUrls(rule.helpUrl);
    const experimental = verdict === "fail" && isExperimentalRule(rule);
    const reviewOnly = verdict === "fail" && REVIEW_ONLY[rule.id] !== undefined;
    const severity = experimental || reviewOnly ? "review" : verdict;
    // 1 つのルールが複数の達成基準にまたがる場合は、範囲内のものすべてに記録する。
    const tagged = criteriaFromTags(rule.tags).filter(inScope);
    // 違反のときだけ、タグにない達成基準を要確認として加える。
    const also = severity === "fail" ? alsoReview(rule) : [];
    const criteria = [...tagged, ...also];
    if (criteria.length === 0) return;
    if (rule.nodes.length > MAX_NODES_PER_RULE) {
      notes.push(tr(`${rule.id} の指摘は ${rule.nodes.length} 件あり、先頭の ${MAX_NODES_PER_RULE} 件だけを報告しています。`, `${rule.id} has ${rule.nodes.length} findings; only the first ${MAX_NODES_PER_RULE} are reported.`));
    }
    for (const node of rule.nodes.slice(0, MAX_NODES_PER_RULE)) {
      for (const sc of criteria) {
        const facts = {
          sc,
          selector: node.target.map((t) => (Array.isArray(t) ? t.join(" >>> ") : String(t))).join(" > "),
          message: also.includes(sc)
            ? ALSO_REVIEW[rule.id]![sc.id]!()
            : reviewOnly
              ? REVIEW_ONLY[rule.id]!()
              : severity === "fail"
              ? rule.help
              : experimental
                ? tr(
                    `${rule.help} (axe の試験的なルールが違反としました。試験的なルールは誤検出がありうるので、確認が必要です)`,
                    `${rule.help} (an experimental axe rule reported a violation; experimental rules may be wrong, so this needs review)`,
                  )
                : tr(`${rule.help} (自動では判定できなかったため、確認が必要です)`, `${rule.help} (axe could not decide automatically; needs review)`),
          details: {
            rule: rule.id,
            ...(experimental ? { experimental: true } : {}),
            impact: rule.impact ?? null,
            helpUrl: rule.helpUrl,
            html: node.html.slice(0, 200),
            ...(node.failureSummary ? { summary: node.failureSummary } : {}),
          },
        };
        const finding: Finding =
          also.includes(sc) || severity === "review"
            ? { ...facts, severity: "review" }
            : failure({ basis: "axe", confirmed: { rule: rule.id, violation: verdict === "fail", settled: !experimental, noException: !reviewOnly } }, facts);
        findings.push(setRegion(finding, node.region));
      }
    }
  };
  for (const rule of results.violations) push(rule, "fail");
  for (const rule of results.incomplete) push(rule, "review");

  const ids = (rules: AxeRuleResult[]): Set<string> =>
    new Set(rules.flatMap((r) => criteriaFromTags(r.tags)).filter(inScope).map((sc) => sc.id));
  const passed = results.passes.flatMap((rule) =>
    criteriaFromTags(rule.tags)
      .filter(inScope)
      .filter((sc) => !PASS_SAYS_NOTHING[sc.id]?.includes(rule.id))
      .map((sc) => sc.id),
  );
  const alsoReviewed = results.violations.flatMap(alsoReview).map((sc) => sc.id);
  const checked = new Set([...passed, ...ids([...results.violations, ...results.incomplete]), ...alsoReviewed]);
  const inapplicable = htmlRoot ? [...ids(results.inapplicable)].filter((id) => !checked.has(id) && INAPPLICABLE_MEANS_NOTHING_TO_CHECK.includes(id)) : [];
  return {
    findings,
    notes,
    checked: [...checked].sort(),
    inapplicable: inapplicable.sort(),
    rulesRun: results.passes.length + results.violations.length + results.incomplete.length + results.inapplicable.length,
  };
}

export async function checkAxe(options: AxeOptions): Promise<CheckResult> {
  const level = options.level ?? "AA";
  const version = options.wcag ?? "2.2";
  const viewport = { width: options.width ?? 1280, height: options.height ?? 720 };
  return withPage({ ...options, check: "axe", viewport, mustStay: true, holdMoves: "note" }, async (page) => {
    const { findings, notes, checked, inapplicable, rulesRun } = await runAxe(page, { level, wcag: version });
    // 有効にしていない実験的な検査だけが調べる範囲のうち、このページにあるもの。達成基準の一覧で、補足になる。
    // 数えている間にページが移動しても、axe の結果は捨てない。数えられなかったときは、補足を付けない。
    const facts = await page.evaluate(collectFacts).catch(() => ({ openers: 0, ownCommands: 0, framesSharingName: 0, framesOutOfTabOrder: 0, ariaHeaders: 0 }));
    const gaps = [
      // states は、開閉の状態の伝わり方 (4.1.2) と、ダイアログでのフォーカスの動き (2.4.3) を調べる。
      ...(facts.openers > 0 ? unexamined("states", ["2.4.3", "4.1.2"], "押すと現れる内容は、調べていません。", "Content that appears when a control is pressed was not looked at.") : []),
      // 独自の command を持つボタンは、states も押さない。states を有効にしているかによらず伝える。
      ...(facts.ownCommands > 0
        ? partly("axe", ["2.4.3", "4.1.2"], tr(
              `独自の command を持つボタンが ${facts.ownCommands} 個あります。何をするかはページのスクリプトで決まるので、押していません。何かが開くなら、その内容は調べていません。`,
              `${facts.ownCommands} button(s) run a command of the page's own. What it does depends on the page's script, so they were not pressed. If something opens, its content was not looked at.`,
            ))
        : []),
      ...(facts.framesSharingName > 0
        ? unexamined("extra-reviews", ["4.1.2"], "同じ名前を持つ iframe の中身の違いは、調べていません。", "Whether iframes that share a name differ in content was not looked at.")
        : []),
      ...(facts.framesOutOfTabOrder > 0
        ? unexamined("extra-reviews", ["2.1.1"], "tabindex が負の iframe の中にある操作できる要素は、調べていません。", "Operable elements inside an iframe with a negative tabindex were not looked at.")
        : []),
      ...(facts.ariaHeaders > 0
        ? unexamined("extra-reviews", ["1.3.1"], "ARIA で作った表の、見出しセルとセルの結び付きは、調べていません。", "Whether header cells have cells assigned to them, in tables built with ARIA, was not looked at.")
        : []),
    ];
    // states は、現れた内容に axe もかけ直す。どの達成基準に関わるかは内容によるので、達成基準ごとの補足にはせず、ここに書く。
    if (facts.openers > 0 && !isExperimental("states")) {
      notes.push(
        tr(
          `開閉を宣言している部品が ${facts.openers} 個あります。押すと現れる内容には、axe をかけていません。検査 states を有効にすると、部品を押して調べます (--states)。`,
          `${facts.openers} control(s) declare that they open something. axe was not run on the content they reveal. The check states presses them and looks at it (--states).`,
        ),
      );
    }
    return {
      check: "axe",
      url: options.url,
      viewport,
      summary: summarize(findings),
      findings,
      checked,
      inapplicable,
      ...(gaps.length > 0 ? { unexamined: gaps } : {}),
      data: { level, wcag: version, rulesRun },
      ...(notes.length > 0 ? { notes } : {}),
    };
  });
}

/**
 * ブラウザ側で実行する。外側の変数は参照できない。
 * 検査 states と、実験的な検査 extra-reviews が調べる対象が、ページにいくつあるかを数える。
 */
function collectFacts(): { openers: number; ownCommands: number; framesSharingName: number; framesOutOfTabOrder: number; ariaHeaders: number } {
  const kikori = window.__kikori;
  // states が押すのは、開閉を宣言している部品。その条件と、開いた shadow root の中も探すことは、states.ts の候補の集め方に合わせる。
  // commandfor は、開く指定 (show-modal、show-popover、toggle-popover) のものだけを押す。popovertargetaction="hide" のものは押さない。
  // 「--」で始まる独自の指定は、何をするかがページのスクリプトで決まる。開くかもしれないので、分けて数える。
  const openers = new Set<Element>();
  const ownCommands = new Set<Element>();
  for (const el of kikori.queryAll("details:not([open]) > summary, [role='tab']:not([aria-selected='true']), [aria-expanded='false']")) openers.add(el);
  for (const el of kikori.queryAll("button[popovertarget], input[popovertarget], button[commandfor]")) {
    const command = el.getAttribute("command");
    if (command?.startsWith("--") && !el.hasAttribute("popovertarget")) {
      ownCommands.add(el);
      continue;
    }
    if (el.hasAttribute("commandfor") && !el.hasAttribute("popovertarget") && !["show-modal", "show-popover", "toggle-popover"].includes(command ?? "")) continue;
    if (el.getAttribute("popovertargetaction") === "hide") continue;
    openers.add(el);
  }
  for (const el of kikori.queryAll("[aria-haspopup]")) if (el.getAttribute("aria-haspopup") !== "false" && !el.hasAttribute("aria-expanded")) openers.add(el);
  // extra-reviews は、ページのすべてのフレーム (frame 要素と、shadow root の中のものを含む) を見る。ここでも同じ要素を数える。
  const frames = kikori.queryAll<HTMLIFrameElement | HTMLFrameElement>("iframe, frame");
  // extra-reviews が比べるのは、同じ名前を持つ iframe どうしだけ。名前の決め方は extraReviews.ts に合わせる。
  const names = frames
    .map((frame) => (kikori.ariaName(frame) || kikori.squeeze(frame.getAttribute("title"))).toLowerCase())
    .filter((name) => name !== "");
  return {
    openers: openers.size,
    ownCommands: [...ownCommands].filter((el) => !openers.has(el)).length,
    framesSharingName: names.filter((name, index) => names.indexOf(name) !== index).length,
    framesOutOfTabOrder: frames.filter((frame) => Number(frame.getAttribute("tabindex")) < 0).length,
    // extra-reviews は、文書の表だけを見る (collectUnassignedHeaders)。
    ariaHeaders: document.querySelectorAll('[role="columnheader"], [role="rowheader"]').length,
  };
}
