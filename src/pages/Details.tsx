import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { useLocale, usePaths, useTextOnly } from "../App";
import { Band } from "../components/Band";
import { DataTable } from "../components/DataTable";
import { FullScore, FullScoreLegend } from "../components/FullScore";
import { Heading } from "../components/Heading";
import { Fold } from "../components/Fold";
import actRules from "../data/act-rules.json";
import act from "../data/act.json";
import models from "../data/models.json";
import operatedCases from "../data/operated-cases.json";
import operated from "../data/operated.json";
import sites from "../data/sites.json";
import tokens from "../data/tokens.json";
import { breakAtBars } from "../i18n";
import type details from "../locales/en/details.json";
import { Layout } from "../Layout";
import { LINKS } from "../links";

type T = TFunction<"details">;
const COLUMNS = ["axe", "kikori", "withJudgment", "experimental", "experimentalWithJudgment"] as const;
/** The columns of the table by rule: the four growth rings. */
const RULE_COLUMNS = ["axe", "kikori", "withJudgment", "experimentalWithJudgment"] as const;
const TOOLS = ["axe", "kikori", "experimental"] as const;
type Tool = (typeof TOOLS)[number];
type Outcome = "fail" | "review" | "judgment" | "not_checked" | "none" | "error";
type Case = (typeof operatedCases)[number];
type Expected = "fail" | "pass";
type Version = "before" | "after";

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
const issueCases = operatedCases.filter(isIssue);
const disputedCases = operatedCases.filter((each) => each.disputed);
const share = (count: number, all: number) => ((count / all) * 100).toFixed(1);
const seconds = (ms: number | null) => (ms === null ? "–" : (ms / 1000).toFixed(1));
const memory = (mb: number | null) => (mb === null ? "–" : `${mb} MB`);

/** The false alarms, with the test cases of one ACT rule together. */
const alarmRules = [...new Set(act.falseAlarms.map((each) => each.rule))]
  .map((rule) => {
    const cases = act.falseAlarms.filter((each) => each.rule === rule);
    const { name, criteria } = cases[0]!;
    const columns = [...new Set(cases.flatMap((each) => each.columns))];
    return { rule, name, criteria, cases, columns, byAxe: columns.every((column) => column === "axe") };
  })
  // Those of axe-core alone come last: the text above the list says so.
  .sort((a, b) => Number(a.byAxe) - Number(b.byAxe));
/** A reason is null when the result file holds no judgment for the test case. */
const reasonOf = (each: (typeof act.falseAlarms)[number]): string | null => each.reason;

/** English phrases inside a Japanese sentence: the names of ACT test cases and the link name quoted from a test page. */
const ENGLISH = /((?:Passed|Failed|Inapplicable) Example \d+|Link text)/;
/** Marks those phrases as English on the Japanese page, so that a screen reader pronounces them as English. */
function Marked({ text }: { text: string }) {
  if (useLocale() === "en") return text;
  return text.split(ENGLISH).map((part, index) =>
    index % 2 === 1 ? (
      <span key={index} lang="en">
        {part}
      </span>
    ) : (
      part
    ),
  );
}

/** The name of a success criterion. The keys have "-" where the numbers have ".", which i18next reads as a path. */
const nameOf = (t: T, id: string) => t(`operated.names.${id.replaceAll(".", "-") as keyof (typeof details)["operated"]["names"]}`);

const Notes = ({ items }: { items: string[] }) => (
  <ul className="list small">
    {items.map((note) => (
      <li key={note}>{note}</li>
    ))}
  </ul>
);

const PageLink = ({ each }: { each: Case }) => (
  <a href={`/benchmarks/operated/${each.file}`} lang="en">
    {each.title}
  </a>
);

