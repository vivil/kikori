import act from "./data/act.json";

export type Locale = "en" | "ja";

export interface Ring {
  key: "experimental" | "judged" | "automatic" | "axe";
  label: string;
  /** Share of the expected failures that were reported as failures or flagged for review. */
  value: number;
  /** Reported as failures plus flagged for review. */
  count: number;
  /** Share reported as failures: the solid part of the ring. */
  reported: number;
  found: number;
  flagged: number;
}

export interface Content {
  locale: Locale;
  /** Path from this page to the top of the site, where the shared files are. */
  root: string;
  otherLocale: { label: string; href: string; lang: Locale };
  meta: { title: string; description: string };
  nav: { label: string; menu: string; how: string; checks: string; example: string; results: string; start: string; github: string; theme: { toDark: string; toLight: string }; skip: string };
  hero: { title: string; lead: string; install: string; copy: string; /** The label of the copy button on a block that is not a command. Without it the button keeps its own label. */ copyCode?: string; copied: string; docs: string; start: string };
  rings: { summary: string; glance: { from: string; to: string; /** The label of the largest number: the result with the experimental checks on. */ top: string; /** What the three numbers are a share of. */ caption: string; link: string }; items: Ring[]; lead: string; split: (item: Ring) => string; gain: (points: string) => string; expected: number; key: { reported: string; flagged: string; axe: string }; measured: string; more: string; axe: { text: string; link: string } };
  /** What kikori can do, on the home page: a few capabilities, each with a concrete sample beside it. */
  can: { heading: string; items: { key: "operate" | "report" | "judge" | "record"; title: string; body: string; /** Where to read more: a page of this site. */ more: { page: "how" | "example" | "tools" | "record"; label: string }; sample: { caption: string; /** Left out where the rows come from the example data. */ rows?: { label: string; note?: string }[]; /** Said under the finding shown from the example audit: how many criteria failed in it. */ total?: (n: number) => string; /** What comes back from the agent, shown after the rows. */ reply?: { caption: string; label: string; note: string } } }[] };
  pages: { how: { title: string; lead: string }; index: { heading: string; items: { key: "how" | "tools" | "example" | "results" | "start" | "axe" | "record"; title: string; body: string }[] } };
  /** The page on keeping a record of an audit. */
  record: {
    title: string;
    lead: string;
    how: { heading: string; body: string; code: string; options: { caption: string; columns: [string, string]; rows: [string, string][] } };
    saved: { heading: string; lead: string; items: { term: string; body: string }[]; shots: { caption: string; columns: [string, string]; rows: [string, string][] } };
    read: { heading: string; body: string[] };
    care: { heading: string; items: string[] };
    more: { text: string; link: string };
  };
  beyond: { heading: string; lead: string; /** Said under the heading, before the list, where the heading alone does not say what the list is. */ intro?: string; items: { title: string; body: string }[] };
  how: { heading: string; lead: string; steps: { title: string; body: string }[]; status: string };
  checks: { heading: string; lead: string; /** The checks that are off by default, as a section of their own after the table. Without it the lead covers them. */ experimental?: { heading: string; lead: string; /** What each check looks at, and the name that turns it on. */ items: { label: string; name: string }[]; /** A sentence that introduces the example command, and the command. */ example: { lead: string; code: string }; after: string }; caption: string; columns: [string, string, string]; rows: [string, string, string][] };
  start: { heading: string; /** The name of the tab list, where the heading of the page would not tell what the tabs choose between. */ tabsLabel?: string; lead: string; /** What to do once kikori is added, whichever client it was added to. */ next?: string; /** What kikori needs to run. The page about axe-core repeats it. */ requires: string; tabs: { id: string; label: string; body: string; code: string; language: string; /** The label of the copy button, when the block is not a command. */ copy?: string }[]; options: string; optionsLink: string };
  mobile: { heading: string; body: string; link: string };
  footer: { license: string; disclaimer: string; npm: string; github: string; issues: string };
  notFound: { metaTitle: string; picture: string; title: string; body: string; home: string };
  /** The page for people who look for a way to run axe-core through MCP. kikori is not a Deque product, and the page says so. */
  axe: {
    title: string;
    lead: string;
    independent: string;
    core: { heading: string; body: string[] };
    run: { heading: string; lead: string; ask: string; prompt: string; /** Said before the list of notes. */ notesLead?: string; notes: string[]; more: string };
    adds: { heading: string; lead: string; caption: string; judgment: string; how: string; tools: string };
    compare: { heading: string; /** One paragraph each. */ note: string[] };
    limits: { heading: string; /** A heading of its own for the notes about axe-core and Deque Systems. Without it they close the list above. */ relation?: string; items: string[]; deque: string; dequeLink: string; marks: string };
  };
  example: {
    title: string;
    lead: string;
    measured: (version: string, date: string) => string;
    page: { heading: string; body: string; before: string; after: string };
    ask: { heading: string; body: string; register: string; /** Said between the command and the request, where the text before the command does not already lead to the request. */ then?: string; prompt: string; took: (seconds: number) => string };
    statuses: {
      heading: (criteria: number) => string;
      lead: (criteria: number) => string;
      caption: string;
      columns: [string, string, string, string];
      meaning: Record<StatusKey, string>;
      /** Said before what kikori says about each page and the number of findings. */
      verdictLead?: string;
      findings: (fail: number, review: number) => string;
      verdict: string;
    };
    failed: { heading: (count: number) => string; lead: string; caption: string; columns: [string, string, string, string, string]; still: (criteria: string, count: number, allLater: boolean) => string };
    shape: { heading: string; lead: string; row: string; finding: string };
    evidence: { heading: string; lead: string; label: string; abridged: string };
    caution: { heading: string; body: (open: number, manual: number) => string };
    next: { results: string; start: string };
  };
  results: {
    title: string;
    lead: string;
    measured: (version: string, date: string) => string;
    /** The first screen: the share each tool found in both measurements. */
    summary: {
      act: { heading: string; lead: (testcases: number, expected: number) => string; more: string };
      operated: { heading: string; lead: (pages: number, fail: number) => string; more: string };
      tools: Record<"axe" | "kikori" | "judged" | "experimental" | "judgedExperimental", string>;
      value: (count: number, all: number) => string;
      split: (reported: number, flagged: number, falseAlarms: number) => string;
      gain: (points: string) => string;
      key: { reported: string; flagged: string; axe: string };
    };
    contents: string;
    act: {
      heading: string;
      lead: (testcases: number, rules: number, expected: number) => string;
      caption: string;
      columns: Record<"axe" | "kikori" | "withJudgment" | "experimental" | "experimentalWithJudgment", string>;
      rows: { found: string; flagged: string; missed: string; falseAlarms: string; recall: string; surfaced: string; precision: string };
      notes: string[];
      link: string;
      alarms: {
        heading: string;
        /** `axe` is the number of false alarms of axe-core on its own. They do not come from a judgment. */
        lead: (judged: number, all: number, axe: number) => string;
        labels: { cases: string; page: string; expects: string; answer: string; result: string; reason: string; cause: string; counted: string };
        expected: Record<"passed" | "inapplicable", string>;
        answer: string;
        counted: { both: string; last: string; axe: string; other: string };
        /**
         * What is on the page, what ACT expects and where the difference comes from, by ACT rule id. Written by hand:
         * review it when the set of false alarms changes. A rule without an entry shows only its test cases, the
         * answer and the model's reasons.
         */
        rules: Record<string, { page: string; expects: string; cause: string }>;
        /** Shown after the list, whatever it holds. */
        once: string;
        confirm: string;
      };
    };
    operated: {
      heading: string;
      lead: (pages: number, fail: number, pass: number) => string;
      /** What the axe-core column measures: kikori runs axe-core itself. */
      axeNote: string;
      caption: string;
      tools: Record<"axe" | "kikori" | "experimental", string>;
      columns: { reported: string; surfaced: string; judgment: string; notChecked: string; missed: string; falseAlarms: string };
      /** A count with its share, the share already formatted. */
      count: (count: number, share: string) => string;
      base: (fail: number, pass: number) => string;
      notes: (disputed: number) => string[];
      byCriterion: { heading: string; lead: string; caption: string; criterion: string; level: string; fail: string; missed: string; falseAlarms: string; found: (count: number, all: number) => string };
      issues: { heading: string; lead: (count: number) => string; caption: string };
      disputed: { heading: string; lead: (count: number) => string; reason: string; about: (criterion: string, expected: string) => string };
      pages: {
        heading: string;
        lead: string;
        summary: (id: string, name: string, count: number, issues: number) => string;
        columns: [string, string, string, string, string];
        expected: Record<"fail" | "pass", string>;
        outcomes: Record<"fail" | "review" | "judgment" | "not_checked" | "none" | "error", string>;
        verdicts: Record<"missed" | "falseAlarm", string>;
        disputed: string;
        manifests: { default: string; experimental: string };
      };
      /** WCAG's names of the success criteria measured here. */
      names: Record<string, string>;
      measured: (kikori: string, axe: string, date: string) => string;
    };
    live: {
      heading: string;
      lead: (pages: number, runs: number) => string;
      totals: { completed: string; unfinished: string; unstable: string; median: string; slowest: string; memory: string };
      of: (done: number, all: number) => string;
      /** A number of pages, with its unit where the language needs one. */
      pages: (count: number) => string;
      seconds: (value: string) => string;
      groups: Record<string, string>;
      groupNotes: Record<string, string>;
      /** How the two versions of a W3C demo page are named after the page name. */
      versions: { before: string; after: string };
      columns: [string, string, string, string, string, string];
      yes: string;
      no: string;
      machine: (version: string, date: string, chromium: string, node: string, cpus: number, memoryGb: number) => string;
    };
    tokens: {
      heading: string;
      /** `kikori` is the version the table was measured with, `current` the version of the other measurements. */
      lead: (runs: number, kikori: string, current: string) => string;
      caption: string;
      columns: [string, string, string, string, string, string];
      pages: Record<"before" | "after", string>;
      tasks: Record<"checks" | "whole", string>;
      range: (median: string, min: string, max: string) => string;
      seconds: (value: number) => string;
      notes: string[];
      measured: (kikori: string, claudeCode: string, model: string, date: string, current: string) => string;
    };
    limits: { heading: string; items: string[] };
  };
}

export type StatusKey = "fail" | "review" | "needs_judgment" | "no_issue_found" | "inapplicable" | "not_checked";

const REPO = "https://github.com/vivil/kikori";

// The numbers of the comparison come from kikori's own result file. See scripts/import-data.mjs.
const A = act.columns;
const EXPECTED = act.expectedFailures;
const pct = (value: number) => value.toFixed(1);
// The day the model made its judgments, and how many of the rules need one. kikori's result file holds neither,
// and `act.generated` is the day the automatic checks were run. Set both when the judgments are made again.
const JUDGED = "2026-12-24";
const JUDGED_RULES = 20;
// The kikori version whose material the model judged. Set it by hand when the rules are judged again, not from act.json,
// so that a new release does not claim material it was not judged from.
const MATERIAL_CHECKED = "0.14.0";
const SAME_PRECISION = pct(A.withJudgment.precision) === pct(A.experimentalWithJudgment.precision);
const JUDGED_ALARMS = A.withJudgment.falseAlarms;
// What the judgment cost in false alarms and precision. The home page and the page about axe-core both say it.
const ALARMS = {
  en: `The judgment can add false alarms: ${JUDGED_ALARMS === 1 ? "here it added one" : `here it added ${JUDGED_ALARMS}`}, and precision is ${SAME_PRECISION ? `${pct(A.withJudgment.precision)}%, with or without the experimental checks` : `${pct(A.withJudgment.precision)}%, or ${pct(A.experimentalWithJudgment.precision)}% with the experimental checks`}, against ${pct(A.kikori.precision)}% for the automatic checks and ${pct(A.axe.precision)}% for axe-core.`,
  ja: `モデルに判断させると、不適合ではないものを不適合として報告することがあります。これを誤検出と呼びます。この計測での誤検出は ${JUDGED_ALARMS} 件でした。${SAME_PRECISION ? `モデルの判断を加えた 2 つの結果では、不適合として報告したもののうち正しかった割合は ${pct(A.withJudgment.precision)}% です。実験的な検査を有効にしても、この割合は変わりません。` : `不適合として報告したもののうち正しかった割合は、モデルの判断を加えた結果では ${pct(A.withJudgment.precision)}% です。実験的な検査も有効にした結果では ${pct(A.experimentalWithJudgment.precision)}% です。`}${pct(A.kikori.precision) === pct(A.axe.precision) ? `kikori の自動検査のみの結果と axe-core 単体の結果では、どちらも ${pct(A.axe.precision)}% です。` : `kikori の自動検査のみの結果では ${pct(A.kikori.precision)}%、axe-core 単体の結果では ${pct(A.axe.precision)}% です。`}`,
};
// The Japanese name of the outermost result. The notes under the comparison and the table of measurements name it too.
const RING_EXPERIMENTAL_JA = "kikori + モデルの判断 + 実験的な検査";
// Said under each comparison in Japanese. W3C takes reports of how far a tool implements the ACT Rules; kikori publishes one for its default automatic checks.
const ACT_REPORT_JA = "W3C は、ツールが ACT Rules をどこまで実装しているかの報告 (実装報告) を受け付けています。kikori は、既定の自動検査の結果だけを、実装報告として https://kikori.dev/act-implementation-report.json で公開しています。モデルの判断や実験的な検査を加えた結果は、実装報告に含めていません。";
// What kikori is, as the pages that a visitor can land on say it first.
const WHAT_JA = "kikori は、ページが WCAG の達成基準を満たしているかを、実際のブラウザで調べる MCP サーバーです。";
const ring = (key: Ring["key"], label: string): Ring => {
  const column = { experimental: A.experimentalWithJudgment, judged: A.withJudgment, automatic: A.kikori, axe: A.axe }[key];
  return { key, label, value: column.surfaced, count: column.found + column.flagged, reported: column.recall, found: column.found, flagged: column.flagged };
};

