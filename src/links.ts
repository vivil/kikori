import type { Locale } from "./i18n";

const REPO = "https://github.com/vivil/kikori";

/** The command that adds kikori to Claude Code. Options go after it. */
export const INSTALL = "claude mcp add kikori -- npx -y kikori";

/** The command for each agent that has one. Gemini CLI refuses the project's own settings in a folder it does not trust, so kikori goes into the user's. */
export const ADD = {
  claude: INSTALL,
  codex: "codex mcp add kikori -- npx -y kikori",
  gemini: "gemini mcp add -s user kikori npx -y kikori",
  grok: "grok mcp add kikori -- npx -y kikori",
};

/** The same for agents that read a settings file. */
export const SETTINGS = `{
  "mcpServers": {
    "kikori": {
      "command": "npx",
      "args": ["-y", "kikori"]
    }
  }
}`;

export const LINKS = {
  repo: REPO,
  npm: "https://www.npmjs.com/package/kikori",
  issues: `${REPO}/issues`,
  readme: (locale: Locale) => (locale === "ja" ? `${REPO}/blob/main/README.ja.md` : `${REPO}#readme`),
  /** The expected outcome of each operated test page and the reason for it, copied onto this site. */
  operatedManifests: { default: "/benchmarks/operated/manifest-default.json", experimental: "/benchmarks/operated/manifest-experimental.json" },
  /** The W3C page that the example results come from, with an account of what is wrong on it. */
  demo: "https://www.w3.org/WAI/demos/bad/",
};
