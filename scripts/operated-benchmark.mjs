// Runs axe-core on its own and kikori against test pages that can only be judged by operating the page:
// resizing it, widening text spacing, pressing Tab, hovering, submitting a form, letting time pass.
//
//   npm run benchmark:operated -- [--out <dir>] [--case <id-prefix>] [--jobs <n>] [--verbose]
//   node scripts/operated-benchmark.mjs --report-only     rewrite the Markdown page from the existing JSON
//
// The pages are in benchmarks/operated/cases and are listed, with the expected outcome of each, in
// benchmarks/operated/manifest-*.json. They were written for this benchmark from the text of WCAG 2.2,
// by an author who did not see kikori's code. They are served from a local HTTP server.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
// A value that is missing, or that is the next option, is a mistake: a trailing "--out" or "--out --verbose" would write
// the results somewhere else than asked. This script stays self-contained (a test copies it alone), so the reader is
// written out here rather than shared with act-benchmark.mjs.
const option = (name, fallback) => {
  if (!args.includes(name)) return fallback;
  const value = args[args.indexOf(name) + 1];
  if (value === undefined || value.startsWith("--")) throw new Error(`${name} needs a value.`);
  return value;
};
const out = path.resolve(option("--out", "docs"));
const only = option("--case", null);
const jobs = Number(option("--jobs", "3"));
if (!Number.isInteger(jobs) || jobs < 1 || jobs > 32) throw new Error(`--jobs must be a whole number from 1 to 32, not ${option("--jobs", "3")}.`);
// A run of some cases is partial. Writing it to docs/ would replace the published results with it.
if (only !== null && !args.includes("--out")) throw new Error("--case runs some cases only. Give --out <dir> as well, so that the results in docs/ are not overwritten by a partial run.");
// Made before the measurement, so that a missing folder does not lose a finished run.
mkdirSync(out, { recursive: true });
const verbose = args.includes("--verbose");
// The pathname of a URL keeps spaces and Japanese characters percent-encoded, and starts with a slash
// on Windows, so it cannot be used as a file path. fileURLToPath turns the URL into a real path.
// path.resolve で末尾の区切りを取り除く。fileURLToPath の戻りは末尾に区切りが残り、
// サーバーの「root の中だけ出す」照合 (root + path.sep との前方一致) が常に外れてしまう。
const root = path.resolve(fileURLToPath(new URL("../benchmarks/operated/", import.meta.url)));

if (args.includes("--report-only")) {
  const existing = JSON.parse(readFileSync(path.join(out, "operated-results.json"), "utf8"));
  // Results written before not_checked and inapplicable were counted apart have them as "none". Read them again from the
  // status, and count the totals again, so that the page does not show a criterion kikori did not check as "nothing (right)".
  for (const entry of existing.cases) {
    for (const tool of ["kikori", "experimental"]) {
      const result = entry[tool];
      if (result?.outcome === "none" && (result.status === "not_checked" || result.status === "inapplicable")) result.outcome = result.status;
    }
  }
  existing.totals = totals(existing.cases.filter((entry) => !entry.disputed));
  writeFileSync(path.join(out, "operated-results.md"), report(existing));
  process.exit(0);
}

const cases = readdirSync(root)
  .filter((name) => /^manifest-.*\.json$/.test(name))
  .sort()
  .flatMap((name) => JSON.parse(readFileSync(path.join(root, name), "utf8")).map((entry) => ({ ...entry, set: name.replace(/^manifest-|\.json$/g, "") })))
  .filter((entry) => !only || entry.id.startsWith(only));
for (const entry of cases) {
  if (!existsSync(path.join(root, entry.file))) throw new Error(`missing file for ${entry.id}: ${entry.file}`);
  if (!["fail", "pass"].includes(entry.expected)) throw new Error(`bad expected outcome for ${entry.id}`);
}

const dist = new URL("../dist/src/", import.meta.url);
const load = (file) => import(new URL(file, dist).href);
const { configure, parseArgs } = await load("config.js");
const { useDesktop } = await load("desktop.js");
const { packageVersion } = await load("install.js");
const { auditPage } = await import(new URL("../packages/core/src/web/checks/audit.js", dist).href);
const { EXPERIMENTAL } = await import(new URL("../packages/core/src/web/settings.js", dist).href);
const { chromium } = await import("playwright");
useDesktop();
const axe = require("axe-core");
const axeSource = readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");

