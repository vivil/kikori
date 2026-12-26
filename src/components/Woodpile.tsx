import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocale, useTextOnly } from "../App";
import statuses from "../data/statuses.json";
import { LINKS } from "../links";
import { DataTable } from "./DataTable";

/**
 * What the pile shows. The first five are statuses that kikori returns. kikori returns "not_checked" for the rest, and
 * the last three say why: the criterion compares pages, its check is off by default, or a person has to look.
 */
const STATUSES = ["fail", "review", "needs_judgment", "no_issue_found", "inapplicable", "pages", "experimental", "person"] as const;
export type Status = (typeof STATUSES)[number];
const VERSIONS = ["before", "after"] as const;
type Version = (typeof VERSIONS)[number];

/** The criteria that compare pages with each other. */
const ACROSS_PAGES = ["2.4.5", "3.2.3", "3.2.4", "3.2.6", "3.3.7"];
/** The experimental check that looks at a criterion the default checks leave out. */
const EXPERIMENTAL: Record<string, string> = { "1.4.2": "media", "2.2.1": "time-limits", "3.3.1": "form-errors", "3.3.3": "form-errors", "3.3.4": "form-errors" };

const statusOf = (id: string, status: string): Status =>
  status !== "not_checked" ? (status as Status) : ACROSS_PAGES.includes(id) ? "pages" : EXPERIMENTAL[id] ? "experimental" : "person";

/** The mark on the end of a log. Each status has its own shape, so that it does not depend on the colour. */
const MARKS: Record<Status, string> = {
  fail: "M-8 -8 L8 8 M8 -8 L-8 8",
  review: "M-5 -5 C-5 -11 6 -11 6 -4 C6 0 0 0 0 4 M0 10 L0 10.1",
  needs_judgment: "M-8 0 L-8 0.1 M0 0 L0 0.1 M8 0 L8 0.1",
  no_issue_found: "M9 0 A9 9 0 1 1 8.9 -1 M3 0 A3 3 0 1 1 2.9 -0.5",
  inapplicable: "M-8 0 L8 0",
  pages: "M-9 -9 L3 -9 L3 5 L-9 5 Z M-3 10 L9 10 L9 -4",
  experimental: "M-9 0 L9 0 M0 -9 L0 9",
  person: "M4 -6 A4 4 0 1 1 3.9 -6.8 M-9 10 C-9 0 9 0 9 10",
};

const Log = ({ status }: { status: Status }) => (
  <svg className={`log log--${status}`} viewBox="-28 -27 56 54" aria-hidden="true">
    <circle r="24" />
    <path d={MARKS[status]} />
  </svg>
);

/** Rows of six and five logs in turn, so that each row lies in the gaps of the one before. */
function rowsOf<T>(logs: T[]): T[][] {
  const rows: T[][] = [];
  for (let at = 0, size = 6; at < logs.length; at += size, size = size === 6 ? 5 : 6) rows.push(logs.slice(at, at + size));
  return rows;
}

function useStatusText() {
  const { t } = useTranslation(["pile", "common"]);
  return (id: string, { status, fail }: { status: string; fail: number }) => {
    const name = t(`common:statuses.${statusOf(id, status)}`);
    return fail > 0 ? t("statusFails", { status: name, fails: fail }) : name;
  };
}

/** The status of every criterion on both versions of the page, as a table. */
export function StatusTable() {
  const { t } = useTranslation(["pile", "common"]);
  const text = useStatusText();
  return (
    <DataTable
      caption={t("table.caption")}
      columns={[t("table.columns.criterion"), t("table.columns.level"), t("common:versions.before"), t("common:versions.after")]}
      rows={statuses[useLocale()].map((row) => ({ key: row.id, head: `${row.id} ${row.name}`, cells: [row.level, text(row.id, row.before), text(row.id, row.after)] }))}
    />
  );
}

/**
 * The result of an audit as a pile of logs, one for each success criterion. The logs are radio buttons: Tab reaches the
 * pile once, and the arrow keys move from log to log.
 */
export function Woodpile() {
  const { t } = useTranslation(["pile", "common"]);
  const text = useStatusText();
  const name = useId();
  const [version, setVersion] = useState<Version>("before");
  const [chosen, setChosen] = useState(0);
  const all = statuses[useLocale()];
  const countOf = (status: Status, on: Version) => all.filter((row) => statusOf(row.id, row[on].status) === status).length;

  if (useTextOnly()) {
    return (
      <ul>
        {STATUSES.map((status) => (
          <li key={status}>
            {t(`common:statuses.${status}`)}: {VERSIONS.map((each) => `${t(`common:versions.${each}`)} ${countOf(status, each)}`).join(", ")}
          </li>
        ))}
      </ul>
    );
  }

  const row = all[chosen]!;
  const status = statusOf(row.id, row[version].status);
  return (
    <div className="pile">
      <div role="group" aria-label={t("versions")} className="pile__versions">
        {VERSIONS.map((each) => (
          <button key={each} type="button" aria-pressed={each === version} onClick={() => setVersion(each)}>
            {t(`common:versions.${each}`)}
          </button>
        ))}
      </div>
      <fieldset className="pile__logs">
        <legend className="visually-hidden">{t("group")}</legend>
        {rowsOf(all.map((each, index) => ({ ...each, index }))).map((logs) => (
          <div key={logs[0]!.id} className="pile__row">
            {logs.map((each) => (
              <label key={each.id} className="pile__log">
                <input type="radio" name={name} checked={each.index === chosen} onChange={() => setChosen(each.index)} />
                <Log status={statusOf(each.id, each[version].status)} />
                <span className="visually-hidden">{t("option", { id: each.id, name: each.name, status: text(each.id, each[version]) })}</span>
              </label>
            ))}
          </div>
        ))}
      </fieldset>
      <div className="pile__chosen">
        <p className="pile__name">
          {row.id} {row.name}
        </p>
        <p className="pile__status">{text(row.id, row[version])}</p>
        {/* The name of the log already says the rest. */}
        <p role="status">{status === "fail" ? t("meaning.fail", { count: row[version].fail }) : t(`meaning.${status}`, { name: EXPERIMENTAL[row.id] })}</p>
      </div>
      <ul className="pile__legend" aria-label={t("legend")}>
        {STATUSES.map((each) => (
          <li key={each}>
            <Log status={each} />
            {t(`common:statuses.${each}`)}{"\u00a0"}
            {countOf(each, version)}
          </li>
        ))}
      </ul>
      <p className="small">{t("reasons")}</p>
    </div>
  );
}

/** Names the page that was audited and links to it. */
export function AuditedPage() {
  const { t } = useTranslation("pile");
  return (
    <p>
      {t("source.before")}
      <a href={LINKS.demo}>{t("source.link")}</a>
      {t("source.after")}
    </p>
  );
}
