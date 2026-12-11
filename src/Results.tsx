import { Container, Link, Table } from "@lily-ui/react";
import { Layout, placeOf } from "./App";
import { LINKS, type Content } from "./content";
import act from "./data/act.json";
import operated from "./data/operated.json";
import sites from "./data/sites.json";
import tokens from "./data/tokens.json";

const COLUMNS = ["axe", "kikori", "withJudgment", "experimental", "experimentalWithJudgment"] as const;
const TOOLS = ["axe", "kikori", "experimental"] as const;
type Outcome = "fail" | "review" | "judgment" | "none" | "error";
/** Whether an outcome is right for a page: reported where a failure is expected, nothing where none is. */
const verdictOf = (expected: string, outcome: Outcome): "right" | "missed" | "falseAlarm" | "open" =>
  expected === "fail" ? (outcome === "fail" ? "right" : outcome === "none" || outcome === "error" ? "missed" : "open") : outcome === "fail" ? "falseAlarm" : outcome === "none" ? "right" : "open";
const seconds = (ms: number | null) => (ms === null ? "–" : (ms / 1000).toFixed(1));
/** Token counts are shown to the nearest thousand: the third digit already changes from run to run. */
/** The false alarms, with the test cases of one ACT rule together. */
const alarmRules = [...new Set(act.falseAlarms.map((each) => each.rule))].map((rule) => {
  const cases = act.falseAlarms.filter((each) => each.rule === rule);
  const first = cases[0] as (typeof cases)[number];
  return { rule, name: first.name, criteria: first.criteria, cases, columns: [...new Set(cases.flatMap((each) => each.columns))] };
});
/** A reason is null when the result file holds no judgment for the test case. */
const reasonOf = (each: (typeof act.falseAlarms)[number]): string | null => each.reason;

/** English phrases inside a Japanese sentence: the names of ACT test cases and the link name quoted from a test page. */
const ENGLISH = /((?:Passed|Failed|Inapplicable) Example \d+|Link text)/;
/** Marks those phrases as English on the Japanese page, so that a screen reader pronounces them as English. */
const marked = (text: string, locale: string) =>
  locale === "en" ? text : text.split(ENGLISH).map((part, index) => (index % 2 === 1 ? <span key={index} lang="en">{part}</span> : part));

const thousands = (value: number, locale: string) => (Math.round(value / 1000) * 1000).toLocaleString(locale === "ja" ? "ja-JP" : "en-US");
/** Output is a few thousand tokens, so it is shown to the nearest hundred. */
const hundreds = (value: number, locale: string) => (Math.round(value / 100) * 100).toLocaleString(locale === "ja" ? "ja-JP" : "en-US");
interface Spread {
  median: number;
  min: number;
  max: number;
}