const TYPES = { ".html": "text/html; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".wav": "audio/wav", ".css": "text/css", ".js": "text/javascript" };
const server = createServer((request, response) => {
  // Only regular files inside root are served. A folder, a sibling folder whose name starts with the
  // same letters as root, or a malformed escape answers 404 instead of throwing and ending the run.
  let file;
  try {
    file = path.join(root, decodeURIComponent(new URL(request.url, "http://localhost").pathname));
  } catch {
    response.writeHead(404).end();
    return;
  }
  if (!file.startsWith(root + path.sep) || !existsSync(file) || !statSync(file).isFile()) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;

// The settings start from kikori's defaults, not from the KIKORI_* variables of the shell that runs the benchmark,
// so that a login state, a folder for records or experimental checks of the developer do not change the results.
const settings = { ...parseArgs([], {}).settings, lang: "en", allowedHosts: ["127.0.0.1"], allowedFrameHosts: ["self"] };
// The experimental checks of the second kikori column. site-scope adds tools, not a check. flashes is no longer
// experimental: the flash check runs by default and naming it changes nothing. states is no longer experimental
// either: it runs when kikori is started with --states. The column turns it on as well, and the report says so.
const experimentalChecks = EXPERIMENTAL.filter((name) => !["site-scope", "flashes", "states"].includes(name));
const optionalChecks = ["states"];

/** axe-core as shipped, with its default rules. A rule counts for a criterion when its tags name it. */
const browser = await chromium.launch();
async function axeAlone(url, criterion) {
  const tag = `wcag${criterion.replaceAll(".", "")}`;
  const page = await browser.newPage();
  try {
    await page.goto(url, { waitUntil: "load", timeout: 30_000 });
    await page.addScriptTag({ content: axeSource });
    const result = await page.evaluate(() => window.axe.run(document, { resultTypes: ["violations", "incomplete"] }));
    const hit = (list) => list.filter((rule) => rule.tags.includes(tag)).map((rule) => rule.id);
    const failed = hit(result.violations);
    const flagged = hit(result.incomplete);
    return { outcome: failed.length > 0 ? "fail" : flagged.length > 0 ? "review" : "none", rules: failed.length > 0 ? failed : flagged };
  } catch (error) {
    return { outcome: "error", note: String(error.message ?? error).slice(0, 200) };
  } finally {
    await page.close();
  }
}

/** kikori's audit_page, read for one criterion. */
async function kikori(url, entry) {
  try {
    const result = await auditPage({ url, level: entry.level === "AAA" ? "AAA" : "AA", wcag: "2.2" });
    const row = [...result.criteria, ...result.beyondTarget].find((candidate) => candidate.id === entry.criterion);
    if (!row) return { outcome: "error", note: "criterion not in the result" };
    const findings = result.results.flatMap((check) => check.findings ?? []).filter((finding) => finding.sc?.id === entry.criterion);
    const first = findings.find((finding) => finding.severity === "fail") ?? findings[0];
    return {
      status: row.status,
      // not_checked (not looked at) and inapplicable (said not to apply) are counted apart from none (looked and found nothing),
      // so that a criterion kikori did not check is not shown as "nothing (right)".
      outcome:
        row.status === "fail"
          ? "fail"
          : row.status === "review"
            ? "review"
            : row.status === "needs_judgment"
              ? "judgment"
              : row.status === "not_checked"
                ? "not_checked"
                : row.status === "inapplicable"
                  ? "inapplicable"
                  : "none",
      checkedBy: row.checkedBy,
      seconds: Math.round(result.durationMs / 100) / 10,
      finding: first ? { severity: first.severity, selector: first.selector, message: first.message } : undefined,
      notes: result.notes?.length ? result.notes : undefined,
    };
  } catch (error) {
    return { outcome: "error", note: String(error.message ?? error).slice(0, 200) };
  }
}

async function pool(items, worker) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(jobs, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await worker(items[index], index);
      }
    }),
  );
  return results;
}

const started = new Date();
// Each segment of the file's path is encoded, so that a "#", "?" or "%" in a name stays part of the path.
const rows = cases.map((entry) => ({ ...entry, url: `${base}/${entry.file.split("/").map(encodeURIComponent).join("/")}` }));

