import { useTranslation } from "react-i18next";
import { usePaths } from "../App";
import { Band } from "../components/Band";
import { Demo } from "../components/Demo";
import { Heading } from "../components/Heading";
import { Install } from "../components/Install";
import { Rings } from "../components/Rings";
import { AuditedPage, Woodpile } from "../components/Woodpile";
import { Layout } from "../Layout";

export default function Home() {
  const { t } = useTranslation(["home", "pile", "common"]);
  const paths = usePaths();
  return (
    <Layout>
      <Band tone="sun" split labelledBy="title">
        <div className="stack">
          <Heading level={1} id="title" text={t("title")} />
          <p className="lead">{t("lead")}</p>
          <Install />
        </div>
        <Demo />
      </Band>
      <Band tone="bark" split labelledBy="rings">
        <Rings>
          <Heading id="rings" text={t("rings")} />
        </Rings>
      </Band>
      <Band tone="moss" split labelledBy="pile">
        <div className="stack">
          <Heading id="pile" text={t("pile.heading")} />
          <p className="lead">{t("pile.lead")}</p>
          <p>{t("pile:hint")}</p>
          <AuditedPage />
        </div>
        <Woodpile />
      </Band>
      <Band tone="sun" labelledBy="unknown">
        <Heading id="unknown" text={t("unknown.heading")} />
        <p>{t("unknown.body")}</p>
        <p className="strong">{t("common:limit")}</p>
        <a className="button" href={paths.to("start")}>
          {t("common:add")}
        </a>
      </Band>
    </Layout>
  );
}
