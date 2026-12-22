// Compares axe-core on its own with kikori against the W3C ACT Rules test cases.
//
//   npm run benchmark:act -- [--cache <dir>] [--out <dir>] [--rule <id>] [--jobs <n>] [--refresh-index] [--verbose]
//   node scripts/act-benchmark.mjs --report-only     rewrite the Markdown page from the existing JSON
//   --earl <file> [--earl-config default|experimental]   also write the ACT implementation report (EARL, JSON-LD), with or without --report-only
//
// The test cases are downloaded from www.w3.org with curl and kept in the cache directory. They are
// served from a local HTTP server under their original paths, so the checks run against localhost.
// The index of the test cases is kept too; --refresh-index downloads it again.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { cacheHandler, cachePath, download, existingFile, inIndexOrder, optionReader, warnIfStale } from "./lib/act-cache-server.mjs";

const require = createRequire(import.meta.url);
const ORIGIN = "https://www.w3.org";
const INDEX = "/WAI/content-assets/wcag-act-rules/testcases.json";

const args = process.argv.slice(2);
// A value that is missing, or that is the next option, is a mistake: taking "--verbose" as the rule or the number of jobs
// would run nothing, or run everything with a wrong setting, and then overwrite the published results.
const option = optionReader(args);
const cache = path.resolve(option("--cache", ".act-cache"));
const out = path.resolve(option("--out", "docs"));
const onlyRule = option("--rule", null);
const jobs = Number(option("--jobs", "4"));
if (!Number.isInteger(jobs) || jobs < 1 || jobs > 32) throw new Error(`--jobs must be a whole number from 1 to 32, not ${option("--jobs", "4")}.`);
// A run of one rule is partial. Writing it to docs/ would replace the published results with it.
if (onlyRule !== null && !args.includes("--out")) throw new Error("--rule runs one rule only. Give --out <dir> as well, so that the results in docs/ are not overwritten by a partial run.");
// Judgments a model made from kikori's evidence without seeing the expected outcomes.
const judgmentFile = JSON.parse(readFileSync(new URL("../docs/act-judgments.json", import.meta.url), "utf8"));
const judgments = judgmentFile.rules;
// The reason the model gave with each answer.
const reasons = judgmentFile.reasons ?? {};
// The evidence a failing answer relies on, as the evidenceId values that collect_evidence put on the
// material, and the criterion whose material each rule was judged from. A judgment file written before
// judgments named their evidence by ID has neither; its answers are then taken as they are.
const judgedEvidenceIds = judgmentFile.evidenceIds ?? null;
const judgedCriterion = judgmentFile.criteria ?? {};

const earlFile = option("--earl", null);
const earlConfig = option("--earl-config", "default");
if (!["default", "experimental"].includes(earlConfig)) throw new Error(`--earl-config must be default or experimental, not ${earlConfig}`);

if (args.includes("--report-only")) {
  const existing = JSON.parse(readFileSync(path.join(out, "act-results.json"), "utf8"));
  writeFileSync(path.join(out, "act-results.md"), report(existing));
  if (earlFile) writeEarl(existing);
  process.exit(0);
}

const dist = new URL("../dist/src/", import.meta.url);
const load = (file) => import(new URL(file, dist).href);
const { configure, parseArgs } = await load("config.js");
const { useDesktop } = await load("desktop.js");
const web = (file) => import(new URL(`../packages/core/src/web/${file}`, dist).href);
const { checkAxe } = await web("checks/axe.js");
const { checkReflow } = await web("checks/reflow.js");
const { checkKeyboardFocus } = await web("checks/focus.js");
const { checkPresentation } = await web("checks/presentation.js");
const { checkInteraction } = await web("checks/interaction.js");
const { checkExtraReviews } = await web("checks/extraReviews.js");
const { checkLinkPurpose } = await web("checks/links.js");
const { resolveJudgments } = await web("evidence.js");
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
// axe-core rules that test what an ACT rule tests without declaring it. Without these, a result that
// axe-core does report on the rule's test cases would be counted as missed. Each entry was measured on
// the rule's own test cases before it was added: it must not report a failure on a case that should
// pass or be inapplicable. A review flag on such a case is not a false alarm.
const AXE_UNDECLARED = {
  "2t702h": ["summary-name"], // Summary element has non-empty accessible name
  bc4a75: ["list"], // ARIA required owned elements: a list whose children are not list items
  // Links with identical accessible names and the same context serve an equivalent purpose.
  // axe-core declares identical-links-same-purpose only for b20e66, ships it disabled, and the
  // check returns incomplete (needs review) rather than a violation. checkAxe already runs it at
  // level AAA, because the rule is tagged wcag2aaa and a tag run includes a disabled rule.
  fd3a94: ["identical-links-same-purpose"],
};
for (const [id, rules] of Object.entries(AXE_UNDECLARED)) axeRulesFor.set(id, [...new Set([...(axeRulesFor.get(id) ?? []), ...rules])]);

// kikori's own checks that test the same thing as an ACT rule: the check's name (as in its CheckResult),
// the check to run, and the success criterion under which it reports. Checks that share a criterion with a rule but look at something
// else are deliberately left out.
const OWN = {
  "59br37": { check: "reflow", run: checkReflow, criterion: "1.4.4" }, // Zoomed text node is not clipped with CSS overflow
  "80af7b": { check: "keyboard_focus", run: checkKeyboardFocus, criterion: "2.1.2" }, // Focusable element has no keyboard trap
  oj04fd: { check: "keyboard_focus", run: checkKeyboardFocus, criterion: "2.4.7" }, // Element in sequential focus order has visible focus
  "80f0bf": { check: "presentation", run: checkPresentation, criterion: "1.4.2" }, // Audio or video element avoids automatically playing audio
  // Sentences that mention a sensory characteristic. The check only asks for review, under 1.3.3.
  "9bd38c": { check: "presentation", run: checkPresentation, criterion: "1.3.3" }, // Content has alternative for visual reference
  ffbc54: { check: "interaction", run: checkInteraction, criterion: "2.1.4" }, // No keyboard shortcut uses only printable characters
  "7677a9": { check: "interaction", run: checkInteraction, criterion: "2.5.4" }, // Device motion based changes can also be created from the UI
  c249d5: { check: "interaction", run: checkInteraction, criterion: "2.5.4" }, // Device motion based changes can be disabled
  // Generic link text. 2.4.4 fails only when no programmatically determined link context was found.
  // 2.4.9 fails from the link text alone. Uncertain context is a review item, not a failure.
  "5effbb": { check: "link_purpose", run: checkLinkPurpose, criterion: "2.4.4" },
  aizyf1: { check: "link_purpose", run: checkLinkPurpose, criterion: "2.4.9" },
};

// Checks that run only with --experimental. They are measured in columns of their own, so that the
// other columns stay a measurement of the default configuration.
const OWN_EXPERIMENTAL = {
  eac66b: { check: "presentation", run: checkPresentation, criterion: "1.2.2" }, // Video element auditory content has accessible alternative
  // The experimental check "extra-reviews". It only ever asks for review.
  "4b1c6c": { check: "extra_reviews", run: checkExtraReviews, criterion: "4.1.2" }, // Iframe elements with identical accessible names have equivalent purpose
  akn7bn: { check: "extra_reviews", run: checkExtraReviews, criterion: "2.1.1" }, // Iframe with interactive elements is not excluded from tab-order
  d0f69e: { check: "extra_reviews", run: checkExtraReviews, criterion: "1.3.1" }, // Table header cell has assigned cells
  efbfc7: { check: "extra_reviews", run: checkExtraReviews, criterion: "2.2.2" }, // Text content that changes automatically can be paused, stopped or hidden
  ffbc54: { check: "extra_reviews", run: checkExtraReviews, criterion: "2.1.4" }, // No keyboard shortcut uses only printable characters
};
// Rules whose judgments were made from material that only the experimental check "media" collects.
const JUDGED_EXPERIMENTAL = ["c3232f", "e7aa44", "eac66b", "c5a4ea", "1ec09b", "1a02b0"];
// flashes is not listed: the flash check runs by default now, and naming it changes nothing.
const EXPERIMENTAL = ["media", "form-errors", "time-limits", "extra-reviews"];