const axeResults = await pool(rows, (entry) => axeAlone(entry.url, entry.criterion));
await browser.close();

// The settings are process-wide, so the two kikori configurations run one after the other.
configure({ ...settings, experimental: [] });
const defaultResults = await pool(rows, async (entry, index) => {
  const result = await kikori(entry.url, entry);
  if (verbose) console.error(`default ${index + 1}/${rows.length} ${entry.id} ${entry.expected} -> ${result.outcome}`);
  return result;
});
configure({ ...settings, experimental: [...experimentalChecks, ...optionalChecks] });
const experimentalResults = await pool(rows, async (entry, index) => {
  const result = await kikori(entry.url, entry);
  if (verbose) console.error(`experimental ${index + 1}/${rows.length} ${entry.id} ${entry.expected} -> ${result.outcome}`);
  return result;
});
server.close();

const data = {
  generated: started.toISOString().slice(0, 10),
  kikori: packageVersion(),
  axeCore: axe.version,
  experimental: experimentalChecks,
  // Checks that are not experimental but run only when asked, turned on for the experimental column too.
  optional: optionalChecks,
  // Kept so that --report-only describes the run as it was measured.
  jobs,
  cases: rows.map(({ url: _url, ...entry }, index) => ({ ...entry, axe: axeResults[index], kikori: defaultResults[index], experimental: experimentalResults[index] })),
};
// Pages whose expected outcome reviewers can disagree on are listed, but left out of the totals.
data.totals = totals(data.cases.filter((entry) => !entry.disputed));
data.timing = timing(data.cases);
writeFileSync(path.join(out, "operated-results.json"), `${JSON.stringify(data, null, 2)}\n`);
writeFileSync(path.join(out, "operated-results.md"), report(data));
console.log(JSON.stringify(data.totals, null, 2));
process.exit(0);

/**
 * The time line of the report. A result written before the number of pages audited at the same time was recorded
 * does not have it, and the line says so instead of giving the default of this script.
 */
function timingLine(timing, concurrent) {
  const part = (name, t) => (t ? `${name}: median ${t.median} s, longest ${t.max} s` : `${name}: not recorded`);
  const together =
    typeof concurrent === "number"
      ? `${concurrent} page${concurrent === 1 ? " was" : "s were"} audited at the same time, so a page audited alone can take less.`
      : "How many pages were audited at the same time was not recorded.";
  return `Time for one \`audit_page\` call, in seconds (${part("kikori", timing?.kikori)}; ${part("kikori + experimental checks", timing?.experimental)}). ${together}`;
}

/** Counts per tool. On a page expected to fail: reported, flagged for review, asked for a judgment, not checked, or missed. */
function totals(list) {
  const count = (tool, subset) => {
    const failing = subset.filter((entry) => entry.expected === "fail");
    const passing = subset.filter((entry) => entry.expected === "pass");
    const of = (group, outcome) => group.filter((entry) => entry[tool].outcome === outcome).length;
    return {
      expectedFail: failing.length,
      reported: of(failing, "fail"),
      flagged: of(failing, "review"),
      judgment: of(failing, "judgment"),
      missed: of(failing, "none") + of(failing, "inapplicable"),
      notChecked: of(failing, "not_checked"),
      expectedPass: passing.length,
      falseAlarms: of(passing, "fail"),
      flaggedOnPass: of(passing, "review"),
      judgmentOnPass: of(passing, "judgment"),
      quiet: of(passing, "none"),
      notCheckedOnPass: of(passing, "not_checked"),
      inapplicableOnPass: of(passing, "inapplicable"),
      errors: of(subset, "error"),
    };
  };
  const tools = ["axe", "kikori", "experimental"];
  const criteria = [...new Set(list.map((entry) => entry.criterion))];
  return {
    all: Object.fromEntries(tools.map((tool) => [tool, count(tool, list)])),
    byCriterion: Object.fromEntries(criteria.map((criterion) => [criterion, Object.fromEntries(tools.map((tool) => [tool, count(tool, list.filter((entry) => entry.criterion === criterion))]))])),
  };
}