/** WCAG's names of the success criteria on the operated pages, as kikori names them. */
const NAMES_EN: Record<string, string> = {
  "1.3.2": "Meaningful Sequence",
  "1.4.2": "Audio Control",
  "1.4.4": "Resize Text",
  "1.4.10": "Reflow",
  "1.4.12": "Text Spacing",
  "1.4.13": "Content on Hover or Focus",
  "2.1.1": "Keyboard",
  "2.1.2": "No Keyboard Trap",
  "2.1.4": "Character Key Shortcuts",
  "2.2.1": "Timing Adjustable",
  "2.2.2": "Pause, Stop, Hide",
  "2.3.1": "Three Flashes or Below Threshold",
  "2.3.3": "Animation from Interactions",
  "2.4.3": "Focus Order",
  "2.4.7": "Focus Visible",
  "2.4.11": "Focus Not Obscured (Minimum)",
  "2.5.1": "Pointer Gestures",
  "2.5.2": "Pointer Cancellation",
  "2.5.7": "Dragging Movements",
  "2.5.8": "Target Size (Minimum)",
  "3.2.1": "On Focus",
  "3.2.2": "On Input",
  "3.3.1": "Error Identification",
  "3.3.3": "Error Suggestion",
  "3.3.4": "Error Prevention (Legal, Financial, Data)",
  "3.3.8": "Accessible Authentication (Minimum)",
  "4.1.2": "Name, Role, Value",
  "4.1.3": "Status Messages",
};
const NAMES_JA: Record<string, string> = {
  "1.3.2": "意味のある順序",
  "1.4.2": "音声の制御",
  "1.4.4": "テキストのサイズ変更",
  "1.4.10": "リフロー",
  "1.4.12": "テキストの間隔",
  "1.4.13": "ホバー又はフォーカスで表示されるコンテンツ",
  "2.1.1": "キーボード",
  "2.1.2": "キーボードトラップなし",
  "2.1.4": "文字キーのショートカット",
  "2.2.1": "タイミング調整可能",
  "2.2.2": "一時停止、停止、非表示",
  "2.3.1": "3 回の閃光、又は閾値以下",
  "2.3.3": "インタラクションによるアニメーション",
  "2.4.3": "フォーカス順序",
  "2.4.7": "フォーカスの可視化",
  "2.4.11": "隠されないフォーカス (最低限)",
  "2.5.1": "ポインタのジェスチャ",
  "2.5.2": "ポインタのキャンセル",
  "2.5.7": "ドラッグ動作",
  "2.5.8": "ターゲットのサイズ (最低限)",
  "3.2.1": "フォーカス時",
  "3.2.2": "入力時",
  "3.3.1": "エラーの特定",
  "3.3.3": "エラー修正の提案",
  "3.3.4": "エラー回避 (法的、金融、データ)",
  "3.3.8": "アクセシブルな認証 (最低限)",
  "4.1.2": "名前 (name)・役割 (role)・値 (value)",
  "4.1.3": "ステータスメッセージ",
};

