import { ExpandCard } from "@lily-ui/react";
import { useTranslation } from "react-i18next";
import { useTextOnly } from "../App";
import { Band } from "../components/Band";
import { Command } from "../components/Command";
import { Fold } from "../components/Fold";
import { Heading } from "../components/Heading";
import { MovePicture } from "../components/MovePicture";
import { Rich } from "../components/Rich";
import { Layout } from "../Layout";
import { INSTALL } from "../links";

/** What kikori does to a page, and the tool and the success criteria behind each move. */
export default function Tools() {
  const { t } = useTranslation("tools");
  const textOnly = useTextOnly();
  return (
    <Layout>
      <Band tone="sun">
        <Heading level={1} text={t("title")} />
      </Band>
      <Band tone="sun">
        <ul className="moves">
          {t("moves", { returnObjects: true }).map((move) => {
            const details = (
              <>
                <p>{move.detail}</p>
                <p>
                  {t("tool")}
                  <code>{move.tool}</code>
                </p>
                <p>
                  {t("criteria")}
                  {move.criteria}
                </p>
              </>
            );
            return (
              <li key={move.tool}>
                {textOnly ? (
                  <>
                    <Heading text={move.title} />
                    <p>{move.body}</p>
                    {details}
                  </>
                ) : (
                  <ExpandCard title={move.title} summary={move.body} media={<MovePicture tool={move.tool} />} headingLevel={2} closeLabel={t("close")}>
                    {details}
                  </ExpandCard>
                )}
              </li>
            );
          })}
        </ul>
      </Band>
      <Band tone="bark" labelledBy="one">
        <Heading id="one" text={t("one.heading")} />
        <p className="tool-name">
          <code>audit_page</code>
        </p>
        <p>{t("one.body")}</p>
        <div className="folds">
          <Fold title={t("one.others.title")}>
            <ul className="list">
              {t("one.others.items", { returnObjects: true }).map((item) => (
                <li key={item.tool}>
                  <code>{item.tool}</code> {item.body}
                </li>
              ))}
            </ul>
          </Fold>
          <Fold title={t("one.experimental.title")}>
            <p>{t("one.experimental.body")}</p>
            <Command code={`${INSTALL} --experimental media,form-errors`} />
            <ul className="list">
              {t("one.experimental.items", { returnObjects: true }).map((item) => (
                <li key={item.name}>
                  <code>{item.name}</code>: {item.label}
                </li>
              ))}
            </ul>
            <p>{t("one.experimental.after")}</p>
          </Fold>
          <Fold title={t("one.states.title")}>
            <p>
              <Rich text={t("one.states.body")} />
            </p>
          </Fold>
        </div>
      </Band>
      {/* The page "axe" that was here before leads to this address. */}
      <Band tone="sun" labelledBy="axe">
        <Heading id="axe" text={t("axe.heading")} />
        <p>{t("axe.lead")}</p>
        <div className="pair">
          {(["reads", "moves"] as const).map((side) => (
            <div key={side} className={`pair__side pair__side--${side}`}>
              <h3>{t(`axe.${side}.heading`)}</h3>
              <ul className="list">
                {t(`axe.${side}.items`, { returnObjects: true }).map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <p className="small">{t("axe.marks")}</p>
      </Band>
    </Layout>
  );
}