/** Downloads in progress, by file. Requests for the same file share one download. */
const downloading = new Map();

/**
 * The cached file for a path, downloaded from www.w3.org first unless it is already there. A request that comes in
 * during a download waits for the same download instead of reading a half-written file.
 */
async function fetchCached(urlPath) {
  const file = cachePath(cache, urlPath);
  if (existsSync(file)) return existingFile(file, urlPath);
  if (!downloading.has(file)) {
    downloading.set(file, download(ORIGIN, urlPath, file).finally(() => downloading.delete(file)));
  }
  await downloading.get(file);
  return existingFile(file, urlPath);
}

/** The success criteria a rule tests for conformance. Secondary requirements are left out. */
function criteriaOf(requirements) {
  const found = new Set();
  for (const [key, value] of Object.entries(requirements ?? {})) {
    const match = /^wcag2\d:(\d+\.\d+\.\d+)$/.exec(key);
    if (match && !value.secondary && value.forConformance !== false) found.add(match[1]);
  }
  return [...found].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

// The index is kept in the cache like the test cases. W3C changes the rules and their test cases, so a cached index
// can be out of date: --refresh-index replaces it, and an index older than 30 days is reported.
if (args.includes("--refresh-index")) await download(ORIGIN, INDEX, cachePath(cache, INDEX));
const indexFile = await fetchCached(INDEX);
warnIfStale(indexFile, "--refresh-index");
const index = JSON.parse(readFileSync(indexFile, "utf8"));
const cases = index.testcases.filter((t) => !onlyRule || t.ruleId === onlyRule);
if (cases.length === 0) throw new Error(onlyRule ? `No test case belongs to the rule ${onlyRule}.` : "The ACT index lists no test cases.");

// A missing file is 404, a download that failed for another reason 502, and a malformed request 400 (see cacheHandler).
const server = createServer(cacheHandler({ find: fetchCached }));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;

// A few test cases redirect to these hosts at once. Allow them so that the destination can be checked.
// fonts.googleapis.com and fonts.gstatic.com serve the icon font on 2ee8b8 Passed Example 6. Without it, the word "search" stays visible and label-content-name-mismatch fails a case that should pass.
// The settings start from kikori's defaults, not from the KIKORI_* variables of the shell that runs the benchmark,
// so that a login state, a folder for records or experimental checks of the developer do not change the results.
const settings = { ...parseArgs([], {}).settings, lang: "en", allowedHosts: ["127.0.0.1", "w3.org", "www.w3.org", "github.com", "fonts.googleapis.com", "fonts.gstatic.com"], allowedFrameHosts: ["self"], storageState: null };
configure({ ...settings, experimental: [] });

// Per test case and tool: "passed", "failed", "inapplicable" or "cantTell" as in ACT, "untested" when
// the tool has no check for the rule, and "error" when the test case could not be run.
/** What findings say: a failure, a review flag, or nothing (null). */
const verdict = (findings) => (findings.some((f) => f.severity === "fail") ? "failed" : findings.some((f) => f.severity === "review") ? "cantTell" : null);

/**
 * One outcome from the outcomes of the parts of a tool that implement a rule. Findings win. Then a part
 * that saw the rule apply wins over one that did not, so a rule is inapplicable only when no part saw it apply.
 */
function combine(...outcomes) {
  for (const outcome of ["error", "failed", "cantTell", "passed", "inapplicable"]) if (outcomes.includes(outcome)) return outcome;
  return "untested";
}

/** An axe-core result read for the given rules. A rule that appears in none of the lists did not run. */
function axeOutcome(result, wanted) {
  const hit = (list) => list.some((r) => wanted.includes(r.id));
  if (hit(result.violations)) return "failed";
  if (hit(result.incomplete)) return "cantTell";
  if (hit(result.passes)) return "passed";
  return hit(result.inapplicable) ? "inapplicable" : "untested";
}

/** axe-core as shipped, with its default rules, run directly in a page. */
const browser = await chromium.launch();
async function axeAlone(url, ruleId) {
  const wanted = axeRulesFor.get(ruleId) ?? [];
  const page = await browser.newPage();
  try {
    await page.goto(url, { waitUntil: "load", timeout: 30_000 });
    // A document without an HTML tree to put a script element in (SVG, XML) takes axe-core by evaluation.
    await page.addScriptTag({ content: axeSource }).catch(() => undefined);
    if (!(await page.evaluate(() => Boolean(window.axe)))) await page.evaluate(axeSource);
    // All four result types, so that passes and inapplicable tell the two apart.
    const result = await page.evaluate(() => window.axe.run(document, { resultTypes: ["violations", "incomplete", "passes", "inapplicable"] }));
    return axeOutcome(result, wanted);
  } finally {
    await page.close();
  }
}

// The axe-core rules that kikori's checkAxe runs. These two lists must match TAGS (level AAA, WCAG 2.2)
// and EXPERIMENTAL_RULES in packages/core/src/web/checks/axe.ts. The set is measured once on an empty page.
const KIKORI_AXE_TAGS = ["wcag2a", "wcag21a", "wcag2aa", "wcag21aa", "wcag2aaa", "wcag22aa"];
const KIKORI_AXE_EXPERIMENTAL = ["css-orientation-lock", "p-as-heading", "table-fake-caption", "td-has-header"];
// A guard against drift: read axe.ts as text and compare the lists with these copies.
{
  const source = readFileSync(new URL("../packages/core/src/web/checks/axe.ts", import.meta.url), "utf8");
  const list = (pattern) => [...(pattern.exec(source)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  const aaa = list(/^\s*AAA:\s*\[([^\]]*)\]/m);
  const experimental = list(/const EXPERIMENTAL_RULES\s*=\s*\[([^\]]*)\]/);
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  if (!same([...aaa, "wcag22aa"], KIKORI_AXE_TAGS) || !source.includes('["wcag22aa"]') || !same(experimental, KIKORI_AXE_EXPERIMENTAL)) {
    throw new Error(
      `KIKORI_AXE_TAGS or KIKORI_AXE_EXPERIMENTAL in scripts/act-benchmark.mjs no longer match TAGS.AAA (+ wcag22aa) or EXPERIMENTAL_RULES in packages/core/src/web/checks/axe.ts (found ${JSON.stringify(aaa)} and ${JSON.stringify(experimental)}). Update the copies.`,
    );
  }
}
const kikoriAxeRules = await (async () => {
  const page = await browser.newPage();
  try {
    await page.evaluate(axeSource);
    const result = await page.evaluate(
      ({ tags, experimental }) => window.axe.run(document, { runOnly: { type: "tag", values: tags }, rules: Object.fromEntries(experimental.map((id) => [id, { enabled: true }])) }),
      { tags: KIKORI_AXE_TAGS, experimental: KIKORI_AXE_EXPERIMENTAL },
    );
    return new Set([result.violations, result.incomplete, result.passes, result.inapplicable].flat().map((r) => r.id));
  } finally {
    await page.close();
  }
})();

/**
 * Whether the mapped axe-core rules applied to the page, for kikori's column. checkAxe reports findings by
 * success criterion and drops axe-core's passes and inapplicable lists, and its MCP tools should keep
 * returning exactly that. So the benchmark runs the axe-core build that kikori uses once more, restricted
 * with runOnly to the mapped rules that kikori runs, only to learn which of them applied. Its violations
 * do not count: the findings come from checkAxe alone.
 */
async function kikoriAxeApplies(url, rules) {
  const page = await browser.newPage();
  try {
    await page.goto(url, { waitUntil: "load", timeout: 30_000 });
    // Evaluated like kikori does it, not as a script tag, so that a Content Security Policy does not stop it.
    await page.evaluate(axeSource);
    const result = await page.evaluate((values) => window.axe.run(document, { runOnly: { type: "rule", values } }), rules);
    return [result.violations, result.incomplete, result.passes].flat().some((r) => rules.includes(r.id));
  } catch {
    // The page can move away by itself (a meta refresh, for example) before the probe finishes. checkAxe
    // copes with that, this probe does not: assume the rules applied, which gives "passed", never "error".
    return true;
  } finally {
    await page.close();
  }
}

/** The success criteria an axe-core rule's tags point to, such as wcag1410 for 1.4.10. */
const axeCriteria = (ids) => [...new Set(axe.getRules().filter((r) => ids.includes(r.ruleId)).flatMap((r) => r.tags.map((t) => /^wcag(\d)(\d)(\d+)$/.exec(t)).filter(Boolean).map((m) => `${m[1]}.${m[2]}.${m[3]}`)))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

/**
 * The procedures in kikori that give a result for a rule, for the EARL report: its axe-core run limited to
 * the mapped rules, and its own check. Each has a title that names it and the criteria it fails.
 */
function proceduresFor(ruleId, experimental) {
  const wanted = (axeRulesFor.get(ruleId) ?? []).filter((id) => kikoriAxeRules.has(id));
  const own = [OWN[ruleId], experimental ? OWN_EXPERIMENTAL[ruleId] : undefined].filter(Boolean);
  return [
    ...(wanted.length > 0 ? [{ title: axeTitle(wanted), isPartOf: axeCriteria(wanted) }] : []),
    ...own.map((o) => ({ title: ownTitle(o), isPartOf: [o.criterion] })),
  ];
}
const axeTitle = (ids) => `kikori:axe:${ids.join("+")}`;
const ownTitle = (own) => `kikori:${own.check}:${own.criterion}`;

/** kikori's axe-core part for a rule. */
async function kikoriAxe(url, ruleId) {
  const wanted = (axeRulesFor.get(ruleId) ?? []).filter((id) => kikoriAxeRules.has(id));
  if (wanted.length === 0) return { outcome: "untested", findings: [] };
  const findings = (await checkAxe({ url, level: "AAA", wcag: "2.2" })).findings.filter((f) => wanted.includes(f.details?.rule));
  return { outcome: verdict(findings) ?? ((await kikoriAxeApplies(url, wanted)) ? "passed" : "inapplicable"), findings };
}

/** One of kikori's own checks for a rule. Without findings, the rule's applicability decides. */
async function kikoriOwn(own, url, ruleId) {
  const result = await own.run({ url });
  const findings = result.findings.filter((f) => f.sc.id === own.criterion);
  const found = verdict(findings);
  if (found) return { outcome: found, findings };
  const applies = APPLIES[ruleId] ? await APPLIES[ruleId](result, url).catch(() => true) : true;
  return { outcome: applies ? "passed" : "inapplicable", findings };
}

/**
 * kikori: its axe-core run plus its own check where one covers the rule. Each procedure's outcome goes into
 * procedures under its title, also when a later one fails.
 */
async function kikori(url, ruleId, testcase, procedures) {
  const parts = [await kikoriAxe(url, ruleId)];
  const wanted = (axeRulesFor.get(ruleId) ?? []).filter((id) => kikoriAxeRules.has(id));
  if (wanted.length > 0) procedures[axeTitle(wanted)] = parts[0].outcome;
  if (OWN[ruleId]) {
    parts.push(await kikoriOwn(OWN[ruleId], url, ruleId));
    procedures[ownTitle(OWN[ruleId])] = parts[1].outcome;
  }
  const outcome = combine(...parts.map((p) => p.outcome));
  if (args.includes("--verbose") && outcome !== testcase.expected) {
    console.error(`${ruleId} ${testcase.testcaseTitle}: expected ${testcase.expected}, kikori ${outcome}`);
    for (const f of parts.flatMap((p) => p.findings)) console.error(`    ${f.severity} ${f.sc.id} ${f.details?.rule ?? ""} ${f.selector} :: ${f.message.slice(0, 90)}`);
  }
  return outcome;
}

/**
 * Opens the page in a fresh tab and runs fn in every frame. true when it returns true in any frame.
 * A frame where fn throws counts as true: when in doubt, the rule applies.
 */
async function probe(url, fn, { viewport, init } = {}) {
  const page = await browser.newPage(viewport ? { viewport } : {});
  try {
    if (init) await page.addInitScript(init);
    await page.goto(url, { waitUntil: "load", timeout: 30_000 });
    // Let scripts that run after the load event build the page.
    await page.waitForTimeout(500);
    const answers = await Promise.all(page.frames().map((frame) => frame.evaluate(fn).catch(() => true)));
    return answers.some(Boolean);
  } catch {
    // A probe that cannot finish, for example because the page moved away, assumes the rule applies.
    return true;
  } finally {
    await page.close();
  }
}

/**
 * When each ACT rule that one of kikori's own checks covers applies, following the Applicability section
 * of the rule. Each returns false only when the rule does not apply to the page; a probe that fails counts
 * as applying, which gives "passed". They are asked only when the check has no finding for the rule.
 */
const APPLIES = {
  // A visible text node whose ancestor has overflow hidden or clip, at 640 by 512. The flat tree is
  // approximated by the DOM tree: slotted content is not followed.
  "59br37": (result, url) =>
    probe(
      url,
      () => {
        const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const parent = node.parentElement;
          if (!parent || parent.namespaceURI !== "http://www.w3.org/1999/xhtml" || !node.textContent.trim() || parent.closest('[aria-hidden="true"]')) continue;
          const range = document.createRange();
          range.selectNodeContents(node);
          const box = range.getBoundingClientRect();
          if (box.width === 0 || box.height === 0 || getComputedStyle(parent).visibility !== "visible") continue;
          for (let el = parent; el; el = el.parentElement) {
            const style = getComputedStyle(el);
            if (["hidden", "clip"].includes(style.overflowX) || ["hidden", "clip"].includes(style.overflowY)) return true;
          }
        }
        return false;
      },
      { viewport: { width: 640, height: 512 } },
    ),
  // A focusable element: one that the browser actually focuses when asked to.
  "80af7b": (result, url) =>
    probe(url, () => {
      for (const el of document.querySelectorAll("body *")) {
        if (typeof el.focus !== "function") continue;
        el.focus({ preventScroll: true });
        if (document.activeElement === el) return true;
      }
      return false;
    }),
  // An element in sequential focus navigation. The keyboard focus check lists the Tab order; it says
  // nothing when it could not finish the cycle.
  oj04fd: async (result) => !(result.data?.completedCycle === true && result.data.focusableCount === 0),
  // An audio or video element with autoplay, not muted, lasting more than 3 seconds, with audio. The paused
  // condition is left out: whether a headless browser lets it play says little about real browsers. A
  // resource whose duration cannot be read counts as applying. A video counts as silent only when its video
  // was decoded and no audio was.
  "80f0bf": (result, url) =>
    probe(url, async () => {
      for (const media of document.querySelectorAll("audio, video")) {
        if (!media.autoplay || media.muted) continue;
        if (media.readyState < 1) {
          await new Promise((resolve) => {
            media.addEventListener("loadedmetadata", resolve, { once: true });
            media.addEventListener("error", resolve, { once: true });
            setTimeout(resolve, 3000);
          });
        }
        if (Number.isNaN(media.duration)) return true;
        if (media.duration <= 3) continue;
        if (media.localName === "audio") return true;
        media.muted = true;
        await media.play().catch(() => undefined);
        await new Promise((resolve) => setTimeout(resolve, 1000));
        if (!(media.webkitVideoDecodedByteCount > 0 && media.webkitAudioDecodedByteCount === 0)) return true;
      }
      return false;
    }),
  // A keyboard event that changes the content needs a listener for key events. Without one the rule
  // cannot apply. With one, whether a printable key alone changes the content is not decided here.
  ffbc54: (result, url) =>
    probe(
      url,
      () => {
        if (window.__keyListeners > 0) return true;
        const targets = [window, document, ...document.querySelectorAll("*")];
        return targets.some((target) => target.onkeydown || target.onkeyup || target.onkeypress);
      },
      {
        init: () => {
          window.__keyListeners = 0;
          const add = EventTarget.prototype.addEventListener;
          EventTarget.prototype.addEventListener = function (type, ...rest) {
            if (["keydown", "keyup", "keypress"].includes(type)) window.__keyListeners++;
            return add.call(this, type, ...rest);
          };
        },
      },
    ),
  // A listener for device orientation or device motion events. The interaction check reports every such
  // listener under 2.5.4, and lists 2.5.4 as checked only when it could read the listeners.
  "7677a9": async (result) => !result.checked.includes("2.5.4"),
  c249d5: async (result) => !result.checked.includes("2.5.4"),
  // A visible, non-streaming video element with audio. The presentation check marks 1.2.2 inapplicable
  // when the page has no media at all; otherwise the probe looks for such a video. Streaming is not
  // detected, and a video whose audio cannot be measured counts as having audio.
  eac66b: async (result, url) =>
    !result.inapplicable?.includes("1.2.2") &&
    probe(url, async () => {
      for (const video of document.querySelectorAll("video")) {
        if (video.getClientRects().length === 0 || getComputedStyle(video).visibility !== "visible") continue;
        video.muted = true;
        await video.play().catch(() => undefined);
        await new Promise((resolve) => setTimeout(resolve, 1000));
        if (!(video.webkitVideoDecodedByteCount > 0 && video.webkitAudioDecodedByteCount === 0)) return true;
      }
      return false;
    }),
  // Two or more iframes in the accessibility tree with the same non-empty accessible name. The name is
  // taken from aria-labelledby, aria-label and title, in that order, as the extra-reviews check does.
  "4b1c6c": (result, url) =>
    probe(url, () => {
      const squeeze = (value) => (value ?? "").replace(/\s+/g, " ").trim();
      const names = [...document.querySelectorAll("iframe")]
        .filter((frame) => !frame.closest('[aria-hidden="true"]') && frame.getClientRects().length > 0 && getComputedStyle(frame).visibility !== "hidden")
        .map((frame) => {
          const labelledBy = (frame.getAttribute("aria-labelledby") ?? "")
            .split(/\s+/)
            .map((id) => (id ? (document.getElementById(id)?.textContent ?? "") : ""))
            .join(" ");
          return (squeeze(labelledBy) || squeeze(frame.getAttribute("aria-label")) || squeeze(frame.getAttribute("title"))).toLowerCase();
        })
        .filter((name) => name !== "");
      return names.some((name, index) => names.indexOf(name) !== index);
    }),
  // An iframe that is not inert and whose document has a visible element in sequential focus order.
  // Inert means an inert ancestor or an open modal dialog outside the iframe. Visible is approximated by
  // a rendered box, so content clipped by a tiny iframe still counts as visible.
  akn7bn: async (result, url) => {
    const page = await browser.newPage();
    try {
      await page.goto(url, { waitUntil: "load", timeout: 30_000 });
      await page.waitForTimeout(500);
      for (const frame of page.frames().filter((f) => f.parentFrame())) {
        const owner = await frame.frameElement();
        const inert = await owner.evaluate((el) => {
          const modal = el.ownerDocument.querySelector(":modal");
          return el.closest("[inert]") !== null || (modal !== null && !modal.contains(el));
        });
        if (inert) continue;
        const focusable = await frame
          .evaluate(() => [...document.querySelectorAll("body *")].some((el) => el.tabIndex >= 0 && !el.disabled && el.getClientRects().length > 0 && getComputedStyle(el).visibility === "visible"))
          .catch(() => true);
        if (focusable) return true;
      }
      return false;
    } finally {
      await page.close();
    }
  },
  // A visible column or row header in the accessibility tree, inside a table or grid that is in it too.
  // th counts as a header unless a role overrides it.
  d0f69e: (result, url) =>
    probe(url, () => {
      const hidden = (el) => el.closest('[aria-hidden="true"]') !== null || el.getClientRects().length === 0 || getComputedStyle(el).visibility !== "visible";
      const headers = document.querySelectorAll('th:not([role]), [role~="columnheader"], [role~="rowheader"]');
      return [...headers].some((cell) => {
        const table = cell.closest('table, [role~="table"], [role~="grid"], [role~="treegrid"]');
        if (!table || hidden(cell) || hidden(table)) return false;
        return !(table.localName === "table" && /^(presentation|none)$/.test(table.getAttribute("role") ?? ""));
      });
    }),
  // Text that changes by itself needs a script: without script elements or event handler attributes,
  // innerText cannot change without user interaction. With scripts, it is not decided here.
  efbfc7: (result, url) =>
    probe(url, () => document.querySelector("script") !== null || [...document.querySelectorAll("*")].some((el) => [...el.attributes].some((a) => a.name.startsWith("on")))),
  // A link in the accessibility tree with a non-empty accessible name. The link purpose check records
  // this as data.applicable, following the applicability of 5effbb and aizyf1.
  "5effbb": async (result) => result.data?.applicable === true,
  aizyf1: async (result) => result.data?.applicable === true,
};

const attempt = async (fn) => {
  try {
    return { outcome: await fn() };
  } catch (cause) {
    return { outcome: "error", error: String(cause?.message ?? cause).split("\n")[0] };
  }
};

const rules = new Map();
const skipped = { noCriterion: 0 };
const queue = [];
for (const testcase of cases) {
  const criteria = criteriaOf(testcase.ruleAccessibilityRequirements);
  if (criteria.length === 0) {
    skipped.noCriterion++;
    continue;
  }
  if (!rules.has(testcase.ruleId)) {
    rules.set(testcase.ruleId, {
      id: testcase.ruleId,
      name: testcase.ruleName,
      criteria,
      // The rule's accessibility requirements as testcases.json gives them, for the consistency labels.
      requirements: testcase.ruleAccessibilityRequirements ?? {},
      coveredByAxe: axeRulesFor.has(testcase.ruleId),
      coveredByKikori: axeRulesFor.has(testcase.ruleId) || testcase.ruleId in OWN,
      coveredByExperimental: axeRulesFor.has(testcase.ruleId) || testcase.ruleId in OWN || testcase.ruleId in OWN_EXPERIMENTAL,
      judged: testcase.ruleId in judgments && !JUDGED_EXPERIMENTAL.includes(testcase.ruleId),
      judgedExperimental: testcase.ruleId in judgments,
      procedures: { default: proceduresFor(testcase.ruleId, false), experimental: proceduresFor(testcase.ruleId, true) },
      cases: [],
    });
  }
  queue.push(testcase);
}

// What each failing answer named as evidence, and whether kikori found it (see judgmentFor).
const checkedJudgments = new Map();
let done = 0;
async function worker() {
  for (let testcase = queue.shift(); testcase; testcase = queue.shift()) {
    const url = base + new URL(testcase.url).pathname;
    const rule = rules.get(testcase.ruleId);
    // A tool that has no check for a rule leaves its test cases untested.
    const a = rule.coveredByAxe ? await attempt(() => axeAlone(url, rule.id)) : { outcome: "untested" };
    const procedures = {};
    const k = rule.coveredByKikori ? await attempt(() => kikori(url, rule.id, testcase, procedures)) : { outcome: "untested" };
    rule.cases.push({ id: testcase.testcaseId, title: testcase.testcaseTitle, url: testcase.url, approved: testcase.approved === true, expected: testcase.expected, procedures, axe: a.outcome, kikori: k.outcome, judged: withJudgment(k.outcome, rule.judged ? await judgmentFor(rule.id, testcase.testcaseId, url) : undefined), ...(a.error ? { axeError: a.error } : {}), ...(k.error ? { kikoriError: k.error } : {}) });
    if (++done % 50 === 0) console.error(`${done} / ${done + queue.length}`);
  }
}
await Promise.all(Array.from({ length: jobs }, worker));
// The workers finish the test cases in an order that changes from run to run. Put them back in the order of the index,
// so that two runs give the same files when the outcomes are the same.
// A test case id can belong to more than one rule, so each rule is ordered by its own entries of the index.
for (const rule of rules.values()) rule.cases = inIndexOrder(rule.cases, index.testcases.filter((t) => t.ruleId === rule.id));

// A second pass with the experimental checks turned on. Only the rules that one of them covers can
// come out differently, so only their test cases are run again. The settings are global, which is why
// this is a separate pass and not a second call inside the first one.
configure({ ...settings, experimental: EXPERIMENTAL });
for (const rule of rules.values()) {
  for (const c of rule.cases) {
    const own = OWN_EXPERIMENTAL[rule.id];
    if (own && c.kikori !== "failed" && c.kikori !== "error") {
      const url = base + new URL(cases.find((t) => t.testcaseId === c.id).url).pathname;
      const extra = await attempt(async () => (await kikoriOwn(own, url, rule.id)).outcome);
      c.procedures[ownTitle(own)] = extra.outcome;
      // As before, a run that fails leaves the default outcome as it is.
      c.kikoriExperimental = extra.outcome === "error" ? c.kikori : combine(c.kikori, extra.outcome);
    } else {
      c.kikoriExperimental = c.kikori;
    }
    c.judgedExperimental = withJudgment(c.kikoriExperimental, await judgmentFor(rule.id, c.id, base + new URL(cases.find((t) => t.testcaseId === c.id).url).pathname));
  }
}
configure({ ...settings, experimental: [] });
await browser.close();
server.close();

/**
 * The model's answer for a test case, after kikori's own check of a failing answer. kikori takes a
 * failing judgment only when it names evidence IDs and every one of them is in the material of the
 * page as it is now; otherwise it treats the judgment as a review item. The benchmark asks kikori the
 * same way a caller would, with resolveJudgments, so the judged columns count what audit_page would report.
 */
async function judgmentFor(ruleId, caseId, url) {
  const answer = judgments[ruleId]?.[caseId];
  if (answer !== "fail" || !judgedEvidenceIds) return answer;
  const key = `${ruleId}/${caseId}`;
  if (!checkedJudgments.has(key)) {
    const evidenceIds = judgedEvidenceIds[ruleId]?.[caseId] ?? [];
    let check = "no-ids";
    if (evidenceIds.length > 0) {
      const [resolved] = (await resolveJudgments([url], [{ id: judgedCriterion[ruleId], verdict: "fail", reason: "", evidenceIds }]).catch(() => [])) ?? [];
      check = !resolved ? "error" : (resolved.unknownEvidenceIds?.length ?? 0) > 0 || (resolved.evidence?.length ?? 0) === 0 ? "not-in-material" : "found";
    }
    checkedJudgments.set(key, { evidenceIds, check });
  }
  return checkedJudgments.get(key).check === "found" ? "fail" : "review";
}

/**
 * kikori's outcome after the model's judgment: a judged failure is a failure, and doubt asks for review.
 * A judged pass keeps what the tool said, except that it gives a result where the tool had no check.
 */
/** One line of the report on how failing answers were checked against the material. */
function evidenceCheckLine(data) {
  if (!judgedEvidenceIds) return "- The judgments in this file were made before judgments named their evidence by ID, so the failing answers are counted as they were given.";
  // Read from the results, so that --report-only writes the same line.
  const checks = data.rules.flatMap((rule) => rule.cases).map((c) => c.judgment?.evidenceCheck).filter(Boolean);
  const count = (check) => checks.filter((each) => each === check).length;
  const downgraded = checks.length - count("found");
  return `- A failing answer names its evidence by the \`evidenceId\` values that \`collect_evidence\` puts on the material. The benchmark hands each failing answer to kikori as a caller would, and kikori looks the IDs up in the material of the page. Of ${checks.length} failing answers, ${count("found")} named evidence that kikori found${downgraded > 0 ? `; ${downgraded} did not (${count("no-ids")} named no ID, ${count("not-in-material")} named an ID that is not in the material${count("error") > 0 ? `, ${count("error")} could not be checked` : ""}) and count as flagged for review, as kikori treats them` : ""}.`;
}

function withJudgment(outcome, judgment) {
  if (outcome === "failed" || outcome === "error") return outcome;
  if (judgment === "fail") return "failed";
  if (judgment === "review") return "cantTell";
  if (judgment === "pass" && outcome === "untested") return "passed";
  return outcome;
}

/**
 * found: the rule expects "failed" and the tool reports a failure.
 * flagged: the rule expects "failed" and the tool only asks for review.
 * missed: the rule expects "failed" and the tool reports passed, inapplicable, untested or error.
 * falseAlarm: the rule expects "passed" or "inapplicable" and the tool reports a failure.
 * These keep their earlier definitions, so that older results stay comparable.
 * confusion: expected outcome by the tool's outcome. Errors are left out of it.
 * consistentCases: failed where failed is expected, passed or inapplicable where either is expected.
 * exactMatches: the tool's outcome is the expected one.
 */
function tally(list, tool) {
  const t = { expectedFailures: 0, found: 0, flagged: 0, missed: 0, falseAlarm: 0, error: 0, consistentCases: 0, exactMatches: 0 };
  const confusion = Object.fromEntries(["passed", "failed", "inapplicable"].map((e) => [e, { passed: 0, failed: 0, inapplicable: 0, cantTell: 0, untested: 0 }]));
  for (const c of list) {
    const outcome = c[tool];
    if (outcome === "error") t.error++;
    else confusion[c.expected][outcome]++;
    if (outcome === c.expected) t.exactMatches++;
    if (c.expected === "failed" ? outcome === "failed" : outcome === "passed" || outcome === "inapplicable") t.consistentCases++;
    if (c.expected === "failed") {
      t.expectedFailures++;
      if (outcome === "failed") t.found++;
      else if (outcome === "cantTell") t.flagged++;
      else t.missed++;
    } else if (outcome === "failed") t.falseAlarm++;
  }
  const ratio = (a, b) => (b === 0 ? null : a / b);
  return { ...t, precision: ratio(t.found, t.found + t.falseAlarm), recall: ratio(t.found, t.expectedFailures), surfaced: ratio(t.found + t.flagged, t.expectedFailures), confusion };
}

/**
 * The ACT consistency of a tool on one rule, ported from the act-tools code that builds the W3C
 * implementation tables: src/map-implementation/procedure-sets/get-consistency.ts and
 * accessibility-requirements.ts (mapsAllRequirements), https://github.com/act-rules/act-tools at commit
 * 7d2c20011acd0c89d89c788bec02c93d91a075c7. act-tools labels "complete" and "partial"; here they are
 * "consistent" and "partially-consistent", and act-tools' null is "inconsistent".
 * act-tools rates each procedure, keeps the best ones and joins them (find-procedure-set.ts). Each column
 * here has one outcome per case, so the column is rated as one procedure. Its failed requirements are the
 * criteria of all its parts together, as find-procedure-set.ts joins them. An error counts as untested.
 * A column with no result on any test case of the rule has no procedure for it: "untested".
 */
function consistency(list, tool, requirements, failedRequirements) {
  const outcome = (c) => (c[tool] === "error" ? "untested" : c[tool]);
  if (list.every((c) => outcome(c) === "untested")) return "untested";
  // If there's an approved test case, ignore any proposed test cases.
  if (list.some((c) => c.approved)) list = list.filter((c) => c.approved);
  const falsePositive = list.some((c) => c.expected !== "failed" && outcome(c) === "failed");
  if (falsePositive) return "inconsistent";
  const truePositive = list.some((c) => c.expected === "failed" && outcome(c) === "failed");
  const untested = list.some((c) => outcome(c) === "untested");
  const falseNegative = list.some((c) => c.expected === "failed" && ["passed", "inapplicable", "untested"].includes(outcome(c)));
  if (mapsAllRequirements(failedRequirements, requirements) && !untested && !falseNegative && truePositive) return "consistent";
  if (truePositive) return "partially-consistent";
  const cantTell = list.some((c) => outcome(c) === "cantTell");
  const inapplicableAllTruePositive = list.every((c) => c.expected !== "inapplicable" || ["passed", "inapplicable"].includes(outcome(c)));
  if (cantTell && inapplicableAllTruePositive) return "partially-consistent";
  return "inconsistent";
}

/**
 * From act-tools' accessibility-requirements.ts: the procedure reports under every WCAG criterion the rule
 * requires (those without "secondary"), and under no WCAG criterion the rule does not list. Both sides are
 * success criterion numbers such as "4.1.2"; act-tools compares the same criteria by their WCAG2: ids.
 */
function mapsAllRequirements(failedRequirements, requirements) {
  const allowed = [];
  const missing = [];
  for (const [key, requirement] of Object.entries(requirements ?? {})) {
    const criterion = /^wcag2\d:(\d+\.\d+\.\d+)$/i.exec(key)?.[1];
    if (!criterion) continue;
    allowed.push(criterion);
    if (!("secondary" in requirement) && !failedRequirements.includes(criterion)) missing.push(criterion);
  }
  return missing.length === 0 && failedRequirements.every((criterion) => allowed.includes(criterion));
}

/**
 * The criteria each column reports failures under, for mapsAllRequirements. axe-core alone: the tags of the
 * mapped axe-core rules. kikori: its procedures (see proceduresFor). With a model's judgment, the judgment
 * of a judged rule is made against the rule's own criteria, so those are added.
 */
function failedRequirementsOf(rule) {
  const of = (procedures) => procedures.flatMap((p) => p.isPartOf);
  const judged = (on) => (on ? rule.criteria : []);
  const unique = (list) => [...new Set(list)];
  return {
    axe: axeCriteria(axeRulesFor.get(rule.id) ?? []),
    kikori: unique(of(rule.procedures.default)),
    judged: unique([...of(rule.procedures.default), ...judged(rule.judged)]),
    kikoriExperimental: unique(of(rule.procedures.experimental)),
    judgedExperimental: unique([...of(rule.procedures.experimental), ...judged(rule.judgedExperimental)]),
  };
}

/** A tool's tally on a rule, with its consistency label. */
const ruleTally = (rule, tool) => ({ ...tally(rule.cases, tool), consistency: consistency(rule.cases, tool, rule.requirements, failedRequirementsOf(rule)[tool]) });

/** A tool's tally over all test cases, with the number of rules per consistency label. */
function overallTally(rulesList, key, tool) {
  const consistencyCounts = { consistent: 0, "partially-consistent": 0, inconsistent: 0, untested: 0 };
  for (const rule of rulesList) consistencyCounts[rule[key].consistency]++;
  return { ...tally(rulesList.flatMap((r) => r.cases), tool), rules: consistencyCounts };
}

const perRule = [...rules.values()]
  .map((rule) => ({
    ...rule,
    axe: ruleTally(rule, "axe"),
    kikori: ruleTally(rule, "kikori"),
    withJudgment: ruleTally(rule, "judged"),
    experimental: ruleTally(rule, "kikoriExperimental"),
    experimentalWithJudgment: ruleTally(rule, "judgedExperimental"),
  }))
  .sort((a, b) => a.criteria[0].localeCompare(b.criteria[0], undefined, { numeric: true }) || a.id.localeCompare(b.id));
// Keep the model's answer and its reason next to the outcomes, so that a false alarm can be read and not only counted.
for (const rule of perRule) {
  for (const c of rule.cases) {
    const answer = judgments[rule.id]?.[c.id];
    // For a failing answer, also what it named as evidence and whether kikori found that in the page's material.
    const checked = checkedJudgments.get(`${rule.id}/${c.id}`);
    if (answer) c.judgment = { answer, reason: reasons[rule.id]?.[c.id] ?? null, ...(checked ? { evidenceIds: checked.evidenceIds, evidenceCheck: checked.check } : {}) };
  }
}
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
    axe: overallTally(perRule, "axe", "axe"),
    kikori: overallTally(perRule, "kikori", "kikori"),
    withJudgment: overallTally(perRule, "withJudgment", "judged"),
    experimental: overallTally(perRule, "experimental", "kikoriExperimental"),
    experimentalWithJudgment: overallTally(perRule, "experimentalWithJudgment", "judgedExperimental"),
  },
  rules: perRule,
};

