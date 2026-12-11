// Writes the sitemap from the list of pages in scripts/pages.mjs. scripts/prerender.mjs calls it at the
// end of the build, so the sitemap can never fall behind the pages.
//
// lastmod is the day of the last commit that changed one of the files a page is made of: its HTML
// shell, the components it renders, the data files it shows and the files every page shares. It is
// left out when git cannot say: outside a repository, in a shallow clone (where every file seems to
// have changed in the newest commit), or when one of the files has changes that are not committed.
// The time of the build is never written.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { entries } from "./pages.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

function git(args) {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

/** True when git knows the whole history of this checkout. */
export function historyAvailable() {
  return git(["rev-parse", "--is-inside-work-tree"]) === "true" && git(["rev-parse", "--is-shallow-repository"]) === "false";
}

/**
 * The time of the last commit that changed one of the files, as git records it, or null when it is not known.
 * @param {string[]} files
 */
export function lastCommitOf(files) {
  // A file that is new or changed and not committed has no date yet.
  const pending = git(["status", "--porcelain", "--", ...files]);
  if (pending === null || pending !== "") return null;
  const tracked = git(["ls-files", "--", ...files]);
  if (tracked === null || tracked.split("\n").filter(Boolean).length !== new Set(files).size) return null;
  return git(["log", "-1", "--format=%cI", "--", ...files]) || null;
}

const escape = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The sitemap as text, and how many of its entries carry a lastmod. */
export function sitemap() {
  const known = historyAvailable();
  let dated = 0;
  const urls = entries().map((page) => {
    const lastmod = known ? lastCommitOf(page.sources) : null;
    if (lastmod) dated += 1;
    const alternates = Object.entries(page.alternates).map(([lang, href]) => `    <xhtml:link rel="alternate" hreflang="${lang}" href="${escape(href)}"/>`);
    return ["  <url>", `    <loc>${escape(page.address)}</loc>`, ...(lastmod ? [`    <lastmod>${lastmod}</lastmod>`] : []), ...alternates, "  </url>"].join("\n");
  });
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"\n        xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join("\n")}\n</urlset>\n`;
  return { xml, dated, total: urls.length, known };
}
