// Copies the numbers the site shows out of kikori's own result files, so that no number on the
// site is typed by hand.
//
//   node scripts/import-data.mjs --act <act-results.json> --sites <site-results.json> --example <dir> --kikori <version>
//
// --act      docs/act-results.json on kikori's main branch (`npm run benchmark:act`)
// --sites    site-results.json written by kikori's live-page benchmark
// --example  a directory holding what audit_page and collect_evidence returned for the example
//            page: audit-{before,after}-{en,ja}.json and evidence-before-{en,ja}.json. Pass --kikori with the
//            version that was used.
//
// --tokens   a directory holding what `claude -p ... --output-format json` printed for each measured
//            session, named {before,after}-{checks,whole}-<n>.json. Pass --kikori and --claude-code
//            with the versions that were used.
//
// --models   summary.json of the comparison of models on the ACT test cases that need a judgment: per model, the
//            answers counted against the expected outcomes and the cost at list price. The day, the versions and
//            the effort setting are in the file.
//
// --operated  kikori's directory holding docs/operated-results.json and benchmarks/operated
//             (`npm run benchmark:operated`). The test pages are copied into public/benchmarks/operated,
//             so that each result on the site links to the page it was measured on.
//
// --act-report  the ACT implementation report that kikori's ACT benchmark writes with --earl
//               (`node scripts/act-benchmark.mjs --report-only --earl <file>`). It is copied as it is to
//               public/act-implementation-report.json. W3C downloads it from that address every day,
//               so the address must not change.
//
// Each option is optional; only the files that are given are rewritten.
import { cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
// Checked before anything is written, so that a missing flag leaves every data file as it was.
if (option("--example") && !option("--kikori")) throw new Error("--example needs --kikori <version>, the kikori version the example was audited with");
const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const write = (name, data) => {
  writeFileSync(new URL(`../src/data/${name}`, import.meta.url), `${JSON.stringify(data, null, 2)}\n`);
  console.log(`wrote src/data/${name}`);
};
const percent = (share) => Math.round(share * 1000) / 10;

const act = option("--act");
if (act) {
  const source = read(act);
  const column = (key) => {
    const c = source.overall[key];
    if (!c) throw new Error(`act-results.json has no column ${key}`);
    return {
      found: c.found,
      flagged: c.flagged,
      missed: c.missed,
      falseAlarms: c.falseAlarm,
      precision: percent(c.precision),
      recall: percent(c.recall),
      surfaced: percent(c.surfaced),
      consistent: c.consistentCases,
    };
  };
  // A false alarm is a test case that ACT expects to pass or to be inapplicable and that a column reported as a failure.
  const outcomeKeys = { axe: "axe", kikori: "kikori", judged: "withJudgment", kikoriExperimental: "experimental", judgedExperimental: "experimentalWithJudgment" };
  const falseAlarms = source.rules.flatMap((rule) =>
    rule.cases
      .filter((each) => each.expected !== "failed")
      .map((each) => ({
        rule: rule.id,
        name: rule.name,
        criteria: rule.criteria,
        title: each.title,
        url: each.url,
        expected: each.expected,
        reason: each.judgment?.reason ?? null,
        columns: Object.entries(outcomeKeys)
          .filter(([key]) => each[key] === "failed")
          .map(([, column]) => column),
      }))
      .filter((each) => each.columns.length > 0),
  );
  write("act.json", {
    generated: source.generated,
    kikori: source.kikori,
    axeCore: source.axeCore,
    testcases: source.testcases,
    rules: source.rules.length,
    expectedFailures: source.overall.axe.expectedFailures,
    columns: Object.fromEntries(Object.keys(source.overall).map((key) => [key, column(key)])),
    falseAlarms,
  });
  // How many of the expected failures each tool reported or flagged, by rule and by WCAG guideline. A rule that maps to
  // several success criteria is counted under the first of them. In files of their own: only two pages show them.
  const COLUMNS = ["axe", "kikori", "judged", "judgedExperimental"];
  const spotted = (cases, key) => cases.filter((each) => ["failed", "cantTell"].includes(each[key])).length;
  const rules = source.rules
    .map(({ id, name, criteria, cases }) => {
      const expected = cases.filter((each) => each.expected === "failed");
      return { id, name, criteria, expected: expected.length, found: Object.fromEntries(COLUMNS.map((key) => [outcomeKeys[key], spotted(expected, key)])) };
    })
    .filter((rule) => rule.expected > 0);
  const byNumber = (a, b) => a.localeCompare(b, "en", { numeric: true });
  const guidelineOf = (rule) => rule.criteria[0].split(".").slice(0, 2).join(".");
  const guidelines = [...new Set(rules.map(guidelineOf))].sort(byNumber).map((id) => {
    const own = rules.filter((rule) => guidelineOf(rule) === id);
    const sum = (value) => own.reduce((total, rule) => total + value(rule), 0);
    return { id, expected: sum((rule) => rule.expected), found: Object.fromEntries(COLUMNS.map((key) => [outcomeKeys[key], sum((rule) => rule.found[outcomeKeys[key]])])) };
  });
  for (const key of COLUMNS) {
    const total = guidelines.reduce((sum, each) => sum + each.found[outcomeKeys[key]], 0);
    const overall = source.overall[{ judged: "withJudgment", judgedExperimental: "experimentalWithJudgment" }[key] ?? key];
    if (total !== overall.found + overall.flagged) throw new Error(`the rules add up to ${total} for ${key}, the overall result says ${overall.found + overall.flagged}`);
  }
  write("act-guidelines.json", guidelines);
  write("act-rules.json", rules.sort((a, b) => byNumber(a.criteria[0], b.criteria[0])));
}

const sites = option("--sites");
if (sites) {
  const source = read(sites);
  write("sites.json", {
    generated: source.generated,
    kikori: source.kikori,
    chromium: source.chromium,
    node: source.node,
    machine: source.machine,
    runsPerPage: source.runsPerPage,
    totals: source.totals,
    groups: source.groups.map((group) => ({
      group: group.group,
      about: group.about,
      pages: group.pages.map((page) => ({
        name: page.name,
        url: page.url,
        completed: page.completed,
        runs: page.runs.length,
        medianMs: page.medianMs,
        slowestMs: page.slowestMs,
        peakMemoryMb: page.peakMemoryMb,
        counts: page.counts,
        unfinished: page.unfinishedChecks.length,
        stable: page.unstable.length === 0,
      })),
    })),
  });
}

const example = option("--example");
if (example) {
  // Which criterion row, which check's finding and which evidence item are shown in full.
  const SAMPLE = { row: "1.4.10", check: "reflow", evidence: "1.3.1" };
  const STATUSES = ["fail", "review", "needs_judgment", "no_issue_found", "inapplicable", "not_checked"];
  const load = (name) => read(path.join(example, name));
  const kikori = option("--kikori");
  const out = { generated: new Date().toISOString().slice(0, 10), kikori };
  const statuses = { ...out };
  for (const lang of ["en", "ja"]) {
    const before = load(`audit-before-${lang}.json`);
    const after = load(`audit-after-${lang}.json`);
    const evidence = load(`evidence-before-${lang}.json`);
    const afterStatus = new Map(after.audit.criteria.map((row) => [row.id, row.status]));
    const findings = before.audit.results.flatMap((result) => result.findings.map((finding) => ({ ...finding, check: result.check })));
    const strip = ({ check: _check, ...finding }) => finding;
    out.coreVersion = before.audit.coreVersion;
    out.urls = { before: before.audit.url, after: after.audit.url };
    // The status of every criterion on both pages, in the order kikori returns them. The woodpile shows these.
    statuses[lang] = before.audit.criteria.map((row) => {
      const fixed = after.audit.criteria.find((each) => each.id === row.id);
      if (!fixed) throw new Error(`audit-after-${lang}.json has no criterion ${row.id}`);
      const { id, name, level } = row;
      return { id, name, level, before: { status: row.status, fail: row.fail }, after: { status: fixed.status, fail: fixed.fail } };
    });
    out[lang] = {
      target: before.audit.target,
      // Each language was audited on its own, so each page shows its own time.
      seconds: { before: before.seconds, after: after.seconds },
      explanation: { before: before.audit.conformance.explanation, after: after.audit.conformance.explanation },
      counts: Object.fromEntries(
        ["before", "after"].map((state) => [state, Object.fromEntries(STATUSES.map((status) => [status, (state === "before" ? before : after).audit.conformance.counts[status] ?? 0]))]),
      ),
      findings: { before: before.audit.summary, after: after.audit.summary },
      // Every criterion that failed on the page with barriers, with the first finding as an example.
      failed: before.audit.criteria
        .filter((row) => row.status === "fail")
        .map((row) => {
          const own = findings.filter((finding) => finding.sc.id === row.id && finding.severity === "fail");
          return {
            id: row.id,
            name: row.name,
            level: row.level,
            count: row.fail,
            checkedBy: row.checkedBy,
            after: afterStatus.get(row.id) ?? null,
            ...(own[0] ? { example: { selector: own[0].selector, message: own[0].message } } : {}),
            ...(row.note ? { note: row.note } : {}),
          };
        }),
      // The criteria that still fail on the page with the barriers fixed.
      // `since` is the WCAG version that added the criterion, taken from a finding; null when no finding names it.
      afterFailed: after.audit.criteria
        .filter((row) => row.status === "fail")
        .map((row) => ({
          id: row.id,
          name: row.name,
          level: row.level,
          count: row.fail,
          since: after.audit.results.flatMap((result) => result.findings).find((finding) => finding.sc.id === row.id)?.sc.since ?? null,
        })),
      // One row of `criteria` and one finding, as they are returned.
      row: before.audit.criteria.find((row) => row.id === SAMPLE.row),
      finding: strip(findings.find((finding) => finding.check === SAMPLE.check && finding.severity === "fail")),
      // One item of what collect_evidence returns. The long note inside the evidence is left out.
      evidence: (() => {
        const item = evidence.items.find((each) => each.id === SAMPLE.evidence);
        const { note: _note, ...material } = item.evidence;
        return { ...item, evidence: material };
      })(),
    };
  }
  write("example.json", out);
  // In a file of its own, because the home page needs only this part.
  write("statuses.json", statuses);
}

const tokens = option("--tokens");
if (tokens) {
  const median = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : Math.round((sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2);
  };
  const spread = (values) => ({ median: median(values), min: Math.min(...values), max: Math.max(...values) });
  const cases = [];
  const models = new Set();
  for (const page of ["before", "after"]) {
    for (const task of ["checks", "whole"]) {
      const runs = readdirSync(tokens)
        .filter((file) => new RegExp(`^${page}-${task}-\\d+\\.json$`).test(file))
        .sort()
        .map((file) => read(path.join(tokens, file)))
        // A session that did not end normally, or that was refused a tool, is not a measurement.
        .filter((run) => run.subtype === "success" && run.permission_denials.length === 0)
        .map((run) => {
          for (const model of Object.keys(run.modelUsage)) models.add(model);
          const u = run.usage;
          return {
            input: u.input_tokens + u.cache_creation_input_tokens + u.cache_read_input_tokens,
            cacheRead: u.cache_read_input_tokens,
            output: u.output_tokens,
            turns: run.num_turns,
            seconds: Math.round(run.duration_ms / 1000),
            costUsd: Math.round(run.total_cost_usd * 100) / 100,
          };
        });
      if (runs.length === 0) continue;
      const of = (key) => spread(runs.map((run) => run[key]));
      cases.push({ page, task, runs: runs.length, input: of("input"), cacheRead: of("cacheRead"), output: of("output"), turns: of("turns"), seconds: of("seconds"), costUsd: of("costUsd") });
    }
  }
  write("tokens.json", { generated: new Date().toISOString().slice(0, 10), kikori: option("--kikori"), claudeCode: option("--claude-code"), models: [...models], cases });
}

const models = option("--models");
if (models) {
  const source = read(models);
  // claude-haiku-5-5 is shown as Claude Haiku 5.5.
  const nameOf = (id) => {
    const [, family, major, minor] = /^([a-z]+)-(\d+)-(\d+)$/.exec(id) ?? [];
    if (!family) throw new Error(`${models}: unexpected model name ${id}`);
    return `Claude ${family[0].toUpperCase()}${family.slice(1)} ${major}.${minor}`;
  };
  const entries = Object.entries(source.models);
  const [, { cases, expectedFailures }] = entries[0];
  write("models.json", {
    generated: source.date,
    kikori: source.kikori,
    claudeCode: source.claudeCode,
    effort: source.effort,
    cases,
    expectedFailures,
    models: entries.map(([id, m]) => {
      // Every test case is in exactly one of the counts, and every model answered the same ones.
      const failures = m.reported + m.flagged + m.missed;
      if (failures !== expectedFailures || failures + m.falseAlarms + m.flaggedOk + m.correctOk !== cases || m.agree !== m.reported + m.correctOk) {
        throw new Error(`${models}: the counts of ${id} do not add up to ${cases} test cases, ${expectedFailures} of them failures`);
      }
      return {
        id: `claude-${id}`,
        name: nameOf(id),
        agree: m.agree,
        reported: m.reported,
        flagged: m.flagged,
        missed: m.missed,
        falseAlarms: m.falseAlarms,
        flaggedOk: m.flaggedOk,
        unknownEvidence: m.evidence["not-in-material"] ?? 0,
        costUsd: Math.round(m.cost * 100) / 100,
      };
    }),
  });
}

const actReport = option("--act-report");
if (actReport) {
  const text = readFileSync(actReport, "utf8");
  const report = JSON.parse(text);
  const assertor = report["@graph"]?.find((node) => node["@type"] === "Assertor");
  const subjects = report["@graph"]?.filter((node) => node["@type"] === "TestSubject") ?? [];
  if (!report["@context"] || !assertor?.release?.revision || subjects.length === 0) throw new Error(`${actReport} is not an ACT implementation report`);
  writeFileSync(new URL("../public/act-implementation-report.json", import.meta.url), text);
  console.log(`wrote public/act-implementation-report.json (kikori ${assertor.release.revision}, ${subjects.length} test cases)`);
}

const operated = option("--operated");
if (operated) {
  const source = read(path.join(operated, "docs/operated-results.json"));
  const TOOLS = ["axe", "kikori", "experimental"];
  // The counts are kikori's own (`totals`), which leave the disputed pages out. Shares are worked out on the page.
  const counts = (entry) => ({
    reported: entry.reported,
    flagged: entry.flagged,
    judgment: entry.judgment,
    notChecked: entry.notChecked,
    missed: entry.missed,
    falseAlarms: entry.falseAlarms,
  });
  const all = source.totals.all;
  const criteria = Object.keys(source.totals.byCriterion).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  write("operated.json", {
    generated: source.generated,
    kikori: source.kikori,
    axeCore: source.axeCore,
    pages: source.cases.length,
    expectedFail: all.axe.expectedFail,
    expectedPass: all.axe.expectedPass,
    disputed: source.cases.filter((entry) => entry.disputed).length,
    columns: Object.fromEntries(TOOLS.map((tool) => [tool, counts(all[tool])])),
    criteria: criteria.map((id) => {
      const entry = source.totals.byCriterion[id];
      return {
        id,
        level: source.cases.find((each) => each.criterion === id).level,
        fail: entry.axe.expectedFail,
        pass: entry.axe.expectedPass,
        columns: Object.fromEntries(TOOLS.map((tool) => [tool, counts(entry[tool])])),
      };
    }),
  });
  // Every test page, in a file of its own: only the page with the full measurements loads it.
  write("operated-cases.json", source.cases.map((entry) => ({
    id: entry.id,
    criterion: entry.criterion,
    expected: entry.expected,
    title: entry.title,
    file: entry.file,
    basis: entry.basis,
    disputed: entry.disputed || null,
    outcomes: Object.fromEntries(TOOLS.map((tool) => [tool, entry[tool].outcome])),
  })));
  const target = new URL("../public/benchmarks/operated/", import.meta.url);
  rmSync(target, { recursive: true, force: true });
  cpSync(path.join(operated, "benchmarks/operated"), target, { recursive: true });
  console.log("copied the test pages into public/benchmarks/operated/");
}
