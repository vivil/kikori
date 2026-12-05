// Compares axe-core on its own with kikori against the W3C ACT Rules test cases.
//
//   npm run benchmark:act -- [--cache <dir>] [--out <dir>] [--rule <id>] [--jobs <n>] [--verbose]
//   node scripts/act-benchmark.mjs --report-only     rewrite the Markdown page from the existing JSON
//
// The test cases are downloaded from www.w3.org with curl and kept in the cache directory. They are
// served from a local HTTP server under their original paths, so the checks run against localhost.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const require = createRequire(import.meta.url);
const ORIGIN = "https://www.w3.org";
const INDEX = "/WAI/content-assets/wcag-act-rules/testcases.json";

const args = process.argv.slice(2);
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const cache = path.resolve(option("--cache", ".act-cache"));
const out = path.resolve(option("--out", "docs"));
const onlyRule = option("--rule", null);
const jobs = Number(option("--jobs", "4"));
// Judgments a model made from kikori's evidence without seeing the expected outcomes.
const judgments = JSON.parse(readFileSync(new URL("../docs/act-judgments.json", import.meta.url), "utf8")).rules;

if (args.includes("--report-only")) {
  const existing = JSON.parse(readFileSync(path.join(out, "act-results.json"), "utf8"));
  writeFileSync(path.join(out, "act-results.md"), report(existing));
  process.exit(0);
}

const dist = new URL("../dist/src/", import.meta.url);
const load = (file) => import(new URL(file, dist).href);
const { configure, getSettings } = await load("config.js");
const { useDesktop } = await load("desktop.js");
const web = (file) => import(new URL(`../packages/core/src/web/${file}`, dist).href);
const { checkAxe } = await web("checks/axe.js");
const { checkReflow } = await web("checks/reflow.js");
const { checkKeyboardFocus } = await web("checks/focus.js");
const { checkPresentation } = await web("checks/presentation.js");
const { checkInteraction } = await web("checks/interaction.js");
const { checkExtraReviews } = await web("checks/extraReviews.js");
const { packageVersion } = await load("install.js");
const { chromium } = await import("playwright");
useDesktop();
const axe = require("axe-core");
const axeSource = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");

// axe-core declares which ACT rule each of its rules implements.
const axeRulesFor = new Map();
for (const rule of axe.getRules()) {
  for (const id of rule.actIds ?? []) axeRulesFor.set(id, [...(axeRulesFor.get(id) ?? []), rule.ruleId]);
}
// axe-core rules that test what an ACT rule tests without declaring it. Without these, a failure that
// axe-core does report on the rule's test cases would be counted as missed. Each entry was measured on
// the rule's own test cases before it was added: it must not raise a false alarm.
const AXE_UNDECLARED = {
  "2t702h": ["summary-name"], // Summary element has non-empty accessible name
  bc4a75: ["list"], // ARIA required owned elements: a list whose children are not list items
};
for (const [id, rules] of Object.entries(AXE_UNDECLARED)) axeRulesFor.set(id, [...new Set([...(axeRulesFor.get(id) ?? []), ...rules])]);

// kikori's own checks that test the same thing as an ACT rule: the check to run, and the success
// criterion under which it reports. Checks that share a criterion with a rule but look at something
// else are deliberately left out.
const OWN = {
  "59br37": { run: checkReflow, criterion: "1.4.4" }, // Zoomed text node is not clipped with CSS overflow
  "80af7b": { run: checkKeyboardFocus, criterion: "2.1.2" }, // Focusable element has no keyboard trap
  oj04fd: { run: checkKeyboardFocus, criterion: "2.4.7" }, // Element in sequential focus order has visible focus
  "80f0bf": { run: checkPresentation, criterion: "1.4.2" }, // Audio or video element avoids automatically playing audio
  ffbc54: { run: checkInteraction, criterion: "2.1.4" }, // No keyboard shortcut uses only printable characters
  "7677a9": { run: checkInteraction, criterion: "2.5.4" }, // Device motion based changes can also be created from the UI
  c249d5: { run: checkInteraction, criterion: "2.5.4" }, // Device motion based changes can be disabled
};

