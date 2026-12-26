import { Tabs } from "@lily-ui/react";
import type { MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { useTextOnly } from "../App";
import { ADD, SETTINGS } from "../links";
import { Command } from "./Command";

const AGENTS = [
  { key: "claude", how: "terminal", code: ADD.claude },
  { key: "codex", how: "terminal", code: ADD.codex },
  { key: "gemini", how: "terminal", code: ADD.gemini },
  { key: "grok", how: "terminal", code: ADD.grok },
  { key: "other", how: "settings", code: SETTINGS },
] as const;

/** A name whose second word is left out where all the tabs would not fit beside each other ("Claude Code", "Grok Build"). */
function Name({ text }: { text: string }) {
  const [first, ...rest] = text.split(" ");
  return (
    <>
      {first}
      {rest.length > 0 && <span className="agents__rest">{`\u00a0${rest.join(" ")}`}</span>}
    </>
  );
}

/** Where the tabs still do not fit, a tab that is cut off moves into view when it is chosen. */
const showWhole = ({ target }: MouseEvent) => (target as Element).closest("[role=tab]")?.scrollIntoView({ block: "nearest", inline: "nearest" });

/** How to add kikori to each coding agent: a tab per agent, with what to run or write and a button that copies it. */
export function Install() {
  const { t } = useTranslation();
  const parts = AGENTS.map(({ key, how, code }) => ({
    id: key,
    label: t(`agents.names.${key}`),
    content: (
      <>
        <p>{t(`agents.how.${how}`)}</p>
        <Command code={code} block={code === SETTINGS} label={t("agents.settings")} />
        {key === "grok" && (
          <>
            <p>{t("agents.how.desktop")}</p>
            <Command code={SETTINGS} block label={t("agents.settings")} />
          </>
        )}
      </>
    ),
  }));
  if (useTextOnly()) {
    return parts.map(({ id, label, content }) => (
      <div key={id}>
        <p>
          <strong>{label}</strong>
        </p>
        {content}
      </div>
    ));
  }
  return (
    <div className="agents" onClick={showWhole}>
      <Tabs items={parts.map((part) => ({ ...part, label: <Name text={part.label} /> }))} label={t("agents.label")} defaultValue="claude" />
    </div>
  );
}