// A run that judged nothing would replace the published results with an empty table.
if (all.length === 0) throw new Error("No test case was run, so the results were not written.");
mkdirSync(out, { recursive: true });
writeFileSync(path.join(out, "act-results.json"), `${JSON.stringify(summary, null, 2)}\n`);
writeFileSync(path.join(out, "act-results.md"), report(summary));
if (earlFile) writeEarl(summary);
console.log(JSON.stringify({ testcases: all.length, rules: perRule.length, skipped, ...summary.overall }, null, 2));

/**
 * The ACT implementation report of kikori's automatic checks, in the EARL format W3C asks for
 * (https://www.w3.org/WAI/standards-guidelines/act/report/earl/): one TestSubject per test case, and
 * one Assertion per procedure of kikori that covers the case's rule. The model's judgments are left out,
 * because they depend on the model and cannot be repeated. The report has no date, so that the same
 * results always give the same file.
 * Rules that kikori has no procedure for are left out entirely: an Assertion's test has to name a
 * procedure of the tool, and earl:untested means that a procedure the tool has was not run on the case.
 * That is how a procedure that did not run or ended in an error is reported, and in the experimental
 * configuration, an experimental check that was not run because the case had already failed.
 */
function earl(data, config) {
  const assertor = "https://github.com/vivil/kikori";
  const key = config === "experimental" ? "experimental" : "default";
  const subjects = data.rules.flatMap((rule) => {
    if (!rule.procedures || rule.cases.some((c) => !c.url || !c.procedures)) throw new Error("act-results.json has no per-procedure outcomes. Run the benchmark again to write them.");
    const procedures = rule.procedures[key];
    if (procedures.length === 0) return [];
    return rule.cases.map((c) => ({
      "@type": "TestSubject",
      source: c.url,
      assertions: procedures.map((p) => {
        const outcome = c.procedures[p.title];
        return {
          "@type": "Assertion",
          assertedBy: assertor,
          mode: "earl:automatic",
          result: { "@type": "TestResult", outcome: `earl:${outcome && outcome !== "error" ? outcome : "untested"}` },
          test: { "@type": "TestCase", title: p.title, isPartOf: p.isPartOf.map((sc) => ({ title: `WCAG 2: ${sc}` })) },
        };
      }),
    }));
  });
  return {
    "@context": "https://www.w3.org/WAI/content-assets/wcag-act-rules/earl-context.json",
    "@graph": [{ "@id": assertor, "@type": "Assertor", name: "kikori", homepage: assertor, release: { "@type": "Version", revision: data.kikori } }, ...subjects],
  };
}