/** Operated test pages as a table: each tool's outcome, with "missed" and "false alarm" named, and only those in bold. */
function Cases({ caption, list, withCriterion = false }: { caption: string; list: Case[]; withCriterion?: boolean }) {
  const { t } = useTranslation("details");
  const [page, expected, ...tools] = t("operated.pages.columns", { returnObjects: true }) as string[];
  return (
    <DataTable
      caption={caption}
      captionHidden
      columns={[page!, ...(withCriterion ? [t("operated.byCriterion.criterion")] : []), expected!, ...tools]}
      rows={list.map((each) => ({
        key: each.id,
        head: (
          <>
            <PageLink each={each} />
            {each.disputed ? <span className="task"> {t("operated.pages.disputed")}</span> : null}
          </>
        ),
        cells: [
          ...(withCriterion ? [each.criterion] : []),
          t(`operated.pages.expected.${each.expected as Expected}`),
          ...TOOLS.map((tool) => {
            const outcome = outcomeOf(each, tool);
            const wrong = each.disputed ? null : wrongOf(each.expected, outcome);
            return (
              <>
                {t(`operated.pages.outcomes.${outcome}`)}
                {wrong ? <strong> ({t(`operated.pages.verdicts.${wrong}`)})</strong> : null}
              </>
            );
          }),
        ],
      }))}
    />
  );
}

function Alarm({ group }: { group: (typeof alarmRules)[number] }) {
  const { t, i18n } = useTranslation("details");
  const reasons = group.cases.filter((each) => reasonOf(each) !== null);
  // A false alarm of axe-core alone is a result of that tool, not an answer of the model.
  const counted = group.byAxe ? "axe" : group.columns.includes("withJudgment") ? "both" : group.columns.includes("experimentalWithJudgment") ? "last" : "other";
  // Written by hand for each ACT rule that has been examined. A rule without a text shows only its cases and the answer.
  type Rule = keyof (typeof details)["act"]["alarms"]["rules"];
  const rule = i18n.exists(`details:act.alarms.rules.${group.rule}.page`) ? (group.rule as Rule) : null;
  return (
    <li>
      <h4>
        {group.criteria.join(", ")} <span lang="en">{group.name}</span>
      </h4>
      <dl>
        <dt>{t("act.alarms.labels.cases")}</dt>
        <dd>
          {group.cases.map((each) => (
            <span key={each.url} className="case">
              <a href={each.url} lang="en">
                {each.title}
              </a>{" "}
              ({t(`act.alarms.expected.${each.expected as "passed" | "inapplicable"}`)})
            </span>
          ))}
        </dd>
        {rule ? (
          <>
            <dt>{t("act.alarms.labels.page")}</dt>
            <dd>
              <Marked text={t(`act.alarms.rules.${rule}.page`)} />
            </dd>
            <dt>{t("act.alarms.labels.expects")}</dt>
            <dd>
              <Marked text={t(`act.alarms.rules.${rule}.expects`)} />
            </dd>
          </>
        ) : null}
        <dt>{group.byAxe ? t("act.alarms.labels.result") : t("act.alarms.labels.answer")}</dt>
        <dd>{t("act.alarms.answer")}</dd>
        {reasons.length > 0 ? (
          <>
            <dt>{t("act.alarms.labels.reason")}</dt>
            <dd>
              {reasons.map((each) => (
                <div key={each.url} className="reason">
                  {group.cases.length > 1 ? (
                    <span className="reason__case" lang="en">
                      {each.title}
                    </span>
                  ) : null}
                  <blockquote lang="en">
                    <p>{reasonOf(each)}</p>
                  </blockquote>
                </div>
              ))}
            </dd>
          </>
        ) : null}
        {rule ? (
          <>
            <dt>{t("act.alarms.labels.cause")}</dt>
            <dd>
              <Marked text={t(`act.alarms.rules.${rule}.cause`)} />
            </dd>
          </>
        ) : null}
        <dt>{t("act.alarms.labels.counted")}</dt>
        <dd>{t(`act.alarms.counted.${counted}`)}</dd>
      </dl>
    </li>
  );
}