/** The measurements behind the numbers on the home page: accuracy on the ACT test cases, and runs on live pages. */
export function Results({ t }: { t: Content }) {
  const r = t.results;
  const o = r.operated;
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
            <h3 id="alarms-title">{r.act.alarms.heading}</h3>
            <p>{r.act.alarms.lead(act.columns.withJudgment.falseAlarms, act.columns.experimentalWithJudgment.falseAlarms)}</p>
            <ul className="alarms" aria-labelledby="alarms-title">
              {alarmRules.map((group) => {
                const text = r.act.alarms.rules[group.rule];
                const reasons = group.cases.filter((each) => reasonOf(each) !== null);
                const counted = group.columns.includes("withJudgment") ? "both" : group.columns.includes("experimentalWithJudgment") ? "last" : "other";
                return (
                  <li key={group.rule}>
                    <h4>
                      {group.criteria.join(", ")}{" "}
                      <span lang="en">{group.name}</span>
                    </h4>
                    <dl>
                      <dt>{r.act.alarms.labels.cases}</dt>
                      <dd>
                        {group.cases.map((each) => (
                          <span key={each.url} className="case">
                            <Link href={each.url} lang="en">
                              {each.title}
                            </Link>{" "}
                            ({r.act.alarms.expected[each.expected as "passed" | "inapplicable"]})
                          </span>
                        ))}
                      </dd>
                      {text && (
                        <>
                          <dt>{r.act.alarms.labels.page}</dt>
                          <dd>{marked(text.page, t.locale)}</dd>
                          <dt>{r.act.alarms.labels.expects}</dt>
                          <dd>{marked(text.expects, t.locale)}</dd>
                        </>
                      )}
                      <dt>{r.act.alarms.labels.answer}</dt>
                      <dd>{r.act.alarms.answer}</dd>
                      {reasons.length > 0 && (
                        <>
                          <dt>{r.act.alarms.labels.reason}</dt>
                          <dd>
                            {reasons.map((each) => (
                              <div key={each.url} className="reason">
                                {group.cases.length > 1 && (
                                  <span className="reason__case" lang="en">
                                    {each.title}
                                  </span>
                                )}
                                <blockquote lang="en">
                                  <p>{reasonOf(each)}</p>
                                </blockquote>
                              </div>
                            ))}
                          </dd>
                        </>
                      )}
                      {text && (
                        <>
                          <dt>{r.act.alarms.labels.cause}</dt>
                          <dd>{marked(text.cause, t.locale)}</dd>
                        </>
                      )}
                      <dt>{r.act.alarms.labels.counted}</dt>
                      <dd>{r.act.alarms.counted[counted]}</dd>
                    </dl>
                  </li>
                );
              })}
            </ul>
            <p>
              {r.act.alarms.once} {r.act.alarms.confirm}
            </p>
          </Container>
        </section>

        <section className="band" aria-labelledby="operated-title">
          <Container width="xl">
            <h2 id="operated-title">{o.heading}</h2>
            <p className="lead">{o.lead(operated.pages, operated.expectedFail, operated.expectedPass)}</p>
            <div className="scroll" role="region" aria-labelledby="operated-caption" tabIndex={0}>
              <Table role="table" caption={<span id="operated-caption">{o.caption}</span>} className="numbers numbers--cases">
                <thead role="rowgroup">
                  <tr role="row">
                    <td role="cell" />
                    {TOOLS.map((tool) => (
                      <th key={tool} scope="col" role="columnheader">
                        {o.tools[tool]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {(
                    [
                      [o.rows.caught, (c: (typeof operated.columns)["axe"]) => o.of(c.caught, operated.expectedFail)],
                      [o.rows.reported, (c: (typeof operated.columns)["axe"]) => o.of(c.reported, operated.expectedFail)],
                      [o.rows.missed, (c: (typeof operated.columns)["axe"]) => o.of(c.missed, operated.expectedFail)],
                      [o.rows.falseAlarms, (c: (typeof operated.columns)["axe"]) => o.of(c.falseAlarms, operated.expectedPass)],
                    ] as const
                  ).map(([label, show]) => (
                    <tr key={label} role="row">
                      <th scope="row" role="rowheader">
                        {label}
                      </th>
                      {TOOLS.map((tool) => (
                        <td key={tool} role="cell">
                          {show(operated.columns[tool])}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
            <ul className="notes">
              {o.notes(operated.disputed).map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>

            <h3 id="operated-criteria-title">{o.byCriterion.heading}</h3>
            <p>{o.byCriterion.lead}</p>
            <div className="scroll" role="region" aria-labelledby="operated-criteria-caption" tabIndex={0}>
              <Table role="table" caption={<span id="operated-criteria-caption" className="visually-hidden">{o.byCriterion.caption}</span>} className="numbers numbers--operated">
                <thead role="rowgroup">
                  <tr role="row">
                    {o.byCriterion.columns.map((column) => (
                      <th key={column} scope="col" role="columnheader">
                        {column}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {operated.criteria.map((criterion) => (
                    <tr key={criterion.id} role="row">
                      <th scope="row" role="rowheader">
                        {criterion.id} {o.names[criterion.id]}
                      </th>
                      <td role="cell">{criterion.fail}</td>
                      {TOOLS.map((tool) => (
                        <td key={tool} role="cell">
                          {criterion.columns[tool].caught}
                        </td>
                      ))}
                      <td role="cell">{criterion.columns.experimental.falseAlarms}</td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>

            <h3 id="operated-pages-title">{o.pages.heading}</h3>
            <p>{o.pages.lead}</p>
            <ul className="notes">
              <li>
                <a href={LINKS.operatedManifests.default}>{o.pages.manifests.default}</a>
              </li>
              <li>
                <a href={LINKS.operatedManifests.experimental}>{o.pages.manifests.experimental}</a>
              </li>
            </ul>
            {operated.criteria.map((criterion) => {
              const list = operated.cases.filter((each) => each.criterion === criterion.id);
              return (
                <details key={criterion.id} className="operated-pages">
                  <summary>{o.pages.summary(criterion.id, o.names[criterion.id] ?? "", list.length)}</summary>
                  <div className="scroll" role="region" aria-label={o.pages.summary(criterion.id, o.names[criterion.id] ?? "", list.length)} tabIndex={0}>
                    <Table role="table" className="numbers numbers--cases">
                      <thead role="rowgroup">
                        <tr role="row">
                          {o.pages.columns.map((column) => (
                            <th key={column} scope="col" role="columnheader">
                              {column}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody role="rowgroup">
                        {list.map((each) => (
                          <tr key={each.id} role="row">
                            <th scope="row" role="rowheader">
                              <a href={`/benchmarks/operated/${each.file}`} lang="en">
                                {each.title}
                              </a>
                              {each.disputed ? <span className="task">{o.pages.disputed}</span> : null}
                            </th>
                            <td role="cell">{o.pages.expected[each.expected as "fail" | "pass"]}</td>
                            {TOOLS.map((tool) => {
                              const outcome = each.outcomes[tool] as Outcome;
                              const verdict = verdictOf(each.expected, outcome);
                              return (
                                <td key={tool} role="cell" className={`verdict verdict--${verdict}`}>
                                  {o.pages.outcomes[outcome]} <span className="verdict__label">({o.pages.verdicts[verdict]})</span>
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  </div>
                </details>
              );
            })}
            <p className="measured">{o.measured(operated.kikori, operated.axeCore, operated.generated)}</p>
          </Container>
        </section>

        <section className="band band--sap" aria-labelledby="live-title">
          <Container width="xl">
            <h2 id="live-title">{r.live.heading}</h2>
            <p className="lead">{r.live.lead(sites.totals.pages, sites.runsPerPage)}</p>
            <dl className="totals">
              {(
                [
                  [r.live.totals.completed, r.live.of(sites.totals.completed, sites.totals.audits)],
                  [r.live.totals.unfinished, r.live.pages(sites.totals.pagesWithUnfinishedChecks)],
                  [r.live.totals.unstable, r.live.pages(sites.totals.pagesWithUnstableStatus)],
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
                            <a href={page.url}>
                              <PageName name={page.name} versions={r.live.versions} />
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

        <section className="band" aria-labelledby="tokens-title">
          <Container width="xl">
            <h2 id="tokens-title">{r.tokens.heading}</h2>
            <p className="lead">{r.tokens.lead(Math.min(...tokens.cases.map((each) => each.runs)), tokens.kikori, act.kikori)}</p>
            <div className="scroll" role="region" aria-labelledby="tokens-caption" tabIndex={0}>
              <Table role="table" caption={<span id="tokens-caption">{r.tokens.caption}</span>} className="numbers numbers--tokens">
                <thead role="rowgroup">
                  <tr role="row">
                    {r.tokens.columns.map((column) => (
                      <th key={column} scope="col" role="columnheader">
                        {column}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {tokens.cases.map((each) => {
                    const range = (spread: Spread, show: (value: number) => string) =>
                      show(spread.min) === show(spread.max) ? show(spread.median) : r.tokens.range(show(spread.median), show(spread.min), show(spread.max));
                    return (
                      <tr key={`${each.page}-${each.task}`} role="row">
                        <th scope="row" role="rowheader">
                          {r.tokens.pages[each.page as "before" | "after"]}
                          <span className="task">{r.tokens.tasks[each.task as "checks" | "whole"]}</span>
                        </th>
                        <td role="cell">{range(each.input, (value) => thousands(value, t.locale))}</td>
                        <td role="cell">{range(each.output, (value) => hundreds(value, t.locale))}</td>
                        <td role="cell">{range(each.turns, (value) => `${value}`)}</td>
                        <td role="cell">{range(each.seconds, (value) => r.tokens.seconds(value))}</td>
                        <td role="cell">{range(each.costUsd, (value) => `$${value.toFixed(2)}`)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            </div>
            <ul className="notes">
              {r.tokens.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
            <p className="measured">{r.tokens.measured(tokens.kikori, tokens.claudeCode, tokens.models.join(", "), tokens.generated, act.kikori)}</p>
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

/** A page name from the measurement, with the version of a W3C demo page named in the page's language. */
function PageName({ name, versions }: { name: string; versions: { before: string; after: string } }) {
  const match = /^(.*) \((before|after)\)$/.exec(name);
  if (!match) return <span lang="en">{name}</span>;
  return (
    <>
      <span lang="en">{match[1]}</span> ({versions[match[2] as "before" | "after"]})
    </>
  );
}
