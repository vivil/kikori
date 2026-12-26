import { Fragment } from "react";

/** Text with <code>…</code> in it, as the files in src/locales/ write command-line options and tool names. */
export function Rich({ text }: { text: string }) {
  return text.split(/<code>(.*?)<\/code>/).map((part, index) => (index % 2 === 1 ? <code key={index}>{part}</code> : <Fragment key={index}>{part}</Fragment>));
}