function ActSection() {
  const { t } = useTranslation("details");
  const percent = (value: number) => `${value.toFixed(1)}%`;
  type Column = (typeof act.columns)["axe"];
  const values: [string, (column: Column) => string][] = [
    [t("act.rows.found"), (c) => `${c.found}`],
    [t("act.rows.flagged"), (c) => `${c.flagged}`],
    [t("act.rows.missed"), (c) => `${c.missed}`],
    [t("act.rows.falseAlarms"), (c) => `${c.falseAlarms}`],
    [t("act.rows.recall"), (c) => percent(c.recall)],
    [t("act.rows.surfaced"), (c) => percent(c.surfaced)],
    [t("act.rows.precision"), (c) => percent(c.precision)],
  ];
  const alarms = act.columns.withJudgment.falseAlarms;
  const all = act.columns.experimentalWithJudgment.falseAlarms;
  const byAxe = act.columns.axe.falseAlarms;
  const lead = [
    t("act.alarms.lead", { automatic: act.columns.kikori.falseAlarms }),
    byAxe > 0 ? t("act.alarms.leadAxe", { count: byAxe }) : "",
    alarms === all ? t("act.alarms.leadSame", { alarms }) : t("act.alarms.leadMore", { alarms, all }),
    t("act.alarms.leadReasons"),
  ];
  return (
    <Band tone="sun" labelledBy="act-title">
      <Heading id="act-title" text={t("act.heading")} />
      <p>{t("act.lead", { testcases: act.testcases, rules: act.rules, expected: act.expectedFailures })}</p>
      <DataTable
        caption={t("act.caption")}
        columns={["", ...values.map(([label]) => label)]}
        rows={COLUMNS.map((key) => ({ key, head: t(`act.columns.${key}`), cells: values.map(([, value]) => value(act.columns[key])) }))}
        stack="wide"
        className="table--numbers"
      />
      <Notes items={t("act.notes", { returnObjects: true })} />
      <div className="folds">
        <Fold title={t("act.byRule.title")}>
          <p>{t("act.byRule.body")}</p>
          <FullScoreLegend sample={`${actRules[0]!.expected}`} mark={t("act.byRule.full.mark")} text={t("act.byRule.full.legend")} asText={t("act.byRule.full.legendAsText")} />
          <DataTable
            caption={t("act.byRule.title")}
            captionHidden
            columns={[t("act.byRule.rule"), t("act.byRule.criteria"), t("act.byRule.expected"), ...RULE_COLUMNS.map((key) => t(`act.columns.${key}`))]}
            rows={actRules.map((rule) => ({
              key: rule.id,
              head: <span lang="en">{rule.name}</span>,
              cells: [rule.criteria.join(", "), rule.expected, ...RULE_COLUMNS.map((key) => <FullScore found={rule.found[key]} all={rule.expected} mark={t("act.byRule.full.mark")} />)],
            }))}
            stack="wide"
            className="table--numbers table--line-3"
          />
        </Fold>
      </div>
      <h3 id="alarms-title">{t("act.alarms.heading")}</h3>
      <p>{lead.filter(Boolean).join(useLocale() === "ja" ? "" : " ")}</p>
      <ul className="alarms" aria-labelledby="alarms-title">
        {alarmRules.map((group) => (
          <Alarm key={group.rule} group={group} />
        ))}
      </ul>
      <p>
        {t("act.alarms.once")}
        {useLocale() === "ja" ? null : " "}
        {t("act.alarms.confirm")}
      </p>
    </Band>
  );
}

/** The same judgments made by three models: accuracy against the expected outcomes, and cost. */
function ModelsSection() {
  const { t } = useTranslation("details");
  const { cases, expectedFailures: fail } = models;
  const unknown = Object.fromEntries(models.models.map((each) => [each.id.split("-")[1], each.unknownEvidence]));
  return (
    <Band tone="sun" labelledBy="models-title">
      <Heading id="models-title" text={t("models.heading")} />
      <p>{t("models.lead", { cases, fail, pass: cases - fail })}</p>
      <DataTable
        caption={t("models.caption", { cases })}
        columns={(t("models.columns", { returnObjects: true }) as string[]).map(breakAtBars)}
        rows={models.models.map((each) => ({
          key: each.id,
          head: <span lang="en" className="nowrap">{each.name}</span>,
          cells: [
            <span className="nowrap">{t("models.count", { found: each.agree, share: share(each.agree, cases) })}</span>,
            each.reported,
            each.flagged,
            each.missed,
            each.falseAlarms,
            each.flaggedOk,
            `$${each.costUsd.toFixed(2)}`,
          ],
        }))}
        stack="wide"
        className="table--numbers"
      />
      <Notes items={t("models.notes", { returnObjects: true, cases, ...unknown, effort: models.effort, kikori: models.kikori }) as string[]} />
      <p className="small">{t("models.measured", { kikori: models.kikori, claudeCode: models.claudeCode, date: models.generated })}</p>
    </Band>
  );
}

