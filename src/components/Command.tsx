import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useTextOnly } from "../App";
import { INSTALL } from "../links";

/** A command to run, or a block of settings or data, with a button that copies it. */
export function Command({ code = INSTALL, block = false, label }: { code?: string; block?: boolean; label?: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const text = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 4000);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      // The browser refused. Select the text instead, so that it can be copied by hand.
      const selection = getSelection();
      if (text.current && selection) selection.selectAllChildren(text.current);
    }
  };

  if (useTextOnly()) {
    return (
      <pre>
        <code>{code}</code>
      </pre>
    );
  }
  return (
    <div className={block ? "command command--block" : "command"}>
      {block ? (
        <pre tabIndex={0} role="region" aria-label={label}>
          <code ref={text}>{code}</code>
        </pre>
      ) : (
        // The command wraps between its words and nowhere else, so that it can be read before it is copied.
        <code ref={text}>
          {code.split(" ").map((word, index) => (
            <span key={index}>
              {index > 0 ? " " : null}
              <span className="nowrap">{word}</span>
            </span>
          ))}
        </code>
      )}
      <button type="button" onClick={copy} aria-label={copied ? undefined : block ? t("copy.code") : t("copy.commandLabel")}>
        {copied ? t("copy.copied") : t("copy.command")}
      </button>
      <span className="visually-hidden" role="status">
        {copied ? t("copy.copied") : ""}
      </span>
    </div>
  );
}
