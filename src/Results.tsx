import { Container, Link, Table } from "@lily-ui/react";
import { Layout, placeOf } from "./App";
import { LINKS, type Content } from "./content";
import act from "./data/act.json";
import operated from "./data/operated.json";
import sites from "./data/sites.json";
import tokens from "./data/tokens.json";

const COLUMNS = ["axe", "kikori", "withJudgment", "experimental", "experimentalWithJudgment"] as const;
const TOOLS = ["axe", "kikori", "experimental"] as const;
type Tool = (typeof TOOLS)[number];
type Outcome = "fail" | "review" | "judgment" | "not_checked" | "none" | "error";
type Case = (typeof operated.cases)[number];
/**
 * A wrong outcome: nothing (or an error) where a failure is expected, a reported failure where none is.
 * A criterion that kikori says it did not check is neither: it claims nothing about the page.
 */
const wrongOf = (expected: string, outcome: Outcome): "missed" | "falseAlarm" | null =>
  expected === "fail" ? (outcome === "none" || outcome === "error" ? "missed" : null) : outcome === "fail" ? "falseAlarm" : null;
const outcomeOf = (each: Case, tool: Tool) => each.outcomes[tool] as Outcome;
/** The pages that kikori, with or without the experimental checks, got wrong or could not finish. */
const isIssue = (each: Case) =>
  !each.disputed && (["kikori", "experimental"] as const).some((tool) => wrongOf(each.expected, outcomeOf(each, tool)) !== null || outcomeOf(each, tool) === "error");
const share = (count: number, all: number) => ((count / all) * 100).toFixed(1);
const seconds = (ms: number | null) => (ms === null ? "–" : (ms / 1000).toFixed(1));
/** Token counts are shown to the nearest thousand: the third digit already changes from run to run. */
/** The false alarms, with the test cases of one ACT rule together. */
const alarmRules = [...new Set(act.falseAlarms.map((each) => each.rule))].map((rule) => {
  const cases = act.falseAlarms.filter((each) => each.rule === rule);
  const first = cases[0] as (typeof cases)[number];
  return { rule, name: first.name, criteria: first.criteria, cases, columns: [...new Set(cases.flatMap((each) => each.columns))] };
});
// Those of axe-core alone come last: the text above the list says so.
alarmRules.sort((a, b) => Number(a.columns.every((column) => column === "axe")) - Number(b.columns.every((column) => column === "axe")));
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

const OPERATED_COLUMNS = ["reported", "surfaced", "judgment", "notChecked", "missed", "falseAlarms"] as const;
const issueCases = operated.cases.filter(isIssue);
const disputedCases = operated.cases.filter((each) => each.disputed);
/** An ACT column as a bar: reported or flagged, and the part reported. */
const actBar = (c: (typeof act.columns)["axe"]) => ({ count: c.found + c.flagged, reported: c.found, flagged: c.flagged, falseAlarms: c.falseAlarms });

interface Bar {
  key: keyof Content["results"]["summary"]["tools"];
  hue: "axe" | "automatic" | "judged" | "experimental";
  count: number;
  reported: number;
  flagged: number;
  falseAlarms: number;
}

/**
 * One measurement as logs, like the comparison on the home page: the solid part is the share reported as failing,
 * the pale part the share only flagged. The bars are decoration; every number is in the text of the same row.
 */
function Glance({ id, t, heading, lead, more, href, all, bars }: { id: string; t: Content; heading: string; lead: string; more: string; href: string; all: number; bars: Bar[] }) {
  const s = t.results.summary;
  const axe = bars[0] as Bar;
  return (
    <section className="measures__panel" aria-labelledby={id}>
      <h2 id={id}>{heading}</h2>
      <p className="measures__lead">{lead}</p>
      <ol className="logs logs--compact" style={{ ["--axe" as string]: `${share(axe.count, all)}%` }}>
        {bars.map((bar) => (
          <li key={bar.key} className={`log log--${bar.hue}`}>
            <span className="log__label">{s.tools[bar.key]}</span>
            <span className="log__value">{share(bar.count, all)}%</span>
            <span className="log__bar" aria-hidden="true">
              <span className="log__part log__part--soft" style={{ inlineSize: `${share(bar.count, all)}%` }} />
              <span className="log__part log__part--solid" style={{ inlineSize: `${share(bar.reported, all)}%` }} />
            </span>
            <span className="log__split">
              {s.value(bar.count, all)}
              {t.locale === "en" ? " " : ""}
              {s.split(bar.reported, bar.flagged, bar.falseAlarms)}
            </span>
            {bar === axe ? null : <span className="log__gain">{s.gain(share(bar.count - axe.count, all))}</span>}
          </li>
        ))}
      </ol>
      <p className="measures__more">
        <a href={href}>{more}</a>
      </p>
    </section>
  );
}