function writeEarl(data) {
  mkdirSync(path.dirname(path.resolve(earlFile)), { recursive: true });
  writeFileSync(path.resolve(earlFile), `${JSON.stringify(earl(data, earlConfig), null, 2)}\n`);
}

/** A count from one to ten as a word, and larger counts as digits. */
function numberWord(count) {
  return ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"][count] ?? String(count);
}

/**
 * When the rules were judged and from which version's material, as act-judgments.json records it in its "about" text.
 * The judgments are made once and kept, while the automatic columns are measured on every run, so the two versions
 * can differ.
 */
function judgedWhenLine(data) {
  const when = /judged on (\d{4}-\d{2}-\d{2}) from the material of kikori (\d+\.\d+\.\d+)/.exec(judgmentFile.about ?? "");
  if (!when) return "- act-judgments.json does not record when the rules were judged, or from the material of which version of kikori.";
  const [, date, version] = when;
  return version === data.kikori
    ? `- The rules were judged on ${date} from the material of kikori ${version}, the version measured here.`
    : `- The rules were judged on ${date} from the material of kikori ${version}. The automatic columns were measured with kikori ${data.kikori}, whose material can differ.`;
}

/**
 * The expected failures that kikori's automatic column calls inapplicable, read from the results. This happens when the
 * mapped axe-core rules apply to fewer elements than the ACT rule; an empty list gives no sentence.
 */
