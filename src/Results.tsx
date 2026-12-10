import { Container, Link, Table } from "@lily-ui/react";
import { Layout, placeOf } from "./App";
import { LINKS, type Content } from "./content";
import act from "./data/act.json";
import sites from "./data/sites.json";

const COLUMNS = ["axe", "kikori", "withJudgment", "experimental", "experimentalWithJudgment"] as const;
const seconds = (ms: number | null) => (ms === null ? "–" : (ms / 1000).toFixed(1));

/** The measurements behind the numbers on the home page: accuracy on the ACT test cases, and runs on live pages. */
export function Results({ t }: { t: Content }) {
  const r = t.results;
  const rows: [string, (column: (typeof act.columns)[(typeof COLUMNS)[number]]) => string][] = [
    [r.act.rows.found, (c) => `${c.found}`],
    [r.act.rows.flagged, (c) => `${c.flagged}`],
    [r.act.rows.missed, (c) => `${c.missed}`],
    [r.act.rows.falseAlarms, (c) => `${c.falseAlarms}`],
    [r.act.rows.recall, (c) => `${c.recall.toFixed(1)}%`],
    [r.act.rows.surfaced, (c) => `${c.surfaced.toFixed(1)}%`],
    [r.act.rows.precision, (c) => `${c.precision.toFixed(1)}%`],
  ];
  return (
    <Layout t={t} place={placeOf(t.locale, "results")} current="results">
      <main id="main">
        <section className="band page-top" aria-labelledby="results-title">
          <Container width="xl">
            <h1 id="results-title">{r.title}</h1>
            <p className="lead">{r.lead}</p>
            <p className="measured">{r.measured(act.kikori, act.generated)}</p>
          </Container>
        </section>

        <section className="band band--sap" aria-labelledby="act-title">
          <Container width="xl">
            <h2 id="act-title">{r.act.heading}</h2>
            <p className="lead">{r.act.lead(act.testcases, act.rules, act.expectedFailures)}</p>
            <div className="scroll" role="region" aria-labelledby="act-caption" tabIndex={0}>
              <Table role="table" caption={<span id="act-caption">{r.act.caption}</span>} className="numbers">
                <thead role="rowgroup">
                  <tr role="row">
                    <td role="cell" />
                    {COLUMNS.map((key) => (
                      <th key={key} scope="col" role="columnheader">
                        {r.act.columns[key]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {rows.map(([label, value]) => (
                    <tr key={label} role="row">
                      <th scope="row" role="rowheader">
                        {label}
                      </th>
                      {COLUMNS.map((key) => (
                        <td key={key} role="cell">
                          {value(act.columns[key])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
            <ul className="notes">
              {r.act.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
            <p>
              <Link href={LINKS.results}>{r.act.link}</Link>
            </p>
          </Container>
        </section>

        <section className="band" aria-labelledby="live-title">
          <Container width="xl">
            <h2 id="live-title">{r.live.heading}</h2>
            <p className="lead">{r.live.lead(sites.totals.pages, sites.runsPerPage)}</p>
            <dl className="totals">
              {(
                [
                  [r.live.totals.completed, r.live.of(sites.totals.completed, sites.totals.audits)],
                  [r.live.totals.unfinished, `${sites.totals.pagesWithUnfinishedChecks}`],
                  [r.live.totals.unstable, `${sites.totals.pagesWithUnstableStatus}`],
                  [r.live.totals.median, r.live.seconds(seconds(sites.totals.medianMs))],
                  [r.live.totals.slowest, r.live.seconds(seconds(sites.totals.slowestMs))],
                  [r.live.totals.memory, sites.totals.peakMemoryMb === null ? "–" : `${sites.totals.peakMemoryMb} MB`],
                ] as [string, string][]
              ).map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            {sites.groups.map((group, index) => (
              <div key={group.group} className="group">
                <h3 id={`group-${index}`}>{r.live.groups[group.group] ?? group.group}</h3>
                <p>
                  {r.live.groupNotes[group.group]} <Link href={group.about}>{group.about.replace(/^https:\/\//, "")}</Link>
                </p>
                <div className="scroll" role="region" aria-labelledby={`group-${index}`} tabIndex={0}>
                  <Table role="table" caption={<span className="visually-hidden">{r.live.groups[group.group] ?? group.group}</span>} className="numbers numbers--pages">
                    <thead role="rowgroup">
                      <tr role="row">
                        {r.live.columns.map((column) => (
                          <th key={column} scope="col" role="columnheader">
                            {column}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody role="rowgroup">
                      {group.pages.map((page) => (
                        <tr key={page.url} role="row">
                          <th scope="row" role="rowheader">
                            <a href={page.url} lang="en">
                              {page.name}
                            </a>
                          </th>
                          <td role="cell">{r.live.of(page.completed, page.runs)}</td>
                          <td role="cell">{seconds(page.medianMs)}</td>
                          <td role="cell">{seconds(page.slowestMs)}</td>
                          <td role="cell">{page.peakMemoryMb === null ? "–" : `${page.peakMemoryMb} MB`}</td>
                          <td role="cell">{page.stable && page.unfinished === 0 ? r.live.yes : r.live.no}</td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                </div>
              </div>
            ))}
            <p className="measured">{r.live.machine(sites.kikori, sites.generated, sites.chromium, sites.node, sites.machine.cpus, sites.machine.memoryGb)}</p>
          </Container>
        </section>

        <section className="band band--bark" aria-labelledby="limits-title">
          <Container width="xl">
            <h2 id="limits-title">{r.limits.heading}</h2>
            <ul className="notes notes--bark">
              {r.limits.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </Container>
        </section>
      </main>
    </Layout>
  );
}