/** How long one audit_page call took, per configuration, over every page that finished. */
function timing(list) {
  const of = (tool) => {
    const seconds = list.map((entry) => entry[tool].seconds).filter((value) => typeof value === "number").sort((a, b) => a - b);
    if (seconds.length === 0) return null;
    const middle = Math.floor(seconds.length / 2);
    const median = seconds.length % 2 === 1 ? seconds[middle] : Math.round(((seconds[middle - 1] + seconds[middle]) / 2) * 10) / 10;
    return { pages: seconds.length, median, max: seconds[seconds.length - 1] };
  };
  return { kikori: of("kikori"), experimental: of("experimental") };
}

/** Which checks the column "kikori + experimental checks" turned on, as the results record them. */
function experimentalLine(data) {
  const listed = data.experimental ?? [];
  // Results written before states and flashes stopped being experimental list them with the experimental checks.
  const checks = listed.filter((name) => !["site-scope", "flashes", "states"].includes(name));
  const states = listed.includes("states") || (data.optional ?? []).includes("states");
  if (checks.length === 0 && !states) return 'Which checks the column "kikori + experimental checks" turned on was not recorded.';
  const names = checks.map((name) => `\`${name}\``);
  const joined = names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  const statesText = states ? `${checks.length > 0 ? ", and" : ""} the check \`states\`, which is not experimental but runs only when kikori is started with \`--states\`` : "";
  return `The column "kikori + experimental checks" turns on ${checks.length > 0 ? `the experimental checks ${joined}` : ""}${statesText}. The flash check (2.3.1) runs in both kikori columns, because it runs by default.`;
}

