import act from "./data/act.json";

export type Locale = "en" | "ja";

export interface Ring {
  key: "experimental" | "judged" | "automatic" | "axe";
  label: string;
  value: number;
  count: number;
}

export interface Content {
  locale: Locale;
  /** Path from this page to the top of the site, where the shared files are. */
  root: string;
  otherLocale: { label: string; href: string; lang: Locale };
  meta: { title: string; description: string };
  nav: { label: string; how: string; checks: string; example: string; results: string; start: string; github: string; theme: { toDark: string; toLight: string }; skip: string };
  hero: { title: string; lead: string; install: string; copy: string; copied: string; docs: string };
  rings: { summary: string; heading: string; caption: string; items: Ring[]; count: (reported: number) => string; note: string; noteLink: string; measured: string; more: string };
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
         * What is on the page, what ACT expects and where the error came from, by ACT rule id. Written by hand:
         * review it when the set of false alarms changes. A rule without an entry shows only its test cases, the
         * answer and the model's reasons. `source` says where the error came from: material that did not match the page,
         * kikori's comparison of the pages that links go to together with the question it asks, or a stated limit.
         */
        rules: Record<string, { page: string; expects: string; cause: string; source: "material" | "comparison" | "limit" }>;
        /** How many of the false alarms come from what kikori gave the model, by kind. Shown only when there are any. */
        pattern: (material: number, comparison: number, all: number) => string;
        confirm: string;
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
      lead: (runs: number) => string;
      caption: string;
      columns: [string, string, string, string, string, string];
      pages: Record<"before" | "after", string>;
      tasks: Record<"checks" | "whole", string>;
      range: (median: string, min: string, max: string) => string;
      seconds: (value: number) => string;
      notes: string[];
      measured: (kikori: string, claudeCode: string, model: string, date: string) => string;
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
const ring = (key: Ring["key"], label: string): Ring => {
  const column = { experimental: A.experimentalWithJudgment, judged: A.withJudgment, automatic: A.kikori, axe: A.axe }[key];
  return { key, label, value: column.recall, count: column.found };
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
    how: "How it works",
    checks: "What it checks",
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
    summary:
      `Four growth rings of a tree stump, drawn as arcs. From the inside: axe-core alone reports ${pct(A.axe.recall)}% of the expected failures, kikori's automatic checks ${pct(A.kikori.recall)}%, kikori with a model's judgment ${pct(A.withJudgment.recall)}%, and the same with the experimental checks turned on ${pct(A.experimentalWithJudgment.recall)}%.`,
    heading: "How much of what should fail gets reported",
    caption: `Expected failures reported, out of ${EXPECTED}, on the W3C ACT Rules test cases.`,
    count: (reported) => `${reported} of ${EXPECTED}`,
    items: [
      ring("experimental", "kikori with experimental checks and a model's judgment"),
      ring("judged", "kikori with a model's judgment"),
      ring("automatic", "kikori, automatic checks"),
      ring("axe", "axe-core alone"),
    ],
    note: `The results with a model's judgment come from Claude, which judged each rule once with the expected outcomes hidden. They are one measurement: the same model can answer differently on another run, so read them as a measurement, not a verdict. The outer ring also turns on the experimental checks, which are off by default. The judgment adds some false alarms: precision is ${pct(A.withJudgment.precision)}%, or ${pct(A.experimentalWithJudgment.precision)}% with the experimental checks, against ${pct(A.kikori.precision)}% for the automatic checks and ${pct(A.axe.precision)}% for axe-core. This is not a formal ACT implementation report.`,
    noteLink: "Method, limits and per-rule numbers",
    measured: `Measured with kikori ${act.kikori} and axe-core ${act.axeCore} on ${act.generated}.`,
    more: "All the measurements",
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
    measured: (version, date) => `Accuracy measured with kikori ${version} on ${date}.`,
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
        `For these numbers the model judged again, once, every rule that needs its judgment (20 of the 63), on ${act.generated}, and its reasons are recorded. The automatic checks were run with the same version.`,
        "The experimental checks are off by default.",
        "This is not a formal ACT implementation report.",
      ],
      link: "Method, limits and per-rule numbers",
      alarms: {
        heading: "The false alarms, one by one",
        lead: (judged, all) =>
          `A false alarm is a test case that ACT expects to pass, or to be outside the rule, and that was reported as a failure. The automatic checks have none. The model's judgment adds ${judged}, and ${all} when the experimental checks are on. Each one is listed with the reason the model gave for its answer. The reason is quoted as the model wrote it, in English, and has not been corrected, so it can say something that is not true of the page. For the false alarms that have been examined, the list also says what is on the page, what ACT expects and where the error came from.`,
        labels: { cases: "Test cases", page: "On the page", expects: "What ACT expects", answer: "The model's answer", reason: "The model's reason", cause: "Where it went wrong", counted: "Counted in" },
        expected: { passed: "expected to pass", inapplicable: "expected to be outside the rule" },
        answer: "Failure",
        counted: {
          both: "Both columns with a model's judgment",
          last: "Only the column with the experimental checks",
          other: "Other columns",
        },
        rules: {
          e88epe: {
            page: "A link that holds nothing but a star drawn as SVG. The SVG is hidden from assistive technology with role=\"none\", and the link is named \"SVG star\" with aria-label.",
            expects: "The rule does not apply. The link gives the name, so nothing is lost by hiding the image. A failure here would mean that a hidden image carries information that is given nowhere else.",
            cause: "kikori's material was wrong. It told the model that the link has no text (\"(no text)\") and did not show the name given with aria-label. The model answered from that.",
            source: "material",
          },
          b49b2e: {
            page: "An h1 that holds nothing but an image with alt=\"Opening hours\", followed by a paragraph with the opening hours.",
            expects: "A pass. The heading describes the section through the text alternative of the image.",
            cause: "kikori's material was wrong. It gave the text of the heading as empty and left out the alt of the image.",
            source: "material",
          },
          fd3a94: {
            page: "One paragraph with two links of the same name (\"Contact us\" in one case, \"Call us\" in the other) that go to two different addresses.",
            expects: "A pass. The two pages serve the same purpose. In one case their main content is the same and only the navigation around it differs. In the other the pages are worded differently and both give the same phone number.",
            cause: "kikori's comparison and its question. kikori opens the pages the links go to, compares their whole text exactly, and passes any difference to the model as \"sameContentAsOthers: false\". It then asks whether the links lead to the same content, where ACT asks whether the pages serve the same purpose. In the \"Contact us\" case only the navigation differs, and the exact comparison still reports a difference. In the \"Call us\" case the two pages do differ in title and wording, so the value is right and the question is stricter than the one ACT asks. The model relied on the value in both cases.",
            source: "comparison",
          },
          b20e66: {
            page: "Two links of the same name (\"Contact us\" in one case, \"Call us\" in the other) that go to two different addresses, with no text around them.",
            expects: "A pass. The two pages serve the same purpose. In one case their main content is the same and only the navigation around it differs. In the other the pages are worded differently and both give the same phone number.",
            cause: "kikori's comparison and its question. kikori opens the pages the links go to, compares their whole text exactly, and passes any difference to the model as \"sameContentAsOthers: false\". It then asks whether the links lead to the same content, where ACT asks whether the pages serve the same purpose. In the \"Contact us\" case only the navigation differs, and the exact comparison still reports a difference. In the \"Call us\" case the two pages do differ in title and wording, so the value is right and the question is stricter than the one ACT asks. The model relied on the value in both cases.",
            source: "comparison",
          },
          c3232f: {
            page: "A video without sound, followed by a separate audio player that describes what the video shows.",
            expects: "A pass. The audio is the alternative for the video.",
            cause: "A stated limit of this check: the model cannot hear audio. Its own reason says that the audio may be a description. The right answer would have been \"unsure\".",
            source: "limit",
          },
        },
        pattern: (material, comparison, all) =>
          [
            `${material + comparison} of the ${all} come from what kikori gave the model, not from how the model read the page.`,
            material > 0 ? `In ${material}, the material did not match the page: it left out the name of a link that holds only an image, and the text of a heading that holds only an image.` : "",
            comparison > 0 ? `In ${comparison}, the material said that the pages two links go to are not the same. That is true of their text. ACT asks something else: whether the pages serve the same purpose. kikori compares the whole text of the pages exactly, and it asks the model whether the links lead to the same content.` : "",
            "The faults in the material and the comparison of the pages that links go to are not fixed in these numbers and are being fixed separately.",
          ].filter(Boolean).join(" "),
        confirm: "Treat a failure that comes from the model's judgment as a finding to confirm.",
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
      lead: (runs) =>
        `What it costs an agent to run an audit. Claude Code was asked to audit one page with kikori, ${runs} times for each case, in a new session each time. The middle value is shown, with the lowest and the highest after it.`,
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
      measured: (kikori, claudeCode, model, date) => `Measured with kikori ${kikori}, Claude Code ${claudeCode} and the model ${model} on ${date}. The pages are the two home pages of the W3C Before and After Demonstration.`,
    },
    limits: {
      heading: "What these numbers do not say",
      items: [
        "They do not say that a page with no reported failure conforms to WCAG. Many criteria need a person, and kikori marks them as such.",
        "The ACT rules mostly cover what can be read from a page's markup. Checks that operate the page, such as reflow, text spacing and hover content, are barely measured by them.",
        "The live pages are a small set chosen because they are published to be tested. Other pages can behave differently, take longer or need more memory.",
        "The numbers belong to the version and the day they were measured. They are measured again for each release.",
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
    summary:
      `切り株の年輪になぞらえた 4 本の弧のグラフ。内側から順に、axe-core 単体で ${pct(A.axe.recall)}%、kikori の自動検査のみで ${pct(A.kikori.recall)}%、kikori にモデルの判断を加えた場合で ${pct(A.withJudgment.recall)}%、さらに実験的な検査も有効にした場合で ${pct(A.experimentalWithJudgment.recall)}%。いずれも、不適合と判定されるべき ${EXPECTED} 件のうち報告できた割合。`,
    heading: "不適合をどこまで見つけられるか",
    caption: `W3C が公開している ACT Rules のテストケースで測りました。不適合と判定されるべき ${EXPECTED} 件のうち、実際に不適合として報告できた割合です。`,
    count: (reported) => `${EXPECTED} 件中 ${reported} 件`,
    items: [
      ring("experimental", "kikori に実験的な検査とモデルの判断を加えた場合"),
      ring("judged", "kikori にモデルの判断を加えた場合"),
      ring("automatic", "kikori の自動検査のみ"),
      ring("axe", "axe-core 単体"),
    ],
    note: `モデルの判断を加えた場合の結果は、正解を見せずに Claude にルールごとに 1 回判断させたものです。同じモデルでも回によって答えが変わるので、判定ではなく、1 回の計測の結果として読んでください。いちばん外側の輪は、既定ではオフの実験的な検査も有効にした場合です。モデルに判断させると誤検出も少し増え、適合率は ${pct(A.withJudgment.precision)}%、実験的な検査も使うと ${pct(A.experimentalWithJudgment.precision)}% になります。自動検査のみなら ${pct(A.kikori.precision)}%、axe-core 単体なら ${pct(A.axe.precision)}% です。なお、これは ACT の正式な実装報告ではありません。`,
    noteLink: "計測方法と限界、ルールごとの結果 (英語)",
    measured: `kikori ${act.kikori} と axe-core ${act.axeCore} で、${act.generated} に計測しました。`,
    more: "計測の結果をすべて見る",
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
      { title: "ページを検証する", body: "audit_page を実行すると、すべての検査が走り、達成基準ごとに結果が 1 つ返ります。結果は fail、review、needs_judgment、no_issue_found、inapplicable、manual の 6 種類です。" },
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
    measured: (version, date) => `正確さは、kikori ${version} で ${date} に計測しました。`,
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
        `この数字のために、モデルは ${act.generated} に、判断が要るルール (63 のうち 20) をすべて 1 回ずつ判断し直しました。理由も記録しています。自動検査も同じ版で実行しました。`,
        "実験的な検査は、既定ではオフです。",
        "これは ACT の正式な実装報告ではありません。",
      ],
      alarms: {
        heading: "誤検出の内訳",
        lead: (judged, all) =>
          `誤検出は、ACT が適合または対象外と見込んでいるテストケースを、不適合と報告したものです。自動検査では 0 件です。モデルの判断を加えると ${judged} 件、実験的な検査も使うと ${all} 件になります。それぞれに、モデルが答えに添えた理由を載せています。理由は、モデルが書いた英語のまま引用していて、直していません。そのため、ページと合わないことが書かれている場合があります。原因を調べたものには、ページの中身、ACT の見込み、誤りの原因も書いています。`,
        labels: { cases: "テストケース", page: "ページの中身", expects: "ACT の見込み", answer: "モデルの答え", reason: "モデルが挙げた理由", cause: "誤りの原因", counted: "数えられた列" },
        expected: { passed: "適合の見込み", inapplicable: "対象外の見込み" },
        answer: "不適合",
        counted: {
          both: "モデルの判断を加えた 2 つの列",
          last: "実験的な検査も使う列だけ",
          other: "ほかの列",
        },
        rules: {
          e88epe: {
            page: "星の形の SVG だけを入れたリンクです。SVG は role=\"none\" で支援技術から隠されていて、リンクには aria-label で「SVG star」という名前が付いています。",
            expects: "ルールの対象外です。名前はリンクが伝えているので、画像を隠しても情報は失われません。不適合になるのは、隠された画像にしかない情報があるときです。",
            cause: "kikori が渡した材料の誤りです。材料では、このリンクは文字なし (「(no text)」) とされていて、aria-label で付けた名前は載っていませんでした。モデルは、その材料をもとに答えました。",
            source: "material",
          },
          b49b2e: {
            page: "h1 の中身は、alt=\"Opening hours\" の画像だけです。そのあとに、営業時間を書いた段落が続きます。",
            expects: "適合です。見出しは、画像の代替テキストを通じて、続く内容を説明しています。",
            cause: "kikori が渡した材料の誤りです。材料では、見出しの文字が空になっていて、画像の alt は載っていませんでした。",
            source: "material",
          },
          fd3a94: {
            page: "1 つの段落に、同じ名前のリンクが 2 つあります (1 件は「Contact us」、もう 1 件は「Call us」)。2 つのリンクの行き先は、別のアドレスです。",
            expects: "適合です。行き先の 2 ページは、同じ目的を果たしています。1 件は、本文が同じで、周りのナビゲーションだけが違います。もう 1 件は、文面は違いますが、どちらも同じ電話番号を伝えています。",
            cause: "kikori の比べ方と問いによるものです。kikori は行き先のページを開き、ページ全体の文字が一致するかどうかを比べます。違いがあると、モデルには「sameContentAsOthers: false」と伝わります。そのうえで kikori は、リンクが同じ内容に行き着くかをモデルに尋ねます。ACT が求めるのは、行き先のページが同じ目的を果たすことです。「Contact us」の件では、違うのはナビゲーションだけですが、比較の結果は「違う」になります。「Call us」の件では、2 ページのタイトルと文面が実際に違います。値は正しく、問いが ACT より厳しくなっています。どちらの件でも、モデルはこの値をもとに答えました。",
            source: "comparison",
          },
          b20e66: {
            page: "同じ名前のリンクが 2 つあります (1 件は「Contact us」、もう 1 件は「Call us」)。2 つのリンクの行き先は、別のアドレスです。リンクの周りに文はありません。",
            expects: "適合です。行き先の 2 ページは、同じ目的を果たしています。1 件は、本文が同じで、周りのナビゲーションだけが違います。もう 1 件は、文面は違いますが、どちらも同じ電話番号を伝えています。",
            cause: "kikori の比べ方と問いによるものです。kikori は行き先のページを開き、ページ全体の文字が一致するかどうかを比べます。違いがあると、モデルには「sameContentAsOthers: false」と伝わります。そのうえで kikori は、リンクが同じ内容に行き着くかをモデルに尋ねます。ACT が求めるのは、行き先のページが同じ目的を果たすことです。「Contact us」の件では、違うのはナビゲーションだけですが、比較の結果は「違う」になります。「Call us」の件では、2 ページのタイトルと文面が実際に違います。値は正しく、問いが ACT より厳しくなっています。どちらの件でも、モデルはこの値をもとに答えました。",
            source: "comparison",
          },
          c3232f: {
            page: "音のない動画のあとに、動画の内容を説明する音声のプレーヤーが別に置かれています。",
            expects: "適合です。音声が動画の代替になっています。",
            cause: "この検査の制限として明記していることです。モデルは音声を聞けません。モデル自身の理由にも、音声は動画の説明かもしれないと書かれています。「unsure」(判断できない) と答えるのが正しい場面でした。",
            source: "limit",
          },
        },
        pattern: (material, comparison, all) =>
          [
            `${all} 件のうち ${material + comparison} 件は、モデルのページの読み方ではなく、kikori がモデルに渡したものによります。`,
            material > 0 ? `${material} 件では、材料がページと合っていませんでした。画像だけのリンクの名前と、画像だけの見出しの文字が、材料から抜けていました。` : "",
            comparison > 0 ? `${comparison} 件では、リンク先の 2 ページは同じではないと、材料が伝えました。文字の比較としては正しい値です。一方、ACT が求めるのは、2 ページが同じ目的を果たすことです。kikori はページ全体の文字が一致するかどうかを比べ、リンクが同じ内容に行き着くかをモデルに尋ねています。` : "",
            "ここの数字は、材料の不具合とリンク先の比較を直す前のものです。修正は別に進めています。",
          ].join(""),
        confirm: "モデルの判断による不適合は、人が確かめる指摘として扱ってください。",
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
      lead: (runs) =>
        `エージェントに検証を頼むと、どのくらいかかるかを測りました。Claude Code に、1 ページを kikori で検証するよう頼んでいます。場合ごとに ${runs} 回、毎回新しいセッションで実行しました。表には中央の値を示し、そのあとに最小と最大を添えています。`,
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
      measured: (kikori, claudeCode, model, date) => `kikori ${kikori}、Claude Code ${claudeCode}、モデル ${model} で、${date} に計測しました。ページは、W3C の Before and After Demonstration のトップページ 2 つです。`,
    },
    limits: {
      heading: "この数字から言えないこと",
      items: [
        "不適合が報告されなかったページが、WCAG に適合しているとは言えません。人の確認が要る達成基準は多く、kikori はそれを結果に示します。",
        "ACT のルールが扱うのは、ほとんどが HTML から読み取れることです。リフロー、文字の間隔、ホバーで現れる表示のように、ページを操作して調べる検査は、ほとんど測れていません。",
        "実際のページは、検査のために公開されているものを少数選んでいます。ほかのページでは、動きが変わったり、時間やメモリが多くかかったりすることがあります。",
        "数字は、計測した版と日のものです。リリースのたびに測り直します。",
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
