import { useId } from "react";
import type { Locale } from "../i18n";

/** The flag that stands for a language in the header. The link around it carries the name of the language. */
export function Flag({ of }: { of: Locale }) {
  const clip = useId();
  if (of === "ja") {
    return (
      <svg className="flag" viewBox="0 0 60 40" aria-hidden="true" focusable="false">
        <rect width="60" height="40" fill="#fff" />
        <circle cx="30" cy="20" r="12" fill="#bc002d" />
      </svg>
    );
  }
  return (
    <svg className="flag" viewBox="0 0 60 40" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <clipPath id={clip}>
        <path d="M30 20h30v20zv20H0zH0V0zV0h30z" />
      </clipPath>
      <rect width="60" height="40" fill="#012169" />
      <path d="M0 0 60 40M60 0 0 40" stroke="#fff" strokeWidth="8" />
      <path d="M0 0 60 40M60 0 0 40" stroke="#c8102e" strokeWidth="5" clipPath={`url(#${clip})`} />
      <path d="M30 0v40M0 20h60" stroke="#fff" strokeWidth="13" />
      <path d="M30 0v40M0 20h60" stroke="#c8102e" strokeWidth="8" />
    </svg>
  );
}