const en: Content = {
  locale: "en",
  root: "./",
  otherLocale: { label: "日本語", href: "ja/", lang: "ja" },
  meta: {
    title: "kikori: an MCP server that audits WCAG by operating the page",
    description: "Open-source MCP server for WCAG 2.2 audits. kikori runs axe-core in a real browser, adds checks that operate the page, and hands the rest to your agent.",
  },
  nav: {
    label: "Main",
    menu: "Menu",
    how: "How it works",
    checks: "Tools",
    example: "Example",
    results: "Measurements",
    start: "Get started",
    github: "GitHub",
    theme: { toDark: "Switch to dark theme", toLight: "Switch to light theme" },
    skip: "Skip to main content",
  },
  hero: {
    title: "WCAG audits that operate the page",
    lead: "kikori is an MCP server for coding agents. It opens the page in a real browser, operates it, and tells the agent how each WCAG 2.2 success criterion came out.",
    install: "claude mcp add kikori -- npx -y kikori",
    copy: "Copy command",
    copied: "Copied",
    docs: "Read the documentation",
    start: "Add it to another MCP client",
  },
  rings: {
    summary: "A tree stump seen from above. Its four growth rings stand for four results on the ACT Rules test cases. The innermost is axe-core alone. The outermost is kikori with a model's judgment and the experimental checks.",
    glance: {
      from: "axe-core alone",
      to: "kikori + a model's judgment",
      top: "With the experimental checks on",
      caption: `Of the ${EXPECTED} test cases in the W3C ACT Rules that are expected to fail, the share reported as a failure or flagged for review. The experimental checks are off by default.`,
      link: "See all the measurements",
    },
    expected: EXPECTED,
    split: (item) => `${item.found} reported as failures, ${item.flagged} flagged for review`,
    lead: `Of the ${EXPECTED} expected failures in the W3C ACT Rules test cases, axe-core alone reports or flags ${pct(A.axe.surfaced)}%. kikori reaches ${pct(A.kikori.surfaced)}% with its automatic checks, and ${pct(A.withJudgment.surfaced)}% once an agent adds its judgment.`,
    gain: (points) => `+${points} points over axe-core alone`,
    key: { reported: "Reported as a failure", flagged: "Flagged for review", axe: "Where axe-core alone ends" },
    items: [
      ring("experimental", "kikori + a model's judgment + experimental checks"),
      ring("judged", "kikori + a model's judgment"),
      ring("automatic", "kikori, automatic checks only"),
      ring("axe", "axe-core alone"),
    ],
    measured: `Measured with kikori ${act.kikori} and axe-core ${act.axeCore} on ${act.generated}. The model's judgments were made on ${JUDGED}.`,
    more: "All the measurements",
    axe: { text: "kikori runs axe-core as one of its checks.", link: "Running axe-core through MCP with kikori" },
  },
  can: {
    heading: "What kikori does",
    items: [
      {
        key: "operate",
        title: "It operates the page",
        body: "In a real browser, kikori narrows the window, moves focus with the Tab key and hovers, and looks at what happens. It runs axe-core as well.",
        more: { page: "how", label: "Read how kikori works" },
        sample: {
          caption: "What it does, and the success criterion it checks",
          rows: [
            { label: "Narrows the window to 320px", note: "1.4.10" },
            { label: "Widens line height and letter spacing", note: "1.4.12" },
            { label: "Moves focus with the Tab key", note: "2.1.2, 2.4.7" },
            { label: "Hovers over each control", note: "1.4.13" },
            { label: "Compares screenshots taken after 5 seconds", note: "2.2.2" },
          ],
        },
      },
      {
        key: "report",
        title: "It says which element fails, and why",
        body: "Every WCAG 2.2 success criterion gets one status. A failure names the element and gives the reason, so the agent can go straight to the fix, then run that one check again to confirm it.",
        more: { page: "example", label: "See an example of the output" },
        sample: { caption: "One finding from a W3C demo page with known problems", total: (n) => `In this audit, ${n} success criteria failed.` },
      },
      {
        key: "judge",
        title: "It hands the agent what a machine cannot decide",
        body: "What an automatic check cannot decide goes to the coding agent, with the material and screenshots. To report a failure, the agent has to name the material it relied on.",
        more: { page: "tools", label: "See the list of tools" },
        sample: {
          caption: "What kikori hands over",
          rows: [{ label: "The question to answer" }, { label: "What counts as a failure" }, { label: "The material, each piece with an ID" }, { label: "Screenshots of the page" }],
          reply: { caption: "What the agent returns", label: "Its verdict, and the IDs of the material it relied on", note: "A failure without an ID is kept as a review item." },
        },
      },
      {
        key: "record",
        title: "It keeps a record of the audit",
        body: "Start kikori with --keep-record and it saves the screenshots and a manifest of the results for each page. The files stay in a folder on your machine.",
        more: { page: "record", label: "Read how to keep a record" },
        sample: {
          caption: "What is saved for each page",
          rows: [
            { label: "manifest.json", note: "the results" },
            { label: "Screenshots", note: "JPEG" },
            { label: "Playwright trace", note: "on request" },
          ],
        },
      },
    ],
  },
  pages: {
    how: {
      title: "How kikori works",
      lead: "kikori operates the page in a real browser, decides what a machine can decide, and hands the rest to your coding agent with the evidence it needs.",
    },
    index: {
      heading: "Go deeper",
      items: [
        { key: "how", title: "How it works", body: "kikori operates the page, and hands the criteria a machine cannot decide to the agent with evidence." },
        { key: "tools", title: "Tools", body: "The tool that runs the whole audit and the single checks for fixing one thing, each with the criteria it covers." },
        { key: "example", title: "Example", body: "What kikori returns for a W3C demo page, shown as it came back." },
        { key: "results", title: "Measurements", body: "The numbers from the ACT Rules test cases, from our own test pages that have to be operated and from live pages, and the false alarms one by one." },
        { key: "start", title: "Get started", body: "Add kikori to Claude Code or another MCP client with one command." },
        { key: "record", title: "Keeping a record", body: "How to save the screenshots, a manifest of the results and Playwright traces of an audit, and what to take care with." },
        { key: "axe", title: "kikori and axe-core", body: "How to run axe-core through MCP with kikori, what kikori adds, and how the two compare on the same test cases." },
      ],
    },
  },
  record: {
    title: "Keep a record of an audit",
    lead: "kikori can save the screenshots of what its checks saw, and a manifest of the results, in a folder on your machine. Later you can tell which page was audited, when, with which version, and what was found. By default it saves nothing.",
    how: {
      heading: "Start kikori so that it keeps a record",
      body: "Start kikori with the --keep-record option and the folder to save in. In Claude Code, add it with this command.",
      code: "claude mcp add kikori -- npx -y kikori --keep-record ./kikori-record",
      options: {
        caption: "The options for keeping a record",
        columns: ["Option", "What it does"],
        rows: [
          ["--keep-record <folder>", "Saves the record in this folder, in one folder for each page."],
          ["--keep-record-scope <scope>", "Which pages to keep, review or all. review, the default, keeps the pages that have a success criterion with a failure or a review item. all keeps every page."],
          ["--keep-record-trace", "Also saves a Playwright trace of the checks that operate the page."],
        ],
      },
    },
    saved: {
      heading: "What is saved for each page",
      lead: "kikori makes one folder for each page it audits, and puts these in it.",
      items: [
        { term: "manifest.json", body: "The address of the page, the time of the audit, the version of kikori, the tools and their arguments, the result for each success criterion, and the list of the saved files." },
        { term: "Screenshots", body: "What the checks saw, as JPEG files. Only the images of the elements that took focus are saved as PNG." },
        { term: "Playwright traces", body: "With --keep-record-trace, one for each check that operates the page. Open one with npx playwright show-trace to go through what the check did on the page." },
      ],
      shots: {
        caption: "The screenshots saved for each check",
        columns: ["Check", "Screenshots"],
        rows: [
          ["Every check", "The page just after it loaded, before the check changed anything"],
          ["check_reflow", "The page zoomed to 200%, and the page at 320px wide"],
          ["check_text_spacing", "The page with the text spacing widened"],
          ["check_keyboard_focus", "The screen for each element that took keyboard focus"],
          ["check_interaction", "The screen for each control that showed content on hover"],
          ["check_states", "The page after a control was pressed"],
          ["collect_evidence, capture_screenshot", "The screenshots these tools return, saved as they are"],
        ],
      },
    },
    read: {
      heading: "How the agent reads the record",
      body: [
        "The result of a tool names the folder the record was saved in. The images and the traces themselves are not in the result.",
        "In a client that can read MCP resources, the agent can read the manifest and ask for the one image it needs, without receiving all of them.",
      ],
    },
    care: {
      heading: "Take care with what is saved",
      items: [
        "Screenshots and traces hold what the page showed, as it was. Personal information and the values typed into fields stay in them. They are saved only in the folder on your machine: kikori sends them nowhere.",
        "A trace kept while auditing a signed-in page holds what was used to sign in, such as cookies. Do not hand that trace to anyone.",
        "manifest.json holds the arguments given to the tools as they were. Before you share it, check that no address in it carries a token. In what was read from the page, kikori replaces values that may be secret, such as tokens in addresses, with *** and a number, but it cannot recognise every secret.",
        "What is kept is a record of what the checks of that version saw on that day. It does not show that the page conforms to WCAG.",
      ],
    },
    more: { text: "The README describes the scope of what is kept and the fields of the result in full.", link: "Read \"Keeping a record of the checks\" in the README (GitHub)" },
  },
  beyond: {
    heading: "Checks that need a browser, not just markup",
    lead: "A rule engine reads the page as it was loaded. kikori also operates it.",
    items: [
      { title: "Reflow and zoom", body: "Renders the page at 320px wide and looks for horizontal scrolling, clipped text, and text that is no longer shown. Then renders it as if zoomed to 200% and looks for clipped text and text that does not grow." },
      { title: "Text spacing", body: "Widens line height and letter spacing, and compares before and after for text that gets cut off or overlaps." },
      { title: "Keyboard focus", body: "Presses Tab through the page. Finds missing focus indicators, elements hidden under a fixed header, and focus that cannot leave." },
      { title: "Hover and input", body: "Hovers, types character keys and changes field values. It checks that content shown on hover stays while the pointer is still over it or moves onto it, and that it can be dismissed with Esc. It also finds pages that change on a key press or a changed value." },
      { title: "Moving content", body: "Compares screenshots after five seconds to catch motion from scripts, videos and GIFs." },
      { title: "Across pages", body: "Audits several pages and compares navigation, naming and help links for consistency." },
    ],
  },
  how: {
    heading: "Automatic checks first, then the agent judges",
    lead: "Whether a text alternative fits its image cannot be decided mechanically. kikori does not pretend it can.",
    steps: [
      { title: "Audit the page", body: "audit_page runs every check and returns one status per success criterion: fail, review, needs_judgment, no_issue_found, inapplicable or not_checked." },
      { title: "Collect the evidence", body: "For criteria that need a look at the content, collect_evidence returns the question to answer, the failure condition, the evidence and a screenshot." },
      { title: "Judge, and say when you cannot", body: "The agent passes its judgments back. A failure has to name the evidence it relies on. Without it, or when the agent answers unsure, the criterion goes to a person as a review item." },
    ],
    status: "A result with no failures is not proof of conformance. Have a person verify with assistive technology before claiming it.",
  },
  checks: {
    heading: "The 11 tools kikori provides",
    lead: "kikori provides its WCAG checks as MCP tools. To audit a whole page, use audit_page. While you fix the findings one by one, you can run only the tool for the part you are fixing. The tools are listed in the table below.",
    experimental: {
      heading: "Experimental checks, off by default",
      lead: "Besides the checks that the tools in the table run, kikori has experimental checks. They are off by default. To turn them on, give their names to the --experimental option when kikori starts, separated by commas. These are the checks you can turn on, with the name to give in parentheses:",
      items: [
        { label: "Video and audio", name: "media" },
        { label: "Form errors", name: "form-errors" },
        { label: "Time limits", name: "time-limits" },
        { label: "Motion started by an action", name: "interaction-motion" },
        { label: "How Japanese text is read aloud", name: "ja-reading" },
        { label: "Patterns that the default checks do not look at", name: "extra-reviews" },
        { label: "A tool that audits only the URLs you choose", name: "site-scope" },
      ],
      example: { lead: "For example, to add kikori to Claude Code with the checks for video and audio and for form errors turned on, run:", code: "claude mcp add kikori -- npx -y kikori --experimental media,form-errors" },
      after: "Some experimental checks never report a failure: they return the spots for a person to check as review items. The check of menus and dialogs that open on a press (states) is not an experimental check. It presses parts of the page, so it runs only when kikori is started with the --states option. With it, the tool check_states is added and audit_page runs the check too. Flashes are checked by default.",
    },
    caption: "The tools kikori provides",
    columns: ["Tool", "Success criteria", "What it does"],
    rows: [
      ["audit_page", "All of WCAG 2.2 or 2.1", "Runs every other check and returns a status for each criterion"],
      ["audit_site", "All of WCAG 2.2 or 2.1", "Audits several pages and compares them for consistency"],
      ["check_axe", "Criteria covered by axe-core", "Text alternatives, contrast, labels, ARIA, language and more"],
      ["check_reflow", "1.4.4, 1.4.10", "Horizontal scrolling, overflow, and text that is clipped or no longer shown at 320px wide; clipped text and text that does not grow at 200% zoom"],
      ["check_text_spacing", "1.4.12", "Text that is cut off or overlaps after spacing is widened"],
      ["check_keyboard_focus", "2.1.1, 2.1.2, 2.4.3, 2.4.7, 2.4.11, 2.4.12, 2.4.13, 3.2.1, 4.1.2", "Focus order, focus indicators, focus hidden under a fixed header (also when moving back with Shift+Tab), keyboard traps, and focusable elements that have a click or key handler but no role"],
      ["check_link_purpose", "2.4.4, 2.4.9", "Links whose text is only a generic phrase, such as \"click here\" or \"more\", and so does not say where they lead"],
      ["check_presentation", "1.3.1, 1.3.3, 1.3.5, 1.4.2, 1.4.8, 2.2.2, 2.5.5, 2.5.8, 3.1.1, 3.1.2, 3.3.2", "Target size, text layout, moving content, autoplaying sound, missing or mismatched autocomplete, instructions that rely on position or colour, text styled like a heading that is not marked up as one, fields whose only visible cue is a placeholder, and lang attributes that do not fit the script of the text"],
      ["check_interaction", "1.4.11, 1.4.13, 2.1.1, 2.1.4, 2.2.4, 2.3.1, 2.5.1, 2.5.2, 2.5.4, 2.5.7, 3.2.1, 3.2.2, 3.2.5, 3.3.8, 3.3.9, 4.1.3", "Hover content, key shortcuts, pointer and motion input, dragging, input changes, contrast of field boundaries, flashes, new windows, authentication and status messages"],
      ["collect_evidence", "Criteria that need judgment", "The question, the failure condition, the evidence and a screenshot"],
      ["capture_screenshot", "None", "A closer look at the page or one element"],
    ],
  },
  start: {
    heading: "Add it to your agent",
    lead: "You need Node.js: 22.24.0 or later on the 22 line, 24.24.0 or later on the 24 line, or 26.15.1 or later. The browser is downloaded on first use.",
    requires: "You need Node.js: 22.24.0 or later on the 22 line, 24.24.0 or later on the 24 line, or 26.15.1 or later. The browser is downloaded on first use.",
    tabs: [
      { id: "claude-code", label: "Claude Code", body: "Register the server, then ask the agent to audit a page on your dev server.", code: "claude mcp add kikori -- npx -y kikori", language: "sh" },
      {
        id: "other",
        label: "Other MCP clients",
        body: "Add kikori to the client's MCP server settings.",
        code: `{
  "mcpServers": {
    "kikori": { "command": "npx", "args": ["-y", "kikori"] }
  }
}`,
        language: "json",
      },
      { id: "skill", label: "Agent skill", body: "Optional. Teaches the agent how to run an audit and what it must not claim.", code: "npx skills add vivil/kikori", language: "sh" },
    ],
    options: "By default kikori only opens pages on localhost. Other hosts, iframes and logged-in pages are opt-in.",
    optionsLink: "Startup options",
  },
  mobile: {
    heading: "On an Android device, experimentally",
    body: "kikori-mobile is a separate package that runs kikori's checks in a browser on an Android device connected through adb. Pages are checked with the device's own engine, fonts and screen size. The reflow and keyboard checks, and auditing several pages, are not available on a device yet. It does not inspect native apps.",
    link: "kikori-mobile on GitHub",
  },
  footer: {
    license: "MIT licensed.",
    disclaimer: "kikori is not affiliated with Deque Systems or axe-core.",
    npm: "npm",
    github: "GitHub",
    issues: "Report an issue",
  },
  notFound: {
    metaTitle: "Page not found | kikori",
    picture: "404. The zero is a tree stump with an axe stuck in it.",
    title: "Page not found",
    body: "Only a stump is left here. The page may have moved, or the link may be wrong.",
    home: "Go to the top page",
  },
  axe: {
    title: "An MCP server that runs axe-core and operates the page",
    lead: "kikori is an open-source MCP server for coding agents. Its check_axe tool runs the axe-core engine in a real browser, and its other tools check what a rule engine does not reach, several of them by operating the page.",
    independent: "kikori is an independent project. It is not a product of Deque Systems, the maker of axe-core, and Deque does not provide, sponsor or endorse it.",
    core: {
      heading: "What axe-core covers on its own",
      body: [
        "axe-core is an open-source accessibility testing engine made by Deque Systems. It applies its rules to the page as it stands in the browser and returns the elements that break a rule. The elements it could not be certain about come back separately, for a person to review.",
        `Its rules cover what can be read from the page: text alternatives, colour contrast, form labels, ARIA and the language of the page, among others. On the W3C ACT Rules test cases, axe-core ${act.axeCore} alone reported ${A.axe.found} of the ${EXPECTED} expected failures and flagged ${A.axe.flagged} more for review. That is ${pct(A.axe.surfaced)}% together, with ${A.axe.falseAlarms === 0 ? "no false alarms" : A.axe.falseAlarms === 1 ? "one false alarm" : `${A.axe.falseAlarms} false alarms`}.`,
        "axe-core does not operate the page. It does not narrow the window, press Tab or move the pointer, so a problem that only shows after one of these is outside what it checks.",
      ],
    },
    run: {
      heading: "Run axe-core through MCP",
      lead: "Register kikori with your agent. This is the command for Claude Code.",
      ask: "Then ask for the tool by name.",
      prompt: "Run check_axe on http://localhost:3000/ with kikori.",
      notes: [
        "check_axe runs axe-core and nothing else. Each finding comes with the number of the success criterion and a CSS selector, so the agent can go straight to the element.",
        "It takes a conformance level (A, AA or AAA) and a WCAG version (2.2 or 2.1). Without them it uses AA and 2.2.",
        "audit_page runs check_axe together with the other checks and returns one status per success criterion.",
      ],
      more: "Setup for other MCP clients",
    },
    adds: {
      heading: "What kikori adds to axe-core",
      lead: "Some of the other tools operate the page: they resize it, widen its text spacing, press Tab, hover and type, and measure the result. The rest read the page for other things, such as the size of targets and where links with the same text lead, or gather material for the agent's judgment. Each one lists the success criteria it covers. axe-core has rules for some of these criteria too.",
      caption: "The checks kikori provides besides axe-core",
      judgment: "Some criteria depend on meaning, such as whether a text alternative fits its image. kikori does not decide these: the agent judges them from what collect_evidence returns.",
      how: "How it works",
      tools: "All the tools",
    },
    compare: {
      heading: "axe-core alone and kikori, measured",
      note: [`The numbers hold for the ACT test cases. A review item is not a verdict, and the results with a model's judgment are one measurement. ${ALARMS.en} The result with the experimental checks needs them turned on: they are off by default. The outcomes of the default automatic checks are published as an ACT implementation report at https://kikori.dev/act-implementation-report.json; the results with a model's judgment or with the experimental checks are not part of it.`],
    },
    limits: {
      heading: "What kikori does not do",
      relation: "kikori, axe-core and Deque Systems",
      items: [
        "It does not prove conformance. A result with no failures still leaves criteria that need a person, and kikori marks them.",
        "It does not fix the page. It returns results, and the agent or a person makes the change.",
        "It is not a substitute for testing with assistive technology, or for testing with the people who use it.",
        "It does not inspect the screens of native apps.",
        "By default it opens only pages on localhost. To open pages on other hosts, allow them with an option when you add kikori.",
      ],
      deque: "Deque Systems publishes its own MCP server for axe. kikori is not that product.",
      dequeLink: "Deque's page about its Axe MCP Server",
      marks: "axe and axe-core are trademarks of Deque Systems, Inc. kikori uses the open-source axe-core engine under its licence, the Mozilla Public License 2.0.",
    },
  },
  example: {
    title: "What an audit returns",
    lead: "kikori audited a page that W3C built with accessibility barriers on purpose, and the same page with the barriers fixed. This page shows what it returned.",
    measured: (version, date) => `Run with kikori ${version} on ${date}, at WCAG 2.2 Level AA with the default checks.`,
    page: {
      heading: "The page that was audited",
      body: "The Before and After Demonstration is a small site from the W3C Web Accessibility Initiative. Each of its pages exists twice: once with barriers, once without. Its own reports evaluate the pages against WCAG 2.0.",
      before: "Home page with barriers",
      after: "Home page with the barriers fixed",
    },
    ask: {
      heading: "Ask the agent",
      body: "kikori opens only localhost unless it is told otherwise, so the server is registered with the host allowed. After that, the request is one sentence.",
      register: "claude mcp add kikori -- npx -y kikori --allow-host www.w3.org",
      prompt: "Audit https://www.w3.org/WAI/demos/bad/before/home.html with kikori.",
      took: (seconds) => `The agent calls audit_page. Here it returned in about ${seconds} seconds.`,
    },
    statuses: {
      heading: (criteria) => `One status for each of the ${criteria} success criteria`,
      lead: () => "The result is not a score. Every success criterion of the target level gets one of six statuses, so what was not checked is as visible as what failed.",
      caption: "Number of success criteria in each status, before and after the fix",
      columns: ["Status", "What it means", "With barriers", "Fixed"],
      meaning: {
        fail: "A check found a failure.",
        review: "Something was found that a person has to look at.",
        needs_judgment: "The content has to be looked at. collect_evidence gathers the material for the agent.",
        no_issue_found: "Nothing was found within what automation covers. Not a guarantee.",
        inapplicable: "The page has nothing the criterion applies to.",
        not_checked: "Not checked in this run, or only in part. Some of these can be checked with an experimental check or with audit_site; the rest need a person.",
      },
      findings: (fail, review) => `${fail} failures and ${review} review items in all.`,
      verdict: "What kikori says about the result",
    },
    failed: {
      heading: (count) => `The ${count} criteria that failed on the page with barriers`,
      lead: "Each failure names the element and says what is wrong. One finding per criterion is shown here.",
      caption: "Failed success criteria on the page with barriers",
      columns: ["Success criterion", "Level", "Failures", "One of the findings", "On the fixed page"],
      still: (criteria, count, allLater) =>
        `Still failing on the fixed page: ${criteria}.${allLater ? ` ${count === 1 ? "It was" : count === 2 ? "Both were" : "All of them were"} added to WCAG after version 2.0, which the demonstration is evaluated against. kikori reports ${count === 1 ? "it" : "them"} all the same.` : ""}`,
    },
    shape: {
      heading: "What comes back",
      lead: "A row for the criterion, and under it the findings. A finding carries the measurements behind it, so the agent can go straight to the element.",
      row: "One row of criteria",
      finding: "One of its findings",
    },
    evidence: {
      heading: "What the agent gets for a criterion that needs judgment",
      lead: "Here collect_evidence found a line that is styled like a heading and is not marked up as one. Whether it works as a heading is a question about meaning, so kikori does not answer it. It returns the question, when to answer fail, when to answer unsure, and the material.",
      label: "One item returned by collect_evidence",
      abridged: "A long explanatory note inside the evidence is left out here.",
    },
    caution: {
      heading: "What the result does not say",
      body: (open, manual) => `A result with no failures is not proof of conformance. On the fixed page, ${open} criteria are still waiting for a review or a judgment, and ${manual} were not checked in this run, or only in part. Some of those can be checked with an experimental check or with audit_site, which compares pages; the rest need a person.`,
    },
    next: { results: "See the measurements", start: "Add kikori to your agent" },
  },
  results: {
    title: "Measurements",
    lead: "How much kikori finds, and whether it gets through real pages. The numbers on this page are copied from the output of the measurements.",
    measured: (version, date) => `Accuracy measured with kikori ${version}: the automatic checks on ${date}, the model's judgments on ${JUDGED}.`,
    summary: {
      act: {
        heading: "ACT Rules test cases",
        lead: (testcases, expected) => `${testcases} test cases that W3C publishes with their expected outcome. The share of the ${expected} expected failures that each tool reported or flagged.`,
        more: "Results on the ACT Rules test cases",
      },
      operated: {
        heading: "Our own test pages that have to be operated",
        lead: (pages, fail) => `${pages} test pages written by this project, which show a failure only once they are resized, tabbed through, hovered or submitted. The share of the ${fail} expected failures that each tool reported or flagged.`,
        more: "Results on our own test pages",
      },
      tools: {
        axe: "axe-core alone",
        kikori: "kikori",
        judged: "kikori + model's judgment",
        experimental: "kikori + experimental checks",
        judgedExperimental: "kikori + judgment + experimental checks",
      },
      value: (count, all) => `${count} of ${all}.`,
      split: (reported, flagged, falseAlarms) => `${reported} reported as failures, ${flagged} flagged for review, ${falseAlarms} false ${falseAlarms === 1 ? "alarm" : "alarms"}`,
      gain: (points) => `+${points} points over axe-core alone`,
      key: { reported: "Reported as a failure", flagged: "Flagged for review", axe: "Where axe-core alone ends" },
    },
    contents: "On this page",
    act: {
      heading: "Accuracy on the W3C ACT Rules test cases",
      lead: (testcases, rules, expected) => `W3C publishes test cases with the outcome each one should have. ${testcases} of them, from ${rules} rules, were run. ${expected} are expected to fail.`,
      caption: "Results on the ACT Rules test cases",
      columns: {
        axe: "axe-core alone",
        kikori: "kikori, automatic checks",
        withJudgment: "kikori with a model's judgment",
        experimental: "With experimental checks, automatic",
        experimentalWithJudgment: "With experimental checks and a model's judgment",
      },
      rows: {
        found: "Reported as failing",
        flagged: "Only flagged",
        missed: "Missed",
        falseAlarms: "False alarms",
        recall: "Share reported",
        surfaced: "Share reported or flagged",
        precision: "Share of reports that were right",
      },
      notes: [
        "The columns of automatic checks can be reproduced by anyone with npm run benchmark:act.",
        "The columns with a model's judgment come from Claude, which judged each rule once with the expected outcomes hidden. Another model, or the same model on another day, gives different numbers. Read them as one measurement.",
        `The model judged every rule that needs its judgment (${JUDGED_RULES} of the ${act.rules}) once, on ${JUDGED}, with the expected outcomes hidden, and its reasons are recorded. The material was the one kikori ${MATERIAL_CHECKED} gives for each rule, with the screenshot that collect_evidence takes of each page. A failing answer names the material it relies on by ID, and the benchmark hands it to kikori as a caller would; an answer with an ID that kikori does not find in the page's material counts as flagged for review. Of the 65 failing answers, kikori found the material of 62. The other three also named the frames captured from a video, which kikori did not find again when it ran the audit, so they count as flagged. The automatic checks were run with kikori ${act.kikori} on ${act.generated}. The model did not judge again for ${act.kikori}: the material of these rules was collected with both versions and is the same. The guidance that goes with the material for 1.4.5 changed in 0.14.1, so the answers for that criterion were given under the earlier guidance.`,
        "The experimental checks are off by default.",
        "The outcomes of the default automatic checks are published as an ACT implementation report at https://kikori.dev/act-implementation-report.json. The results with a model's judgment or with the experimental checks are not part of that report.",
      ],
      link: "Method, limits and per-rule numbers",
      alarms: {
        heading: "The false alarms, one by one",
        lead: (judged, all, axe) =>
          `A false alarm is a test case that ACT expects to pass, or to be outside the rule, and that was reported as a failure. kikori's automatic checks have none. ${axe > 0 ? `axe-core on its own has ${axe === 1 ? "one" : axe}, listed last. It does not come from a judgment. ` : ""}${judged === all ? `The model's judgment adds ${judged}, with or without the experimental checks.` : `The model's judgment adds ${judged}, and ${all} when the experimental checks are on.`} Each one is listed with the reason the model gave for its answer. The reason is quoted as the model wrote it, in English, and has not been corrected, so it can say something that is not true of the page. For the false alarms that have been examined, the list also says what is on the page, what ACT expects and where the difference comes from.`,
        labels: { cases: "Test cases", page: "On the page", expects: "What ACT expects", answer: "The model's answer", result: "axe-core's result", reason: "The model's reason", cause: "Where the difference comes from", counted: "Counted in" },
        expected: { passed: "expected to pass", inapplicable: "expected to be outside the rule" },
        answer: "Failure",
        counted: {
          both: "Both columns with a model's judgment",
          last: "Only the column with the experimental checks",
          axe: "Only the column for axe-core alone",
          other: "Other columns",
        },
        rules: {
          b5c3f8: {
            page: "An XML document whose root is a math element with lang=\"en\". It is not an HTML page.",
            expects: "Outside the rule. The rule applies to the html element of an HTML page, and this document has none.",
            cause: "The browser. Chromium shows an XML document without a stylesheet in its own viewer, an HTML tree that has no lang attribute, and axe-core tests that tree. kikori recognises the viewer and does not run axe-core on it, so kikori's own columns do not report this page.",
          },
          b20e66: {
            page: "Two elements with role=\"link\", each with the text \"Link text\". Clicking either one opens the same page.",
            expects: "A pass. The rule tests whether links that share a name lead to the same thing, and these two do.",
            cause: "Not the material. It gives the text of both links and shows that they go to the same place, and the model read that correctly. The difference is in the question. kikori's guide for 2.4.9 also asks whether the text of a link, on its own, says where the link goes, and \"Link text\" does not. The ACT rule tests only whether links with the same name are equivalent, so a placeholder used twice for the same destination passes it. The guide was not narrowed to fit this ACT page: a link whose text names nothing does not tell its purpose from the link text alone, which is what 2.4.9 asks.",
          },
          qt1vmo: {
            page: "One photo of fireworks with alt=\"fireworks\" and aria-hidden=\"true\". It is the only content on the page.",
            expects: "Outside the rule. The rule tests whether the name that reaches assistive technology describes the image, and this image has none, because it is hidden.",
            cause: "Not the material. It says the image is hidden and keeps its alt text apart from its name, and the model read both correctly. The difference is in the question. kikori's guide judges success criterion 1.1.1 as a whole: an image that conveys information fails when it is hidden from assistive technology and the same information is not given elsewhere. The ACT rule tests only whether exposed names are descriptive. kikori's guide was deliberately not narrowed to fit this ACT page, because a page that hides its only informative image from screen readers does not give that information to their users.",
          },
        },
        once: "Each rule was judged once. Another run can give other answers.",
        confirm: "Treat a failure that comes from the model's judgment as a finding to confirm.",
      },
    },
    operated: {
      heading: "Accuracy on our own test pages that have to be operated",
      lead: (pages, fail, pass) => `The ACT Rules test cases can mostly be answered by reading the HTML. So ${pages} more test pages were written, each of which has to be resized, tabbed through, hovered, submitted or left alone for a while before it shows whether it meets one success criterion. ${fail} are expected to fail their criterion and ${pass} to pass it.`,
      axeNote:
        "kikori runs axe-core as part of its own audit. So the axe-core column shows what the same audit finds without the checks that operate the page, and the difference between the columns is what operating the page adds. These pages were chosen because they cannot be judged without operating them, so axe-core finding almost nothing here says nothing about how axe-core does on other pages.",
      caption: "Results on our own test pages that have to be operated",
      tools: { axe: "axe-core alone", kikori: "kikori", experimental: "kikori + experimental checks" },
      columns: { reported: "Reported as failing", surfaced: "Reported or flagged", judgment: "Asks for a judgment", notChecked: "Not checked", missed: "Missed", falseAlarms: "False alarms" },
      count: (count, share) => `${count} (${share}%)`,
      base: (fail, pass) => `Shares are of the ${fail} pages expected to fail, except false alarms, which are of the ${pass} pages expected to pass.`,
      notes: (disputed) => [
        "The pages were written for this measurement from the text of WCAG 2.2, by AI agents that were not shown kikori's code. The expected outcomes were fixed before kikori was run on them. They are still made by the same project as kikori, so this is weaker evidence than the ACT Rules, which a W3C group maintains.",
        `${disputed} pages whose expected outcome reviewers can disagree on are listed with the reason, but left out of the counts.`,
        "Flagged means the tool pointed at the place and left the decision to a person. Asking for a judgment means kikori returned the criterion as needs_judgment. The model's judgment was not measured here.",
        "Not checked means kikori returned the criterion as not_checked: it did not look, or could not look at all of the page, and says so. These pages count as neither found nor missed. Up to the measurement of kikori 0.12.0, this page counted them as missed, so the two numbers of missed pages cannot be compared.",
      ],
      byCriterion: {
        heading: "By success criterion",
        lead: "Pages expected to fail that each tool reported or flagged. Missed pages and false alarms are those of kikori with the experimental checks, in bold where there are any. A page that is neither found nor missed is one where kikori asked for a judgment or did not check the criterion.",
        caption: "Results by success criterion",
        criterion: "Success criterion",
        level: "Level",
        fail: "Expected to fail",
        missed: "Missed",
        falseAlarms: "False alarms",
        found: (count, all) => `${count} / ${all}`,
      },
      issues: {
        heading: "Missed pages and false alarms",
        lead: (count) => `The ${count} pages where kikori, with or without the experimental checks, missed an expected failure, reported a failure on a page expected to pass, or stopped with an error.`,
        caption: "Pages that kikori missed or reported wrongly",
      },
      disputed: {
        heading: "Disputed pages",
        lead: (count) => `The ${count} pages whose expected outcome reviewers can disagree on. They are not counted.`,
        reason: "Why it is disputed",
        about: (criterion, expected) => `${criterion}, expected to ${expected === "Fails" ? "fail" : "pass"}`,
      },
      pages: {
        heading: "Every page",
        lead: "Each test page can be opened. The expected outcome of every page, with the reason, is in two lists (JSON).",
        summary: (id, name, count, issues) => `${id} ${name}: ${count} pages${issues ? `, ${issues} missed or reported wrongly` : ""}`,
        columns: ["Page", "Expected", "axe-core alone", "kikori", "kikori + experimental checks"],
        expected: { fail: "Fails", pass: "Passes" },
        outcomes: { fail: "Reported", review: "Flagged", judgment: "Asks for a judgment", not_checked: "Not checked", none: "Nothing", error: "Error" },
        verdicts: { missed: "missed", falseAlarm: "false alarm" },
        disputed: "disputed, not counted",
        manifests: { default: "Pages for the default checks", experimental: "Pages for the experimental checks" },
      },
      names: NAMES_EN,
      measured: (kikori, axe, date) => `Measured on ${date} with kikori ${kikori} and axe-core ${axe}.`,
    },
    live: {
      heading: "Runs on live pages",
      lead: (pages, runs) => `audit_page was run ${runs} times on each of ${pages} pages: pages that W3C publishes to be tested, and this website. This shows whether an audit finishes and gives the same result each time. It does not measure accuracy.`,
      totals: {
        completed: "Audits that finished",
        unfinished: "Pages where a check could not finish",
        unstable: "Pages where a status differed between runs",
        median: "Time for one audit, median over the pages",
        slowest: "Slowest single audit",
        memory: "Peak memory, kikori and the browser together",
      },
      of: (done, all) => `${done} of ${all}`,
      pages: (count) => `${count}`,
      seconds: (value) => `${value} s`,
      groups: {},
      groupNotes: {
        "W3C Before and After Demonstration": "The same four pages, once with accessibility barriers built in on purpose and once with them fixed.",
        "ARIA Authoring Practices Guide examples": "Working examples of interactive components, each with scripted keyboard and pointer behaviour.",
        "kikori.dev": "This website, in English and Japanese.",
      },
      versions: { before: "with barriers", after: "fixed" },
      columns: ["Page", "Audits that finished", "Median time (s)", "Slowest (s)", "Peak memory", "Same result every run"],
      yes: "Yes",
      no: "No",
      machine: (version, date, chromium, node, cpus, memoryGb) =>
        `Measured with kikori ${version} on ${date}, with Chromium ${chromium} and Node.js ${node.replace(/^v/, "")}, on a Linux machine with ${cpus} CPUs and ${memoryGb} GB of memory. The times include the network and change from run to run.`,
    },
    tokens: {
      heading: "Tokens used in Claude Code",
      lead: (runs, kikori, current) =>
        `What it costs an agent to run an audit. ${kikori === current ? "" : `This was measured with kikori ${kikori} and was not measured again for ${current}. `}Claude Code was asked to audit one page with kikori, ${runs} times for each case, in a new session each time. The middle value is shown, with the lowest and the highest after it.`,
      caption: "Tokens, turns and time for one audit of one page in Claude Code",
      columns: ["Page and task", "Input tokens", "Output tokens", "Turns", "Time", "Cost at list price"],
      pages: { before: "Page with barriers", after: "Page with the barriers fixed" },
      tasks: { checks: "automatic checks, then a report", whole: "the whole audit, with the agent's judgment" },
      range: (median, min, max) => `${median} (${min} to ${max})`,
      seconds: (value) => `${value} s`,
      notes: [
        "Input tokens count everything the model read over the session. Each turn reads the conversation so far again, so most of them are read from the cache, which is billed at a lower rate.",
        "In these sessions, about 33,000 of the input tokens in each turn were Claude Code's own instructions and tools, as set up on the machine that measured. They are there before kikori is involved, and differ from one setup to another.",
        "What audit_page and collect_evidence return for these pages is larger than Claude Code reads in one piece. Claude Code saves it to a file, and the agent reads the parts it needs. The agent was allowed to read files and run commands for that.",
        // Written for the measurement with kikori 0.14.1. Read it again whenever the token table is measured again.
        "The model decides how far to go. claude-sonnet-5-6 went on to collect evidence in all six sessions where it was asked only for the automatic checks and a report. Each time it also judged some of the criteria and passed the judgments back to kikori. The rows for that task include this work. The model of the earlier measurements, claude-sonnet-5-5, stopped at the report: in three sessions run for comparison, with kikori 0.13.0, it used 253,000 to 357,000 input tokens.",
        "An agent does not work the same way twice, so the numbers move from run to run.",
        "The cost is what Claude Code reported at the model's list price.",
      ],
      measured: (kikori, claudeCode, model, date, current) => `Measured with kikori ${kikori}, Claude Code ${claudeCode} and the model ${model} on ${date}.${kikori === current ? "" : ` Not measured again for kikori ${current}.`} The pages are the two home pages of the W3C Before and After Demonstration.`,
    },
    limits: {
      heading: "What these numbers do not say",
      items: [
        "They do not say that a page with no reported failure conforms to WCAG. Many criteria need a person, and kikori marks them as such.",
        "Most ACT test cases can be answered by reading a page's markup. Few of them need the page to be operated. So the checks in which kikori operates the page, such as reflow, text spacing and hover content, are hardly exercised by this benchmark. They are measured on separate pages, in the section on our own test pages.",
        "The live pages are a small set chosen because they are published to be tested. Other pages can behave differently, take longer or need more memory.",
        "The numbers belong to the version and the day they were measured, which each section names. The accuracy and the runs on live pages are measured again for each release. The token table is not always: it says which version it was measured with.",
      ],
    },
  },
};