function OperatedSection() {
  const { t } = useTranslation("details");
  const textOnly = useTextOnly();
  const { expectedFail: fail, expectedPass: pass } = operated;
  const values = [
    ["reported", (c) => c.reported, fail],
    ["surfaced", (c) => c.reported + c.flagged, fail],
    ["judgment", (c) => c.judgment, fail],
    ["notChecked", (c) => c.notChecked, fail],
    ["missed", (c) => c.missed, fail],
    ["falseAlarms", (c) => c.falseAlarms, pass],
  ] as const satisfies readonly (readonly [string, (column: (typeof operated.columns)[Tool]) => number, number])[];
  const strongIfAny = (count: number) => (count > 0 ? <strong>{count}</strong> : count);
  return (
    <Band tone="bark" labelledBy="operated-title">
      <Heading id="operated-title" text={t("operated.heading")} />
      <p>{t("operated.lead", { pages: operated.pages, fail, pass })}</p>
      <p>{t("operated.axeNote")}</p>
      <DataTable
        caption={t("operated.caption")}
        columns={["", ...values.map(([key]) => t(`operated.columns.${key}`))]}
        rows={TOOLS.map((tool) => ({
          key: tool,
          head: t(`operated.tools.${tool}`),
          cells: values.map(([, value, all]) => {
            const count = value(operated.columns[tool]);
            return t("operated.count", { pages: count, share: share(count, all) });
          }),
        }))}
        stack="wide"
        className="table--numbers"
      />
      <Notes items={[t("operated.base", { fail, pass }), ...(t("operated.notes", { returnObjects: true, disputed: operated.disputed }) as string[])]} />

      <h3>{t("operated.byCriterion.heading")}</h3>
      <p>{t("operated.byCriterion.lead")}</p>
      <FullScoreLegend sample={t("operated.byCriterion.found", { found: 3, all: 3 })} mark={t("operated.byCriterion.full.mark")} text={t("operated.byCriterion.full.legend")} asText={t("operated.byCriterion.full.legendAsText")} />
      <DataTable
        caption={t("operated.byCriterion.caption")}
        captionHidden
        columns={[
          t("operated.byCriterion.criterion"),
          t("operated.byCriterion.level"),
          t("operated.byCriterion.fail"),
          ...TOOLS.map((tool) => t(`operated.tools.${tool}`)),
          t("operated.byCriterion.missed"),
          t("operated.byCriterion.falseAlarms"),
        ]}
        rows={operated.criteria.map((criterion) => {
          const { missed, falseAlarms } = criterion.columns.experimental;
          return {
            key: criterion.id,
            head: `${criterion.id} ${nameOf(t, criterion.id)}`,
            className: missed + falseAlarms > 0 ? "is-weak" : undefined,
            cells: [
              criterion.level,
              criterion.fail,
              ...TOOLS.map((tool) => {
                const found = criterion.columns[tool].reported + criterion.columns[tool].flagged;
                return (
                  <FullScore found={found} all={criterion.fail} mark={t("operated.byCriterion.full.mark")}>
                    {t("operated.byCriterion.found", { found, all: criterion.fail })}
                  </FullScore>
                );
              }),
              strongIfAny(missed),
              strongIfAny(falseAlarms),
            ],
          };
        })}
        stack="wide"
        className="table--numbers table--line-3"
      />

      <h3>{t("operated.issues.heading")}</h3>
      <p>{t("operated.issues.lead", { pages: issueCases.length })}</p>
      <Cases caption={t("operated.issues.caption")} list={issueCases} withCriterion />

      <h3>{t("operated.disputed.heading")}</h3>
      <p>{t("operated.disputed.lead", { pages: disputedCases.length })}</p>
      <ul className="list list--wide">
        {disputedCases.map((each) => (
          <li key={each.id}>
            <p>
              <PageLink each={each} /> {t(`operated.disputed.about.${each.expected as Expected}`, { criterion: `${each.criterion} ${nameOf(t, each.criterion)}` })}
            </p>
            <p>
              <strong>{t("operated.disputed.reason")}</strong> <span lang="en">{each.disputed}</span>
            </p>
          </li>
        ))}
      </ul>

      <h3>{t("operated.pages.heading")}</h3>
      <p>{t("operated.pages.lead")}</p>
      <ul className="list">
        {(["default", "experimental"] as const).map((key) => (
          <li key={key}>
            <a href={LINKS.operatedManifests[key]}>{t(`operated.pages.manifests.${key}`)}</a>
          </li>
        ))}
      </ul>
      <div className="folds">
        {operated.criteria.map((criterion) => {
          const list = operatedCases.filter((each) => each.criterion === criterion.id);
          const issues = list.filter(isIssue).length;
          const summary = `${t("operated.pages.summary", { id: criterion.id, name: nameOf(t, criterion.id), count: list.length })}${issues ? t("operated.pages.summaryIssues", { issues }) : ""}`;
          const table = <Cases caption={summary} list={list} />;
          return textOnly ? (
            <div key={criterion.id}>
              <h4>{summary}</h4>
              {table}
            </div>
          ) : (
            <details key={criterion.id} className="fold">
              <summary>{summary}</summary>
              <div className="fold__body">{table}</div>
            </details>
          );
        })}
      </div>
      <p className="small">{t("operated.measured", { kikori: operated.kikori, axe: operated.axeCore, date: operated.generated })}</p>
    </Band>
  );
}

