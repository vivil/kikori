import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useTextOnly } from "../App";

const OPS = ["narrow", "widen", "tab", "hover"] as const;

/** A red mark drawn by hand around the part of the sample page that fails. */
const Mark = () => (
  <svg className="demo__mark" viewBox="0 0 200 100" preserveAspectRatio="none">
    <path d="M24 58 C10 22 70 2 116 6 C176 10 204 42 184 70 C164 98 62 104 26 78 C10 66 14 40 44 24" />
  </svg>
);

/**
 * A sample page that the visitor operates the way kikori does, to see what breaks. The page itself is a picture and is
 * hidden from screen readers: the buttons and the finding below it say the same in words.
 */
export function Demo() {
  const { t } = useTranslation("demo");
  const [op, setOp] = useState<(typeof OPS)[number]>("narrow");
  if (useTextOnly()) {
    return (
      <>
        <p>{t("note")}</p>
        <ul>
          {OPS.map((key) => (
            <li key={key}>
              {t(`ops.${key}.label`)} ({t(`ops.${key}.result`)}): {t(`ops.${key}.why`)}
            </li>
          ))}
        </ul>
      </>
    );
  }
  return (
    <div className="demo">
      <div className={`demo__stage demo__stage--${op}`} aria-hidden="true">
        <div className="demo__page">
          <div className="demo__name">{t("page.name")}</div>
          <div className="demo__body">
            <div className="demo__text">{t("page.body")}</div>
            {op === "widen" ? <Mark /> : null}
          </div>
          <div className="demo__hours">
            {t("page.hours")}
            {op === "narrow" ? <Mark /> : null}
          </div>
          <div className="demo__row">
            <span className="demo__book">{t("page.book")}</span>
            <span className="demo__way">
              <u>{t("page.way")}</u>
              {op === "tab" ? (
                <>
                  <Mark />
                  <span className="demo__focus">{t("page.focus")}</span>
                </>
              ) : null}
            </span>
            <span className="demo__help">
              ?
              {op === "hover" ? (
                <span className="demo__tip">
                  {t("page.tip")}
                  <Mark />
                </span>
              ) : null}
            </span>
          </div>
        </div>
      </div>
      <div role="group" aria-label={t("group")} className="demo__ops">
        {OPS.map((key) => (
          <button key={key} type="button" aria-pressed={key === op} onClick={() => setOp(key)}>
            {t(`ops.${key}.label`)}
          </button>
        ))}
      </div>
      <div className="demo__finding" role="status">
        <p className="demo__result">{t(`ops.${op}.result`)}</p>
        <p>{t(`ops.${op}.why`)}</p>
      </div>
      <p className="small">{t("note")}</p>
    </div>
  );
}