const ja: Content = {
  locale: "ja",
  root: "../",
  otherLocale: { label: "English", href: "../", lang: "en" },
  meta: {
    title: "kikori: ページを操作して WCAG を検証する MCP サーバー",
    description: "kikori は、axe-core による検査に加え、実際のブラウザでページを操作して WCAG 2.2 を検証する MCP サーバーです。自動検査だけでは判定できない達成基準は、判断材料を添えてコーディングエージェントに渡します。",
  },
  nav: {
    label: "メイン",
    menu: "メニュー",
    how: "しくみ",
    checks: "ツール",
    example: "出力の例",
    results: "計測の結果",
    start: "導入方法",
    github: "GitHub",
    theme: { toDark: "ダークテーマに切り替える", toLight: "ライトテーマに切り替える" },
    skip: "本文へ移動",
  },
  hero: {
    title: "ページを操作して確かめる WCAG 検証",
    lead: "kikori は、コーディングエージェント向けの MCP サーバーです。実際のブラウザでページを開いて操作し、WCAG 2.2 の達成基準を 1 つずつ調べて、結果をエージェントに返します。",
    install: "claude mcp add kikori -- npx -y kikori",
    copy: "コマンドをコピー",
    copyCode: "コードをコピー",
    copied: "コピーしました",
    docs: "ドキュメントを読む",
    start: "ほかの MCP クライアントに追加する",
  },
  rings: {
    summary: "上から見た切り株の図。4 本の年輪は、ACT Rules のテストケースで測った 4 つの結果を表す。いちばん内側が axe-core 単体。いちばん外側は、モデルの判断と実験的な検査を加えた kikori。",
    glance: {
      from: "axe-core 単体",
      to: "kikori + モデルの判断",
      top: "実験的な検査も有効にすると",
      caption: `W3C が公開している ACT Rules のテストケースのうち、正解が不適合の ${EXPECTED} 件について、不適合として報告したか、要確認として指摘した割合です。実験的な検査は、既定では無効になっています。`,
      link: "計測の結果をすべて見る",
    },
    expected: EXPECTED,
    split: (item) => `不適合として報告 ${item.found} 件、要確認として指摘 ${item.flagged} 件`,
    lead: `axe-core 単体と kikori が不適合をどこまで見つけられるかを、W3C が公開している ACT Rules のテストケースで比べました。テストケースには、それぞれ正解が付いています。正解が不適合のテストケースは ${EXPECTED} 件です。このうち、axe-core 単体が見つけたのは ${pct(A.axe.surfaced)}% でした。kikori は、自動検査だけで ${pct(A.kikori.surfaced)}% を見つけました。自動検査だけでは判定できないものをモデル (Claude) に判断させ、その結果を加えると、${pct(A.withJudgment.surfaced)}% になりました。ここでは、不適合として報告したものと、要確認として指摘したものを合わせて、「見つけた」と数えています。`,
    gain: (points) => `axe-core 単体より +${points} ポイント`,
    key: { reported: "不適合として報告", flagged: "要確認として指摘", axe: "axe-core 単体の割合" },
    items: [
      ring("experimental", RING_EXPERIMENTAL_JA),
      ring("judged", "kikori + モデルの判断"),
      ring("automatic", "kikori の自動検査のみ"),
      ring("axe", "axe-core 単体"),
    ],
    measured: `kikori ${act.kikori} と axe-core ${act.axeCore} を使い、${act.generated} に計測しました。モデルに判断させたのは ${JUDGED} です。`,
    more: "計測の結果をすべて見る",
    axe: { text: "kikori は、検査の 1 つとして axe-core を実行します。axe-core を実行するツールは、check_axe です。", link: "kikori と axe-core の関係を読む" },
  },
  can: {
    heading: "kikori にできること",
    items: [
      {
        key: "operate",
        title: "ページを操作して調べる",
        body: "実際のブラウザで、画面の幅を狭める、Tab キーでフォーカスを移す、ポインタを載せるといった操作をして調べます。axe-core の検査も、あわせて実行します。",
        more: { page: "how", label: "kikori のしくみを読む" },
        sample: {
          caption: "操作の例と、調べる達成基準",
          rows: [
            { label: "画面の幅を 320px に狭める", note: "1.4.10" },
            { label: "行間と字間を広げる", note: "1.4.12" },
            { label: "Tab キーでフォーカスを移す", note: "2.1.2、2.4.7" },
            { label: "部品にポインタを載せる", note: "1.4.13" },
            { label: "5 秒たった後の画面を撮り比べる", note: "2.2.2" },
          ],
        },
      },
      {
        key: "report",
        title: "どの要素が、なぜ不適合かを返す",
        body: "WCAG 2.2 の達成基準ごとに、状態を 1 つ返します。不適合には、該当する要素と理由が付くので、エージェントはそのまま修正に進めます。直したあとは、その検査だけをやり直して確かめられます。",
        more: { page: "example", label: "出力の例を見る" },
        sample: { caption: "問題のある W3C のデモページで返ってきた指摘の 1 つ", total: (n) => `この検証では、${n} の達成基準で不適合が見つかりました。` },
      },
      {
        key: "judge",
        title: "判定できない達成基準は、エージェントに渡す",
        body: "自動検査だけでは判定できない達成基準は、判断材料とスクリーンショットを添えて、コーディングエージェントに渡します。エージェントが不適合と判断するには、根拠にした判断材料を示す必要があります。",
        more: { page: "tools", label: "ツールの一覧を見る" },
        sample: {
          caption: "kikori が渡すもの",
          rows: [{ label: "エージェントが答える問い" }, { label: "不適合とみなす条件" }, { label: "ID を付けた判断材料" }, { label: "ページのスクリーンショット" }],
          reply: { caption: "エージェントが返すもの", label: "判断と、根拠にした判断材料の ID", note: "ID を示していない不適合の判断は、要確認として扱います。" },
        },
      },
      {
        key: "record",
        title: "検査の記録を残す",
        body: "--keep-record オプションを付けて起動すると、ページごとに、スクリーンショットと結果の目録を保存します。保存先は、手元のフォルダだけです。",
        more: { page: "record", label: "記録の残し方を読む" },
        sample: {
          caption: "ページごとに保存するもの",
          rows: [
            { label: "manifest.json", note: "結果の目録" },
            { label: "スクリーンショット", note: "JPEG" },
            { label: "Playwright の trace", note: "指定したとき" },
          ],
        },
      },
    ],
  },
  pages: {
    how: {
      title: "kikori のしくみ",
      lead: `${WHAT_JA}ブラウザでページを操作して調べ、自動検査で判定できる達成基準を判定します。自動検査だけでは判定できない達成基準は、判断材料を添えてコーディングエージェントに渡します。`,
    },
    index: {
      heading: "kikori を詳しく知る",
      items: [
        { key: "how", title: "しくみ", body: "kikori がページを操作して調べる内容と、自動検査だけでは判定できない達成基準をエージェントに渡す流れを説明しています。" },
        { key: "tools", title: "ツール", body: "検証をまとめて実行するツールと、指摘された箇所を 1 つ直すときに使う検査ごとのツールを、対象の達成基準とあわせて一覧にしています。" },
        { key: "example", title: "出力の例", body: "W3C のデモページを kikori で検証し、返ってきた結果をそのまま載せています。" },
        { key: "results", title: "計測の結果", body: "ACT Rules のテストケースで測った数値、操作が必要な自作テストページで測った数値、実際のページで測った数値、誤検出の内訳を載せています。" },
        { key: "start", title: "導入方法", body: "kikori を、Claude Code やほかの MCP クライアントに追加する手順を説明しています。" },
        { key: "record", title: "記録を残す", body: "検証したときのスクリーンショット、結果の目録、Playwright の trace を保存する方法と、扱うときの注意を説明しています。" },
        { key: "axe", title: "axe-core と kikori", body: "axe-core を MCP で実行する方法、axe-core のほかに kikori が調べること、ACT Rules のテストケースで両者を比べた結果をまとめています。" },
      ],
    },
  },
  record: {
    title: "検査の記録を残す",
    lead: "kikori は、検査で見た画面のスクリーンショットと、結果の目録を、手元のフォルダに保存できます。どのページを、いつ、どのバージョンで検証して、何が見つかったのかを、あとから確かめられます。既定では、何も保存しません。",
    how: {
      heading: "記録を残すように kikori を起動する",
      body: "記録を残すには、--keep-record オプションに保存先のフォルダを指定して、kikori を起動します。Claude Code では、次のコマンドで追加します。",
      code: "claude mcp add kikori -- npx -y kikori --keep-record ./kikori-record",
      options: {
        caption: "記録を残すためのオプション",
        columns: ["オプション", "動作"],
        rows: [
          ["--keep-record <フォルダ>", "検査の記録を、ページごとのフォルダに分けて、このフォルダに保存します。"],
          ["--keep-record-scope <範囲>", "保存するページの範囲を、review か all で決めます。review (既定) では、不適合か要確認の達成基準があるページだけを保存します。all では、すべてのページを保存します。"],
          ["--keep-record-trace", "ページを操作する検査について、Playwright の trace も保存します。"],
        ],
      },
    },
    saved: {
      heading: "ページごとに保存するもの",
      lead: "kikori は、検証したページごとにフォルダを 1 つ作り、次のものを置きます。",
      items: [
        { term: "manifest.json", body: "結果の目録です。ページの URL、検証した日時、kikori のバージョン、使ったツールと引数、達成基準ごとの結果、保存したファイルの一覧が入ります。" },
        { term: "スクリーンショット", body: "検査が見た画面です。形式は JPEG です。フォーカスを受けた要素の画像だけは、PNG で保存します。" },
        { term: "Playwright の trace", body: "--keep-record-trace オプションを指定したときに、ページを操作する検査ごとに保存します。npx playwright show-trace コマンドで開くと、検査がページをどう操作したかをたどれます。" },
      ],
      shots: {
        caption: "検査ごとに保存するスクリーンショット",
        columns: ["検査", "スクリーンショット"],
        rows: [
          ["すべての検査", "読み込んだ直後の、検査が手を加える前のページ"],
          ["check_reflow", "200% に拡大した状態のページと、幅 320px のページ"],
          ["check_text_spacing", "文字の間隔を広げたページ"],
          ["check_keyboard_focus", "キーボードのフォーカスを受けた要素ごとの画面"],
          ["check_interaction", "ホバーで内容が現れた部品ごとの画面"],
          ["check_states", "部品を押したあとのページ"],
          ["collect_evidence、capture_screenshot", "これらのツールが返すスクリーンショット (撮り直さずに保存します)"],
        ],
      },
    },
    read: {
      heading: "エージェントが記録を読む方法",
      body: [
        "ツールの結果には、記録を保存したフォルダが入ります。画像や trace の中身は、結果には入りません。",
        "MCP のリソースを読めるクライアントでは、エージェントが目録を読んで、必要な画像を 1 枚だけ受け取れます。すべての画像を受け取る必要はありません。",
      ],
    },
    care: {
      heading: "保存した記録を扱うときの注意",
      items: [
        "スクリーンショットと trace には、ページに表示された内容がそのまま入ります。個人の情報や、入力欄に入れた値も残ります。保存先は手元のフォルダだけで、kikori がファイルを外へ送ることはありません。",
        "ログイン済みのページを検証して trace を残すと、Cookie など、ログインに使う情報が trace に入ります。その trace は、人に渡さないでください。",
        "manifest.json には、ツールに渡した引数がそのまま入ります。共有する前に、URL にトークンが入っていないかを確かめてください。ページから読んだ値のうち、URL のトークンのように秘密かもしれないものは、kikori が *** と番号に置き換えます。ただし、すべての秘密を見分けられるわけではありません。",
        "保存した記録は、その日に、そのバージョンの検査が見たものです。ページが WCAG に適合していることを示すものではありません。",
      ],
    },
    more: { text: "保存する範囲の決まり方や、結果に入る項目は、README で詳しく説明しています。", link: "README の「検査の記録を残す」を読む (GitHub)" },
  },
  beyond: {
    heading: "HTML を読むだけでは分からないことを、kikori が操作して確かめる",
    lead: "axe-core のようなルールエンジンが調べるのは、読み込んだ時点のページです。kikori は、それに加えて、ページを実際に操作して調べます。",
    intro: "kikori は、ブラウザでページを表示して、次のことを調べます。ページを操作して調べる検査と、画面を撮り比べたり、複数のページを見比べたりして調べる検査があります。",
    items: [
      { title: "リフローと拡大", body: "画面の幅を 320px に狭めてページを表示し、横スクロールが出ていないか、文字が途中で切れたり見えなくなったりしていないかを調べます。200% 相当に拡大した表示では、文字が途中で切れていないか、大きくならない文字がないかを調べます。" },
      { title: "文字の間隔", body: "行間と字間を広げ、広げる前の表示と比べます。文字が切れたり重なったりした箇所を見つけます。" },
      { title: "キーボード操作", body: "Tab キーを押して、フォーカスをページの中で順に移していきます。フォーカスが当たっていることが見た目で分からない要素、フォーカスが当たったときに固定ヘッダーの裏に隠れてしまう要素、フォーカスをほかの要素へ移せなくなる箇所を見つけます。" },
      { title: "ホバーと入力", body: "要素にポインタを載せる、文字キーを押す、入力欄の値を変えるといった操作を試します。ポインタを載せると現れる表示は、ポインタを載せたまま待っても消えないか、その表示の上へポインタを移しても消えないか、Esc キーで消せるかを調べます。文字キーを押しただけで画面が変わる箇所や、入力欄の値を変えただけで画面が変わる箇所も見つけます。" },
      { title: "動き続ける表示", body: "ページを開いて 5 秒たった後の画面を何枚か撮り、見比べます。スクリプトや動画、GIF で動き続けている部分を見つけます。" },
      { title: "ページどうしの比較", body: "複数のページを検証して、結果を見比べます。ナビゲーションの並び順、同じ働きをする部品の名前、ヘルプへのリンクの位置が、ページごとにずれていないかを確かめます。" },
    ],
  },
  how: {
    heading: "kikori が自動で調べ、判定できない達成基準はエージェントが判断する",
    lead: "kikori は、自動検査で判定できる達成基準を判定します。自動検査だけでは判定できない達成基準は、判定せずに、判断が必要なものとして残します。たとえば、代替テキストが画像の内容に合っているかどうかは、自動検査だけでは判定できません。kikori が残した達成基準は、コーディングエージェントが判断します。検証は、次の手順で進みます。",
    steps: [
      { title: "kikori がページを検証する", body: "エージェントが audit_page ツールを呼び出すと、kikori は検査をまとめて実行し、達成基準ごとに状態を 1 つ返します。状態は、fail (不適合が見つかった)、review (人の確認が要る)、needs_judgment (内容を見て判断する必要がある)、no_issue_found (自動検査の範囲では問題が見つからなかった)、inapplicable (対象がページにない)、not_checked (その検証では調べていない) の 6 種類です。" },
      { title: "kikori が判断材料を集める", body: "エージェントが collect_evidence ツールを呼び出すと、kikori は、内容を見ないと判断できない達成基準について判断材料を集めます。達成基準ごとに、エージェントが答える問い、不適合とみなす条件、ページから集めた判断材料を返します。ページのスクリーンショットも返します。" },
      { title: "エージェントが判断する", body: "エージェントは、判断材料を見て達成基準ごとに判断し、結果を kikori に返します。不適合と判断したときは、根拠にした箇所を添える必要があります。決められないときは、「決められない」と答えます。根拠を添えていない不適合の判断と、「決められない」という答えは、どちらも kikori が review (人の確認が要る) として扱い、人の確認に回します。" },
    ],
    status: "kikori の検証で不適合が 1 件も見つからなくても、そのページが WCAG に適合していることの証明にはなりません。適合を表明する前に、支援技術を使って人が実際に確かめてください。",
  },
  checks: {
    heading: "kikori が提供する 11 個のツール",
    lead: "kikori は、WCAG の検査を MCP ツールとして提供しています。ページ全体をまとめて検証するときは、audit_page を使います。指摘された箇所を 1 つずつ直しているときは、その箇所に関係するツールだけを実行できます。ツールの一覧は、次の表のとおりです。",
    experimental: {
      heading: "既定では無効になっている実験的な検査",
      lead: "kikori には、上の表のツールが実行する検査のほかに、実験的な検査があります。実験的な検査は、既定では無効になっています。kikori の起動時に、--experimental オプションで検査の名前を指定すると、有効になります。名前は、カンマで区切って複数指定できます。有効にできるものと、指定する名前 (かっこの中) は、次のとおりです。",
      items: [
        { label: "動画と音声", name: "media" },
        { label: "フォームのエラー", name: "form-errors" },
        { label: "時間制限", name: "time-limits" },
        { label: "操作で始まる動き", name: "interaction-motion" },
        { label: "日本語の文章がどう読み上げられるか", name: "ja-reading" },
        { label: "既定の検査が見ていない形", name: "extra-reviews" },
        { label: "選んだ URL だけを検証するツール", name: "site-scope" },
      ],
      example: { lead: "たとえば、Claude Code で、動画と音声の検査とフォームのエラーの検査を有効にして kikori を追加するには、次のコマンドを実行します。", code: "claude mcp add kikori -- npx -y kikori --experimental media,form-errors" },
      after: "実験的な検査の中には、不適合とは判定せず、人が確かめる箇所を「要確認」として返すだけのものもあります。押すと開くメニューやダイアログの検査 (states) は、実験的な検査ではありません。ページの部品を押して調べるので、kikori の起動時に --states オプションを指定したときだけ動きます。指定すると、ツール check_states が使えるようになり、audit_page もこの検査を実行します。閃光の検査は、既定で動きます。",
    },
    caption: "kikori が提供するツール",
    columns: ["ツール", "対象の達成基準", "ツールの動作"],
    rows: [
      ["audit_page", "WCAG 2.2 または 2.1 のすべての達成基準", "有効になっている検査をすべて実行し、達成基準ごとに、不適合や要確認などの状態を 1 つ返します"],
      ["audit_site", "WCAG 2.2 または 2.1 のすべての達成基準", "複数のページを検証し、ページどうしを比べて一貫性も調べます"],
      ["check_axe", "axe-core が扱う達成基準", "axe-core を実行し、代替テキスト、コントラスト、ラベル、ARIA、言語の指定などを調べます"],
      ["check_reflow", "1.4.4、1.4.10", "画面の幅を 320px にしたときの横スクロール、はみ出し、文字切れ、見えなくなる文字と、200% 相当に拡大したときの文字切れ、大きくならない文字を調べます"],
      ["check_text_spacing", "1.4.12", "文字の間隔を広げたときに、文字切れや重なりが起きないかを調べます"],
      ["check_keyboard_focus", "2.1.1、2.1.2、2.4.3、2.4.7、2.4.11、2.4.12、2.4.13、3.2.1、4.1.2", "フォーカスの順序と表示、固定ヘッダーなどに隠れるフォーカス (Shift+Tab で戻るときも含む)、キーボードトラップ、クリックやキー操作の処理があるのに役割のない、フォーカスできる要素を調べます"],
      ["check_link_purpose", "2.4.4、2.4.9", "「こちら」「詳細」のように、決まった文言だけで行き先が分からないリンクを調べます"],
      ["check_presentation", "1.3.1、1.3.3、1.3.5、1.4.2、1.4.8、2.2.2、2.5.5、2.5.8、3.1.1、3.1.2、3.3.2", "ターゲットの大きさ、文章の組み方、動き続ける表示、自動再生される音声、autocomplete がない、または type と合わない入力欄、位置や色だけに頼った説明、見出しのように見えるのに見出しになっていない文字、見える手がかりがプレースホルダーだけの入力欄、lang 属性と文章の文字の食い違いを調べます"],
      ["check_interaction", "1.4.11、1.4.13、2.1.1、2.1.4、2.2.4、2.3.1、2.5.1、2.5.2、2.5.4、2.5.7、3.2.1、3.2.2、3.2.5、3.3.8、3.3.9、4.1.3", "ホバーで現れる表示、文字キーのショートカット、ポインタによる操作、ドラッグ、端末を動かして行う操作、入力したときに起きる変化、入力欄の境界のコントラスト、閃光、新しいウィンドウ、認証、ステータスメッセージを調べます"],
      ["collect_evidence", "人やエージェントの判断が必要な達成基準", "エージェントが答える問い、不適合とみなす条件、ページから集めた判断材料、スクリーンショットを返します"],
      ["capture_screenshot", "対象なし", "ページや要素を拡大して撮影します"],
    ],
  },
  start: {
    heading: "kikori を MCP クライアントに追加する",
    tabsLabel: "追加の手順",
    lead: `${WHAT_JA}Claude Code などの MCP クライアントに kikori を追加すると、コーディングエージェントが kikori を使えるようになります。kikori を動かすには、Node.js が必要です。22 系なら 22.24.0 以上、24 系なら 24.24.0 以上、26 系以降なら 26.15.1 以上を使ってください。検査に使うブラウザは、初回の実行時に自動でダウンロードされます。`,
    next: "追加の手順は、Claude Code と、ほかの MCP クライアントとで違います。kikori を追加したら、開発サーバーで動いているページの URL をコーディングエージェントに伝えて、検証を頼みます。",
    requires: "kikori を動かすには、Node.js が必要です。22 系なら 22.24.0 以上、24 系なら 24.24.0 以上、26 系以降なら 26.15.1 以上を使ってください。検査に使うブラウザは、初回の実行時に自動でダウンロードされます。",
    tabs: [
      { id: "claude-code", label: "Claude Code", body: "Claude Code では、次のコマンドで kikori を追加します。", code: "claude mcp add kikori -- npx -y kikori", language: "sh" },
      {
        id: "other",
        label: "ほかの MCP クライアント",
        body: "Claude Code 以外の MCP クライアントでは、MCP サーバーを設定するファイルに、次の内容を追加します。ファイルの場所は、クライアントによって違います。",
        code: `{
  "mcpServers": {
    "kikori": { "command": "npx", "args": ["-y", "kikori"] }
  }
}`,
        language: "json",
        copy: "設定をコピー",
      },
      { id: "skill", label: "エージェント用のスキル", body: "kikori には、エージェント用のスキルもあります。スキルを入れなくても、kikori は使えます。スキルを入れると、エージェントは検証の進め方を把握できます。検証の結果だけでは断定してはいけないことも、把握できます。スキルは、次のコマンドで入れます。", code: "npx skills add vivil/kikori", language: "sh" },
    ],
    options: "kikori は、既定では localhost のページしか開きません。localhost 以外のホストのページ、iframe の中身、ログインが必要なページを検証するには、kikori を追加するときに、コマンドや設定に起動時のオプションを書き加えて、それぞれを許可します。",
    optionsLink: "起動時のオプションの説明を読む (GitHub)",
  },
  mobile: {
    heading: "Android の実機で検証する (実験的な機能)",
    body: "kikori-mobile は、Android の実機でページを検証するためのパッケージで、kikori とは別に入れます。kikori-mobile は、実験的に提供しています。adb でつないだ Android 端末のブラウザで、kikori の検査を実行します。そのため、その端末のブラウザエンジン、フォント、画面の大きさで、ページを検証できます。ただし、リフローとキーボード操作の検査と、複数のページの検証は、まだ端末では使えません。ネイティブアプリの画面は検証できません。",
    link: "kikori-mobile を GitHub で見る",
  },
  footer: {
    license: "kikori は、MIT ライセンスで公開されています。",
    disclaimer: "kikori は独立したプロジェクトで、Deque Systems や axe-core プロジェクトとの提携関係はありません。",
    npm: "npm",
    github: "GitHub",
    issues: "不具合を報告する",
  },
  notFound: {
    metaTitle: "ページが見つかりません | kikori",
    picture: "404。まんなかの 0 は切り株で、斧が刺さっている。",
    title: "ページが見つかりません",
    body: "ここには切り株しか残っていません。ページが移動したか、リンクが間違っている可能性があります。",
    home: "トップページへ",
  },
  axe: {
    title: "axe-core の検査と、ページを操作する検査を実行する MCP サーバー",
    lead: "kikori は、ページが WCAG の達成基準を満たしているかを、実際のブラウザで調べるオープンソースの MCP サーバーです。Claude Code などのコーディングエージェントから呼び出して使います。kikori のツールの 1 つである check_axe は、axe-core を実行します。kikori には、axe-core だけでは調べられないことを調べるツールもあります。このうちの一部のツールは、画面の幅を変える、Tab キーを押すなど、ページを実際に操作して調べます。",
    independent: "axe-core を作っているのは、Deque Systems です。kikori は、Deque Systems と提携していない独立したプロジェクトで、Deque Systems の製品ではありません。Deque Systems が提供、後援、推奨しているものでもありません。",
    core: {
      heading: "axe-core で調べられること、調べられないこと",
      body: [
        "axe-core は、Deque Systems が作っているオープンソースのアクセシビリティ検査エンジンです。ブラウザに表示されたページにルールを当てはめ、ルールに違反している要素を返します。違反かどうかを判定しきれなかった要素は、違反とは別に、人の確認が要るもの (要確認) として返します。",
        "axe-core のルールが調べるのは、ページを操作しなくても読み取れることです。たとえば、代替テキスト、色のコントラスト、フォームのラベル、ARIA、ページの言語です。",
        "axe-core は、ページを操作しません。画面の幅を狭める、Tab キーを押す、ポインタを載せるといった操作をしないので、操作して初めて現れる問題は調べられません。",
        `axe-core だけで不適合をどこまで見つけられるかを、W3C が公開している ACT Rules のテストケースで測りました。テストケースには、それぞれ正解が付いています。正解が不適合のテストケースは ${EXPECTED} 件です。axe-core ${act.axeCore} 単体は、このうち ${A.axe.found} 件をルールへの違反 (不適合) として報告し、${A.axe.flagged} 件を要確認として指摘しました。合わせると、${EXPECTED} 件の ${pct(A.axe.surfaced)}% です。不適合ではないものを不適合として報告する誤検出は、${A.axe.falseAlarms === 0 ? "ありませんでした" : `${A.axe.falseAlarms} 件でした`}。`,
      ],
    },
    run: {
      heading: "axe-core を MCP で実行する",
      lead: "axe-core を MCP で実行するには、kikori の check_axe ツールを使います。まず、kikori を MCP クライアントに追加します。Claude Code では、次のコマンドを実行します。",
      ask: "追加したら、コーディングエージェントに、ツールの名前を挙げて検査を頼みます。たとえば、次のように頼みます。",
      notesLead: "check_axe を使うときに知っておくことは、次のとおりです。",
      prompt: "http://localhost:3000/ を kikori の check_axe で調べて。",
      notes: [
        "check_axe は、axe-core だけを実行します。",
        "check_axe の指摘には、WCAG の達成基準の番号と CSS セレクターが付きます。エージェントは、番号とセレクターを手がかりに、指摘された要素を直せます。",
        "check_axe では、適合レベル (A、AA、AAA) と WCAG の版 (2.2 または 2.1) を指定できます。指定しないときは、適合レベルは AA、版は 2.2 になります。",
        "axe-core 以外の検査も一度に実行したいときは、audit_page を使います。audit_page は、check_axe と kikori のほかの検査をまとめて実行し、達成基準ごとに、不適合や要確認などの状態を 1 つ返します。",
      ],
      more: "Claude Code 以外の MCP クライアントでの設定を見る",
    },
    adds: {
      heading: "axe-core のほかに kikori が調べること",
      lead: "kikori には、axe-core を実行する check_axe のほかに、次の表のツールがあります。表のツールの一部は、ページを実際に操作します。画面の幅を変える、文字の間隔を広げる、Tab キーを押す、ポインタを載せる、文字を入力するといった操作をして、操作した後のページを調べます。ページを操作しないツールは、ターゲットの大きさや、同じ文言のリンクの行き先などを、ページから読み取ります。表に載せた対象の達成基準の一部には、axe-core にもルールがあります。",
      caption: "axe-core のほかに kikori が提供するツール",
      judgment: "達成基準の中には、内容の意味を読み取らないと判定できないものがあります。たとえば、代替テキストが画像の内容に合っているかどうかです。kikori は、意味を読み取る必要がある達成基準を判定しません。代わりに、collect_evidence ツールが判断材料を集めて返します。エージェントは、この判断材料をもとに判断します。",
      how: "kikori のしくみを読む",
      tools: "ツールの一覧を見る",
    },
    compare: {
      heading: "axe-core 単体と kikori の計測結果を比べる",
      note: [
        `図の割合は、どれも、ACT Rules のテストケースのうち正解が不適合の ${EXPECTED} 件に対する割合です。`,
        "「要確認」は、不適合と判定した結果ではありません。確認が要る箇所を示すものです。",
        `「モデルの判断」を加えた結果は、モデル (Claude) に 1 回だけ判断させて測ったものです。${ALARMS.ja}`,
        "「実験的な検査」は、既定では無効になっている検査です。「実験的な検査」を加えた結果は、この検査を有効にして測りました。",
        ACT_REPORT_JA,
      ],
    },
    limits: {
      heading: "kikori がしないこと",
      relation: "kikori と axe-core、Deque Systems の関係",
      items: [
        "kikori は、WCAG への適合を証明しません。不適合が 1 件も見つからなくても、人の確認が要る達成基準は残ります。kikori は、人の確認が要る達成基準を結果に示します。",
        "kikori は、ページを直しません。kikori は結果を返すだけで、ページを直すのはエージェントか人です。",
        "kikori は、支援技術を使った確認や、支援技術を使っている人による確認の代わりにはなりません。",
        "kikori は、ネイティブアプリの画面を調べません。",
        "kikori は、既定では localhost のページしか開きません。localhost 以外のホストのページを開くには、kikori を追加するときに、起動時のオプションで許可します。",
      ],
      deque: "Deque Systems は、axe の MCP サーバーを自社で公開しています。kikori は、Deque Systems の MCP サーバーとは別のものです。",
      dequeLink: "Deque Systems の Axe MCP Server の説明 (英語)",
      marks: "kikori は、オープンソースの axe-core を、axe-core のライセンス (Mozilla Public License 2.0) に従って使っています。axe と axe-core は、Deque Systems, Inc. の商標です。",
    },
  },
  example: {
    title: "検証すると何が返るか",
    lead: "W3C は、アクセシビリティの問題をわざと作り込んだデモページと、同じページの問題を修正した版を公開しています。この 2 つの版を、kikori で検証しました。ここには、kikori が実際に返した結果を載せています。",
    measured: (version, date) => `検証は、kikori ${version} で ${date} に実行しました。適合の目標には WCAG 2.2 のレベル AA を指定し、検査は既定のものだけを実行しました。`,
    page: {
      heading: "検証したページ",
      body: "検証したのは、W3C の Web Accessibility Initiative が公開している小さなデモサイト「Before and After Demonstration」のデモページです。このサイトでは、どのページにも、W3C が問題をわざと作り込んだ版と、W3C がその問題を修正した版があります。サイトには各ページの評価報告も載っていますが、その評価は WCAG 2.0 に照らしたものです。検証した 2 つの版は、次のとおりです。",
      before: "問題のある版のデモページ (英語)",
      after: "修正済みの版のデモページ (英語)",
    },
    ask: {
      heading: "kikori の追加と、エージェントへの頼み方",
      body: "kikori は MCP サーバーです。Claude Code などの MCP クライアントに追加しておくと、コーディングエージェントに頼んで検証できます。kikori は、既定では localhost のページしか開きません。そのため、追加するときに、検証したいページのホスト (ここでは www.w3.org) を --allow-host オプションで許可します。Claude Code では、次のコマンドで追加します。",
      register: "claude mcp add kikori -- npx -y kikori --allow-host www.w3.org",
      then: "追加したら、エージェントに次のように頼みます。",
      prompt: "https://www.w3.org/WAI/demos/bad/before/home.html を kikori で検証して。",
      took: (seconds) => `エージェントは、kikori の audit_page ツールを呼び出します。今回は、約 ${seconds} 秒で結果が返りました。`,
    },
    statuses: {
      heading: (criteria) => `kikori が ${criteria} 個の達成基準に付ける状態`,
      lead: (criteria) => `今回の適合の目標にした WCAG 2.2 のレベル AA には、${criteria} 個の達成基準があります。kikori は、達成基準の 1 つずつに、6 種類の状態のどれか 1 つを付けます。検証の結果を、1 つの点数にはまとめません。不適合が見つかった達成基準も、kikori では調べられなかった達成基準も、同じ一覧に並びます。`,
      caption: "状態ごとの達成基準の数 (問題のある版と修正済みの版)",
      columns: ["状態", "意味", "問題のある版", "修正済みの版"],
      meaning: {
        fail: "検査で不適合が見つかりました。",
        review: "人の確認が要る箇所が見つかりました。この箇所への指摘を「要確認」と呼びます。",
        needs_judgment: "エージェントが、ページの内容を見て判断する必要があります。判断材料は、kikori の collect_evidence ツールが集めます。",
        no_issue_found: "自動検査の範囲では、問題が見つかりませんでした。適合を約束するものではありません。",
        inapplicable: "達成基準の対象になるものが、ページにありません。",
        not_checked: "今回の設定では調べていないか、ページの一部しか調べられませんでした。実験的な検査や audit_site で調べられるものと、人が確かめる必要があるものがあります。",
      },
      verdictLead: "kikori は、結果を短い文にまとめた説明も返します。次に、2 つのページについて、kikori が返した説明と、指摘の件数を載せています。",
      findings: (fail, review) => `指摘は、不適合が ${fail} 件、要確認が ${review} 件です。`,
      verdict: "kikori が返す結果の説明",
    },
    failed: {
      heading: (count) => `問題のある版で不適合になった ${count} 個の達成基準`,
      lead: "次の表には、問題のある版で不適合が見つかった達成基準ごとに、不適合の件数と、指摘の例を 1 件ずつ載せています。指摘には、どの要素の何が問題かが書かれています。セレクターと指摘の文は、kikori が返したままです。",
      caption: "問題のある版で不適合になった達成基準",
      columns: ["達成基準", "レベル", "不適合の件数", "指摘の例", "修正済みの版での状態"],
      still: (criteria, count, allLater) =>
        `修正済みの版でも不適合のままだった達成基準は、${criteria}${/[\x21-\x7e]$/.test(criteria) ? " " : ""}です。${allLater ? `${count === 1 ? "この達成基準は" : "いずれも"}、このデモの評価に使われた WCAG 2.0 にはなく、それより後の版で加わったものです。kikori は WCAG 2.2 に照らして調べるので、${count === 1 ? "この達成基準" : "これらの達成基準"}も不適合として報告します。` : ""}`,
    },
    shape: {
      heading: "audit_page が返すデータ",
      lead: "audit_page が返すデータには、達成基準ごとの結果 (criteria) と、個々の指摘が入っています。指摘には、対象の要素のセレクターと、根拠になった計測値が付きます。エージェントは、セレクターと計測値を手がかりに、指摘された要素を直せます。次の 2 つは、問題のある版で返ったデータから、1 つの達成基準の結果と、その指摘を 1 件、例として抜き出したものです。達成基準ごとの結果にある fail と review の数値は、不適合の指摘の件数と、要確認の指摘の件数です。",
      row: "達成基準ごとの結果の例",
      finding: "指摘の例",
    },
    evidence: {
      heading: "判断が必要な達成基準で kikori がエージェントに返す判断材料",
      lead: "達成基準の中には、内容を見ないと判断できない点があります。kikori は、この点について、適合か不適合かを判定しません。代わりに、collect_evidence ツールが、エージェントの判断に要るものを返します。返すのは、エージェントが答える問い、不適合とみなす条件、「決められない」と答える条件、判断材料の 4 つです。次のデータは、問題のある版について collect_evidence が返したもののうち、達成基準 1 つ分です。問題のある版には、見出しのように目立たせてあるのに、見出しとしてマークアップされていない文字がありました。この文字が見出しとして働いているかどうかは、内容を読まなければ判断できません。",
      label: "collect_evidence が返したデータの例",
      abridged: "上のデータは、collect_evidence が返したものの一部です。判断材料 (evidence) の中にある長い注記は、ここでは省いています。",
    },
    caution: {
      heading: "検証の結果から言えないこと",
      body: (open, manual) => `kikori の検証で不適合が 1 件も見つからなくても、そのページが WCAG に適合していることの証明にはなりません。自動検査だけでは判定できない達成基準が残るからです。今回の修正済みの版では、状態が review か needs_judgment の達成基準が、合わせて ${open} 個あります。この ${open} 個は、人の確認かエージェントの判断がまだ済んでいません。さらに、状態が not_checked の ${manual} 個の達成基準は、今回の設定では調べていないか、ページの一部しか調べられませんでした。この中には、実験的な検査を有効にするか、複数のページを比べる audit_site を使えば調べられるものがあります。残りは、人が確かめる必要があります。`,
    },
    next: { results: "計測の結果を見る", start: "kikori を MCP クライアントに追加する" },
  },
  results: {
    title: "計測の結果",
    lead: `${WHAT_JA}このページには、kikori を測った結果を載せています。数値は、計測の出力から取り込んだものです。`,
    measured: (version, date) => `不適合を見つける正確さは、kikori ${version} で測りました。ACT Rules のテストケースでは、自動検査を ${date} に実行し、モデルには ${JUDGED} に判断させました。ほかの節で計測した日は、それぞれの節の最後に書いています。`,
    summary: {
      act: {
        heading: "ACT Rules のテストケース",
        lead: (testcases, expected) => `W3C が正解とともに公開しているテストケース ${testcases} 件で測りました。割合は、正解が不適合の ${expected} 件のうち、それぞれのツールが不適合と報告したか、要確認として指摘したものです。`,
        more: "ACT Rules のテストケースでの結果",
      },
      operated: {
        heading: "操作が必要な自作テストページ",
        lead: (pages, fail) => `このプロジェクトで作ったテストページ ${pages} 件で測りました。どのページも、画面の幅を変える、Tab キーで移動するといった操作をしないと、不適合かどうかが分かりません。割合は、不適合の見込みの ${fail} 件のうち、報告したか要確認として指摘したものです。`,
        more: "自作テストページでの結果",
      },
      tools: {
        axe: "axe-core 単体",
        kikori: "kikori",
        judged: "kikori + モデルの判断",
        experimental: "kikori + 実験的な検査",
        judgedExperimental: RING_EXPERIMENTAL_JA,
      },
      value: (count, all) => `${all} 件中 ${count} 件。`,
      split: (reported, flagged, falseAlarms) => `不適合と報告 ${reported} 件、要確認 ${flagged} 件、誤検出 ${falseAlarms} 件`,
      gain: (points) => `axe-core 単体より +${points} ポイント`,
      key: { reported: "不適合と報告", flagged: "要確認として指摘", axe: "axe-core 単体の位置" },
    },
    contents: "このページの内容",
    act: {
      heading: "ACT Rules のテストケースで測った正確さ",
      lead: (testcases, rules, expected) => `ACT Rules は、W3C が公開している、アクセシビリティ検査のルール集です。ルールごとにテストケースがあり、それぞれに正解 (適合、不適合、対象外) が付いています。このうち ${rules} 個のルールのテストケース ${testcases} 件を、axe-core 単体と kikori で検査し、結果を正解と比べました。正解が不適合のテストケースは、${expected} 件です。表では、axe-core 単体と kikori を比べています。kikori の列は、モデルの判断と実験的な検査を使うかどうかで分けています。列の意味は、表の下に書いています。`,
      caption: "ACT Rules のテストケースで測った結果",
      columns: {
        axe: "axe-core 単体",
        kikori: "kikori の自動検査のみ",
        withJudgment: "kikori + モデルの判断",
        experimental: "kikori + 実験的な検査",
        experimentalWithJudgment: RING_EXPERIMENTAL_JA,
      },
      rows: {
        found: "不適合と報告",
        flagged: "要確認にとどまった",
        missed: "見逃し",
        falseAlarms: "誤検出",
        recall: "報告の割合",
        surfaced: "報告または要確認の割合",
        precision: "報告のうち正しかった割合",
      },
      notes: [
        `「自動検査」は、kikori がモデルを使わずに行う検査です。この計測の自動検査は、kikori ${act.kikori} で ${act.generated} に実行しました。「kikori の自動検査のみ」と「kikori + 実験的な検査」の列は、npm run benchmark:act でだれでも再現できます。`,
        "「モデルの判断」は、kikori の自動検査だけでは判定できないルールを、AI のモデルに判断させることです。モデルは、kikori がページから集めた判断材料をもとに判断します。この計測では、モデルに Claude を使いました。Claude には正解を見せず、ルールごとに 1 回だけ判断させました。モデルや判断させた日が違えば、数値も変わります。1 回の計測の結果として読んでください。",
        `モデルの判断が要るルールは、${act.rules} 個のうち ${JUDGED_RULES} 個です。この ${JUDGED_RULES} 個は、すべて ${JUDGED} に判断させ、モデルが挙げた理由も記録しました。判断材料は、kikori ${MATERIAL_CHECKED} がルールごとに集めたものと、collect_evidence が撮ったページのスクリーンショットです。不適合という答えは、根拠にした材料を ID で示します。計測では、その答えを、呼び出し側と同じ形で kikori に渡しています。ID がページの材料に見つからない答えは、要確認として数えます。不適合という答え 65 件のうち、62 件は材料が見つかりました。残りの 3 件は、動画から取り出したコマも根拠に挙げていました。kikori は、検証のときにこのコマの材料を見つけられなかったため、3 件とも要確認として数えています。kikori ${act.kikori} では、判断をやり直していません。両方の版で集めた判断材料が、同じだったためです。ただし、1.4.5 の判断材料に付く案内文は、0.14.1 で変わりました。1.4.5 についての答えは、変わる前の案内文によるものです。`,
        "「実験的な検査」は、既定では無効になっている検査です。",
        ACT_REPORT_JA,
      ],
      alarms: {
        heading: "誤検出の内訳",
        lead: (judged, all, axe) =>
          `誤検出は、ACT の正解が適合または対象外のテストケースを、不適合として報告したものです。kikori の自動検査では 0 件です。${axe > 0 ? `axe-core 単体には ${axe} 件あります。これはモデルの判断によるものではありません。一覧の最後に載せています。` : ""}${judged === all ? `モデルの判断を加えると、実験的な検査を使っても使わなくても ${judged} 件です。` : `モデルの判断を加えると ${judged} 件、実験的な検査も使うと ${all} 件になります。`}下に、誤検出ごとに、モデルが答えに添えた理由を載せています。理由は、モデルが書いた英語をそのまま引用したものです。手を入れていないので、テストケースの内容と合わないことが書かれている場合があります。原因を調べた誤検出には、テストケースの内容、ACT の正解、食い違いの原因も書いています。`,
        labels: { cases: "テストケース", page: "テストケースの内容", expects: "ACT の正解", answer: "モデルの答え", result: "axe-core の結果", reason: "モデルが挙げた理由", cause: "食い違いの原因", counted: "誤検出として数えた列" },
        expected: { passed: "正解は適合", inapplicable: "正解は対象外" },
        answer: "不適合",
        counted: {
          both: "モデルの判断を加えた 2 つの列",
          last: "モデルの判断と実験的な検査を加えた列だけ",
          axe: "axe-core 単体の列だけ",
          other: "ほかの列",
        },
        rules: {
          b5c3f8: {
            page: "XML 文書です。ルート要素は lang=\"en\" の付いた math 要素で、HTML のページではありません。",
            expects: "ルールの対象外です。このルールは HTML のページの html 要素を対象にしていて、この文書には html 要素がありません。",
            cause: "原因は、ブラウザの表示のしかたです。Chromium は、スタイルシートのない XML 文書を、自前の表示用の HTML に置き換えます。この HTML には lang 属性がなく、axe-core はこれを検査します。kikori は、この表示を見分けて axe-core をかけません。そのため、kikori の列では、このページを不適合にしません。",
          },
          b20e66: {
            page: "role=\"link\" の要素が 2 つあり、どちらも文言は「Link text」です。どちらを押しても、同じページが開きます。",
            expects: "適合です。このルールが調べるのは、同じ名前のリンクが同じものにつながるかどうかです。この 2 つは、同じページにつながります。",
            cause: "原因は、kikori がモデルに渡す手引きと ACT のルールとで、調べる範囲が違うことです。kikori の 2.4.9 の手引きは、リンクの文言だけで行き先が分かるかどうかも尋ねます。「Link text」という文言からは、行き先が分かりません。一方、ACT のルールが調べるのは、同じ名前のリンクが同じものにつながるかどうかだけです。仮の文言を、同じ行き先に 2 回使っているこのページは、適合になります。判断材料に誤りはありません。判断材料は、2 つのリンクの文言と、行き先が同じであることを示していて、モデルもそれを正しく読んでいます。手引きは、この ACT のページに合わせて狭めていません。何も表していない文言のリンクは、リンクの文言だけでは目的が分からないからです。2.4.9 が求めているのは、その点です。",
          },
          qt1vmo: {
            page: "alt=\"fireworks\" と aria-hidden=\"true\" を付けた花火の写真が 1 枚あります。ページの内容は、この写真だけです。",
            expects: "対象外です。このルールが調べるのは、支援技術に届く名前が画像を表しているかどうかです。この画像は隠れているので、支援技術に届く名前がありません。",
            cause: "原因は、kikori がモデルに渡す手引きと ACT のルールとで、調べる範囲が違うことです。kikori の手引きは、達成基準 1.1.1 を全体として判断します。情報を伝える画像が支援技術から隠れていて、同じ情報がほかにどこにもなければ、不適合にします。一方、ACT のルールが調べるのは、支援技術に届く名前が画像を表しているかどうかだけです。判断材料に誤りはありません。判断材料は、画像が隠れていることを示し、代替テキストを名前とは分けて渡していて、モデルもその両方を正しく読んでいます。kikori の手引きは、このテストケースに合わせて狭めていません。ページの唯一の情報である画像をスクリーンリーダーから隠せば、その利用者には情報が届かないからです。",
          },
        },
        once: "どのルールも、モデルに判断させたのは 1 回です。もう一度判断させると、別の答えになることがあります。",
        confirm: "モデルが不適合と判断したものは、人が確かめるべき指摘として扱ってください。",
      },
      link: "計測方法と限界、ルールごとの結果 (英語)",
    },
    operated: {
      heading: "操作が必要な自作テストページで測った正確さ",
      lead: (pages, fail, pass) => `ACT Rules のテストケースは、大半が HTML を読めば答えが出るものです。そこで、操作しないと結果が分からないテストページを ${pages} 件用意して測りました。どのページも、画面の幅を変える、Tab キーで移動する、ポインタを載せる、フォームを送信する、しばらく待つといった操作をして初めて、1 つの達成基準を満たすかどうかが分かります。不適合の見込みのページが ${fail} 件、適合の見込みのページが ${pass} 件です。`,
      axeNote:
        "kikori は、検査の中で axe-core を動かしています。そのため、axe-core 単体の列は、同じ検査からページを操作する検査を除いたときに見つかるものです。列の差が、ページを操作することで増えた分です。ここに集めたのは操作しないと判断できないページなので、axe-core 単体がほとんど見つけないのは当然です。ほかのページでの axe-core の性能を示すものではありません。",
      caption: "操作が必要な自作テストページでの結果",
      tools: { axe: "axe-core 単体", kikori: "kikori", experimental: "kikori + 実験的な検査" },
      columns: { reported: "不適合と報告", surfaced: "報告または要確認", judgment: "判断待ち", notChecked: "調べていない", missed: "見逃し", falseAlarms: "誤検出" },
      count: (count, share) => `${count} 件 (${share}%)`,
      base: (fail, pass) => `割合は、不適合の見込みの ${fail} ページに対するものです。誤検出だけは、適合の見込みの ${pass} ページに対する割合です。`,
      notes: (disputed) => [
        "テストページは、この計測のために、WCAG 2.2 の文面をもとに作りました。ページを書いたのは AI のエージェントで、そのエージェントには kikori のコードを見せていません。正解は、kikori で測る前に決めています。ただし、kikori と同じプロジェクトが作ったページなので、W3C のグループが管理する ACT Rules ほど中立ではありません。",
        `正解について見方が分かれる ${disputed} 件は、理由とともに載せていますが、件数には含めていません。`,
        "「要確認」は、ツールが箇所を示し、判断を人に任せたものです。「判断待ち」は、kikori が needs_judgment として返したものです。ここでは、モデルの判断は測っていません。",
        "「調べていない」は、kikori が not_checked として返したものです。その達成基準を調べなかったか、ページの一部しか調べられなかったことを、kikori が結果で知らせています。見つけた数にも、見逃しの数にも入れていません。kikori 0.12.0 の計測までは、このページで見逃しに数えていました。そのため、見逃しの数は、以前の数とは比べられません。",
      ],
      byCriterion: {
        heading: "達成基準ごとの結果",
        lead: "不適合の見込みのページのうち、それぞれのツールが不適合と報告したか、要確認として指摘した数です。見逃しと誤検出は kikori + 実験的な検査の数で、1 件以上あるときは太字にしています。見つけた数にも見逃しにも入らないページは、kikori が判断待ちか、調べていないとして返したものです。",
        caption: "達成基準ごとの結果",
        criterion: "達成基準",
        level: "レベル",
        fail: "不適合の見込み",
        missed: "見逃し",
        falseAlarms: "誤検出",
        found: (count, all) => `${count} / ${all}`,
      },
      issues: {
        heading: "見逃しと誤検出のページ",
        lead: (count) => `kikori が、不適合を見逃したか、適合の見込みのページを不適合と報告したか、エラーで止まったページです。実験的な検査を使ったときと使わないときの、どちらかに当てはまるものを載せています。${count} ページあります。`,
        caption: "kikori が見逃したか、誤って報告したページ",
      },
      disputed: {
        heading: "見方が分かれるページ",
        lead: (count) => `正解について見方が分かれる ${count} ページです。件数には含めていません。理由は英語で書いています。`,
        reason: "見方が分かれる理由",
        about: (criterion, expected) => `${criterion}、正解は${expected}`,
      },
      pages: {
        heading: "すべてのページ",
        lead: "どのテストページも開いて確かめられます。ページごとの正解と理由は、次の 2 つの一覧 (JSON) にあります。",
        summary: (id, name, count, issues) => `${id} ${name}: ${count} ページ${issues ? `、見逃しか誤検出 ${issues} 件` : ""}`,
        columns: ["ページ", "正解", "axe-core 単体", "kikori", "kikori + 実験的な検査"],
        expected: { fail: "不適合", pass: "適合" },
        outcomes: { fail: "不適合", review: "要確認", judgment: "判断待ち", not_checked: "調べていない", none: "指摘なし", error: "エラー" },
        verdicts: { missed: "見逃し", falseAlarm: "誤検出" },
        disputed: "見方が分かれるため集計外",
        manifests: { default: "既定の検査のためのページ", experimental: "実験的な検査のためのページ" },
      },
      names: NAMES_JA,
      measured: (kikori, axe, date) => `${date} に、kikori ${kikori} と axe-core ${axe} で測りました。`,
    },
    live: {
      heading: "実際のページでの動作",
      lead: (pages, runs) => `実際のページで、kikori の検証が完了するかと、毎回同じ結果になるかを確かめました。この計測は、正確さを測るものではありません。対象は、W3C が検査のために公開しているページと、このサイト (kikori.dev) のページで、合わせて ${pages} ページです。それぞれのページで、1 ページを検証するツール audit_page を ${runs} 回実行しました。`,
      totals: {
        completed: "完了した検証",
        unfinished: "完了しなかった検査があったページ",
        unstable: "回によって結果が変わったページ",
        median: "1 回の検証にかかった時間 (ページごとの中央値の、中央値)",
        slowest: "いちばん時間がかかった 1 回",
        memory: "メモリの最大値 (kikori とブラウザの合計)",
      },
      of: (done, all) => `${all} 回中 ${done} 回`,
      pages: (count) => `${count} ページ`,
      seconds: (value) => `${value} 秒`,
      groups: {
        "W3C Before and After Demonstration": "W3C の Before and After Demonstration",
        "ARIA Authoring Practices Guide examples": "ARIA Authoring Practices Guide の実例",
        "kikori.dev": "kikori.dev",
      },
      groupNotes: {
        "W3C Before and After Demonstration": "Before and After Demonstration は、W3C が公開しているデモサイトです。4 つのページのそれぞれに、アクセシビリティの問題をわざと作り込んだ版 (before) と、W3C がその問題を修正した版 (after) があります。",
        "ARIA Authoring Practices Guide examples": "ARIA Authoring Practices Guide は、W3C が公開している手引きです。メニューやタブなど、利用者が操作する部品の実例を載せています。どの実例も、キーボードやポインタで操作したときの動きを、スクリプトで実装しています。",
        "kikori.dev": "このサイトのトップページ 2 つです。英語のページと日本語のページを測りました。",
      },
      versions: { before: "問題のある版", after: "修正済みの版" },
      columns: ["ページ", "完了した検証", "時間の中央値 (秒)", "最長の時間 (秒)", "メモリの最大値", "毎回同じ結果"],
      yes: "はい",
      no: "いいえ",
      machine: (version, date, chromium, node, cpus, memoryGb) =>
        `「実際のページでの動作」の数値は、すべて kikori ${version} で、${date} に計測したものです。計測には Chromium ${chromium} と Node.js ${node.replace(/^v/, "")} を使い、CPU が ${cpus} 個、メモリが ${memoryGb} GB の Linux の機械で実行しました。検証にかかる時間は、通信にかかる時間を含むので、回によって変わります。`,
    },
    tokens: {
      heading: "Claude Code で検証に使うトークン",
      lead: (runs, kikori, current) =>
        `Claude Code に 1 ページの検証を頼むと、トークン、時間、費用がどのくらいかかるかを測りました。使ったページは、W3C の Before and After Demonstration のデモページ 2 つで、W3C が問題を作り込んだ版と、その問題を修正した版です。それぞれの版で、頼み方を 2 通り測りました。1 つ目の頼み方では、kikori の自動検査を実行して、結果を報告するよう頼みました。2 つ目の頼み方では、kikori が集めた判断材料をもとにしたエージェント (Claude Code) の判断まで含めて、検証を終えるよう頼みました。ページと頼み方の組み合わせごとに ${runs} 回、毎回新しいセッションで実行しています。表の数値は中央値で、かっこの中は最小と最大です。${kikori === current ? "" : `kikori ${kikori} で測ったもので、${current} では測り直していません。`}`,
      caption: "Claude Code で 1 ページを 1 回検証したときの、トークン、やり取りの回数、時間、費用",
      columns: ["ページと頼んだこと", "入力トークン", "出力トークン", "やり取りの回数", "時間", "定価での費用"],
      pages: { before: "問題のある版", after: "修正済みの版" },
      tasks: { checks: "自動検査をして、報告する", whole: "エージェントの判断まで含めて、検証を終える" },
      range: (median, min, max) => `${median} (${min}〜${max})`,
      seconds: (value) => `${value} 秒`,
      notes: [
        "入力トークンは、セッションの間にモデルが読んだ量の合計です。モデルは、やり取りのたびに、それまでの会話を読み直します。そのため、入力トークンの大半はキャッシュからの読み込みで、その分は低い料金で計算されます。",
        "今回の計測では、やり取り 1 回あたりの入力トークンのうち約 33,000 が、Claude Code 自身が持つ指示とツールの定義でした。約 33,000 という量は、計測した機械の設定で決まるもので、kikori を使わなくてもかかります。設定が違えば、量も変わります。",
        "計測に使ったページでは、audit_page と collect_evidence が返す結果が、Claude Code が一度に読める大きさを超えます。その場合、Claude Code は結果をファイルに保存し、必要な部分だけを読みます。これができるように、ファイルの読み取りとコマンドの実行を許可して測りました。",
        // kikori 0.14.1 の計測に合わせて書いた文。トークンの表を測り直したら、読み直す。
        "どこまで進めるかは、モデルが決めます。claude-sonnet-5-6 は、自動検査の結果を報告するよう頼んだだけでも、6 回とも判断材料を集め、一部の達成基準を判断して kikori に渡すところまで進めました。「自動検査をして、報告する」の行の数値には、その分も含まれます。以前の計測で使った claude-sonnet-5-5 は、報告で止まりました。比較のために、kikori 0.13.0 と claude-sonnet-5-5 の組み合わせでも 3 回実行しました。このときの入力トークンは、253,000 から 357,000 でした。",
        "エージェントの進め方は毎回同じではないので、数値は回によって変わります。",
        "費用は、Claude Code が表示した、モデルの定価での金額です。",
      ],
      measured: (kikori, claudeCode, model, date) => `kikori ${kikori}、Claude Code ${claudeCode}、モデル ${model} で、${date} に計測しました。`,
    },
    limits: {
      heading: "計測の数値から言えないこと",
      items: [
        "不適合が報告されなかったページが、WCAG に適合しているとは言えません。人が確かめなければ判定できない達成基準が、多くあるからです。kikori は、人の確認が要る達成基準を結果に示します。",
        "ACT Rules のテストケースは、大半が HTML を読めば答えが出るものです。ページを操作しないと確かめられないテストケースは、少ししかありません。そのため、kikori がページを操作して調べる検査 (リフロー、文字の間隔、ホバーで現れる表示など) は、この計測ではほとんど試されていません。これらの検査は、「操作が必要な自作テストページで測った正確さ」の節で、別のページを使って測っています。",
        "ほかのページでも同じように動くとは言えません。計測に使った実際のページは、検査のために公開されているものから少数を選んだものです。ほかのページでは、動きが変わったり、時間やメモリが多くかかったりすることがあります。",
        "ほかの版や、ほかの日に測った場合にも、同じ数値になるとは言えません。このページの数値は、計測した版と日付での値です。版と日付は、それぞれの節に書いています。正確さと実際のページでの動作は、リリースのたびに測り直します。トークンの表は、測り直さないことがあります。どの版で測ったかは、トークンの節に書いています。",
      ],
    },
  },
};