function report(data) {
  const TOOLS = [
    ["axe", "axe-core alone"],
    ["kikori", "kikori"],
    ["experimental", "kikori + experimental checks"],
  ];
  const label = { fail: "reported", review: "flagged", judgment: "asks for a judgment", none: "nothing", not_checked: "not checked", inapplicable: "said it does not apply", error: "error" };
  // "not checked" claims nothing, so it is never right or missed. "does not apply" on a page expected to fail is a missed failure;
  // on a page expected to pass it is not counted as right, because the criterion does apply there.
  const verdict = (entry, tool) => {
    const outcome = entry[tool].outcome;
    if (outcome === "error") return "error";
    if (entry.expected === "fail") return outcome === "fail" ? "right" : outcome === "none" || outcome === "inapplicable" ? "missed" : "left open";
    return outcome === "fail" ? "false alarm" : outcome === "none" ? "right" : "left open";
  };
  // Only the two outcomes that are wrong stand out, so that they can be found by scanning.
  const cell = (entry, tool) => {
    const word = verdict(entry, tool);
    const shown = word === "missed" || word === "false alarm" || word === "error" ? `**${word}**` : word;
    return `${label[entry[tool].outcome]} (${shown})`;
  };
  const percent = (count, all) => (all === 0 ? "–" : `${((count / all) * 100).toFixed(1)}%`);
  const all = data.totals.all;
  const fail = all.kikori.expectedFail;
  const pass = all.kikori.expectedPass;
  const counted = data.cases.filter((entry) => !entry.disputed);
  const disputed = data.cases.filter((entry) => entry.disputed);
  const criteria = Object.keys(data.totals.byCriterion).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  const levelOf = (criterion) => data.cases.find((entry) => entry.criterion === criterion).level;
  const surfaced = (t) => t.reported + t.flagged;
  const wrong = counted.filter((entry) => TOOLS.slice(1).some(([tool]) => ["missed", "false alarm", "error"].includes(verdict(entry, tool))));
  const row = (entry) => `| [${entry.id}](../benchmarks/operated/${entry.file}): ${entry.title} | ${entry.expected} | ${TOOLS.map(([tool]) => cell(entry, tool)).join(" | ")} |`;
  const pageHead = `| Page | Expected | ${TOOLS.map(([, name]) => name).join(" | ")} |\n|---|---|---|---|---|`;
  return `# Pages that have to be operated

Measured on ${data.generated} with kikori ${data.kikori} and axe-core ${data.axeCore}.

The ACT Rules test cases can mostly be answered by reading a page's markup. These ${data.cases.length} pages cannot. Each one has to be resized, tabbed through, hovered, submitted or left alone for a while before it shows whether it meets its success criterion.

The pages were written for this benchmark, from the text of WCAG 2.2. They were written by AI agents that were not shown kikori's code, and the expected outcomes were fixed before kikori was run on them. They are still pages made by the same project as the tool, so this is weaker evidence than the ACT Rules, which a W3C group maintains. The pages are in [benchmarks/operated/cases](../benchmarks/operated/cases), and every result is listed below.

The axe-core column is axe-core as shipped, run on its own with its default rules; a rule counts for a criterion when its tags name it. kikori runs axe-core as part of its own audit too, but with the rules tagged for the target level and a few experimental rules turned on, so the column is close to the axe-core part of kikori's audit without being the same. Most of the difference between the columns is what operating the page adds. The pages were chosen because they cannot be judged without operating them, so axe-core finding almost nothing here says nothing about how axe-core does on other pages.

## Totals

${fail} pages are expected to fail their criterion and ${pass} are expected to pass it. ${disputed.length} more pages, listed under [Disputed pages](#disputed-pages), are left out of the counts because reviewers can disagree on their expected outcome. The percentages are of the ${fail} pages expected to fail, except for false alarms.

| | Reported as failing | Reported or flagged | Asks for a judgment | Not checked | Missed | False alarms (of ${pass}) | Not checked or "does not apply" on pages expected to pass | Errors (of ${fail + pass}) |
|---|---|---|---|---|---|---|---|---|
${TOOLS.map(([tool, name]) => {
  const t = all[tool];
  return `| ${name} | ${t.reported} (${percent(t.reported, fail)}) | ${surfaced(t)} (${percent(surfaced(t), fail)}) | ${t.judgment} (${percent(t.judgment, fail)}) | ${t.notChecked} (${percent(t.notChecked, fail)}) | ${t.missed} (${percent(t.missed, fail)}) | ${t.falseAlarms} | ${(t.notCheckedOnPass ?? 0) + (t.inapplicableOnPass ?? 0)} | ${t.errors ?? 0} |`;
}).join("\n")}

${experimentalLine(data)}

${timingLine(data.timing, data.jobs)}

"Flagged" means the tool pointed at the place and left the decision to a person. "Asks for a judgment" means kikori found no failure by itself and returned the criterion as \`needs_judgment\`, which hands the page to a model or a person without pointing at a place. "Not checked" means kikori returned the criterion as \`not_checked\`: it did not look, so it claims nothing. None of the three counts as right or wrong. "Errors" are pages the tool could not audit; they are counted in no other column. A criterion returned as \`inapplicable\` on a page expected to fail is counted as missed, and on a page expected to pass it is not counted as right. The model's judgment was not measured here.

## By success criterion

Each cell gives the pages expected to fail that the tool reported or flagged, out of those expected to fail. "Missed" and "False alarms" are for kikori with the experimental checks. A page expected to fail that is neither found nor missed is one where kikori asked for a judgment or did not check the criterion.

| Success criterion | Level | ${TOOLS.map(([, name]) => name).join(" | ")} | Missed | False alarms |
|---|---|---|---|---|---|---|
${criteria
  .map((criterion) => {
    const t = data.totals.byCriterion[criterion];
    const missed = t.experimental.missed;
    return `| ${criterion} | ${levelOf(criterion)} | ${TOOLS.map(([tool]) => `${surfaced(t[tool])} of ${t[tool].expectedFail}`).join(" | ")} | ${missed > 0 ? `**${missed}**` : "0"} | ${t.experimental.falseAlarms > 0 ? `**${t.experimental.falseAlarms}**` : "0"} |`;
  })
  .join("\n")}

## Missed pages and false alarms

The ${wrong.length} counted pages where kikori, with or without the experimental checks, missed a failure, reported one that is not there, or could not audit the page (error).

${pageHead}
${wrong.map(row).join("\n")}

## Disputed pages

These pages are not counted. Their results are listed under [Every page](#every-page).

| Page | Expected | Why it is disputed |
|---|---|---|
${disputed.map((entry) => `| [${entry.id}](../benchmarks/operated/${entry.file}): ${entry.title} | ${entry.expected} | ${entry.disputed} |`).join("\n")}

## Every page

In the order of the success criteria. Only "missed", "false alarm" and "error" are in bold.

${pageHead}
${[...data.cases]
  .sort((a, b) => a.criterion.localeCompare(b.criterion, "en", { numeric: true }) || a.id.localeCompare(b.id))
  .map((entry) => (entry.disputed ? row(entry).replace(/: ([^|]*) \|/, ": $1 (disputed) |") : row(entry)))
  .join("\n")}

## Reproduce

\`\`\`sh
npm run benchmark:operated
\`\`\`
`;
}
