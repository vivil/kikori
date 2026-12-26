import { useTranslation } from "react-i18next";
import { Band } from "../components/Band";
import { Command } from "../components/Command";
import { Fold } from "../components/Fold";
import { Heading } from "../components/Heading";
import { Install } from "../components/Install";
import { Rich } from "../components/Rich";
import { Layout } from "../Layout";
import { INSTALL } from "../links";

/** How to add kikori, in three steps, and what some visitors need besides. */
export default function Start() {
  const { t } = useTranslation("start");
  return (
    <Layout>
      <Band tone="sun">
        <Heading level={1} text={t("title")} />
      </Band>
      <Band tone="sun">
        <ol className="steps">
          <li>
            <Heading text={t("steps.add")} />
            <Install />
            <p className="small">{t("requires")}</p>
          </li>
          <li>
            <Heading text={t("steps.ask")} />
            <p className="prompt">{t("prompt")}</p>
          </li>
          <li>
            <Heading text={t("steps.fix")} />
            <p>{t("fix")}</p>
            <ul className="prompts">
              {t("fixPrompts", { returnObjects: true }).map((prompt) => (
                <li key={prompt} className="prompt">
                  {prompt}
                </li>
              ))}
            </ul>
          </li>
        </ol>
      </Band>
      <Band tone="bark" labelledBy="when">
        <Heading id="when" text={t("when")} />
        <p>{t("whenNote")}</p>
        <div className="folds">
          <Fold title={t("hosts.title")}>
            <p>{t("hosts.body")}</p>
            <Command code={`${INSTALL} --allow-host www.example.com`} />
          </Fold>
          {/* The page "record" that was here before leads to this address. */}
          <Fold id="record" title={t("record.title")}>
            <p>{t("record.body")}</p>
            <Command code={`${INSTALL} --keep-record ./kikori-record`} />
            <ul className="list">
              {t("record.items", { returnObjects: true }).map((item) => (
                <li key={item}>
                  <Rich text={item} />
                </li>
              ))}
            </ul>
          </Fold>
          <Fold title={t("options.title")}>
            <ul className="list">
              {t("options.items", { returnObjects: true }).map((item) => (
                <li key={item}>
                  <Rich text={item} />
                </li>
              ))}
            </ul>
          </Fold>
          <Fold title={t("android.title")}>
            <p>{t("android.body")}</p>
            <Command code="claude mcp add kikori-mobile -- npx -y kikori-mobile --browser com.android.chrome --allow-host www.example.com" />
            <ul className="list">
              {t("android.items", { returnObjects: true }).map((item) => (
                <li key={item}>
                  <Rich text={item} />
                </li>
              ))}
            </ul>
          </Fold>
        </div>
      </Band>
    </Layout>
  );
}