export const CONTENT: Record<Locale, Content> = { en, ja };

export const LINKS = {
  repo: REPO,
  record: (locale: Locale) => (locale === "ja" ? `${REPO}/blob/main/README.ja.md#検査の記録を残す` : `${REPO}#keeping-a-record-of-the-checks`),
  readme: (locale: Locale) => (locale === "ja" ? `${REPO}/blob/main/README.ja.md` : `${REPO}#readme`),
  options: (locale: Locale) => (locale === "ja" ? `${REPO}/blob/main/README.ja.md#起動時のオプション` : `${REPO}#startup-options`),
  results: `${REPO}/blob/main/docs/act-results.md`,
  /** The expected outcome of each operated test page and the reason for it, copied onto this site. */
  operatedManifests: { default: "/benchmarks/operated/manifest-default.json", experimental: "/benchmarks/operated/manifest-experimental.json" },
  mobile: (locale: Locale) => (locale === "ja" ? `${REPO}/blob/main/packages/mobile/README.ja.md` : `${REPO}/tree/main/packages/mobile#readme`),
  npm: "https://www.npmjs.com/package/kikori",
  /** Deque's own MCP server for axe. kikori is not that product; the axe page points to it for people who look for it. */
  dequeMcp: "https://www.deque.com/axe/mcp-server/",
  issues: `${REPO}/issues`,
};