// Checks that run only with --experimental. They are measured in columns of their own, so that the
// other columns stay a measurement of the default configuration.
const OWN_EXPERIMENTAL = {
  eac66b: { run: checkPresentation, criterion: "1.2.2" }, // Video element auditory content has accessible alternative
  // The experimental check "extra-reviews". It only ever asks for review.
  "4b1c6c": { run: checkExtraReviews, criterion: "4.1.2" }, // Iframe elements with identical accessible names have equivalent purpose
  akn7bn: { run: checkExtraReviews, criterion: "2.1.1" }, // Iframe with interactive elements is not excluded from tab-order
  d0f69e: { run: checkExtraReviews, criterion: "1.3.1" }, // Table header cell has assigned cells
  efbfc7: { run: checkExtraReviews, criterion: "2.2.2" }, // Text content that changes automatically can be paused, stopped or hidden
  ffbc54: { run: checkExtraReviews, criterion: "2.1.4" }, // No keyboard shortcut uses only printable characters
};
// Rules whose judgments were made from material that only the experimental check "media" collects.
const JUDGED_EXPERIMENTAL = ["c3232f", "e7aa44", "eac66b", "c5a4ea", "1ec09b", "1a02b0"];
const EXPERIMENTAL = ["media", "form-errors", "time-limits", "flashes", "extra-reviews"];

/** Downloads a path from www.w3.org into the cache unless it is already there. */
async function fetchCached(urlPath) {
  const file = path.join(cache, urlPath);
  if (!file.startsWith(cache + path.sep)) throw new Error(`Refusing to leave the cache directory: ${urlPath}`);
  if (!existsSync(file)) {
    mkdirSync(path.dirname(file), { recursive: true });
    await run("curl", ["-sS", "-f", "--retry", "2", "-o", file, ORIGIN + urlPath]);
  }
  return file;
}

const TYPES = { ".html": "text/html; charset=utf-8", ".xhtml": "application/xhtml+xml", ".svg": "image/svg+xml", ".xml": "application/xml", ".css": "text/css", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".gif": "image/gif", ".mp4": "video/mp4", ".mp3": "audio/mpeg", ".webm": "video/webm", ".vtt": "text/vtt", ".wav": "audio/wav", ".ogg": "audio/ogg" };