/** Operated test pages as a table: each tool's outcome, with "missed" and "false alarm" named, and only those in bold. */
function Cases({ t, id, caption, list, withCriterion = false }: { t: Content; id: string; caption: string; list: Case[]; withCriterion?: boolean }) {
  const o = t.results.operated;
  const [page, expected, ...tools] = o.pages.columns;
  return (
    <div className="scroll" role="region" aria-labelledby={`${id}-caption`} tabIndex={0}>
      <Table role="table" caption={<span id={`${id}-caption`} className="visually-hidden">{caption}</span>} className="numbers numbers--stack numbers--cases">
        <thead role="rowgroup">
          <tr role="row">
            <th scope="col" role="columnheader">
              {page}
            </th>
            {withCriterion ? (
              <th scope="col" role="columnheader">
                {o.byCriterion.criterion}
              </th>
            ) : null}
            <th scope="col" role="columnheader">
              {expected}
            </th>
            {tools.map((tool) => (
              <th key={tool} scope="col" role="columnheader">
                {tool}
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
              {withCriterion ? (
                <td role="cell" data-label={o.byCriterion.criterion}>
                  {each.criterion}
                </td>
              ) : null}
              <td role="cell" data-label={expected}>
                {o.pages.expected[each.expected as "fail" | "pass"]}
              </td>
              {TOOLS.map((tool, index) => {
                const outcome = outcomeOf(each, tool);
                const wrong = each.disputed ? null : wrongOf(each.expected, outcome);
                return (
                  <td key={tool} role="cell" data-label={tools[index]}>
                    <span>
                      {o.pages.outcomes[outcome]}
                      {wrong ? (
                        <>
                          {" "}
                          <strong className="wrong">({o.pages.verdicts[wrong]})</strong>
                        </>
                      ) : null}
                    </span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}

/** The measurements behind the numbers on the home page: accuracy on the ACT test cases, and runs on live pages. */
export function Results({ t }: { t: Content }) {
  const r = t.results;
  const o = r.operated;
  const s = r.summary;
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
        <section className="band page-top page-top--results" aria-labelledby="results-title">
          <Container width="xl">
            <h1 id="results-title">{r.title}</h1>
            <p className="lead">{r.lead}</p>
            <p className="measured">{r.measured(act.kikori, act.generated)}</p>
            <div className="measures">
              <Glance
                id="glance-act"
                t={t}
                heading={s.act.heading}
                lead={s.act.lead(act.testcases, act.expectedFailures)}
                more={s.act.more}
                href="#act-title"
                all={act.expectedFailures}
                bars={[
                  { key: "axe", hue: "axe", ...actBar(act.columns.axe) },
                  { key: "kikori", hue: "automatic", ...actBar(act.columns.kikori) },
                  { key: "judged", hue: "judged", ...actBar(act.columns.withJudgment) },
                  { key: "judgedExperimental", hue: "experimental", ...actBar(act.columns.experimentalWithJudgment) },
                ]}
              />
              <Glance
                id="glance-operated"
                t={t}
                heading={s.operated.heading}
                lead={s.operated.lead(operated.pages, operated.expectedFail)}
                more={s.operated.more}
                href="#operated-title"
                all={operated.expectedFail}
                bars={TOOLS.map((tool) => {
                  const c = operated.columns[tool];
                  return { key: tool, hue: tool === "kikori" ? "automatic" : tool, count: c.reported + c.flagged, reported: c.reported, flagged: c.flagged, falseAlarms: c.falseAlarms };
                })}
              />
            </div>
            <p className="logs-key" aria-hidden="true">
              <span className="logs-key__item logs-key__item--reported">{s.key.reported}</span>
              <span className="logs-key__item logs-key__item--flagged">{s.key.flagged}</span>
              <span className="logs-key__item logs-key__item--axe">{s.key.axe}</span>
            </p>
            <nav className="contents" aria-labelledby="contents-title">
              <h2 id="contents-title" className="contents__title">
                {r.contents}
              </h2>
              <ul>
                {(
                  [
                    ["act-title", r.act.heading],
                    ["operated-title", o.heading],
                    ["live-title", r.live.heading],
                    ["tokens-title", r.tokens.heading],
                    ["limits-title", r.limits.heading],
                  ] as const
                ).map(([id, heading]) => (
                  <li key={id}>
                    <a href={`#${id}`}>{heading}</a>
                  </li>
                ))}
              </ul>
            </nav>
          </Container>
        </section>

        <section className="band band--sap" aria-labelledby="act-title">
          <Container width="xl">
            <h2 id="act-title">{r.act.heading}</h2>
            <p className="lead">{r.act.lead(act.testcases, act.rules, act.expectedFailures)}</p>
            <div className="scroll" role="region" aria-labelledby="act-caption" tabIndex={0}>
              <Table role="table" caption={<span id="act-caption">{r.act.caption}</span>} className="numbers numbers--stack-wide">
                <thead role="rowgroup">
                  <tr role="row">
                    <td role="cell" />
                    {rows.map(([label]) => (
                      <th key={label} scope="col" role="columnheader">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {COLUMNS.map((key) => (
                    <tr key={key} role="row">
                      <th scope="row" role="rowheader">
                        {r.act.columns[key]}
                      </th>
                      {rows.map(([label, value]) => (
                        <td key={label} role="cell" data-label={label}>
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
            <p>{r.act.alarms.lead(act.columns.withJudgment.falseAlarms, act.columns.experimentalWithJudgment.falseAlarms, act.columns.axe.falseAlarms)}</p>
            <ul className="alarms" aria-labelledby="alarms-title">
              {alarmRules.map((group) => {
                const text = r.act.alarms.rules[group.rule];
                const reasons = group.cases.filter((each) => reasonOf(each) !== null);
                // A false alarm of axe-core alone is a result of that tool, not an answer of the model.
                const byAxe = group.columns.every((column) => column === "axe");
                const counted = byAxe ? "axe" : group.columns.includes("withJudgment") ? "both" : group.columns.includes("experimentalWithJudgment") ? "last" : "other";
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
                      <dt>{byAxe ? r.act.alarms.labels.result : r.act.alarms.labels.answer}</dt>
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
            <p className="prose">{o.axeNote}</p>
            <div className="scroll" role="region" aria-labelledby="operated-caption" tabIndex={0}>
              <Table role="table" caption={<span id="operated-caption">{o.caption}</span>} className="numbers numbers--stack-wide">
                <thead role="rowgroup">
                  <tr role="row">
                    <td role="cell" />
                    {OPERATED_COLUMNS.map((key) => (
                      <th key={key} scope="col" role="columnheader">
                        {o.columns[key]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {TOOLS.map((tool) => {
                    const c = operated.columns[tool];
                    const values = {
                      reported: [c.reported, operated.expectedFail],
                      surfaced: [c.reported + c.flagged, operated.expectedFail],
                      judgment: [c.judgment, operated.expectedFail],
                      notChecked: [c.notChecked, operated.expectedFail],
                      missed: [c.missed, operated.expectedFail],
                      falseAlarms: [c.falseAlarms, operated.expectedPass],
                    } as const;
                    return (
                      <tr key={tool} role="row">
                        <th scope="row" role="rowheader">
                          {o.tools[tool]}
                        </th>
                        {OPERATED_COLUMNS.map((key) => (
                          <td key={key} role="cell" data-label={o.columns[key]}>
                            {o.count(values[key][0], share(values[key][0], values[key][1]))}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            </div>
            <ul className="notes">
              <li>{o.base(operated.expectedFail, operated.expectedPass)}</li>
              {o.notes(operated.disputed).map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>

            <h3 id="operated-criteria-title">{o.byCriterion.heading}</h3>
            <p className="prose">{o.byCriterion.lead}</p>
            <div className="scroll" role="region" aria-labelledby="operated-criteria-caption" tabIndex={0}>
              <Table role="table" caption={<span id="operated-criteria-caption" className="visually-hidden">{o.byCriterion.caption}</span>} className="numbers numbers--stack-wide numbers--criteria">
                <thead role="rowgroup">
                  <tr role="row">
                    <th scope="col" role="columnheader">
                      {o.byCriterion.criterion}
                    </th>
                    <th scope="col" role="columnheader">
                      {o.byCriterion.level}
                    </th>
                    <th scope="col" role="columnheader">
                      {o.byCriterion.fail}
                    </th>
                    {TOOLS.map((tool) => (
                      <th key={tool} scope="col" role="columnheader">
                        {o.tools[tool]}
                      </th>
                    ))}
                    <th scope="col" role="columnheader">
                      {o.byCriterion.missed}
                    </th>
                    <th scope="col" role="columnheader">
                      {o.byCriterion.falseAlarms}
                    </th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {operated.criteria.map((criterion) => {
                    const last = criterion.columns.experimental;
                    return (
                      <tr key={criterion.id} role="row" className={last.missed + last.falseAlarms > 0 ? "is-weak" : undefined}>
                        <th scope="row" role="rowheader">
                          {criterion.id} {o.names[criterion.id]}
                        </th>
                        <td role="cell" data-label={o.byCriterion.level}>
                          {criterion.level}
                        </td>
                        <td role="cell" data-label={o.byCriterion.fail}>
                          {criterion.fail}
                        </td>
                        {TOOLS.map((tool) => {
                          const c = criterion.columns[tool];
                          return (
                            <td key={tool} role="cell" data-label={o.tools[tool]}>
                              {o.byCriterion.found(c.reported + c.flagged, criterion.fail)}
                            </td>
                          );
                        })}
                        <td role="cell" data-label={o.byCriterion.missed}>
                          {last.missed > 0 ? <strong>{last.missed}</strong> : last.missed}
                        </td>
                        <td role="cell" data-label={o.byCriterion.falseAlarms}>
                          {last.falseAlarms > 0 ? <strong>{last.falseAlarms}</strong> : last.falseAlarms}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            </div>

            <h3 id="operated-issues-title">{o.issues.heading}</h3>
            <p className="prose">{o.issues.lead(issueCases.length)}</p>
            <Cases t={t} id="operated-issues" caption={o.issues.caption} list={issueCases} withCriterion />

            <h3 id="operated-disputed-title">{o.disputed.heading}</h3>
            <p className="prose">{o.disputed.lead(disputedCases.length)}</p>
            <ul className="disputed">
              {disputedCases.map((each) => (
                <li key={each.id}>
                  <p className="disputed__page">
                    <a href={`/benchmarks/operated/${each.file}`} lang="en">
                      {each.title}
                    </a>{" "}
                    <span className="task">
                      {o.disputed.about(`${each.criterion} ${o.names[each.criterion]}`, o.pages.expected[each.expected as "fail" | "pass"])}
                    </span>
                  </p>
                  <p className="disputed__reason">
                    <span className="disputed__label">{o.disputed.reason}</span>{" "}
                    <span lang="en">{each.disputed}</span>
                  </p>
                </li>
              ))}
            </ul>

            <h3 id="operated-pages-title">{o.pages.heading}</h3>
            <p className="prose">{o.pages.lead}</p>
            <ul className="notes">
              <li>
                <a href={LINKS.operatedManifests.default}>{o.pages.manifests.default}</a>
              </li>
              <li>
                <a href={LINKS.operatedManifests.experimental}>{o.pages.manifests.experimental}</a>
              </li>
            </ul>
            <div className="operated-pages">
              {operated.criteria.map((criterion) => {
                const list = operated.cases.filter((each) => each.criterion === criterion.id);
                const summary = o.pages.summary(criterion.id, o.names[criterion.id] ?? "", list.length, list.filter(isIssue).length);
                return (
                  <details key={criterion.id}>
                    <summary>{summary}</summary>
                    <Cases t={t} id={`operated-${criterion.id.replaceAll(".", "-")}`} caption={summary} list={list} />
                  </details>
                );
              })}
            </div>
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
                  <Table role="table" caption={<span className="visually-hidden">{r.live.groups[group.group] ?? group.group}</span>} className="numbers numbers--stack numbers--pages">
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
                          <td role="cell" data-label={r.live.columns[1]}>{r.live.of(page.completed, page.runs)}</td>
                          <td role="cell" data-label={r.live.columns[2]}>{seconds(page.medianMs)}</td>
                          <td role="cell" data-label={r.live.columns[3]}>{seconds(page.slowestMs)}</td>
                          <td role="cell" data-label={r.live.columns[4]}>{page.peakMemoryMb === null ? "–" : `${page.peakMemoryMb} MB`}</td>
                          <td role="cell" data-label={r.live.columns[5]}>{page.stable && page.unfinished === 0 ? r.live.yes : r.live.no}</td>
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
              <Table role="table" caption={<span id="tokens-caption">{r.tokens.caption}</span>} className="numbers numbers--stack-wide numbers--tokens">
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
                    // The range in parentheses stays on one line, so that a number is not cut off from the other end of its range.
                    const range = (spread: Spread, show: (value: number) => string) => {
                      if (show(spread.min) === show(spread.max)) return show(spread.median);
                      const [median, ...rest] = r.tokens.range(show(spread.median), show(spread.min), show(spread.max)).split(" (");
                      return (
                        <span>
                          {median} <span className="nowrap">({rest.join(" (")}</span>
                        </span>
                      );
                    };
                    return (
                      <tr key={`${each.page}-${each.task}`} role="row">
                        <th scope="row" role="rowheader">
                          {r.tokens.pages[each.page as "before" | "after"]}
                          <span className="task">{r.tokens.tasks[each.task as "checks" | "whole"]}</span>
                        </th>
                        <td role="cell" data-label={r.tokens.columns[1]}>{range(each.input, (value) => thousands(value, t.locale))}</td>
                        <td role="cell" data-label={r.tokens.columns[2]}>{range(each.output, (value) => hundreds(value, t.locale))}</td>
                        <td role="cell" data-label={r.tokens.columns[3]}>{range(each.turns, (value) => `${value}`)}</td>
                        <td role="cell" data-label={r.tokens.columns[4]}>{range(each.seconds, (value) => r.tokens.seconds(value))}</td>
                        <td role="cell" data-label={r.tokens.columns[5]}>{range(each.costUsd, (value) => `$${value.toFixed(2)}`)}</td>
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
