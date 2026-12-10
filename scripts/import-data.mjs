// Copies the numbers the site shows out of kikori's own result files, so that no number on the
// site is typed by hand.
//
//   node scripts/import-data.mjs --act <act-results.json> --sites <site-results.json> --example <dir>
//
// --act      docs/act-results.json on kikori's main branch (`npm run benchmark:act`)
// --sites    site-results.json written by kikori's live-page benchmark
// --example  a directory holding what audit_page and collect_evidence returned for the example
//            page: audit-{before,after}-{en,ja}.json and evidence-before-{en,ja}.json
//
// Each option is optional; only the files that are given are rewritten.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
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
  write("act.json", {
    generated: source.generated,
    kikori: source.kikori,
    axeCore: source.axeCore,
    testcases: source.testcases,
    rules: source.rules.length,
    expectedFailures: source.overall.axe.expectedFailures,
    columns: Object.fromEntries(Object.keys(source.overall).map((key) => [key, column(key)])),
  });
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
  const STATUSES = ["fail", "review", "needs_judgment", "no_issue_found", "inapplicable", "manual"];
  const load = (name) => read(path.join(example, name));
  const out = { generated: new Date().toISOString().slice(0, 10) };
  for (const lang of ["en", "ja"]) {
    const before = load(`audit-before-${lang}.json`);
    const after = load(`audit-after-${lang}.json`);
    const evidence = load(`evidence-before-${lang}.json`);
    const afterStatus = new Map(after.audit.criteria.map((row) => [row.id, row.status]));
    const findings = before.audit.results.flatMap((result) => result.findings.map((finding) => ({ ...finding, check: result.check })));
    const strip = ({ check: _check, ...finding }) => finding;
    out.coreVersion = before.audit.coreVersion;
    out.urls = { before: before.audit.url, after: after.audit.url };
    out.seconds = { before: before.seconds, after: after.seconds };
    out[lang] = {
      target: before.audit.target,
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
      afterFailed: after.audit.criteria.filter((row) => row.status === "fail").map((row) => ({ id: row.id, name: row.name, level: row.level, count: row.fail })),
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
}
