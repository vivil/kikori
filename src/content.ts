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
  hero: { title: string; lead: string; install: string; copy: string; /** The label of the copy button on a block that is not a command. Without it the button keeps its own label. */ copyCode?: string; copied: string; docs: string };
  rings: { summary: string; glance: { from: string; to: string; link: string }; heading: string; caption: string; items: Ring[]; lead: string; split: (item: Ring) => string; gain: (points: string) => string; expected: number; key: { reported: string; flagged: string; axe: string }; noteHeading: string; /** One paragraph each. */ note: string[]; noteLink: string; measured: string; more: string; axe: { text: string; link: string } };
  pages: { how: { title: string; lead: string }; index: { heading: string; items: { key: "how" | "tools" | "example" | "results" | "start" | "axe"; title: string; body: string }[] } };
  beyond: { heading: string; lead: string; /** Said under the heading, before the list, where the heading alone does not say what the list is. */ intro?: string; items: { title: string; body: string }[] };
  how: { heading: string; lead: string; steps: { title: string; body: string }[]; status: string };
  checks: { heading: string; lead: string; /** The checks that are off by default, as a section of their own after the table. Without it the lead covers them. */ experimental?: { heading: string; lead: string; items: string[]; after: string }; caption: string; columns: [string, string, string]; rows: [string, string, string][] };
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
    failed: { heading: (count: number) => string; lead: string; caption: string; columns: [string, string, string, string, string]; still: (criteria: string) => string };
    shape: { heading: string; lead: string; row: string; finding: string };
    evidence: { heading: string; lead: string; label: string; abridged: string };
    caution: { heading: string; body: (open: number, manual: number) => string };
    next: { results: string; start: string };
  };
  results: {
    title: string;
    lead: string;
    measured: (version: string, date: string) => string;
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
        lead: (judged: number, all: number) => string;
        labels: { cases: string; page: string; expects: string; answer: string; reason: string; cause: string; counted: string };
        expected: Record<"passed" | "inapplicable", string>;
        answer: string;
        counted: { both: string; last: string; other: string };
        /**
         * What is on the page, what ACT expects and where the difference comes from, by ACT rule id. Written by hand:
         * review it when the set of false alarms changes. A rule without an entry shows only its test cases, the
         * answer and the model's reasons.
         */
        rules: Record<string, { page: string; expects: string; cause: string }>;
        /** Shown after the list, whatever it holds. */
        once: string;
        confirm: string;
        /**
         * What changed between two releases. It is history, written by hand for kikori 0.9.0 against 0.8.0, so its
         * versions and numbers are typed. Rewrite or remove it when the numbers are measured for a later release.
         */
        since: { heading: string; lead: string; corrected: string[]; result: string; cost: string };
      };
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

export type StatusKey = "fail" | "review" | "needs_judgment" | "no_issue_found" | "inapplicable" | "manual";

const REPO = "https://github.com/vivil/kikori";

// The numbers of the comparison come from kikori's own result file. See scripts/import-data.mjs.
const A = act.columns;
const EXPECTED = act.expectedFailures;
const pct = (value: number) => value.toFixed(1);
// The day the model made its judgments, and how many of the rules need one. kikori's result file holds neither,
// and `act.generated` is the day the automatic checks were run. Set both when the judgments are made again.
const JUDGED = "2026-12-10";
const JUDGED_RULES = 20;
const SAME_PRECISION = pct(A.withJudgment.precision) === pct(A.experimentalWithJudgment.precision);
const JUDGED_ALARMS = A.withJudgment.falseAlarms;
// What the judgment cost in false alarms and precision. The home page and the page about axe-core both say it.
const ALARMS = {
  en: `The judgment can add false alarms: ${JUDGED_ALARMS === 1 ? "here it added one" : `here it added ${JUDGED_ALARMS}`}, and precision is ${SAME_PRECISION ? `${pct(A.withJudgment.precision)}%, with or without the experimental checks` : `${pct(A.withJudgment.precision)}%, or ${pct(A.experimentalWithJudgment.precision)}% with the experimental checks`}, against ${pct(A.kikori.precision)}% for the automatic checks and ${pct(A.axe.precision)}% for axe-core.`,
  ja: `モデルに判断させると、不適合ではないものを不適合として報告することがあります。これを誤検出と呼びます。この計測での誤検出は ${JUDGED_ALARMS} 件でした。${SAME_PRECISION ? `モデルの判断を加えた 2 つの結果では、不適合として報告したもののうち正しかった割合は ${pct(A.withJudgment.precision)}% です。実験的な検査を有効にしても、この割合は変わりません。` : `不適合として報告したもののうち正しかった割合は、モデルの判断を加えた結果では ${pct(A.withJudgment.precision)}% です。実験的な検査も有効にした結果では ${pct(A.experimentalWithJudgment.precision)}% です。`}${pct(A.kikori.precision) === pct(A.axe.precision) ? `kikori の自動検査のみの結果と axe-core 単体の結果では、どちらも ${pct(A.axe.precision)}% です。` : `kikori の自動検査のみの結果では ${pct(A.kikori.precision)}%、axe-core 単体の結果では ${pct(A.axe.precision)}% です。`}`,
};
// The Japanese name of the outermost result. The notes under the comparison and the table of measurements name it too.
const RING_EXPERIMENTAL_JA = "kikori + モデルの判断 + 実験的な検査";
// Said under each comparison in Japanese. W3C takes reports of how far a tool implements the ACT Rules; this is not one.
const ACT_REPORT_JA = "W3C は、ツールが ACT Rules をどこまで実装しているかの報告 (実装報告) を受け付けています。この計測は、その実装報告ではありません。";
// What kikori is, as the pages that a visitor can land on say it first.
const WHAT_JA = "kikori は、ページが WCAG の達成基準を満たしているかを、実際のブラウザで調べる MCP サーバーです。";
const ring = (key: Ring["key"], label: string): Ring => {
  const column = { experimental: A.experimentalWithJudgment, judged: A.withJudgment, automatic: A.kikori, axe: A.axe }[key];
  return { key, label, value: column.surfaced, count: column.found + column.flagged, reported: column.recall, found: column.found, flagged: column.flagged };
};

