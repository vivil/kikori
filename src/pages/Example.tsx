import { useTranslation } from "react-i18next";
import { useLocale } from "../App";
import { Band } from "../components/Band";
import { Command } from "../components/Command";
import { Fold } from "../components/Fold";
import { Heading } from "../components/Heading";
import { AuditedPage, StatusTable, Woodpile, type Status } from "../components/Woodpile";
import example from "../data/example.json";
import { Layout } from "../Layout";
import { INSTALL } from "../links";

const json = (value: unknown) => JSON.stringify(value, null, 2);

/** What audit_page and collect_evidence returned for a page that W3C publishes to be tested. */
export default function Example() {
  const { t } = useTranslation(["example", "pile", "common"]);
  const data = example[useLocale()];
  const { finding } = data;
  return (
    <Layout>
      <Band tone="sun">
        <Heading level={1} text={t("title")} />
        <p className="lead">{t("lead")}</p>
        <AuditedPage />
      </Band>
      <Band tone="moss">
        <Woodpile />
      </Band>
      <Band tone="sun" labelledBy="finding">
        <Heading id="finding" text={t("finding.heading")} />
        <div className="finding">
          <p className="finding__head">
            <span className="tag">{t("common:statuses.fail")}</span> {finding.sc.id} {finding.sc.name}
          </p>
          <p>{finding.message}</p>
          <p>
            <code>{finding.selector}</code>
          </p>
        </div>
        <div className="folds">
          <Fold title={t("table")}>
            <StatusTable />
          </Fold>
          <Fold title={t("failed.title")}>
            <ul className="list list--wide">
              {data.failed.map((row) => (
                <li key={row.id}>
                  <strong>
                    {row.id} {row.name}
                  </strong>
                  {row.example ? (
                    <>
                      <p>{row.example.message}</p>
                      <p>
                        <code>{row.example.selector}</code>
                      </p>
                    </>
                  ) : null}
                  {row.after ? <p>{t("failed.fixed", { status: t(`common:statuses.${row.after as Status}`) })}</p> : null}
                </li>
              ))}
            </ul>
          </Fold>
          <Fold title={t("json.title")}>
            <p>{t("json.body")}</p>
            <Command block code={json(finding)} label={t("json.label")} />
          </Fold>
          <Fold title={t("evidence.title")}>
            <p>{t("evidence.body")}</p>
            <Command block code={json(data.evidence)} label={t("evidence.label")} />
          </Fold>
          <Fold title={t("conditions.title")}>
            <p>{t("conditions.body", { version: example.kikori, date: example.generated, seconds: Math.round(data.seconds.before / 5) * 5 })}</p>
            <ul className="list">
              <li>
                <a href={example.urls.before}>{t("conditions.before")}</a>
              </li>
              <li>
                <a href={example.urls.after}>{t("conditions.after")}</a>
              </li>
            </ul>
            <p>{t("conditions.host")}</p>
            <Command code={`${INSTALL} --allow-host www.w3.org`} />
          </Fold>
        </div>
        <p className="strong">{t("common:limit")}</p>
      </Band>
    </Layout>
  );
}