/** The success criteria a rule tests for conformance. Secondary requirements are left out. */
function criteriaOf(requirements) {
  const found = new Set();
  for (const [key, value] of Object.entries(requirements ?? {})) {
    const match = /^wcag2\d:(\d+\.\d+\.\d+)$/.exec(key);
    if (match && !value.secondary && value.forConformance !== false) found.add(match[1]);
  }
  return [...found].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

const index = JSON.parse(readFileSync(await fetchCached(INDEX), "utf8"));
const cases = index.testcases.filter((t) => !onlyRule || t.ruleId === onlyRule);

const server = createServer(async (req, res) => {
  try {
    const urlPath = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    const file = await fetchCached(urlPath);
    const body = readFileSync(file);
    const headers = { "content-type": TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream", "accept-ranges": "bytes" };
    // Large videos keep their index at the end of the file, so the browser has to be able to ask for a range.
    const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? "");
    if (range) {
      const start = Number(range[1]);
      const end = range[2] ? Number(range[2]) : body.length - 1;
      res.writeHead(206, { ...headers, "content-range": `bytes ${start}-${end}/${body.length}` }).end(body.subarray(start, end + 1));
      return;
    }
    res.writeHead(200, headers).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;

// A few test cases redirect to these hosts at once. Allow them so that the destination can be checked.
const settings = { ...getSettings(), lang: "en", allowedHosts: ["127.0.0.1", "w3.org", "www.w3.org", "github.com"], allowedFrameHosts: ["self"], storageState: null };
configure({ ...settings, experimental: [] });

const verdict = (failed, review) => (failed ? "failed" : review ? "cantTell" : "passed");

/** axe-core as shipped, with its default rules, run directly in a page. */
const browser = await chromium.launch();
async function axeAlone(url, ruleId) {
  const wanted = axeRulesFor.get(ruleId) ?? [];
  const page = await browser.newPage();
  try {
    await page.goto(url, { waitUntil: "load", timeout: 30_000 });
    await page.addScriptTag({ content: axeSource });
    const result = await page.evaluate(() => window.axe.run(document, { resultTypes: ["violations", "incomplete"] }));
    const hit = (list) => list.some((r) => wanted.includes(r.id));
    return verdict(hit(result.violations), hit(result.incomplete));
  } finally {
    await page.close();
  }
}

/** kikori: its axe-core run plus its own check where one covers the rule. */
async function kikori(url, ruleId, testcase) {
  const wanted = axeRulesFor.get(ruleId) ?? [];
  const own = OWN[ruleId];
  const findings = (await checkAxe({ url, level: "AAA", wcag: "2.2" })).findings.filter((f) => wanted.includes(f.details?.rule));
  if (own) findings.push(...(await own.run({ url })).findings.filter((f) => f.sc.id === own.criterion));
  const outcome = verdict(findings.some((f) => f.severity === "fail"), findings.some((f) => f.severity === "review"));
  if (args.includes("--verbose") && (outcome === "failed") !== (testcase.expected === "failed")) {
    console.error(`${ruleId} ${testcase.testcaseTitle}: expected ${testcase.expected}, kikori ${outcome}`);
    for (const f of findings) console.error(`    ${f.severity} ${f.sc.id} ${f.details?.rule ?? ""} ${f.selector} :: ${f.message.slice(0, 90)}`);
  }
  return outcome;
}

const attempt = async (fn) => {
  try {
    return { outcome: await fn() };
  } catch (cause) {
    return { outcome: "error", error: String(cause?.message ?? cause).split("\n")[0] };
  }
};

const rules = new Map();
const skipped = { noCriterion: 0, notHtml: 0 };
const queue = [];
for (const testcase of cases) {
  const criteria = criteriaOf(testcase.ruleAccessibilityRequirements);
  if (criteria.length === 0) {
    skipped.noCriterion++;
    continue;
  }
  if (!/\.x?html$/.test(new URL(testcase.url).pathname)) {
    skipped.notHtml++;
    continue;
  }
  if (!rules.has(testcase.ruleId)) {
    rules.set(testcase.ruleId, {
      id: testcase.ruleId,
      name: testcase.ruleName,
      criteria,
      coveredByAxe: axeRulesFor.has(testcase.ruleId),
      coveredByKikori: axeRulesFor.has(testcase.ruleId) || testcase.ruleId in OWN,
      coveredByExperimental: axeRulesFor.has(testcase.ruleId) || testcase.ruleId in OWN || testcase.ruleId in OWN_EXPERIMENTAL,
      judged: testcase.ruleId in judgments && !JUDGED_EXPERIMENTAL.includes(testcase.ruleId),
      judgedExperimental: testcase.ruleId in judgments,
      cases: [],
    });
  }
  queue.push(testcase);
}

let done = 0;
async function worker() {
  for (let testcase = queue.shift(); testcase; testcase = queue.shift()) {
    const url = base + new URL(testcase.url).pathname;
    const rule = rules.get(testcase.ruleId);
    // A tool that has nothing for a rule reports nothing for its test cases.
    const a = rule.coveredByAxe ? await attempt(() => axeAlone(url, rule.id)) : { outcome: "passed" };
    const k = rule.coveredByKikori ? await attempt(() => kikori(url, rule.id, testcase)) : { outcome: "passed" };
    rule.cases.push({ id: testcase.testcaseId, title: testcase.testcaseTitle, expected: testcase.expected, axe: a.outcome, kikori: k.outcome, judged: withJudgment(k.outcome, rule.judged ? judgments[rule.id]?.[testcase.testcaseId] : undefined), ...(a.error ? { axeError: a.error } : {}), ...(k.error ? { kikoriError: k.error } : {}) });
    if (++done % 50 === 0) console.error(`${done} / ${done + queue.length}`);
  }
}
await Promise.all(Array.from({ length: jobs }, worker));

// A second pass with the experimental checks turned on. Only the rules that one of them covers can
// come out differently, so only their test cases are run again. The settings are global, which is why
// this is a separate pass and not a second call inside the first one.
configure({ ...settings, experimental: EXPERIMENTAL });
for (const rule of rules.values()) {
  for (const c of rule.cases) {
    const own = OWN_EXPERIMENTAL[rule.id];
    if (own && c.kikori !== "failed" && c.kikori !== "error") {
      const url = base + new URL(cases.find((t) => t.testcaseId === c.id).url).pathname;
      const extra = await attempt(async () => (await own.run({ url })).findings.filter((f) => f.sc.id === own.criterion));
      const findings = extra.outcome === "error" ? [] : extra.outcome;
      c.kikoriExperimental = findings.some((f) => f.severity === "fail") ? "failed" : findings.some((f) => f.severity === "review") ? "cantTell" : c.kikori;
    } else {
      c.kikoriExperimental = c.kikori;
    }
    c.judgedExperimental = withJudgment(c.kikoriExperimental, judgments[rule.id]?.[c.id]);
  }
}
configure({ ...settings, experimental: [] });
await browser.close();
server.close();

/** kikori's outcome after the model's judgment: a judged failure is a failure, and doubt asks for review. */
function withJudgment(outcome, judgment) {
  if (outcome === "failed" || outcome === "error") return outcome;
  if (judgment === "fail") return "failed";
  if (judgment === "review") return "cantTell";
  return outcome;
}

/**
 * found: the rule expects "failed" and the tool reports a failure.
 * flagged: the rule expects "failed" and the tool only asks for review.
 * missed: the rule expects "failed" and the tool reports nothing.
 * falseAlarm: the rule expects "passed" or "inapplicable" and the tool reports a failure.
 */
function tally(list, tool) {
  const t = { expectedFailures: 0, found: 0, flagged: 0, missed: 0, falseAlarm: 0, error: 0 };
  for (const c of list) {
    const outcome = c[tool];
    if (outcome === "error") t.error++;
    if (c.expected === "failed") {
      t.expectedFailures++;
      if (outcome === "failed") t.found++;
      else if (outcome === "cantTell") t.flagged++;
      else t.missed++;
    } else if (outcome === "failed") t.falseAlarm++;
  }
  const ratio = (a, b) => (b === 0 ? null : a / b);
  return { ...t, precision: ratio(t.found, t.found + t.falseAlarm), recall: ratio(t.found, t.expectedFailures), surfaced: ratio(t.found + t.flagged, t.expectedFailures) };
}

const perRule = [...rules.values()]
  .map((rule) => ({
    ...rule,
    axe: tally(rule.cases, "axe"),
    kikori: tally(rule.cases, "kikori"),
    withJudgment: tally(rule.cases, "judged"),
    experimental: tally(rule.cases, "kikoriExperimental"),
    experimentalWithJudgment: tally(rule.cases, "judgedExperimental"),
  }))
  .sort((a, b) => a.criteria[0].localeCompare(b.criteria[0], undefined, { numeric: true }) || a.id.localeCompare(b.id));
const all = perRule.flatMap((r) => r.cases);
const summary = {
  generated: new Date().toISOString().slice(0, 10),
  kikori: packageVersion(),
  axeCore: axe.version,
  source: ORIGIN + INDEX,
  testcasesInSource: index.testcases.length,
  testcases: all.length,
  skipped,
  overall: {
    axe: tally(all, "axe"),
    kikori: tally(all, "kikori"),
    withJudgment: tally(all, "judged"),
    experimental: tally(all, "kikoriExperimental"),
    experimentalWithJudgment: tally(all, "judgedExperimental"),
  },
  rules: perRule,
};

mkdirSync(out, { recursive: true });
writeFileSync(path.join(out, "act-results.json"), `${JSON.stringify(summary, null, 2)}\n`);
writeFileSync(path.join(out, "act-results.md"), report(summary));
console.log(JSON.stringify({ testcases: all.length, rules: perRule.length, skipped, ...summary.overall }, null, 2));

/** The Markdown page that presents the results. */
function report(data) {
  const pct = (value) => (value === null ? "n/a" : `${(value * 100).toFixed(1)}%`);
  const a = data.overall.axe;
  const k = data.overall.kikori;
  const j = data.overall.withJudgment;
  const e = data.overall.experimental;
  const ej = data.overall.experimentalWithJudgment;
  const judgedRules = data.rules.filter((r) => r.judgedExperimental);
  const judgedCases = judgedRules.reduce((sum, r) => sum + r.cases.length, 0);
  const covered = (key) => data.rules.filter((r) => r[key]).length;
  // The rules about video and audio, which are judged without hearing the audio.
  const mediaRules = { expected: 0, found: 0, flagged: 0, falseAlarm: 0, cases: 0 };
  for (const r of data.rules.filter((each) => each.judgedExperimental && !each.judged)) {
    mediaRules.expected += r.experimentalWithJudgment.expectedFailures;
    mediaRules.found += r.experimentalWithJudgment.found;
    mediaRules.flagged += r.experimentalWithJudgment.flagged;
    mediaRules.falseAlarm += r.experimentalWithJudgment.falseAlarm;
    mediaRules.cases += r.cases.length;
  }
  // The two rules about links with identical names, where deciding whether two destinations serve the same purpose is itself a judgment.
  const linkRules = { expected: 0, found: 0, flagged: 0, falseAlarm: 0 };
  for (const r of data.rules.filter((each) => ["fd3a94", "b20e66"].includes(each.id))) {
    linkRules.expected += r.withJudgment.expectedFailures;
    linkRules.found += r.withJudgment.found;
    linkRules.flagged += r.withJudgment.flagged;
    linkRules.falseAlarm += r.withJudgment.falseAlarm;
  }
  const judgedFalseAlarms = j.falseAlarm - k.falseAlarm;
  const rows = data.rules.map((r) => {
    const cell = (t, has) => (has ? `${t.found} / ${t.flagged} / ${t.falseAlarm}` : "-");
    return `| [${r.name.replaceAll("|", "/")}](https://www.w3.org/WAI/standards-guidelines/act/rules/${r.id}/) | ${r.criteria.join(", ")} | ${r.axe.expectedFailures} | ${cell(r.axe, r.coveredByAxe)} | ${cell(r.kikori, r.coveredByKikori)} | ${cell(r.withJudgment, r.coveredByKikori || r.judged)} | ${cell(r.experimental, r.coveredByExperimental)} | ${cell(r.experimentalWithJudgment, r.coveredByExperimental || r.judgedExperimental)} |`;
  });
  return `# ACT Rules benchmark

How axe-core on its own and kikori compare with the expected outcomes of the [W3C ACT Rules test cases](https://www.w3.org/WAI/standards-guidelines/act/rules/).

- Generated: ${data.generated}, with kikori ${data.kikori} and axe-core ${data.axeCore}
- Source: ${data.source} (${data.testcasesInSource} test cases)
- Reproduce: \`npm run benchmark:act\`. The raw numbers are in [act-results.json](act-results.json).

## Result

${data.testcases} test cases from ${data.rules.length} rules, of which ${a.expectedFailures} are expected to fail.

| | axe-core alone | kikori, automatic checks | kikori with a model's judgment | kikori with \`--experimental\`, automatic checks | kikori with \`--experimental\` and a model's judgment |
|---|---|---|---|---|---|
| Rules covered | ${covered("coveredByAxe")} | ${covered("coveredByKikori")} | ${data.rules.filter((r) => r.coveredByKikori || r.judged).length} | ${covered("coveredByExperimental")} | ${data.rules.filter((r) => r.coveredByExperimental || r.judgedExperimental).length} |
| Expected failures reported as failures | ${a.found} | ${k.found} | ${j.found} | ${e.found} | ${ej.found} |
| Expected failures only flagged for review | ${a.flagged} | ${k.flagged} | ${j.flagged} | ${e.flagged} | ${ej.flagged} |
| Expected failures missed | ${a.missed} | ${k.missed} | ${j.missed} | ${e.missed} | ${ej.missed} |
| False alarms | ${a.falseAlarm} | ${k.falseAlarm} | ${j.falseAlarm} | ${e.falseAlarm} | ${ej.falseAlarm} |
| Precision | ${pct(a.precision)} | ${pct(k.precision)} | ${pct(j.precision)} | ${pct(e.precision)} | ${pct(ej.precision)} |
| Recall | ${pct(a.recall)} | ${pct(k.recall)} | ${pct(j.recall)} | ${pct(e.recall)} | ${pct(ej.recall)} |
| Recall counting review flags | ${pct(a.surfaced)} | ${pct(k.surfaced)} | ${pct(j.surfaced)} | ${pct(e.surfaced)} | ${pct(ej.surfaced)} |
| Test cases that could not be run | ${a.error} | ${k.error} | ${j.error} | ${e.error} | ${ej.error} |

The first three columns are what everyone gets by default. The last two are measured with the experimental checks turned on (\`--experimental media,form-errors,time-limits,flashes,extra-reviews\`), which are off unless asked for. Of those checks only \`media\` and \`extra-reviews\` have ACT rules to be measured against; form errors, time limits and flashes have none, so these columns say nothing about them. \`extra-reviews\` only ever flags for review, which is why the automatic column with \`--experimental\` gains review flags and no reported failures.

An axe-core finding counts for an ACT rule when axe-core declares that its rule implements it. Two axe-core rules test what an ACT rule tests without declaring it, and are mapped by hand: \`summary-name\` to the rule about \`summary\` names (2t702h) and \`list\` to the rule about required owned elements (bc4a75). Before this mapping, the four failures they report were counted as missed in every column, axe-core's included. Neither mapping adds a false alarm or a review flag on the rules' test cases.

The columns of automatic checks are fully automatic and anyone can reproduce them. The columns with a model's judgment add the step kikori is designed around: the calling model judges the criteria that need a judgment about meaning, from the evidence kikori collects.

### How the columns with a model's judgment were produced

- Claude was the judging model. Each rule was judged once, by one agent, which judged every test case of the rule. It judged ${judgedCases} test cases from ${judgedRules.length} rules. It was given only what \`collect_evidence\` returns, including its instructions, and screenshots where the criterion is visual.
- The expected outcomes were hidden. The page titles, which give them away, were masked, and the cases were ordered by test case id.
- The judgment follows kikori's rules: a failing judgment has to point to the evidence it relies on, and the model answers unsure when the material is not enough. A fail answer counts as a reported failure, a pass or inapplicable answer as passed, and an unsure answer as flagged for review.
- A model's judgment is not a deterministic computation. The same model given the same material can answer differently from one run to the next, and another model or another day will give different numbers. Read the columns with a model's judgment as the result of one measurement, not as a verdict on the rules.
- The automatic checks decide what can be decided mechanically, and anyone can reproduce those columns. What needs a judgment is left to the judgment, and "cannot judge" is a proper answer there: it stays a review item.
- These numbers replace earlier ones that combined several runs per rule. They are not comparable with them.
- All rules were judged with the current material and guidance.
- The judgments are in [act-judgments.json](act-judgments.json), and \`scripts/act-judge-sheet.mjs\` prepares the same material for another model or a person.
- The judgment costs some precision: the judged columns have ${judgedFalseAlarms} false alarm${judgedFalseAlarms === 1 ? "" : "s"} more than the automatic ones. Treat a judged failure as a finding to confirm, not a verdict.
- On the two rules about links with identical names, where deciding whether two destinations serve the same purpose is itself a judgment, the judgment reported ${linkRules.found} of the ${linkRules.expected} expected failures and flagged ${linkRules.flagged} for review, with ${linkRules.falseAlarm} false alarm${linkRules.falseAlarm === 1 ? "" : "s"}.
- The six rules about captions, audio description, transcripts and alternatives for video and audio (${mediaRules.cases} test cases) count only in the last column. They were judged from material that the experimental check \`media\` collects, including a few frames of each video. The model cannot hear the audio, so it answered unsure for many cases: of the ${mediaRules.expected} expected failures of these rules it reported ${mediaRules.found} and flagged ${mediaRules.flagged} for review, with ${mediaRules.falseAlarm} false alarm${mediaRules.falseAlarm === 1 ? "" : "s"}.

## Method and limits

- Only rules that map to a WCAG success criterion for conformance are evaluated. ${data.skipped.noCriterion} test cases belong to rules without one, and ${data.skipped.notHtml} are not HTML pages; both groups are skipped.
- Results are matched by rule. A finding counts for a rule only when it comes from a check that implements that rule: for axe-core, the rules that list the ACT rule in their own metadata; for kikori's own checks, the mapping in \`scripts/act-benchmark.mjs\`.
- "axe-core alone" is axe-core as shipped, with its default rules. kikori runs axe-core with a few experimental rules enabled and adds its own checks.
- A tool with no check for a rule reports nothing for that rule's test cases, which counts as missing every expected failure.
- Precision is the share of reported failures that were expected. Recall is the share of expected failures that were reported as failures.
- The pages are served from a local HTTP server rather than over HTTPS from www.w3.org.
- This is not a formal ACT implementation report and must not be presented as one.
- The ACT rules mostly cover what can be checked from a page's markup. Checks that kikori performs by operating the page, such as reflow, text spacing after an override, hover content or comparisons between pages, have few or no ACT rules and are barely measured here.

## Per rule

Each cell gives failures found / flagged for review / false alarms. A dash means the rule is not covered.

| Rule | Success criteria | Expected failures | axe-core alone | kikori, automatic | kikori with judgment | \`--experimental\`, automatic | \`--experimental\` with judgment |
|---|---|---|---|---|---|---|---|
${rows.join("\n")}
`;
}