function inapplicableFailuresText(data) {
  const found = data.rules.flatMap((r) => r.cases.filter((c) => c.expected === "failed" && c.kikori === "inapplicable").map((c) => `${r.id}, ${c.title}`));
  if (found.length === 0) return "In this run, kikori's automatic column calls none of the expected failures inapplicable.";
  return `In this run, kikori's automatic column says inapplicable for ${found.length === 1 ? "this expected failure" : `these ${found.length} expected failures`}: ${found.map((each) => `(${each})`).join(", ")}.`;
}

/** The Markdown page that presents the results. */
function report(data) {
  const pct = (value) => (value === null ? "n/a" : `${(value * 100).toFixed(1)}%`);
  const a = data.overall.axe;
  const k = data.overall.kikori;
  const j = data.overall.withJudgment;
  const e = data.overall.experimental;
  const ej = data.overall.experimentalWithJudgment;
  const judgedRules = data.rules.filter((r) => r.judgedExperimental);
  // Count only the test cases that have an answer. act-judge-sheet.mjs prepares HTML and XHTML pages only, so the SVG and
  // XML test cases of a judged rule have no answer and keep kikori's automatic outcome.
  const answered = (r, c) => judgments[r.id]?.[c.id] !== undefined;
  const judgedCases = judgedRules.reduce((sum, r) => sum + r.cases.filter((c) => answered(r, c)).length, 0);
  const unjudgedCases = judgedRules.reduce((sum, r) => sum + r.cases.filter((c) => !answered(r, c)).length, 0);
  const covered = (key) => data.rules.filter((r) => r[key]).length;
  // The rules about video and audio, which are judged without hearing the audio.
  const mediaRules = { rules: 0, expected: 0, found: 0, flagged: 0, falseAlarm: 0, cases: 0 };
  for (const r of data.rules.filter((each) => each.judgedExperimental && !each.judged)) {
    mediaRules.rules++;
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
  // Every test case that some column reported as a failure although ACT expects it to pass or to be inapplicable.
  const columnNames = { axe: "axe-core alone", kikori: "automatic", judged: "with judgment", kikoriExperimental: "`--experimental`, automatic", judgedExperimental: "`--experimental` with judgment" };
  const cellText = (text) => String(text).replaceAll("|", "/").replace(/\s+/g, " ");
  const falseAlarmRows = data.rules.flatMap((r) =>
    r.cases
      .filter((c) => c.expected !== "failed" && Object.keys(columnNames).some((key) => c[key] === "failed"))
      .map((c) => {
        const columns = Object.keys(columnNames).filter((key) => c[key] === "failed").map((key) => columnNames[key]);
        return `| [${cellText(r.name)}](https://www.w3.org/WAI/standards-guidelines/act/rules/${r.id}/) | ${r.criteria.join(", ")} | [${cellText(c.title)}](${c.url}) | ${c.expected} | ${columns.join(", ")} | ${c.judgment?.reason ? cellText(c.judgment.reason) : "not recorded"} |`;
      }),
  );
  const alarms = (n) => `${n} false alarm${n === 1 ? "" : "s"}`;
  const label = (value) => ({ consistent: "consistent", "partially-consistent": "partial", inconsistent: "inconsistent", untested: "untested" })[value] ?? "n/a";
  const rows = data.rules.map((r) => {
    const cell = (t, has) => (has ? `${t.found} / ${t.flagged} / ${t.falseAlarm}` : "-");
    return `| [${r.name.replaceAll("|", "/")}](https://www.w3.org/WAI/standards-guidelines/act/rules/${r.id}/) | ${r.criteria.join(", ")} | ${r.axe.expectedFailures} | ${cell(r.axe, r.coveredByAxe)} | ${cell(r.kikori, r.coveredByKikori)} | ${label(r.kikori.consistency)} | ${cell(r.withJudgment, r.coveredByKikori || r.judged)} | ${cell(r.experimental, r.coveredByExperimental)} | ${cell(r.experimentalWithJudgment, r.coveredByExperimental || r.judgedExperimental)} |`;
  });
  const columns = [a, k, j, e, ej];
  const row = (title, value) => `| ${title} | ${columns.map(value).join(" | ")} |`;
  return `# ACT Rules benchmark

How axe-core on its own and kikori compare with the expected outcomes of the [W3C ACT Rules test cases](https://www.w3.org/WAI/standards-guidelines/act/rules/).

- Results for kikori ${data.kikori} and axe-core ${data.axeCore} on ${data.generated}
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
${row("Test cases whose outcome is consistent with the expected one", (t) => t.consistentCases)}
${row("Test cases with exactly the expected outcome", (t) => t.exactMatches)}
${row("Rules consistent", (t) => t.rules.consistent)}
${row("Rules partially consistent", (t) => t.rules["partially-consistent"])}
${row("Rules inconsistent", (t) => t.rules.inconsistent)}
${row("Rules untested", (t) => t.rules.untested)}

The rows from "Expected failures reported as failures" to "Test cases that could not be run" keep their earlier definitions. They can be compared with the numbers for kikori 0.6.0. An expected failure counts as missed when the tool reports passed, inapplicable or untested, or could not run the test case.

The rows below them use the outcome model described under [Outcomes](#outcomes). A test case is consistent when an expected failure is reported as failed, and an expected pass or inapplicable case is reported as passed or inapplicable. An exact match needs the same outcome as expected: passed for passed and inapplicable for inapplicable.

The consistency of a rule follows the code that builds the W3C implementation tables, [act-tools](https://github.com/act-rules/act-tools) (see [Understanding ACT Consistency](https://www.w3.org/WAI/standards-guidelines/act/implementations/)). A rule is inconsistent when the tool fails an expected pass or inapplicable case. It is consistent when, in addition, the tool fails every expected failure, has a result on every test case, and reports under exactly the success criteria the rule requires. It is partially consistent when the tool fails at least one expected failure, or when it flags some case for review and reports every expected inapplicable case as passed or inapplicable. Every other rule is inconsistent. A rule is untested when the tool has no result on any of its test cases. When a rule has approved test cases, only those count, as in act-tools. Each column is rated as one procedure.

The first three columns are what everyone gets without \`--experimental\`, measured with the target level set to AAA. The default target is AA, so a call that keeps the default reports less: Level AAA criteria, and axe-core rules tagged for AAA only, are left out. The last two are measured with the experimental checks turned on (\`--experimental media,form-errors,time-limits,extra-reviews\`), which are off unless asked for. Of those checks only \`media\` and \`extra-reviews\` have ACT rules to be measured against; form errors and time limits have none, so these columns say nothing about them. \`extra-reviews\` only ever flags for review, which is why the automatic column with \`--experimental\` gains review flags and no reported failures.

An axe-core finding counts for an ACT rule when axe-core declares that its rule implements it. Three axe-core rules test what an ACT rule tests without declaring it, and are mapped by hand: \`summary-name\` to the rule about \`summary\` names (2t702h), \`list\` to the rule about required owned elements (bc4a75), and \`identical-links-same-purpose\` to the rule about links with identical names in the same context (fd3a94). axe-core already declares \`identical-links-same-purpose\` for b20e66. Before the 2t702h and bc4a75 mappings, the four failures they report were counted as missed in every column, axe-core's included. Neither of those mappings adds a false alarm or a review flag on its rule's test cases. The fd3a94 mapping does not report failures. axe-core ships \`identical-links-same-purpose\` disabled, and its check never returns a violation: differing URLs are incomplete (needs review), and the rest pass. axe-core's default run therefore still leaves every fd3a94 case untested. The table shows 0 / 0 / 0 for that column because the rule is covered, while every outcome stays untested. kikori runs the rule when the level is AAA: the rule is tagged \`wcag2aaa\`, and a run limited to tags includes a disabled rule that carries one of those tags. The benchmark asks checkAxe for AAA, so the mapping flags fd3a94 for review in kikori's columns. On this rule's test cases it flags all 8 expected failures and reports none of them as failures. It also flags Passed Examples 2, 4, 5, 6, 7 and 9, and Inapplicable Example 6, because fd3a94 allows the same name when the context differs and the axe-core rule does not look at the context. The mapping adds no false alarm, because it never reports a failure. A false alarm is a failure on a case that should pass or be inapplicable. The rule is inconsistent, not partially consistent, because that review flag on an expected inapplicable case keeps it out of the partially-consistent label.

The columns of automatic checks are fully automatic and anyone can reproduce them. The columns with a model's judgment add the step kikori is designed around: the calling model judges the criteria that need a judgment about meaning, from the evidence kikori collects.

### How the columns with a model's judgment were produced

- Claude was the judging model. Each rule was judged once, by one agent, which judged every HTML and XHTML test case of the rule. It judged ${judgedCases} test cases from ${judgedRules.length} rules.${unjudgedCases > 0 ? ` The other ${unjudgedCases} test cases of those rules are SVG or XML documents, which were not given to the model; they keep kikori's automatic outcome in the columns with a judgment.` : ""} It was given only what \`collect_evidence\` returns, including its instructions, and a screenshot of each page.
- The expected outcomes were hidden. The page titles, which give them away, were masked, and the cases were ordered by test case id.
- The judgment follows kikori's rules: a failing judgment has to point to the evidence it relies on, and the model answers unsure when the material is not enough. A fail answer counts as a reported failure, a pass or inapplicable answer as passed, and an unsure answer as flagged for review.
${evidenceCheckLine(data)}
- A model's judgment is not a deterministic computation. The same model given the same material can answer differently from one run to the next, and another model or another day will give different numbers. Read the columns with a model's judgment as the result of one measurement, not as a verdict on the rules.
- The automatic checks decide what can be decided mechanically, and anyone can reproduce those columns. What needs a judgment is left to the judgment, and "cannot judge" is a proper answer there: it stays a review item.
- The model gave a reason with each answer. The reasons are stored with the answers, and each false alarm is listed below with its reason.
${judgedWhenLine(data)}
- The judgments are in [act-judgments.json](act-judgments.json), and \`scripts/act-judge-sheet.mjs\` prepares the same material for another model or a person.
- The judgment costs some precision: the judged columns have ${judgedFalseAlarms} false alarm${judgedFalseAlarms === 1 ? "" : "s"} more than the automatic ones. Treat a judged failure as a finding to confirm, not a verdict.
- On the two rules about links with identical names, where deciding whether two destinations serve the same purpose is itself a judgment, the judgment reported ${linkRules.found} of the ${linkRules.expected} expected failures and flagged ${linkRules.flagged} for review, with ${linkRules.falseAlarm} false alarm${linkRules.falseAlarm === 1 ? "" : "s"}.
- The ${numberWord(mediaRules.rules)} rule${mediaRules.rules === 1 ? "" : "s"} about captions, audio description, transcripts and alternatives for video and audio (${mediaRules.cases} test cases) count only in the last column. They were judged from material that the experimental check \`media\` collects, including a few frames of each video. The model cannot hear the audio, so it answered unsure for many cases: of the ${mediaRules.expected} expected failures of these rules it reported ${mediaRules.found} and flagged ${mediaRules.flagged} for review, with ${mediaRules.falseAlarm} false alarm${mediaRules.falseAlarm === 1 ? "" : "s"}.

## False alarms

A false alarm is a test case that ACT expects to pass or to be inapplicable and that a column reported as a failure. The reason is the one the model gave when it answered fail. It is quoted as given and has not been corrected.

${falseAlarmRows.length === 0 ? "There are none." : `| Rule | Success criteria | Test case | Expected | Reported as a failure in | The model's reason |
|---|---|---|---|---|---|
${falseAlarmRows.join("\n")}`}

## Outcomes

Each tool gets one outcome per test case: one of the four ACT outcomes, passed, failed, inapplicable or cantTell (flagged for review), or untested.

- A finding decides first. A failure is failed, and a finding that asks for review is cantTell.
- Without a finding, the tool says whether the rule applied. For axe-core, its own results say so: a mapped rule in its passes is passed, and a rule that is only inapplicable is inapplicable. kikori's axe-core part is read the same way, from a second axe-core run limited to the mapped rules.
- For kikori's own checks, the check's own result says whether the rule applied where it can. Otherwise a small probe in \`scripts/act-benchmark.mjs\` follows the Applicability section of the ACT rule. A probe that cannot decide assumes that the rule applies, so the outcome is passed.
- A rule that the tool has no check for is untested. Earlier versions of this page counted it as passed.
- A test case that could not be run counts as untested for the consistency of a rule.

## EARL output

The benchmark can also write its results as an ACT implementation report: EARL in JSON-LD, in the [format W3C asks for](https://www.w3.org/WAI/standards-guidelines/act/report/earl/). The report of the automatic checks is published at https://kikori.dev/act-implementation-report.json.

- \`npm run benchmark:act -- --earl <file>\` writes the report next to the other results.
- \`--earl-config default\` (the default) reports the column "kikori, automatic checks": what anyone gets without a model and without \`--experimental\`, with the target level set to AAA. \`--earl-config experimental\` reports the column "kikori with \`--experimental\`, automatic checks". The columns with a model's judgment are never written as EARL.
- \`node scripts/act-benchmark.mjs --report-only --earl <file>\` writes the report again from act-results.json, without running the checks.
- Each test case has one assertion per procedure of kikori that covers its rule: the mapped axe-core rules, or one of kikori's own checks. Rules that kikori has no procedure for are left out.
- The report holds the tool's name and version and the outcomes, and no date. The same results always give the same file.

## Method and limits

- Only rules that map to a WCAG success criterion for conformance are evaluated. ${data.skipped.noCriterion} test cases belong to rules without one and are skipped. Test cases that are SVG or XML documents are run like the HTML pages.
- Results are matched by rule. A finding counts for a rule only when it comes from a check that implements that rule: for axe-core, the rules that list the ACT rule in their own metadata; for kikori's own checks, the mapping in \`scripts/act-benchmark.mjs\`.
- "axe-core alone" is axe-core as shipped, with its default rules. kikori runs axe-core with a few experimental rules enabled and adds its own checks.
- A tool with no check for a rule gets the outcome untested on that rule's test cases. In the rows comparable with earlier results, it misses every expected failure.
- Precision is the share of reported failures that were expected. Recall is the share of expected failures that were reported as failures.
- The pages are served from a local HTTP server rather than over HTTPS from www.w3.org.
- An inapplicable outcome that comes from axe-core says that the axe-core rule did not apply. An axe-core rule can apply to fewer elements than the ACT rule it is mapped to, so a page can be inapplicable for axe-core and still fail the ACT rule. ${inapplicableFailuresText(data)}
- kikori only loads resources from hosts it is allowed to open. The benchmark allows 127.0.0.1, w3.org, www.w3.org, github.com, fonts.googleapis.com and fonts.gstatic.com. fonts.googleapis.com and fonts.gstatic.com are allowed so that icon fonts load, including the search icon on 2ee8b8 Passed Example 6: a button named "Find" draws that icon with a font from fonts.googleapis.com, and without the font the word "search" shows as text, which makes axe-core's \`label-content-name-mismatch\` fail the case. Resources from other hosts are not loaded. In this run the automatic checks have ${alarms(k.falseAlarm)}, and the automatic checks with \`--experimental\` have ${alarms(e.falseAlarm)}.
- W3C builds its list of ACT implementations from the reports that tool makers publish, and does not verify them. The report states the outcomes on these test cases and nothing more.
- These are measurements on the ACT test cases. They do not show that any page conforms to WCAG.
- The ACT rules mostly cover what can be checked from a page's markup. Checks that kikori performs by operating the page, such as reflow, text spacing after an override, hover content or comparisons between pages, have few or no ACT rules and are barely measured here.

## Per rule

Each cell gives failures found / flagged for review / false alarms. A dash means the rule is not covered. The column "kikori consistency" gives the consistency of the rule for kikori's automatic checks, as described above ("partial" means partially consistent).

| Rule | Success criteria | Expected failures | axe-core alone | kikori, automatic | kikori consistency | kikori with judgment | \`--experimental\`, automatic | \`--experimental\` with judgment |
|---|---|---|---|---|---|---|---|---|
${rows.join("\n")}
`;
}