/** The groups of live pages, by the name kikori's benchmark gives them. */
const GROUPS: Record<string, keyof (typeof details)["live"]["groups"]> = {
  "W3C Before and After Demonstration": "bad",
  "ARIA Authoring Practices Guide examples": "apg",
  "kikori.dev": "site",
};

/** A page name from the measurement, with the version of a W3C demo page named in the page's language. */
function PageName({ name }: { name: string }) {
  const { t } = useTranslation("details");
  const match = /^(.*) \((before|after)\)$/.exec(name);
  if (!match) return <span lang="en">{name}</span>;
  return (
    <>
      <span lang="en">{match[1]}</span> ({t(`live.versions.${match[2] as Version}`)})
    </>
  );
}

function LiveSection() {
  const { t } = useTranslation("details");
  const { totals, machine } = sites;
  const facts = [
    [t("live.totals.completed"), t("live.of", { done: totals.completed, all: totals.audits })],
    [t("live.totals.unfinished"), t("live.pages", { pages: totals.pagesWithUnfinishedChecks })],
    [t("live.totals.unstable"), t("live.pages", { pages: totals.pagesWithUnstableStatus })],
    [t("live.totals.median"), t("live.seconds", { value: seconds(totals.medianMs) })],
    [t("live.totals.slowest"), t("live.seconds", { value: seconds(totals.slowestMs) })],
    [t("live.totals.memory"), memory(totals.peakMemoryMb)],
  ];
  return (
    <Band tone="sun" labelledBy="live-title">
      <Heading id="live-title" text={t("live.heading")} />
      <p>{t("live.lead", { pages: totals.pages, runs: sites.runsPerPage })}</p>
      <dl className="totals">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {sites.groups.map((group) => {
        const key = GROUPS[group.group];
        const name = key ? t(`live.groups.${key}`) : group.group;
        return (
          <div key={group.group} className="stack">
            <h3>{name}</h3>
            <p>
              {key ? t(`live.groupNotes.${key}`) : null} <a href={group.about}>{group.about.replace(/^https:\/\//, "")}</a>
            </p>
            <DataTable
              caption={name}
              captionHidden
              columns={t("live.columns", { returnObjects: true })}
              rows={group.pages.map((page) => ({
                key: page.url,
                head: (
                  <a href={page.url}>
                    <PageName name={page.name} />
                  </a>
                ),
                cells: [
                  t("live.of", { done: page.completed, all: page.runs }),
                  seconds(page.medianMs),
                  seconds(page.slowestMs),
                  memory(page.peakMemoryMb),
                  page.stable && page.unfinished === 0 ? t("live.yes") : t("live.no"),
                ],
              }))}
              className="table--numbers"
            />
          </div>
        );
      })}
      <p className="small">
        {t("live.machine", {
          version: sites.kikori,
          date: sites.generated,
          chromium: sites.chromium,
          node: sites.node.replace(/^v/, ""),
          cpus: machine.cpus,
          memoryGb: machine.memoryGb,
        })}
      </p>
    </Band>
  );
}

function TokensSection() {
  const { t } = useTranslation("details");
  const locale = useLocale();
  /** Tokens are rounded: the last digits already change from run to run. */
  const rounded = (to: number) => (value: number) => (Math.round(value / to) * to).toLocaleString(locale);
  // The range in parentheses stays on one line, so that a number is not cut off from the other end of its range.
  const range = (spread: { median: number; min: number; max: number }, show: (value: number) => string) => {
    if (show(spread.min) === show(spread.max)) return show(spread.median);
    const [median, ...rest] = t("tokens.range", { median: show(spread.median), min: show(spread.min), max: show(spread.max) }).split(" (");
    return (
      <>
        {median} <span className="nowrap">({rest.join(" (")}</span>
      </>
    );
  };
  const again = tokens.kikori === act.kikori ? "" : t("tokens.notAgain", { kikori: tokens.kikori, current: act.kikori });
  return (
    <Band tone="bark" labelledBy="tokens-title">
      <Heading id="tokens-title" text={t("tokens.heading")} />
      <p>
        {t("tokens.lead", { runs: Math.min(...tokens.cases.map((each) => each.runs)) })} {again}
      </p>
      <DataTable
        caption={t("tokens.caption")}
        columns={t("tokens.columns", { returnObjects: true })}
        rows={tokens.cases.map((each) => ({
          key: `${each.page}-${each.task}`,
          head: (
            <>
              {t(`tokens.pages.${each.page as Version}`)}
              <span className="task"> {t(`tokens.tasks.${each.task as "checks" | "whole"}`)}</span>
            </>
          ),
          cells: [
            range(each.input, rounded(1000)),
            range(each.output, rounded(100)),
            range(each.turns, String),
            range(each.seconds, (value) => t("tokens.seconds", { value })),
            range(each.costUsd, (value) => `$${value.toFixed(2)}`),
          ],
        }))}
        stack="wide"
        className="table--numbers"
      />
      <Notes items={t("tokens.notes", { returnObjects: true })} />
      <p className="small">{t("tokens.measured", { kikori: tokens.kikori, claudeCode: tokens.claudeCode, model: tokens.models.join(", "), date: tokens.generated })}</p>
    </Band>
  );
}

/** Every table behind the numbers on the page "results": accuracy, runs on live pages, tokens, and what they do not say. */
export default function Details() {
  const { t } = useTranslation("details");
  const paths = usePaths();
  return (
    <Layout>
      <Band tone="sun">
        <Heading level={1} text={t("title")} />
        <p className="lead">{t("lead")}</p>
        <p>{t("measured", { version: act.kikori, date: act.generated })}</p>
        <nav aria-labelledby="contents-title">
          <h2 id="contents-title" className="contents-title">
            {t("contents")}
          </h2>
          <ul className="contents">
            {(["act", "models", "operated", "live", "tokens", "limits"] as const).map((key) => (
              <li key={key}>
                <a href={`#${key}-title`}>{breakAtBars(t(`${key}.heading`))}</a>
              </li>
            ))}
            <li>
              <a href={paths.to("results")}>{t("back")}</a>
            </li>
          </ul>
        </nav>
      </Band>
      <ActSection />
      <ModelsSection />
      <OperatedSection />
      <LiveSection />
      <TokensSection />
      <Band tone="sun" labelledBy="limits-title">
        <Heading id="limits-title" text={t("limits.heading")} />
        <ul className="list">
          {t("limits.items", { returnObjects: true }).map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </Band>
    </Layout>
  );
}
