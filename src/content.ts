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
  hero: { title: string; lead: string; install: string; copy: string; copied: string; docs: string };
  rings: { summary: string; glance: { from: string; to: string; link: string }; heading: string; caption: string; items: Ring[]; lead: string; split: (item: Ring) => string; gain: (points: string) => string; expected: number; key: { reported: string; flagged: string; axe: string }; noteHeading: string; note: string; noteLink: string; measured: string; more: string };
  pages: { how: { title: string; lead: string }; index: { heading: string; items: { key: "how" | "tools" | "example" | "results" | "start"; title: string; body: string }[] } };
  beyond: { heading: string; lead: string; items: { title: string; body: string }[] };
  how: { heading: string; lead: string; steps: { title: string; body: string }[]; status: string };
  checks: { heading: string; lead: string; caption: string; columns: [string, string, string]; rows: [string, string, string][] };
  start: { heading: string; lead: string; tabs: { id: string; label: string; body: string; code: string; language: string }[]; options: string; optionsLink: string };
  mobile: { heading: string; body: string; link: string };
  footer: { license: string; disclaimer: string; npm: string; github: string; issues: string };
  notFound: { metaTitle: string; picture: string; title: string; body: string; home: string };
  example: {
    title: string;
    lead: string;
    measured: (version: string, date: string) => string;
    page: { heading: string; body: string; before: string; after: string };
    ask: { heading: string; body: string; register: string; prompt: string; took: (seconds: number) => string };
    statuses: {
      heading: (criteria: number) => string;
      lead: string;
      caption: string;
      columns: [string, string, string, string];
      meaning: Record<StatusKey, string>;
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
    description: "kikori is an MCP server that audits WCAG 2.2 in a real browser and hands the criteria that need judgment to your coding agent, with evidence and screenshots.",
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
    note: `A review item is not a verdict: kikori points at the place, and an agent or a person still has to decide. The results with a model's judgment come from Claude, which judged each rule once with the expected outcomes hidden. They are one measurement: the same model can answer differently on another run, so read them as a measurement, not a verdict. The outer ring also turns on the experimental checks, which are off by default. The numbers hold for these test cases; a real site can have failures that none of them covers. The judgment can add false alarms: ${JUDGED_ALARMS === 1 ? "here it added one" : `here it added ${JUDGED_ALARMS}`}, and precision is ${SAME_PRECISION ? `${pct(A.withJudgment.precision)}%, with or without the experimental checks` : `${pct(A.withJudgment.precision)}%, or ${pct(A.experimentalWithJudgment.precision)}% with the experimental checks`}, against ${pct(A.kikori.precision)}% for the automatic checks and ${pct(A.axe.precision)}% for axe-core. This is not a formal ACT implementation report.`,
    noteLink: "Method, limits and per-rule numbers",
    measured: `Measured with kikori ${act.kikori} and axe-core ${act.axeCore} on ${act.generated}. The model's judgments were made on ${JUDGED}.`,
    more: "All the measurements",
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
      lead: "The result is not a score. Every success criterion of the target level gets one of six statuses, so what was not checked is as visible as what failed.",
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
    description: "kikori は、実際にブラウザを動かして WCAG 2.2 を検証する MCP サーバーです。機械だけでは判定できない達成基準は、判断材料とスクリーンショットをコーディングエージェントに渡して判断させます。",
  },
  nav: {
    label: "メイン",
    menu: "メニュー",
    how: "しくみ",
    checks: "ツール",
    example: "出力の例",
    results: "計測の結果",
    start: "使い方",
    github: "GitHub",
    theme: { toDark: "ダークテーマに切り替える", toLight: "ライトテーマに切り替える" },
    skip: "本文へ移動",
  },
  hero: {
    title: "axe-core の先まで調べる WCAG 検証",
    lead: "kikori はコーディングエージェント向けの MCP サーバーです。実際にブラウザを動かして WCAG 2.2 の達成基準を 1 つずつ調べ、それぞれの結果を返します。機械だけでは判定できない達成基準は、判断材料とスクリーンショットをエージェントに渡して判断させます。",
    install: "claude mcp add kikori -- npx -y kikori",
    copy: "コマンドをコピー",
    copied: "コピーしました",
    docs: "ドキュメントを読む",
  },
  rings: {
    summary: "上から見た切り株の図。4 本の年輪は、下で比べている 4 つの結果を表し、いちばん内側が axe-core 単体。",
    glance: { from: "axe-core 単体", to: "kikori + モデルの判断", link: "比較を見る" },
    expected: EXPECTED,
    heading: "不適合をどこまで見つけられるか",
    caption: `W3C の ACT Rules のテストケースで、不適合と判定されるべき ${EXPECTED} 件のうち、報告または指摘できた割合です。`,
    split: (item) => `不適合として報告 ${item.found} 件、要確認 ${item.flagged} 件`,
    lead: `W3C の ACT Rules のテストケースにある不適合 ${EXPECTED} 件のうち、axe-core 単体が報告または指摘できたのは ${pct(A.axe.surfaced)}% です。kikori は自動検査だけで ${pct(A.kikori.surfaced)}%、エージェントの判断を加えると ${pct(A.withJudgment.surfaced)}% まで届きます。`,
    gain: (points) => `axe-core 単体より +${points} ポイント`,
    key: { reported: "不適合として報告", flagged: "要確認として指摘", axe: "axe-core 単体が届いた位置" },
    noteHeading: "この数字の読み方",
    items: [
      ring("experimental", "kikori + モデルの判断 + 実験的な検査"),
      ring("judged", "kikori + モデルの判断"),
      ring("automatic", "kikori の自動検査のみ"),
      ring("axe", "axe-core 単体"),
    ],
    note: `要確認は判定ではありません。kikori が箇所を示し、不適合かどうかはエージェントか人が確かめます。モデルの判断を加えた場合の結果は、正解を見せずに Claude にルールごとに 1 回判断させたものです。同じモデルでも回によって答えが変わるので、判定ではなく、1 回の計測の結果として読んでください。いちばん外側の輪は、既定ではオフの実験的な検査も有効にした場合です。数字はこのテストケースでの結果です。実際のサイトには、テストケースにない不適合もあります。モデルに判断させると、誤検出が出ることがあります。今回は ${JUDGED_ALARMS} 件で、適合率は${SAME_PRECISION ? `、実験的な検査を使っても使わなくても ${pct(A.withJudgment.precision)}% です` : ` ${pct(A.withJudgment.precision)}%、実験的な検査も使うと ${pct(A.experimentalWithJudgment.precision)}% です`}。自動検査のみなら ${pct(A.kikori.precision)}%、axe-core 単体なら ${pct(A.axe.precision)}% です。なお、これは ACT の正式な実装報告ではありません。`,
    noteLink: "計測方法と限界、ルールごとの結果 (英語)",
    measured: `kikori ${act.kikori} と axe-core ${act.axeCore} で、${act.generated} に計測しました。モデルの判断は ${JUDGED} のものです。`,
    more: "計測の結果をすべて見る",
  },
  pages: {
    how: {
      title: "kikori のしくみ",
      lead: "kikori は実際のブラウザでページを操作し、機械で決められることは判定します。決められない達成基準は、判断材料を添えてコーディングエージェントに渡します。",
    },
    index: {
      heading: "詳しく知る",
      items: [
        { key: "how", title: "しくみ", body: "ページを実際に操作して調べ、機械で決められない達成基準は、判断材料を添えてエージェントに渡します。" },
        { key: "tools", title: "ツール", body: "検証をまとめて実行するツールと、1 か所を直すときに使う個別の検査を、対象の達成基準と一緒に並べています。" },
        { key: "example", title: "出力の例", body: "W3C のデモページを検証したときに kikori が返した結果を、そのまま載せています。" },
        { key: "results", title: "計測の結果", body: "ACT Rules のテストケースと実際のページで測った数字と、誤検出の内訳です。" },
        { key: "start", title: "使い方", body: "Claude Code やほかの MCP クライアントに、コマンド 1 つで追加できます。" },
      ],
    },
  },
  beyond: {
    heading: "HTML を読むだけでは分からないことを、操作して確かめる",
    lead: "axe-core のようなルールエンジンが調べるのは、読み込んだ時点の HTML です。kikori はそこから先、ページを実際に操作して調べます。",
    items: [
      { title: "リフローと拡大", body: "画面の幅を 320px に狭めた状態と、200% に拡大した状態で表示します。横スクロールが出ていないか、文字が途中で切れていないかを調べます。" },
      { title: "文字の間隔", body: "行間と字間を広げ、広げる前と比べます。文字が切れたり重なったりした箇所を見つけます。" },
      { title: "キーボード操作", body: "Tab キーを押してページを一巡します。フォーカスがどこにあるか見えない要素や、固定ヘッダーの裏に隠れてしまう要素、フォーカスが抜け出せなくなる箇所を見つけます。" },
      { title: "ホバーと入力", body: "ポインタを載せる、文字キーを押す、入力欄の値を変えるといった操作を試します。載せた途端に消えてしまう表示や、値を変えただけで切り替わる画面を見つけます。" },
      { title: "動き続ける表示", body: "ページを開いて 5 秒たってからの画面を何枚か撮り、見比べます。スクリプトや動画、GIF で動き続けている部分が分かります。" },
      { title: "ページどうしの比較", body: "複数のページを検証して見比べます。ナビゲーションの並び順、同じ働きをする部品の名前、ヘルプへのリンクの位置がページごとにずれていないかを確かめます。" },
    ],
  },
  how: {
    heading: "自動で調べ、残りはエージェントが判断する",
    lead: "代替テキストが画像の内容に合っているかどうかは、機械では判定できません。kikori はそうした達成基準を無理に判定せず、判断が必要なものとして残します。",
    steps: [
      { title: "ページを検証する", body: "audit_page を実行すると、すべての検査が走り、達成基準ごとに結果が 1 つ返ります。結果は fail、review、needs_judgment、no_issue_found、inapplicable、manual の 6 種類です。" },
      { title: "判断材料を集める", body: "collect_evidence は、内容を見ないと判断できない達成基準ごとに、確かめるべき問い、不適合とみなす条件、判断材料、スクリーンショットを返します。" },
      { title: "判断する。決められなければ、そう答える", body: "エージェントは判断した結果を kikori に返します。不適合と判断したときは、根拠にした箇所を添えなければなりません。根拠のない不適合の判断と「決められない」という答えは、どちらも要確認として人に引き継がれます。" },
    ],
    status: "不適合が 1 件も見つからなくても、適合している証明にはなりません。適合を表明する前に、支援技術を使って人が実際に確かめてください。",
  },
  checks: {
    heading: "用意している 11 個のツール",
    lead: "検証は 1 回でまとめて実行できます。1 か所を直している最中なら、関係する検査だけを実行することもできます。このほかに、既定ではオフの検査があり、--experimental で有効にできます。対象は、動画と音声、フォームのエラー、時間制限、閃光、日本語の読み上げ、押すと開くメニューやダイアログ、人の確認が要る形、選んだ URL だけの検証です。",
    caption: "kikori が提供するツール",
    columns: ["ツール", "対象の達成基準", "できること"],
    rows: [
      ["audit_page", "WCAG 2.2 または 2.1 のすべて", "ほかの検査をすべて実行し、達成基準ごとの結果を返します"],
      ["audit_site", "WCAG 2.2 または 2.1 のすべて", "複数のページを検証し、ページどうしの一貫性も比べます"],
      ["check_axe", "axe-core が扱う達成基準", "代替テキスト、コントラスト、ラベル、ARIA、言語の指定などを調べます"],
      ["check_reflow", "1.4.4、1.4.10", "幅 320px と 200% 拡大で、横スクロール、はみ出し、文字切れを調べます"],
      ["check_text_spacing", "1.4.12", "間隔を広げたときの文字切れと重なりを調べます"],
      ["check_keyboard_focus", "2.1.1、2.1.2、2.4.3、2.4.7、2.4.11、2.4.12、2.4.13、3.2.1", "フォーカスの順序と表示、隠れるフォーカス、キーボードトラップを調べます"],
      ["check_link_purpose", "2.4.4、2.4.9", "文言から行き先が分からないリンクと、同じ文言なのに行き先が違うリンクを調べます"],
      ["check_presentation", "1.3.3、1.3.5、1.4.2、1.4.8、2.2.2、2.5.5、2.5.8", "ターゲットの大きさ、文章の組み方、動き続ける表示、自動再生される音声、位置や色だけに頼った説明を調べます"],
      ["check_interaction", "1.4.11、1.4.13、2.1.4、2.3.1、2.5.1、2.5.2、2.5.4、2.5.7、3.2.2、3.3.8、3.3.9、4.1.3", "ホバーで現れる表示、文字キーのショートカット、ポインタや端末の動きによる操作、入力時の変化、認証、ステータスメッセージを調べます"],
      ["collect_evidence", "判断が必要な達成基準", "確かめるべき問い、不適合とみなす条件、判断材料、スクリーンショットを返します"],
      ["capture_screenshot", "対象なし", "ページや要素を拡大して撮影します"],
    ],
  },
  start: {
    heading: "エージェントに追加する",
    lead: "Node.js 22 以降が必要です。検査に使うブラウザは、初回の実行時に自動でダウンロードされます。",
    tabs: [
      { id: "claude-code", label: "Claude Code", body: "次のコマンドでサーバーを登録します。あとは、開発サーバーで動いているページの検証をエージェントに頼むだけです。", code: "claude mcp add kikori -- npx -y kikori", language: "sh" },
      {
        id: "other",
        label: "ほかの MCP クライアント",
        body: "お使いのクライアントの MCP サーバー設定に、次の内容を追加します。",
        code: `{
  "mcpServers": {
    "kikori": { "command": "npx", "args": ["-y", "kikori"] }
  }
}`,
        language: "json",
      },
      { id: "skill", label: "エージェント用のスキル", body: "必須ではありません。入れておくと、検証の進め方と、結果から断定してはいけないことをエージェントが把握できます。", code: "npx skills add vivil/kikori", language: "sh" },
    ],
    options: "初期設定のままでは、kikori は localhost のページしか開きません。ほかのホストや iframe、ログインが必要なページを扱うには、起動時のオプションで許可します。",
    optionsLink: "起動時のオプション",
  },
  mobile: {
    heading: "Android の実機でも試験的に検証",
    body: "kikori-mobile は kikori とは別のパッケージで、adb でつないだ Android 端末のブラウザで、同じ検査を実行します。端末のエンジン、フォント、画面の大きさのままでページを確かめられます。ネイティブアプリの画面は対象外です。",
    link: "kikori-mobile を GitHub で見る",
  },
  footer: {
    license: "MIT ライセンスで公開しています。",
    disclaimer: "kikori は Deque Systems や axe-core とは無関係のプロジェクトです。",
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
  example: {
    title: "検証すると何が返るか",
    lead: "W3C が、わざと問題を作り込んで公開しているページがあります。そのページと、問題を直したあとのページを kikori で検証しました。このページに載せているのは、実際に返ってきた結果です。",
    measured: (version, date) => `kikori ${version} で、${date} に実行しました。目標は WCAG 2.2 のレベル AA で、検査は既定のままです。`,
    page: {
      heading: "検証したページ",
      body: "Before and After Demonstration は、W3C の Web Accessibility Initiative が公開している小さなサイトです。同じページが、問題のある版と直した版の 2 つずつ用意されています。サイト自身の報告は、WCAG 2.0 に照らして評価したものです。",
      before: "問題のあるトップページ (英語)",
      after: "問題を直したトップページ (英語)",
    },
    ask: {
      heading: "エージェントに頼む",
      body: "kikori は、許可されていないかぎり localhost のページしか開きません。そこで、対象のホストを許可してサーバーを登録します。あとは、ひとこと頼むだけです。",
      register: "claude mcp add kikori -- npx -y kikori --allow-host www.w3.org",
      prompt: "https://www.w3.org/WAI/demos/bad/before/home.html を kikori で検証して。",
      took: (seconds) => `エージェントは audit_page を呼び出します。今回は、約 ${seconds} 秒で結果が返りました。`,
    },
    statuses: {
      heading: (criteria) => `${criteria} 個の達成基準それぞれに、結果を 1 つ返す`,
      lead: "結果は点数ではありません。目標のレベルに含まれる達成基準ごとに、6 種類のうち 1 つの状態が付きます。不適合だけでなく、調べられなかったものも、同じ一覧で分かります。",
      caption: "状態ごとの達成基準の数 (直す前と直した後)",
      columns: ["状態", "意味", "直す前", "直した後"],
      meaning: {
        fail: "検査で不適合が見つかりました。",
        review: "人の確認が要るものが見つかりました。",
        needs_judgment: "内容を見た判断が必要です。collect_evidence が、エージェントのために材料を集めます。",
        no_issue_found: "自動検査の範囲では、問題が見つかりませんでした。適合を約束するものではありません。",
        inapplicable: "この達成基準の対象が、ページにありません。",
        manual: "kikori では調べられません。人が確かめます。",
      },
      findings: (fail, review) => `指摘は、不適合が ${fail} 件、要確認が ${review} 件です。`,
      verdict: "kikori が返す結果の説明",
    },
    failed: {
      heading: (count) => `直す前のページで不適合になった ${count} 個の達成基準`,
      lead: "不適合の指摘には、どの要素の何が問題かが書かれています。ここでは、達成基準ごとに 1 件ずつ載せます。",
      caption: "直す前のページで不適合になった達成基準",
      columns: ["達成基準", "レベル", "不適合の件数", "指摘の例", "直した後のページ"],
      still: (criteria) => `直した後のページでも不適合のままなのは、${criteria} です。どちらも、このデモが評価に使っている WCAG 2.0 よりあとで加わった達成基準です。kikori は、こうしたものも同じように報告します。`,
    },
    shape: {
      heading: "返ってくるデータ",
      lead: "達成基準ごとの行があり、その下に指摘が並びます。指摘には、根拠になった計測値が付きます。エージェントは、そのまま該当の要素を直しにいけます。",
      row: "criteria の 1 行",
      finding: "その指摘の 1 件",
    },
    evidence: {
      heading: "判断が必要な達成基準で、エージェントに渡るもの",
      lead: "このページでは、見出しのように目立たせてあるのに、見出しとしてマークアップされていない行が見つかりました。それが見出しとして働いているかどうかは、意味の問題です。kikori は答えを出しません。確かめるべき問い、不適合とみなす条件、決められないとする条件、そして材料を返します。",
      label: "collect_evidence が返す 1 件",
      abridged: "材料の中にある長い補足は、ここでは省いています。",
    },
    caution: {
      heading: "この結果から言えないこと",
      body: (open, manual) => `不適合が 1 件も見つからなくても、適合している証明にはなりません。直した後のページでも、${open} 個の達成基準が確認や判断を待っていて、${manual} 個は人にしか確かめられません。`,
    },
    next: { results: "計測の結果を見る", start: "エージェントに kikori を追加する" },
  },
  results: {
    title: "計測の結果",
    lead: "kikori がどこまで見つけられるかと、実際のページで最後まで動くかを測っています。どちらもスクリプトで測っていて、このページの数字は、その出力から取り込んだものです。",
    measured: (version, date) => `正確さは、kikori ${version} で計測しました。自動検査は ${date}、モデルの判断は ${JUDGED} のものです。`,
    act: {
      heading: "W3C の ACT Rules のテストケースでの正確さ",
      lead: (testcases, rules, expected) => `W3C は、どう判定されるべきかを添えたテストケースを公開しています。そのうち ${rules} 個のルールの ${testcases} 件を実行しました。不適合と判定されるべきものは ${expected} 件です。`,
      caption: "ACT Rules のテストケースでの結果",
      columns: {
        axe: "axe-core 単体",
        kikori: "kikori の自動検査のみ",
        withJudgment: "kikori にモデルの判断を加えた場合",
        experimental: "実験的な検査も使う (自動検査のみ)",
        experimentalWithJudgment: "実験的な検査とモデルの判断を加えた場合",
      },
      rows: {
        found: "不適合として報告できた件数",
        flagged: "要確認として指摘するにとどまった件数",
        missed: "見逃した件数",
        falseAlarms: "誤検出の件数",
        recall: "不適合として報告できた割合",
        surfaced: "報告、または要確認として指摘できた割合",
        precision: "報告した不適合のうち、正しかった割合",
      },
      notes: [
        "自動検査の列は、npm run benchmark:act でだれでも再現できます。",
        "モデルの判断を加えた列は、正解を見せずに Claude にルールごとに 1 回判断させた結果です。別のモデルや別の日には、違う数字になります。1 回の計測の結果として読んでください。",
        `判断が要るルール (${act.rules} のうち ${JUDGED_RULES}) は、すべて ${JUDGED} に、正解を見せずに 1 回ずつモデルに判断させました。理由も記録しています。10 のルールは kikori 0.8.0 の材料で判断したもので、kikori 0.9.0 でも材料は変わりません。残りの 10 は、材料と手引きを 0.9.0 に向けて直したあとで判断し直しました。どのルールも、0.9.0 で材料を作り直すと、判断に使った材料と一致します。自動検査は、kikori ${act.kikori} で ${act.generated} に実行しました。`,
        "実験的な検査は、既定ではオフです。",
        "これは ACT の正式な実装報告ではありません。",
      ],
      alarms: {
        heading: "誤検出の内訳",
        lead: (judged, all) =>
          `誤検出は、ACT が適合または対象外と見込んでいるテストケースを、不適合と報告したものです。自動検査では 0 件です。${judged === all ? `モデルの判断を加えると、実験的な検査を使っても使わなくても ${judged} 件です。` : `モデルの判断を加えると ${judged} 件、実験的な検査も使うと ${all} 件になります。`}それぞれに、モデルが答えに添えた理由を載せています。理由は、モデルが書いた英語のまま引用していて、直していません。そのため、ページと合わないことが書かれている場合があります。原因を調べたものには、ページの中身、ACT の見込み、違いの原因も書いています。`,
        labels: { cases: "テストケース", page: "ページの中身", expects: "ACT の見込み", answer: "モデルの答え", reason: "モデルが挙げた理由", cause: "違いの原因", counted: "数えられた列" },
        expected: { passed: "適合の見込み", inapplicable: "対象外の見込み" },
        answer: "不適合",
        counted: {
          both: "モデルの判断を加えた 2 つの列",
          last: "実験的な検査も使う列だけ",
          other: "ほかの列",
        },
        rules: {
          b20e66: {
            page: "role=\"link\" を付けた span 要素が 2 つあります。どちらも名前は「Link text」で、スクリプトで同じページへ移動します。",
            expects: "適合です。同じ名前の 2 つのリンクが、同じ目的を果たしています。このルールが調べるのは、その点だけです。",
            cause: "材料の誤りではありません。材料は 2 つのリンクが同じアドレスへ行くことを示していて、モデルもそう書いています。違いは問いにあります。達成基準 2.4.9 は、リンクの文言だけで目的が分かることも求めていて、kikori の問いはそこまで含みます。ACT のルールが調べるのは、同じ名前のリンクについての部分だけです。モデルは、「Link text」という文言では行き先が分からないので、不適合と答えました。kikori の問いは、この ACT のページに合わせて狭めていません。狭めると、実際のサイトで、意味のない文言のリンクを見落とすからです。",
          },
        },
        once: "どのルールも、判断は 1 回です。もう一度判断させると、別の答えになることがあります。",
        confirm: "モデルの判断による不適合は、人が確かめる指摘として扱ってください。",
        since: {
          heading: "kikori 0.8.0 から変わったこと",
          lead: "kikori 0.8.0 では、モデルの判断を加えた 2 つの列で、報告できた不適合が 242 件と 249 件、誤検出が 6 件と 8 件でした。そのあと、同じ材料のまま、理由を記録しながらモデルに判断させ直すと、誤検出は 7 件でした。この 7 件の原因は、記録した理由からたどれました。kikori 0.9.0 では、次の点を直しています。最後の 1 点は、この 7 件とは別で、いま残っている 1 件を調べるなかで加えたものです。",
          corrected: [
            "リンクやボタンの中の画像: 材料に、リンクのアクセシブルな名前を載せるようにしました。以前は、aria-label で名前を付けたリンクが、文字なしと示されていました。",
            "見出し: 見出しの文字に、中にある画像の代替テキストを含めるようにしました。",
            "同じ名前のリンク: 行き先のページを本文どうしで比べ、それぞれの抜粋を材料に載せるようにしました。判定のように読めた真偽の値は、なくしました。問いは、行き先が利用者に同じものを提供するかを尋ねます。",
            "音のない動画: 音声だけの要素が隣にある音のない動画に、印を付けるようにしました。モデルは音声を聞けないので、ここでは「決められない」と答えるよう求めます。",
            "スクリプトで移動するリンク (onclick のある role=\"link\"): 材料に、行き先を載せるようにしました。",
          ],
          result: "この 7 件の誤検出は、すべてなくなりました。新しく 1 件が現れました。誤検出の内訳に載せた 1 件です。",
          cost: "直したことで失ったものが 2 つあります。音のない動画のルールの 1 件 (c3232f の Failed Example 2) は、0.8.0 では不適合として報告できていましたが、いまは要確認の指摘にとどまります。音のない動画の隣にある音声を聞けないときは、「決められない」と答えるようモデルに求めているからです。ACT が適合と見込む 1 件 (b20e66 の Passed Example 5) は、答えが適合から「決められない」に変わりました。動画と音声の 6 つのルールでは、不適合と判定されるべき 19 件のうち、報告できたのは 6 件で、13 件は要確認の指摘です。",
        },
      },
      link: "計測方法と限界、ルールごとの結果 (英語)",
    },
    live: {
      heading: "実際のページでの動作",
      lead: (pages, runs) => `${pages} ページのそれぞれで、audit_page を ${runs} 回実行しました。対象は、W3C が検査のために公開しているページと、このサイトです。ここで分かるのは、検証が最後まで終わるかと、毎回同じ結果になるかです。正確さを測るものではありません。`,
      totals: {
        completed: "最後まで終わった検証",
        unfinished: "終えられない検査があったページ",
        unstable: "回によって状態が変わったページ",
        median: "1 回の検証にかかる時間 (ページごとの中央値の中央値)",
        slowest: "いちばん時間がかかった 1 回",
        memory: "メモリの最大値 (kikori とブラウザの合計)",
      },
      of: (done, all) => `${all} 回中 ${done} 回`,
      seconds: (value) => `${value} 秒`,
      groups: {
        "W3C Before and After Demonstration": "W3C の Before and After Demonstration",
        "ARIA Authoring Practices Guide examples": "ARIA Authoring Practices Guide の実例",
        "kikori.dev": "kikori.dev",
      },
      groupNotes: {
        "W3C Before and After Demonstration": "同じ 4 つのページが、問題をわざと作り込んだ版と、直した版で用意されています。",
        "ARIA Authoring Practices Guide examples": "操作できる部品の実例です。キーボードとポインタでの動きが、スクリプトで作られています。",
        "kikori.dev": "このサイトの、英語と日本語のページです。",
      },
      columns: ["ページ", "終わった回数", "時間の中央値 (秒)", "最長 (秒)", "メモリの最大値", "毎回同じ結果"],
      yes: "はい",
      no: "いいえ",
      machine: (version, date, chromium, node, cpus, memoryGb) =>
        `kikori ${version} で、${date} に計測しました。Chromium ${chromium} と Node.js ${node.replace(/^v/, "")} を使い、CPU が ${cpus} 個、メモリが ${memoryGb} GB の Linux の機械で実行しています。時間にはネットワークの時間が含まれ、回によって変わります。`,
    },
    tokens: {
      heading: "Claude Code で使うトークン",
      lead: (runs, kikori, current) =>
        `エージェントに検証を頼むと、どのくらいかかるかを測りました。${kikori === current ? "" : `kikori ${kikori} で測ったもので、${current} では測り直していません。`}Claude Code に、1 ページを kikori で検証するよう頼んでいます。場合ごとに ${runs} 回、毎回新しいセッションで実行しました。表には中央の値を示し、そのあとに最小と最大を添えています。`,
      caption: "Claude Code で 1 ページを 1 回検証したときの、トークン、やり取りの回数、時間",
      columns: ["ページと頼んだこと", "入力トークン", "出力トークン", "やり取りの回数", "時間", "定価での費用"],
      pages: { before: "問題のあるページ", after: "問題を直したページ" },
      tasks: { checks: "自動検査をして、報告する", whole: "エージェントの判断まで含めて、検証を終える" },
      range: (median, min, max) => `${median} (${min}〜${max})`,
      seconds: (value) => `${value} 秒`,
      notes: [
        "入力トークンは、セッションの間にモデルが読んだ量の合計です。やり取りのたびに、それまでの会話を読み直します。そのため、大半はキャッシュからの読み込みで、料金は低くなります。",
        "今回のセッションでは、やり取り 1 回あたりの入力トークンのうち約 39,000 が、Claude Code 自身の指示とツールの分でした。計測した機械の設定によるもので、kikori とは関係なくかかります。設定が違えば、この量も変わります。",
        "このページで audit_page と collect_evidence が返す結果は、Claude Code が一度に読める大きさを超えています。Claude Code は結果をファイルに保存し、エージェントが必要な部分を読みます。そのために、ファイルの読み取りとコマンドの実行を許可して測りました。",
        "エージェントの進め方は毎回同じではないので、数字は回によって変わります。判断まで含めた検証では、材料の読み方をエージェントが決めるので、特に幅が出ます。",
        "費用は、Claude Code が表示した、モデルの定価での金額です。定額のプランでは、検証のたびに料金がかかるわけではありません。",
      ],
      measured: (kikori, claudeCode, model, date, current) => `kikori ${kikori}、Claude Code ${claudeCode}、モデル ${model} で、${date} に計測しました。${kikori === current ? "" : `kikori ${current} では測り直していません。`}ページは、W3C の Before and After Demonstration のトップページ 2 つです。`,
    },
    limits: {
      heading: "この数字から言えないこと",
      items: [
        "不適合が報告されなかったページが、WCAG に適合しているとは言えません。人の確認が要る達成基準は多く、kikori はそれを結果に示します。",
        "ACT のルールが扱うのは、ほとんどが HTML から読み取れることです。リフロー、文字の間隔、ホバーで現れる表示のように、ページを操作して調べる検査は、ほとんど測れていません。",
        "実際のページは、検査のために公開されているものを少数選んでいます。ほかのページでは、動きが変わったり、時間やメモリが多くかかったりすることがあります。",
        "数字は、計測した版と日のものです。版と日は、それぞれの節に書いています。正確さと実際のページでの動作は、リリースのたびに測り直します。トークンの表は、測り直さないことがあります。どの版で測ったかは、表のところに書いています。",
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
  issues: `${REPO}/issues`,
};
