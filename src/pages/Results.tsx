import { useTranslation } from "react-i18next";
import { usePaths } from "../App";
import { Band } from "../components/Band";
import { Bars } from "../components/Bars";
import { DataTable } from "../components/DataTable";
import { Fold } from "../components/Fold";
import { FullScore, FullScoreLegend } from "../components/FullScore";
import { Heading } from "../components/Heading";
import { Rings } from "../components/Rings";
import guidelines from "../data/act-guidelines.json";
import act from "../data/act.json";
import models from "../data/models.json";
import operated from "../data/operated.json";
import sites from "../data/sites.json";
import tokens from "../data/tokens.json";
import { breakAtBars } from "../i18n";
import type results from "../locales/en/results.json";
import { Layout } from "../Layout";

const TOOLS = ["axe", "kikori", "experimental"] as const;
const found = (tool: (typeof TOOLS)[number]) => operated.columns[tool].reported + operated.columns[tool].flagged;
const share = (tool: (typeof TOOLS)[number]) => (found(tool) / operated.expectedFail) * 100;
const part = (count: number) => (count / operated.expectedFail) * 100;
const { totals } = sites;
const GROWTH = ["axe", "kikori", "withJudgment", "experimentalWithJudgment"] as const;
const sum = (value: (row: (typeof guidelines)[number]) => number) => guidelines.reduce((total, row) => total + value(row), 0);

/** The measurements in a few large numbers. Everything behind them is on the page "details". */
export default function Results() {
  const { t } = useTranslation(["results", "common"]);
  const paths = usePaths();
  const cost = tokens.cases.find((each) => each.page === "before" && each.task === "checks")!.costUsd.median;
  const full = (count: number, all: number) => <FullScore found={count} all={all} mark={t("guidelines.full.mark")} />;
  const facts: [string, string][] = [
    [`${totals.completed} / ${totals.audits}`, t("live.completed", { pages: totals.pages, runs: sites.runsPerPage })],
    [t("live.pages", { value: totals.pagesWithUnstableStatus }), t("live.unstable")],
    [t("live.seconds", { value: (totals.medianMs / 1000).toFixed(1) }), t("live.median")],
    [`$${cost.toFixed(2)}`, t("live.cost")],
  ];
  return (
    <Layout>
      <Band tone="sun">
        <Heading level={1} text={t("title")} />
        <p className="lead">{t("lead", { axe: share("axe").toFixed(1), kikori: share("kikori").toFixed(1) })}</p>
      </Band>
      <Band tone="sun">
        <Bars
          label={t("bars.title")}
          bars={TOOLS.map((tool) => ({
            key: tool,
            label: t(`bars.${tool}`),
            reported: part(operated.columns[tool].reported),
            flagged: part(operated.columns[tool].flagged),
            note: t("of", { found: found(tool), all: operated.expectedFail }),
          }))}
        />
        <p className="small">{t("barsNote", { all: operated.expectedFail })}</p>
      </Band>
      <Band tone="bark" split labelledBy="rings">
        <Rings>
          <Heading id="rings" text={t("rings")} />
        </Rings>
      </Band>
      <Band tone="sun" labelledBy="live">
        <Heading id="live" text={t("live.heading")} />
        <ul className="facts">
          {facts.map(([value, label]) => (
            <li key={label}>
              <strong>{value}</strong> <span>{label}</span>
            </li>
          ))}
        </ul>
        <p className="small">{t("live.note", { pages: totals.pages })}</p>
      </Band>
      <Band tone="bark" labelledBy="models">
        <Heading id="models" text={t("models.heading")} />
        <p>{t("models.lead", { cases: models.cases })}</p>
        <DataTable
          caption={t("models.caption")}
          captionHidden
          stack="never"
          className="table--numbers table--compact"
          columns={[t("models.columns.model"), ...(["agree", "missed", "falseAlarms", "cost"] as const).map((key) => breakAtBars(t(`models.columns.${key}`, { cases: models.cases })))]}
          rows={models.models.map((each) => ({
            key: each.id,
            head: <span lang="en">{each.name}</span>,
            cells: [`${((each.agree / models.cases) * 100).toFixed(1)}%`, each.missed, each.falseAlarms, `$${each.costUsd.toFixed(2)}`],
          }))}
        />
        <p className="small">{t("models.note", { kikori: models.kikori, date: models.generated })}</p>
        <p>
          <a href={`${paths.to("details")}#models-title`}>{t("models.more")}</a>
        </p>
      </Band>
      <Band tone="sun">
        <p className="strong">{t("common:limit")}</p>
        <div className="folds">
          <Fold title={t("guidelines.title")}>
            <p>{t("guidelines.body")}</p>
            <FullScoreLegend sample={`${guidelines[0]!.expected}`} mark={t("guidelines.full.mark")} text={t("guidelines.full.legend")} asText={t("guidelines.full.legendAsText")} />
            <DataTable
              caption={t("guidelines.title")}
              captionHidden
              stack="never"
              className="table--numbers table--compact table--line-2"
              columns={[t("guidelines.columns.guideline"), t("guidelines.columns.expected"), ...GROWTH.map((key) => breakAtBars(t(`guidelines.columns.${key}`)))]}
              rows={[
                ...guidelines.map((row) => ({
                  key: row.id,
                  head: `${row.id} ${t(`guidelines.names.${row.id.replace(".", "-") as keyof (typeof results)["guidelines"]["names"]}`)}`,
                  cells: [row.expected, ...GROWTH.map((key) => full(row.found[key], row.expected))],
                })),
                { key: "total", head: t("guidelines.total"), className: "is-total", cells: [sum((row) => row.expected), ...GROWTH.map((key) => full(sum((row) => row.found[key]), sum((row) => row.expected)))] },
              ]}
            />
          </Fold>
          <Fold title={t("alarms.title")}>
            <p>{t("alarms.body", { operated: operated.columns.kikori.falseAlarms })}</p>
            <ul className="list">
              <li>{t("alarms.kikori", { found: act.columns.kikori.falseAlarms })}</li>
              <li>
                {t("alarms.judged", { found: act.columns.withJudgment.falseAlarms })}
                <br />
                {t("alarms.judgedWhy")}
              </li>
              <li>
                {t("alarms.axe", { found: act.columns.axe.falseAlarms })}
                <br />
                {t("alarms.axeWhy")}
              </li>
            </ul>
          </Fold>
          <Fold title={t("method.title")}>
            <p>{t("method.body", { date: sites.generated })}</p>
          </Fold>
        </div>
        <p>
          <a href={paths.to("details")}>{t("details")}</a>
        </p>
      </Band>
    </Layout>
  );
}
