import { Fragment } from "react";
import { useTextOnly } from "../App";

/**
 * A heading. In its text "|" marks a place between phrases where a line may break, and a new line in the text always
 * breaks. Japanese has no spaces to break at, and not every browser can find the phrases by itself.
 */
export function Heading({ level = 2, id, text }: { level?: 1 | 2; id?: string; text: string }) {
  const Tag = `h${level}` as const;
  if (useTextOnly()) return <Tag>{text.replace(/ ?\n/g, /[\u3000-\u9fff]/.test(text) ? "" : " ").replaceAll("|", "")}</Tag>;
  return (
    <Tag id={id}>
      {text.split("\n").map((line, index) => (
        <Fragment key={index}>
          {index > 0 ? " " : null}
          <span className="line">
            {line.split("|").map((phrase, at) => (
              <Fragment key={at}>
                <span className="phrase">{phrase.trimEnd()}</span>
                {phrase.endsWith(" ") ? " " : null}
              </Fragment>
            ))}
          </span>
        </Fragment>
      ))}
    </Tag>
  );
}