const en: Content = {
  locale: "en",
  root: "./",
  otherLocale: { label: "日本語", href: "ja/", lang: "ja" },
  meta: {
    title: "kikori: WCAG audits that go past what axe-core can check",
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
    title: "WCAG audits that go past what axe-core can check",
    lead: "kikori is an MCP server for coding agents. It drives a real browser, reports a status for every WCAG 2.2 success criterion, and hands the ones that need judgment to the agent with evidence and screenshots.",
    install: "claude mcp add kikori -- npx -y kikori",
    copy: "Copy command",
    copied: "Copied",
    docs: "Read the documentation",
  },
  rings: {
    summary: "A tree stump seen from above. Its four growth rings stand for the four results compared below, the innermost for axe-core alone.",
    glance: { from: "axe-core alone", to: "kikori + a model's judgment", link: "See the comparison" },
    expected: EXPECTED,
    heading: "How much of what should fail gets caught",
    caption: `The share of the ${EXPECTED} expected failures in the W3C ACT Rules test cases that kikori reported or flagged.`,
    split: (item) => `${item.found} reported as failures, ${item.flagged} flagged for review`,
    lead: `Of the ${EXPECTED} expected failures in the W3C ACT Rules test cases, axe-core alone reports or flags ${pct(A.axe.surfaced)}%. kikori reaches ${pct(A.kikori.surfaced)}% with its automatic checks, and ${pct(A.withJudgment.surfaced)}% once an agent adds its judgment.`,
    gain: (points) => `+${points} points over axe-core alone`,
    key: { reported: "Reported as a failure", flagged: "Flagged for review", axe: "Where axe-core alone ends" },
    noteHeading: "How to read these numbers",
    items: [
      ring("experimental", "kikori + a model's judgment + experimental checks"),
      ring("judged", "kikori + a model's judgment"),
      ring("automatic", "kikori, automatic checks only"),
      ring("axe", "axe-core alone"),
    ],
    note: [`A review item is not a verdict: kikori points at the place, and an agent or a person still has to decide. The results with a model's judgment come from Claude, which judged each rule once with the expected outcomes hidden. They are one measurement: the same model can answer differently on another run, so read them as a measurement, not a verdict. The outer ring also turns on the experimental checks, which are off by default. The numbers hold for these test cases; a real site can have failures that none of them covers. ${ALARMS.en} This is not a formal ACT implementation report.`],
    noteLink: "Method, limits and per-rule numbers",
    measured: `Measured with kikori ${act.kikori} and axe-core ${act.axeCore} on ${act.generated}. The model's judgments were made on ${JUDGED}.`,
    more: "All the measurements",
    axe: { text: "kikori runs axe-core as one of its checks.", link: "Running axe-core through MCP with kikori" },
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
        { key: "results", title: "Measurements", body: "The numbers from the ACT Rules test cases and from live pages, and the false alarms one by one." },
        { key: "start", title: "Get started", body: "Add kikori to Claude Code or another MCP client with one command." },
        { key: "axe", title: "kikori and axe-core", body: "How to run axe-core through MCP with kikori, what kikori adds, and how the two compare on the same test cases." },
      ],
    },
  },
  beyond: {
    heading: "Checks that need a browser, not just markup",
    lead: "A rule engine reads the page as it was loaded. kikori also operates it.",
    items: [
      { title: "Reflow and zoom", body: "Renders at 320px wide and at 200% zoom, then looks for horizontal scrolling and clipped text." },
      { title: "Text spacing", body: "Widens line height and letter spacing, and compares before and after for text that gets cut off or overlaps." },
      { title: "Keyboard focus", body: "Presses Tab through the page. Finds missing focus indicators, elements hidden under a fixed header, and focus that cannot leave." },
      { title: "Hover and input", body: "Hovers, types character keys and changes field values to find content that vanishes or pages that jump." },
      { title: "Moving content", body: "Compares screenshots after five seconds to catch motion from scripts, videos and GIFs." },
      { title: "Across pages", body: "Audits several pages and compares navigation, naming and help links for consistency." },
    ],
  },
  how: {
    heading: "Automatic checks first, then the agent judges",
    lead: "Whether a text alternative fits its image cannot be decided mechanically. kikori does not pretend it can.",
    steps: [
      { title: "Audit the page", body: "audit_page runs every check and returns one status per success criterion: fail, review, needs_judgment, no_issue_found, inapplicable or manual." },
      { title: "Collect the evidence", body: "For criteria that need a look at the content, collect_evidence returns the question to answer, the failure condition, the evidence and a screenshot." },
      { title: "Judge, and say when you cannot", body: "The agent passes its judgments back. A failure has to name the evidence it relies on. Without it, or when the agent answers unsure, the criterion goes to a person as a review item." },
    ],
    status: "A result with no failures is not proof of conformance. Have a person verify with assistive technology before claiming it.",
  },
  checks: {
    heading: "Eleven tools, one status per success criterion",
    lead: "Run the whole audit, or one check while you fix one thing. More checks are off by default and can be turned on with --experimental. They cover video and audio, form errors, time limits, flashes, how Japanese text is read aloud, menus and dialogs that open on a press, patterns left for a person to review, and auditing only the URLs you choose.",
    caption: "The tools kikori provides",
    columns: ["Tool", "Success criteria", "What it does"],
    rows: [
      ["audit_page", "All of WCAG 2.2 or 2.1", "Runs every other check and returns a status for each criterion"],
      ["audit_site", "All of WCAG 2.2 or 2.1", "Audits several pages and compares them for consistency"],
      ["check_axe", "Criteria covered by axe-core", "Text alternatives, contrast, labels, ARIA, language and more"],
      ["check_reflow", "1.4.4, 1.4.10", "Horizontal scrolling, overflow and clipped text at 320px and 200% zoom"],
      ["check_text_spacing", "1.4.12", "Text that is cut off or overlaps after spacing is widened"],
      ["check_keyboard_focus", "2.1.1, 2.1.2, 2.4.3, 2.4.7, 2.4.11, 2.4.12, 2.4.13, 3.2.1", "Focus order, focus indicators, obscured focus and keyboard traps"],
      ["check_link_purpose", "2.4.4, 2.4.9", "Links whose text does not say where they lead, and links with the same text that lead to different places"],
      ["check_presentation", "1.3.3, 1.3.5, 1.4.2, 1.4.8, 2.2.2, 2.5.5, 2.5.8", "Target size, text layout, moving content, autoplaying sound and instructions that rely on position or colour"],
      ["check_interaction", "1.4.11, 1.4.13, 2.1.4, 2.3.1, 2.5.1, 2.5.2, 2.5.4, 2.5.7, 3.2.2, 3.3.8, 3.3.9, 4.1.3", "Hover content, key shortcuts, pointer and motion input, input changes, authentication and status messages"],
      ["collect_evidence", "Criteria that need judgment", "The question, the failure condition, the evidence and a screenshot"],
      ["capture_screenshot", "None", "A closer look at the page or one element"],
    ],
  },
  start: {
    heading: "Add it to your agent",
    lead: "You need Node.js 22 or later. The browser is downloaded on first use.",
    requires: "You need Node.js 22 or later. The browser is downloaded on first use.",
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
    body: "kikori-mobile is a separate package that runs the same checks in a browser on an Android device connected through adb. Pages are checked with the device's own engine, fonts and screen size. It does not inspect native apps.",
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
    title: "An MCP server that runs axe-core, and checks what it cannot",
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
      note: [`The numbers hold for the ACT test cases. A review item is not a verdict, and the results with a model's judgment are one measurement. ${ALARMS.en} The result with the experimental checks needs them turned on: they are off by default. This is not a formal ACT implementation report.`],
    },
    limits: {
      heading: "What kikori does not do",
      items: [
        "It does not prove conformance. A result with no failures still leaves criteria that need a person, and kikori marks them.",
        "It does not fix the page. It returns results, and the agent or a person makes the change.",
        "It is not a substitute for testing with assistive technology, or for testing with the people who use it.",
        "It does not inspect native apps, and by default it opens only pages on localhost.",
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
        manual: "kikori cannot check it. A person has to.",
      },
      findings: (fail, review) => `${fail} failures and ${review} review items in all.`,
      verdict: "What kikori says about the result",
    },
    failed: {
      heading: (count) => `The ${count} criteria that failed on the page with barriers`,
      lead: "Each failure names the element and says what is wrong. One finding per criterion is shown here.",
      caption: "Failed success criteria on the page with barriers",
      columns: ["Success criterion", "Level", "Failures", "One of the findings", "On the fixed page"],
      still: (criteria) => `Still failing on the fixed page: ${criteria}. Both were added to WCAG after version 2.0, which the demonstration is evaluated against. kikori reports them all the same.`,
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
      body: (open, manual) => `A result with no failures is not proof of conformance. On the fixed page, ${open} criteria are still waiting for a review or a judgment, and ${manual} can only be checked by a person.`,
    },
    next: { results: "See the measurements", start: "Add kikori to your agent" },
  },
  results: {
    title: "Measurements",
    lead: "How much kikori finds, and whether it gets through real pages. Both are measured with scripts, and the numbers on this page are copied from their output.",
    measured: (version, date) => `Accuracy measured with kikori ${version}: the automatic checks on ${date}, the model's judgments on ${JUDGED}.`,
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
        found: "Expected failures reported as failures",
        flagged: "Expected failures only flagged for review",
        missed: "Expected failures missed",
        falseAlarms: "False alarms",
        recall: "Share reported as failures",
        surfaced: "Share reported or flagged",
        precision: "Share of reported failures that were expected",
      },
      notes: [
        "The columns of automatic checks can be reproduced by anyone with npm run benchmark:act.",
        "The columns with a model's judgment come from Claude, which judged each rule once with the expected outcomes hidden. Another model, or the same model on another day, gives different numbers. Read them as one measurement.",
        `The model judged every rule that needs its judgment (${JUDGED_RULES} of the ${act.rules}) once, on ${JUDGED}, with the expected outcomes hidden, and its reasons are recorded. Ten of these rules were judged from the material of kikori 0.8.0, which kikori 0.9.0 gives unchanged. The other ten were judged again after their material and guide were corrected for 0.9.0. For every rule the material was made once more with 0.9.0, and it is identical to the material that was judged. The automatic checks were run with kikori ${act.kikori} on ${act.generated}.`,
        "The experimental checks are off by default.",
        "This is not a formal ACT implementation report.",
      ],
      link: "Method, limits and per-rule numbers",
      alarms: {
        heading: "The false alarms, one by one",
        lead: (judged, all) =>
          `A false alarm is a test case that ACT expects to pass, or to be outside the rule, and that was reported as a failure. The automatic checks have none. ${judged === all ? `The model's judgment adds ${judged}, with or without the experimental checks.` : `The model's judgment adds ${judged}, and ${all} when the experimental checks are on.`} Each one is listed with the reason the model gave for its answer. The reason is quoted as the model wrote it, in English, and has not been corrected, so it can say something that is not true of the page. For the false alarms that have been examined, the list also says what is on the page, what ACT expects and where the difference comes from.`,
        labels: { cases: "Test cases", page: "On the page", expects: "What ACT expects", answer: "The model's answer", reason: "The model's reason", cause: "Where the difference comes from", counted: "Counted in" },
        expected: { passed: "expected to pass", inapplicable: "expected to be outside the rule" },
        answer: "Failure",
        counted: {
          both: "Both columns with a model's judgment",
          last: "Only the column with the experimental checks",
          other: "Other columns",
        },
        rules: {
          b20e66: {
            page: "Two span elements with role=\"link\", both named \"Link text\". A script sends both to the same page.",
            expects: "A pass. Two links with the same name serve the same purpose, and that is all this rule tests.",
            cause: "Not the material. It shows that the two links go to the same address, and the model says so. The difference is in the question. Success criterion 2.4.9 also asks that the text of a link alone tells its purpose, and kikori's question covers that part too. The ACT rule tests only the part about links with the same name. The model answered fail because the text \"Link text\" does not tell where the link goes. kikori's question was deliberately not narrowed to fit this ACT page, because a narrower question would overlook links with meaningless text on real sites.",
          },
        },
        once: "Each rule was judged once. Another run can give other answers.",
        confirm: "Treat a failure that comes from the model's judgment as a finding to confirm.",
        since: {
          heading: "What changed since kikori 0.8.0",
          lead: "For kikori 0.8.0, the two columns with a model's judgment showed 242 and 249 expected failures reported, and 6 and 8 false alarms. The model then judged the rules again from the same material, this time with its reasons recorded, and 7 false alarms came out. The reasons showed where they came from. kikori 0.9.0 corrected the following points. The last one does not belong to those seven: it was added while the false alarm that is left was examined.",
          corrected: [
            "An image inside a link or button: the material now gives the accessible name of the link. Before, a link named with aria-label was shown as having no text.",
            "Headings: the text of a heading now includes the text alternatives of the images inside it.",
            "Links with the same name: the pages they go to are compared by their main content, and the material gives an excerpt of each. The true-or-false value that read as a verdict is gone. The question now asks whether the destinations give the user the same thing.",
            "Silent video: a video without sound that stands next to an audio-only element is marked. The model is asked to answer unsure there, because it cannot hear the audio.",
            "Links that navigate by script (role=\"link\" with onclick): the material now carries their destination.",
          ],
          result: "Those seven false alarms are gone. One new false alarm appeared: b20e66, Passed Example 8, in the list of false alarms.",
          cost: "The corrections cost two things. One expected failure of the silent-video rule (c3232f, Failed Example 2) was reported as a failure with 0.8.0 and is now only flagged for review, because the model is asked to answer unsure when it cannot hear the audio next to a silent video. One case that ACT expects to pass (b20e66, Passed Example 5) went from pass to unsure. For the six video and audio rules, 6 of the 19 expected failures are reported and 13 are flagged for review.",
        },
      },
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
      columns: ["Page", "Finished", "Median time (s)", "Slowest (s)", "Peak memory", "Same result every run"],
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
        "In these sessions, about 39,000 of the input tokens in each turn were Claude Code's own instructions and tools, as set up on the machine that measured. They are there before kikori is involved, and differ from one setup to another.",
        "What audit_page and collect_evidence return for these pages is larger than Claude Code reads in one piece. Claude Code saves it to a file, and the agent reads the parts it needs. The agent was allowed to read files and run commands for that.",
        "An agent does not work the same way twice, so the numbers move from run to run, most of all in the whole audit, where the agent decides how to read the evidence.",
        "The cost is what Claude Code reported at the model's list price. On a subscription plan there is no charge per audit.",
      ],
      measured: (kikori, claudeCode, model, date, current) => `Measured with kikori ${kikori}, Claude Code ${claudeCode} and the model ${model} on ${date}.${kikori === current ? "" : ` Not measured again for kikori ${current}.`} The pages are the two home pages of the W3C Before and After Demonstration.`,
    },
    limits: {
      heading: "What these numbers do not say",
      items: [
        "They do not say that a page with no reported failure conforms to WCAG. Many criteria need a person, and kikori marks them as such.",
        "The ACT rules mostly cover what can be read from a page's markup. Checks that operate the page, such as reflow, text spacing and hover content, are barely measured by them.",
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
    title: "kikori: axe-core の先まで調べる WCAG 検証",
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
    title: "axe-core の先まで調べる WCAG 検証",
    lead: "kikori は、コーディングエージェント向けの MCP サーバーです。axe-core による検査に加え、実際のブラウザでページを操作して、WCAG 2.2 の達成基準を満たしているかを調べます。結果は、達成基準ごとに返します。自動検査だけでは判定できない達成基準は、判断材料とスクリーンショットをエージェントに渡して、エージェントに判断させます。",
    install: "claude mcp add kikori -- npx -y kikori",
    copy: "コマンドをコピー",
    copyCode: "コードをコピー",
    copied: "コピーしました",
    docs: "ドキュメントを読む",
  },
  rings: {
    summary: "上から見た切り株の図。4 本の年輪は、下で比べている 4 つの結果を表し、いちばん内側が axe-core 単体。",
    glance: { from: "axe-core 単体", to: "kikori + モデルの判断", link: "ACT Rules のテストケースで不適合を見つけた割合を比べる" },
    expected: EXPECTED,
    heading: "不適合をどこまで見つけられるか",
    caption: `W3C が公開している ACT Rules のテストケースのうち、正解が不適合の ${EXPECTED} 件について、不適合として報告したか、要確認として指摘した割合です。`,
    split: (item) => `不適合として報告 ${item.found} 件、要確認として指摘 ${item.flagged} 件`,
    lead: `axe-core 単体と kikori が不適合をどこまで見つけられるかを、W3C が公開している ACT Rules のテストケースで比べました。テストケースには、それぞれ正解が付いています。正解が不適合のテストケースは ${EXPECTED} 件です。このうち、axe-core 単体が見つけたのは ${pct(A.axe.surfaced)}% でした。kikori は、自動検査だけで ${pct(A.kikori.surfaced)}% を見つけました。自動検査だけでは判定できないものをモデル (Claude) に判断させ、その結果を加えると、${pct(A.withJudgment.surfaced)}% になりました。ここでは、不適合として報告したものと、要確認として指摘したものを合わせて、「見つけた」と数えています。`,
    gain: (points) => `axe-core 単体より +${points} ポイント`,
    key: { reported: "不適合として報告", flagged: "要確認として指摘", axe: "axe-core 単体の割合" },
    noteHeading: "比較の数字の読み方",
    items: [
      ring("experimental", RING_EXPERIMENTAL_JA),
      ring("judged", "kikori + モデルの判断"),
      ring("automatic", "kikori の自動検査のみ"),
      ring("axe", "axe-core 単体"),
    ],
    note: [
      "「要確認」は、不適合と判定した結果ではありません。kikori は確認が要る箇所を示すだけで、不適合かどうかは、エージェントか人が確かめます。",
      "「モデルの判断」を加えた結果は、モデル (Claude) に正解を見せず、ACT Rules のルールごとに 1 回だけ判断させて測ったものです。同じモデルでも、判断させるたびに答えが変わることがあります。確定した評価ではなく、1 回の計測の結果として読んでください。",
      `「${RING_EXPERIMENTAL_JA}」の結果は、既定では無効になっている実験的な検査も有効にして測ったものです。切り株の図では、いちばん外側の年輪にあたります。`,
      "どの数字も、ACT Rules のテストケースで測った結果です。実際のサイトには、テストケースにない不適合もあります。",
      ALARMS.ja,
      ACT_REPORT_JA,
    ],
    noteLink: "計測方法と限界、ルールごとの結果 (英語)",
    measured: `kikori ${act.kikori} と axe-core ${act.axeCore} を使い、${act.generated} に計測しました。モデルに判断させたのは ${JUDGED} です。`,
    more: "計測の結果をすべて見る",
    axe: { text: "kikori は、検査の 1 つとして axe-core を実行します。axe-core を実行するツールは、check_axe です。", link: "kikori と axe-core の関係を読む" },
  },
  pages: {
    how: {
      title: "kikori のしくみ",
      lead: `${WHAT_JA}kikori は、ブラウザでページを操作して調べ、自動検査で判定できる達成基準を判定します。自動検査だけでは判定できない達成基準は、判断材料を添えてコーディングエージェントに渡します。`,
    },
    index: {
      heading: "kikori を詳しく知る",
      items: [
        { key: "how", title: "しくみ", body: "kikori がページを操作して調べる内容と、自動検査だけでは判定できない達成基準をエージェントに渡す流れを説明しています。" },
        { key: "tools", title: "ツール", body: "検証をまとめて実行するツールと、指摘された箇所を 1 つ直すときに使う検査ごとのツールを、対象の達成基準とあわせて一覧にしています。" },
        { key: "example", title: "出力の例", body: "W3C のデモページを kikori で検証し、返ってきた結果をそのまま載せています。" },
        { key: "results", title: "計測の結果", body: "ACT Rules のテストケースで測った数字、実際のページで測った数字、誤検出の内訳を載せています。" },
        { key: "start", title: "導入方法", body: "kikori を、Claude Code やほかの MCP クライアントに追加する手順を説明しています。" },
        { key: "axe", title: "axe-core と kikori", body: "axe-core を MCP で実行する方法、axe-core のほかに kikori が調べること、ACT Rules のテストケースで両者を比べた結果をまとめています。" },
      ],
    },
  },
  beyond: {
    heading: "HTML を読むだけでは分からないことを、kikori が操作して確かめる",
    lead: "axe-core のようなルールエンジンが調べるのは、読み込んだ時点のページです。kikori は、それに加えて、ページを実際に操作して調べます。",
    intro: "kikori は、ブラウザでページを表示して、次のことを調べます。ページを操作して調べる検査と、画面を撮り比べたり、複数のページを見比べたりして調べる検査があります。",
    items: [
      { title: "リフローと拡大", body: "画面の幅を 320px に狭めた状態と、200% に拡大した状態で、ページを表示します。横スクロールが出ていないか、文字が途中で切れていないかを調べます。" },
      { title: "文字の間隔", body: "行間と字間を広げ、広げる前の表示と比べます。文字が切れたり重なったりした箇所を見つけます。" },
      { title: "キーボード操作", body: "Tab キーを押して、フォーカスをページの中で順に移していきます。フォーカスが当たっていることが見た目で分からない要素、フォーカスが当たったときに固定ヘッダーの裏に隠れてしまう要素、フォーカスをほかの要素へ移せなくなる箇所を見つけます。" },
      { title: "ホバーと入力", body: "要素にポインタを載せる、文字キーを押す、入力欄の値を変えるといった操作を試します。要素にポインタを載せると現れる表示のうち、その表示の上へポインタを移すと消えてしまうものを見つけます。文字キーを押しただけで画面が変わる箇所や、入力欄の値を変えただけで画面が変わる箇所も見つけます。" },
      { title: "動き続ける表示", body: "ページを開いて 5 秒たった後の画面を何枚か撮り、見比べます。スクリプトや動画、GIF で動き続けている部分を見つけます。" },
      { title: "ページどうしの比較", body: "複数のページを検証して、結果を見比べます。ナビゲーションの並び順、同じ働きをする部品の名前、ヘルプへのリンクの位置が、ページごとにずれていないかを確かめます。" },
    ],
  },
  how: {
    heading: "kikori が自動で調べ、判定できない達成基準はエージェントが判断する",
    lead: "kikori は、自動検査で判定できる達成基準を判定します。自動検査だけでは判定できない達成基準は、判定せずに、判断が必要なものとして残します。たとえば、代替テキストが画像の内容に合っているかどうかは、自動検査だけでは判定できません。kikori が残した達成基準は、コーディングエージェントが判断します。検証は、次の手順で進みます。",
    steps: [
      { title: "kikori がページを検証する", body: "エージェントが audit_page ツールを呼び出すと、kikori は検査をまとめて実行し、達成基準ごとに状態を 1 つ返します。状態は、fail (不適合が見つかった)、review (人の確認が要る)、needs_judgment (内容を見て判断する必要がある)、no_issue_found (自動検査の範囲では問題が見つからなかった)、inapplicable (対象がページにない)、manual (kikori では調べられない) の 6 種類です。" },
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
      lead: "kikori には、上の表のツールが実行する検査のほかに、実験的な検査があります。実験的な検査は、既定では無効になっています。kikori の起動時に、--experimental オプションで検査の名前を指定すると、有効になります。実験的な検査が調べるのは、次のものです。",
      items: ["動画と音声", "フォームのエラー", "時間制限", "閃光", "日本語の文章がどう読み上げられるか", "押すと開くメニューやダイアログ"],
      after: "実験的な検査の中には、不適合とは判定せず、人が確かめる箇所を「要確認」として返すだけのものもあります。--experimental オプションを指定すると、選んだ URL だけを検証する機能も使えるようになります。",
    },
    caption: "kikori が提供するツール",
    columns: ["ツール", "対象の達成基準", "ツールの動作"],
    rows: [
      ["audit_page", "WCAG 2.2 または 2.1 のすべての達成基準", "有効になっている検査をすべて実行し、達成基準ごとに、不適合や要確認などの状態を 1 つ返します"],
      ["audit_site", "WCAG 2.2 または 2.1 のすべての達成基準", "複数のページを検証し、ページどうしを比べて一貫性も調べます"],
      ["check_axe", "axe-core が扱う達成基準", "axe-core を実行し、代替テキスト、コントラスト、ラベル、ARIA、言語の指定などを調べます"],
      ["check_reflow", "1.4.4、1.4.10", "画面の幅を 320px にしたときと、200% に拡大したときに、横スクロール、はみ出し、文字切れが起きないかを調べます"],
      ["check_text_spacing", "1.4.12", "文字の間隔を広げたときに、文字切れや重なりが起きないかを調べます"],
      ["check_keyboard_focus", "2.1.1、2.1.2、2.4.3、2.4.7、2.4.11、2.4.12、2.4.13、3.2.1", "フォーカスの順序と表示、ほかの要素に隠れるフォーカス、キーボードトラップを調べます"],
      ["check_link_purpose", "2.4.4、2.4.9", "文言から行き先が分からないリンクと、同じ文言なのに行き先が違うリンクを調べます"],
      ["check_presentation", "1.3.3、1.3.5、1.4.2、1.4.8、2.2.2、2.5.5、2.5.8", "ターゲットの大きさ、文章の組み方、動き続ける表示、自動再生される音声、位置や色だけに頼った説明を調べます"],
      ["check_interaction", "1.4.11、1.4.13、2.1.4、2.3.1、2.5.1、2.5.2、2.5.4、2.5.7、3.2.2、3.3.8、3.3.9、4.1.3", "ホバーで現れる表示、文字キーのショートカット、ポインタによる操作、端末を動かして行う操作、入力したときに起きる変化、認証、ステータスメッセージを調べます"],
      ["collect_evidence", "人やエージェントの判断が必要な達成基準", "エージェントが答える問い、不適合とみなす条件、ページから集めた判断材料、スクリーンショットを返します"],
      ["capture_screenshot", "対象なし", "ページや要素を拡大して撮影します"],
    ],
  },
  start: {
    heading: "kikori を MCP クライアントに追加する",
    tabsLabel: "追加の手順",
    lead: `${WHAT_JA}Claude Code などの MCP クライアントに kikori を追加すると、コーディングエージェントが kikori を使えるようになります。kikori を動かすには、Node.js 22 以降が必要です。検査に使うブラウザは、初回の実行時に自動でダウンロードされます。`,
    next: "追加の手順は、Claude Code と、ほかの MCP クライアントとで違います。kikori を追加したら、開発サーバーで動いているページの URL をコーディングエージェントに伝えて、検証を頼みます。",
    requires: "kikori を動かすには、Node.js 22 以降が必要です。検査に使うブラウザは、初回の実行時に自動でダウンロードされます。",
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
    body: "kikori-mobile は、Android の実機でページを検証するためのパッケージで、kikori とは別に入れます。kikori-mobile は、実験的に提供しています。adb でつないだ Android 端末のブラウザで、kikori と同じ検査を実行します。そのため、その端末のブラウザエンジン、フォント、画面の大きさで、ページを検証できます。ネイティブアプリの画面は検証できません。",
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
    title: "axe-core を実行し、axe-core だけでは調べられないことも調べる MCP サーバー",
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
    lead: "W3C は、アクセシビリティの問題をわざと作り込んだデモページと、その問題を直したページを公開しています。この 2 つのページを、kikori で検証しました。ここには、kikori が実際に返した結果を載せています。",
    measured: (version, date) => `検証は、kikori ${version} で ${date} に実行しました。適合の目標には WCAG 2.2 のレベル AA を指定し、検査は既定のものだけを実行しました。`,
    page: {
      heading: "検証したページ",
      body: "検証したのは、W3C の Web Accessibility Initiative が公開している小さなデモサイト「Before and After Demonstration」のトップページです。このサイトでは、どのページにも、問題を直す前の版と、直した後の版があります。サイトには各ページの評価報告も載っていますが、その評価は WCAG 2.0 に照らしたものです。検証した 2 つのページは、次のとおりです。",
      before: "直す前のトップページ (英語)",
      after: "直した後のトップページ (英語)",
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
      caption: "状態ごとの達成基準の数 (直す前と直した後)",
      columns: ["状態", "意味", "直す前", "直した後"],
      meaning: {
        fail: "検査で不適合が見つかりました。",
        review: "人の確認が要る箇所が見つかりました。この箇所への指摘を「要確認」と呼びます。",
        needs_judgment: "エージェントが、ページの内容を見て判断する必要があります。判断材料は、kikori の collect_evidence ツールが集めます。",
        no_issue_found: "自動検査の範囲では、問題が見つかりませんでした。適合を約束するものではありません。",
        inapplicable: "達成基準の対象になるものが、ページにありません。",
        manual: "kikori では調べられません。人が確かめる必要があります。",
      },
      verdictLead: "kikori は、結果を短い文にまとめた説明も返します。次に、2 つのページについて、kikori が返した説明と、指摘の件数を載せています。",
      findings: (fail, review) => `指摘は、不適合が ${fail} 件、要確認が ${review} 件です。`,
      verdict: "kikori が返す結果の説明",
    },
    failed: {
      heading: (count) => `直す前のページで不適合になった ${count} 個の達成基準`,
      lead: "次の表には、直す前のページで不適合が見つかった達成基準ごとに、不適合の件数と、指摘の例を 1 件ずつ載せています。指摘には、どの要素の何が問題かが書かれています。セレクターと指摘の文は、kikori が返したままです。",
      caption: "直す前のページで不適合になった達成基準",
      columns: ["達成基準", "レベル", "不適合の件数", "指摘の例", "直した後の状態"],
      still: (criteria) => `直した後のページでも不適合のままだった達成基準は、${criteria} です。いずれも、このデモの評価に使われた WCAG 2.0 にはなく、それより後の版で加わった達成基準です。kikori は WCAG 2.2 に照らして調べるので、これらの達成基準も不適合として報告します。`,
    },
    shape: {
      heading: "audit_page が返すデータ",
      lead: "audit_page が返すデータには、達成基準ごとの結果 (criteria) と、個々の指摘が入っています。指摘には、対象の要素のセレクターと、根拠になった計測値が付きます。エージェントは、セレクターと計測値を手がかりに、指摘された要素を直せます。次の 2 つは、直す前のページで返ったデータから、1 つの達成基準の結果と、その指摘を 1 件、例として抜き出したものです。達成基準ごとの結果にある fail と review の数字は、不適合の指摘の件数と、要確認の指摘の件数です。",
      row: "達成基準ごとの結果の例",
      finding: "指摘の例",
    },
    evidence: {
      heading: "判断が必要な達成基準で kikori がエージェントに返す判断材料",
      lead: "達成基準の中には、内容を見ないと判断できない点があります。kikori は、この点について、適合か不適合かを判定しません。代わりに、collect_evidence ツールが、エージェントの判断に要るものを返します。返すのは、エージェントが答える問い、不適合とみなす条件、「決められない」と答える条件、判断材料の 4 つです。次のデータは、直す前のページについて collect_evidence が返したもののうち、達成基準 1 つ分です。直す前のページには、見出しのように目立たせてあるのに、見出しとしてマークアップされていない文字がありました。この文字が見出しとして働いているかどうかは、内容を読まなければ判断できません。",
      label: "collect_evidence が返したデータの例",
      abridged: "上のデータは、collect_evidence が返したものの一部です。判断材料 (evidence) の中にある note という長い注記は、ここでは省いています。",
    },
    caution: {
      heading: "検証の結果から言えないこと",
      body: (open, manual) => `kikori の検証で不適合が 1 件も見つからなくても、そのページが WCAG に適合していることの証明にはなりません。自動検査だけでは判定できない達成基準が残るからです。今回の直した後のページでは、状態が review か needs_judgment の達成基準が、合わせて ${open} 個あります。この ${open} 個は、人の確認かエージェントの判断がまだ済んでいません。さらに、状態が manual の ${manual} 個の達成基準は kikori では調べられず、人が確かめる必要があります。`,
    },
    next: { results: "axe-core との比較を見る", start: "kikori を MCP クライアントに追加する" },
  },
  results: {
    title: "計測の結果",
    lead: `${WHAT_JA}このページには、kikori を測った結果を 3 つ載せています。1 つ目は、達成基準を満たしていない箇所 (不適合) を、kikori がどこまで見つけられるかです。2 つ目は、実際のページで検証が最後まで終わるかです。3 つ目は、Claude Code で検証に使うトークンです。1 つ目と 2 つ目はスクリプトで測っていて、数字はスクリプトの出力から取り込んだものです。`,
    measured: (version) => `不適合を見つける正確さは、kikori ${version} で測りました。計測した日は、次の節の表の下に書いています。`,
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
        found: "不適合として報告できた件数",
        flagged: "要確認として指摘するにとどまった件数",
        missed: "見逃した件数",
        falseAlarms: "誤検出の件数",
        recall: "不適合として報告できた割合",
        surfaced: "不適合として報告できたか、要確認として指摘できた割合",
        precision: "不適合として報告したもののうち、正しかった割合",
      },
      notes: [
        `「自動検査」は、kikori がモデルを使わずに行う検査です。この計測の自動検査は、kikori ${act.kikori} で ${act.generated} に実行しました。「kikori の自動検査のみ」と「kikori + 実験的な検査」の列は、npm run benchmark:act でだれでも再現できます。`,
        "「モデルの判断」は、kikori の自動検査だけでは判定できないルールを、AI のモデルに判断させることです。モデルは、kikori がページから集めた判断材料をもとに判断します。この計測では、モデルに Claude を使いました。Claude には正解を見せず、ルールごとに 1 回だけ判断させました。モデルや判断させた日が違えば、数字も変わります。1 回の計測の結果として読んでください。",
        `モデルの判断が要るルールは、${act.rules} 個のうち ${JUDGED_RULES} 個です。この ${JUDGED_RULES} 個は、すべて ${JUDGED} に判断させ、モデルが挙げた理由も記録しました。${JUDGED_RULES} 個のうち 10 個は、kikori 0.8.0 が集めた判断材料で判断させました。この 10 個の判断材料は、kikori 0.9.0 でも変わりません。残りの 10 個は、kikori 0.9.0 で判断材料と問いを直した後で、判断させ直しました。どのルールでも、判断に使った判断材料は、0.9.0 で集め直したものと一致します。`,
        "「実験的な検査」は、既定では無効になっている検査です。",
        ACT_REPORT_JA,
      ],
      alarms: {
        heading: "誤検出の内訳",
        lead: (judged, all) =>
          `誤検出は、ACT の正解が適合または対象外のテストケースを、不適合として報告したものです。自動検査では 0 件です。${judged === all ? `モデルの判断を加えると、実験的な検査を使っても使わなくても ${judged} 件です。` : `モデルの判断を加えると ${judged} 件、実験的な検査も使うと ${all} 件になります。`}下に、誤検出ごとに、モデルが答えに添えた理由を載せています。理由は、モデルが書いた英語をそのまま引用したものです。手を入れていないので、テストケースの内容と合わないことが書かれている場合があります。原因を調べた誤検出には、テストケースの内容、ACT の正解、食い違いの原因も書いています。`,
        labels: { cases: "テストケース", page: "テストケースの内容", expects: "ACT の正解", answer: "モデルの答え", reason: "モデルが挙げた理由", cause: "食い違いの原因", counted: "誤検出として数えた列" },
        expected: { passed: "正解は適合", inapplicable: "正解は対象外" },
        answer: "不適合",
        counted: {
          both: "モデルの判断を加えた 2 つの列",
          last: "モデルの判断と実験的な検査を加えた列だけ",
          other: "ほかの列",
        },
        rules: {
          b20e66: {
            page: "role=\"link\" を付けた span 要素が 2 つあります。どちらも名前は「Link text」で、スクリプトで同じページへ移動します。",
            expects: "適合です。同じ名前の 2 つのリンクが、同じ目的を果たしているからです。このルールが調べるのは、その点だけです。",
            cause: "原因は、kikori がモデルに渡す問いと ACT のルールとで、調べる範囲が違うことです。達成基準 2.4.9 は、リンクの文言だけで目的が分かることも求めていて、kikori の問いはそこまで含みます。一方、ACT のルールが調べるのは、同じ名前のリンクが同じ目的を果たしているかどうかだけです。モデルは、「Link text」という文言では行き先が分からないと考えて、不適合と答えました。判断材料に誤りはありません。判断材料は、2 つのリンクが同じ URL へ移動することを示していて、モデルもそう書いています。kikori の問いは、このテストケースに合わせて狭めていません。狭めると、実際のサイトで、意味のない文言のリンクを見落とすからです。",
          },
        },
        once: "どのルールも、モデルに判断させたのは 1 回です。もう一度判断させると、別の答えになることがあります。",
        confirm: "モデルが不適合と判断したものは、人が確かめるべき指摘として扱ってください。",
        since: {
          heading: "kikori 0.8.0 から変わったこと",
          lead: "kikori 0.9.0 では、モデルに渡す判断材料と問いを直しました。きっかけは、kikori 0.8.0 での誤検出です。kikori 0.8.0 では、不適合として報告できた件数が、「kikori + モデルの判断」の列で 242 件、実験的な検査も加えた列で 249 件でした。誤検出は、それぞれ 6 件と 8 件でした。その後、同じ判断材料で、理由を記録しながらモデルに判断させ直したところ、誤検出は、実験的な検査も加えた列で 7 件でした。この 7 件の原因は、記録した理由からたどれました。kikori 0.9.0 で直したのは、次の点です。",
          corrected: [
            "リンクやボタンの中の画像: 判断材料に、リンクのアクセシブルな名前を載せるようにしました。以前は、aria-label で名前を付けたリンクが、文字のないリンクとして示されていました。",
            "見出し: 見出しの文字に、見出しの中にある画像の代替テキストを含めるようにしました。",
            "同じ名前のリンク: 行き先のページの本文どうしを比べ、それぞれの抜粋を判断材料に載せるようにしました。以前は、行き先のページの内容が同じかどうかを表す真偽値を、判断材料に載せていました。この値は判定の結果のように読めたので、なくしました。問いは、行き先が利用者に同じものを提供するかを確かめるものに変えました。",
            "音のない動画: 音のない動画の隣に音声だけの要素があるときは、その動画に印を付けるようにしました。モデルは音声を聞けないので、印のある動画では「決められない」と答えるよう求めています。",
            "スクリプトで移動するリンク (onclick のある role=\"link\"): 判断材料に、行き先を載せるようにしました。この点だけは、7 件の誤検出とは別です。kikori 0.9.0 で出ている 1 件の誤検出を調べるなかで直しました。",
          ],
          result: "この 7 件の誤検出は、kikori 0.9.0 ではすべてなくなりました。代わりに、新しい誤検出が 1 件出ています。「誤検出の内訳」に載せた 1 件です。",
          cost: "直した結果、前より悪くなった点が 2 つあります。1 つ目は、音のない動画のルール (ID は c3232f) の Failed Example 2 です。0.8.0 では不適合として報告できていましたが、0.9.0 では要確認の指摘にとどまります。音のない動画の隣に音声だけの要素があるときは「決められない」と答えるよう、モデルに求めているからです。2 つ目は、同じ名前のリンクのルール (ID は b20e66) の Passed Example 5 です。ACT の正解は適合で、モデルの答えが、適合から「決められない」に変わりました。この 2 つとは別に、動画と音声を扱う 6 個のルールは、0.9.0 でも不適合として報告できる件数が少ないままです。正解が不適合の 19 件のうち、不適合として報告できたのは 6 件です。残りの 13 件は、要確認の指摘にとどまっています。",
        },
      },
      link: "計測方法と限界、ルールごとの結果 (英語)",
    },
    live: {
      heading: "実際のページでの動作",
      lead: (pages, runs) => `実際のページで、kikori の検証が最後まで終わるかと、毎回同じ結果になるかを確かめました。この計測は、正確さを測るものではありません。対象は、W3C が検査のために公開しているページと、このサイト (kikori.dev) のページで、合わせて ${pages} ページです。それぞれのページで、1 ページを検証するツール audit_page を ${runs} 回実行しました。`,
      totals: {
        completed: "最後まで終わった検証",
        unfinished: "終えられない検査があったページ",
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
        "W3C Before and After Demonstration": "Before and After Demonstration は、W3C が公開しているデモサイトです。4 つのページのそれぞれに、アクセシビリティの問題をわざと作り込んだ版 (before) と、問題を直した版 (after) があります。",
        "ARIA Authoring Practices Guide examples": "ARIA Authoring Practices Guide は、W3C が公開している手引きです。メニューやタブなど、利用者が操作する部品の実例を載せています。どの実例も、キーボードやポインタで操作したときの動きを、スクリプトで実装しています。",
        "kikori.dev": "このサイトのトップページ 2 つです。英語のページと日本語のページを測りました。",
      },
      columns: ["ページ", "終わった回数", "時間の中央値 (秒)", "最長の時間 (秒)", "メモリの最大値", "毎回同じ結果"],
      yes: "はい",
      no: "いいえ",
      machine: (version, date, chromium, node, cpus, memoryGb) =>
        `「実際のページでの動作」の数字は、すべて kikori ${version} で、${date} に計測したものです。計測には Chromium ${chromium} と Node.js ${node.replace(/^v/, "")} を使い、CPU が ${cpus} 個、メモリが ${memoryGb} GB の Linux マシンで実行しました。検証にかかる時間は、通信にかかる時間を含むので、回によって変わります。`,
    },
    tokens: {
      heading: "Claude Code で検証に使うトークン",
      lead: (runs, kikori, current) =>
        `Claude Code に 1 ページの検証を頼むと、トークン、時間、費用がどのくらいかかるかを測りました。使ったページは、W3C の Before and After Demonstration のトップページ 2 つで、問題を直す前のページと、直した後のページです。それぞれのページで、頼み方を 2 通り測りました。1 つ目の頼み方では、kikori の自動検査を実行して、結果を報告するよう頼みました。2 つ目の頼み方では、kikori が集めた判断材料をもとにしたエージェント (Claude Code) の判断まで含めて、検証を終えるよう頼みました。ページと頼み方の組み合わせごとに ${runs} 回、毎回新しいセッションで実行しています。表の数字は中央値で、かっこの中は最小と最大です。${kikori === current ? "" : `kikori ${kikori} で測ったもので、${current} では測り直していません。`}`,
      caption: "Claude Code で 1 ページを 1 回検証したときの、トークン、やり取りの回数、時間、費用",
      columns: ["ページと頼んだこと", "入力トークン", "出力トークン", "やり取りの回数", "時間", "定価での費用"],
      pages: { before: "直す前のページ", after: "直した後のページ" },
      tasks: { checks: "自動検査をして、報告する", whole: "エージェントの判断まで含めて、検証を終える" },
      range: (median, min, max) => `${median} (${min}〜${max})`,
      seconds: (value) => `${value} 秒`,
      notes: [
        "入力トークンは、セッションの間にモデルが読んだ量の合計です。モデルは、やり取りのたびに、それまでの会話を読み直します。そのため、入力トークンの大半はキャッシュからの読み込みで、その分は低い料金で計算されます。",
        "今回の計測では、やり取り 1 回あたりの入力トークンのうち約 39,000 が、Claude Code 自身が持つ指示とツールの定義でした。約 39,000 という量は、計測したマシンの設定で決まるもので、kikori を使わなくてもかかります。設定が違えば、量も変わります。",
        "計測に使ったページでは、audit_page と collect_evidence が返す結果が、Claude Code が一度に読める大きさを超えます。その場合、Claude Code は結果をファイルに保存し、必要な部分だけを読みます。これができるように、ファイルの読み取りとコマンドの実行を許可して測りました。",
        "エージェントの進め方は毎回同じではないので、数字は回によって変わります。エージェントの判断まで含めた検証では、判断材料の読み方をエージェントが決めるので、特に幅が出ます。",
        "費用は、Claude Code が表示した、モデルの定価での金額です。定額のプランでは、検証のたびに料金がかかるわけではありません。",
      ],
      measured: (kikori, claudeCode, model, date) => `kikori ${kikori}、Claude Code ${claudeCode}、モデル ${model} で、${date} に計測しました。`,
    },
    limits: {
      heading: "計測の数字から言えないこと",
      items: [
        "不適合が報告されなかったページが、WCAG に適合しているとは言えません。人が確かめなければ判定できない達成基準が、多くあるからです。kikori は、人の確認が要る達成基準を結果に示します。",
        "リフロー、文字の間隔、ホバーで現れる表示など、ページを操作して調べる検査の正確さは、ACT Rules の数字からはほとんど分かりません。ACT のルールが扱うのは、ほとんどが HTML から読み取れることだからです。",
        "ほかのページでも同じように動くとは言えません。計測に使った実際のページは、検査のために公開されているものから少数を選んだものです。ほかのページでは、動きが変わったり、時間やメモリが多くかかったりすることがあります。",
        "ほかの版や、ほかの日に測った場合にも、同じ数字になるとは言えません。このページの数字は、計測した版と日付での値です。版と日付は、それぞれの節に書いています。正確さと実際のページでの動作は、リリースのたびに測り直します。トークンの表は、測り直さないことがあります。どの版で測ったかは、トークンの節に書いています。",
      ],
    },
  },
};


export const CONTENT: Record<Locale, Content> = { en, ja };

export const LINKS = {
  repo: REPO,
  readme: (locale: Locale) => (locale === "ja" ? `${REPO}/blob/main/README.ja.md` : `${REPO}#readme`),
  options: (locale: Locale) => (locale === "ja" ? `${REPO}/blob/main/README.ja.md#起動時のオプション` : `${REPO}#startup-options`),
  results: `${REPO}/blob/main/docs/act-results.md`,
  mobile: (locale: Locale) => (locale === "ja" ? `${REPO}/blob/main/packages/mobile/README.ja.md` : `${REPO}/tree/main/packages/mobile#readme`),
  npm: "https://www.npmjs.com/package/kikori",
  /** Deque's own MCP server for axe. kikori is not that product; the axe page points to it for people who look for it. */
  dequeMcp: "https://www.deque.com/axe/mcp-server/",
  issues: `${REPO}/issues`,
};
