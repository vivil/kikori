# kikori website

The source of the [kikori](https://github.com/vivil/kikori) website, published at <https://kikori.dev/>.

This branch holds only the website. The kikori packages live on the `main` branch.

## How it is built

- React and [@lily-ui/react](https://www.npmjs.com/package/@lily-ui/react), bundled with Vite.
- Seven pages, each in English and in Japanese (under `ja/`): the home page, `how/` (how it works), `tools/` (the tools), `example/` (what an audit returns), `results/` (the measurements), `start/` (how to add it) and `axe/` (running axe-core through MCP, for people who search for that). Their text is in `src/content.ts`.
- `scripts/pages.mjs` is the one list of pages. The Vite inputs, the page switch, the prerender, `llms.txt`, the sitemap, the font subsets and the build check all read it.
- Each page is also written as Markdown (`index.md` beside `index.html`) and listed in `llms.txt`, both by `scripts/prerender.mjs`. The same script writes `sitemap.xml` and the structured data (JSON-LD) in the head of each page: the website and the software on the home pages, the breadcrumbs on the others. `functions/_middleware.js` is a Cloudflare Pages function that answers a request with `Accept: text/markdown` with that Markdown; `public/_routes.json` keeps other files away from it.
- The numbers are in `src/data/`, copied from kikori's own result files by `scripts/import-data.mjs`. Two things are typed by hand in `src/content.ts`, because the result files do not hold them: the day the model made its judgments and the number of rules it judged (`JUDGED`, `JUDGED_RULES`).
- The pages are rendered to HTML at build time, so they can be read without JavaScript.
- `404.html` and `ja/404.html` are the not-found pages. Cloudflare Pages serves the nearest one for an unknown address, with status 404. Because they appear at any depth, the build makes their asset paths start at the top of the site.
- LINE Seed JP is served as two subsets that hold only the characters the site uses. `scripts/subset-fonts.mjs` builds them, and `npm run build` runs it first.

## Develop

```sh
npm ci
npm run dev       # local server with live reload
npm run build     # fonts, type check, bundle and prerender into dist/
npm run preview   # serve dist/ at http://localhost:4173/
```

The images shown when a link to the site is shared (`public/og-en.png`, `public/og-ja.png`) are drawn by `scripts/og-image.mjs`. It needs Playwright, which is not a dependency of the site. Run it again when the headline, the logo or the benchmark numbers change.

### Add a page

1. Add an entry to `PAGES` in `scripts/pages.mjs`, with the files that make up the page (its component and the data files it shows).
2. Create its two HTML shells, `<name>/index.html` and `ja/<name>/index.html`, from an existing pair. Each needs `data-page`, a title that no other page has, a description, the canonical address, the `hreflang` links to both languages and `x-default`, the `<link rel="alternate" type="text/markdown">` and the `og:` tags.
3. Write its component, and add it to the `pages` record in `src/App.tsx`. The type check fails until every page in the list has one.
4. Add its text to `src/content.ts`, with an entry in `pages.index.items`: the home page lists it there, and the breadcrumbs take its name from there.

`npm run build` then does the rest: the page is bundled, prerendered, written as Markdown, listed in `llms.txt` and in the sitemap, and its characters go into the font subsets. `scripts/check-pages.mjs` runs before and after the build and stops it when the list and the files disagree: a shell that is not in the list or a listed page without a shell, a page without a unique title, a description, a canonical address, the right alternates, a Markdown version, one `h1`, valid structured data, or an entry in the sitemap with the same alternates as its HTML. Run it alone with `npm run check`.

### The sitemap

`dist/sitemap.xml` is written at build time by `scripts/sitemap.mjs`, from the same list. Each entry carries its language alternates. `public/robots.txt` is written by hand and points at it.

`lastmod` comes from git. For each page it is the time of the last commit that changed one of the files the page is made of: its HTML shell, the files named in its `sources`, and the two files every page shares, `src/App.tsx` (the header and the footer) and `src/content.ts` (the text). Because the text of all pages is in one file, a change to the text of one page moves the date of every page. Styles (`src/theme.css`) do not count.

`lastmod` is left out when git cannot give a true date: outside a repository, in a shallow clone, where every file seems to have changed in the newest commit, and for a page that has a file with changes that are not committed. The time of the build is never written. The build prints how many entries carry a `lastmod`. Cloudflare Pages may clone without history. When the build runs there (`CF_PAGES` is `1`) in a shallow clone, `scripts/sitemap.mjs` first fetches the history with `git fetch --unshallow`, from the clone's own remote or, if that fails, from the public repository and the branch in `CF_PAGES_BRANCH`. If both fail, the sitemap has no `lastmod`, and the build log says why. With git 2.38 or later, git is also told that the checkout is a safe directory, so that a checkout owned by another user can still be read; older git ignores this, and the build log shows git's "dubious ownership" message. Outside Cloudflare Pages the script does not run `git fetch`.

After changing any text, run `npm run build` (or `npm run fonts`) so that the font subsets include the new characters, and commit the files in `src/fonts/`.

## Update the numbers

Do this for each kikori release, after the release is published.

1. On kikori's `main` branch, `docs/act-results.json` holds the ACT numbers of the release.
   The same results also give the ACT implementation report, which W3C downloads every day from `https://kikori.dev/act-implementation-report.json`. In the kikori checkout, write it with `node scripts/act-benchmark.mjs --report-only --earl <file>` and copy it in with `node scripts/import-data.mjs --act-report <file>`. Never move or rename the published file.
2. Run kikori's live-page benchmark with the released version. It writes `site-results.json`.
3. For the example page, call `audit_page` on the two home pages of the [W3C Before and After Demonstration](https://www.w3.org/WAI/demos/bad/) and `collect_evidence` on the one with barriers, once with `KIKORI_LANG=en` and once with `ja`, and save the results as `audit-{before,after}-{en,ja}.json` (an object with `seconds` and `audit`) and `evidence-before-{en,ja}.json`. The audit results carry no date, so the page shows the day of the import as the day of the run: import them on the day they were made.
4. Copy the numbers in:

   ```sh
   node scripts/import-data.mjs --act <act-results.json> --sites <site-results.json> --example <directory> --kikori <version>
   ```

5. For the pages that have to be operated, run `npm run benchmark:operated` in a kikori checkout of the released version, then copy the results and the test pages in. The result file records the version in kikori's `package.json` when the benchmark ran, so run it after the version bump:

   ```sh
   node scripts/import-data.mjs --operated <kikori checkout>
   ```

   The test pages are copied into `public/benchmarks/operated/` and served under `/benchmarks/operated/` with `X-Robots-Tag: noindex`, so that each result links to the page it was measured on. The names of the success criteria in `src/content.ts` are typed by hand; add one when a page for a new criterion appears.

6. For the token table, run Claude Code without a prompt window on the two demonstration pages, three times for each task, and save each session's JSON as `{before,after}-{checks,whole}-{1,2,3}.json`. Then copy the numbers in:

   ```sh
   node scripts/import-data.mjs --tokens <directory> --kikori <version> --claude-code <version>
   ```

   When the token table is not measured again for a release, leave `src/data/tokens.json` as it is. The page takes the version from that file and says that the table was not measured again for the current version.

   Each session is `claude -p "<task>" --output-format json --model sonnet --strict-mcp-config --mcp-config <file with kikori only>`, started in an empty directory, with the kikori tools, file reading and commands allowed, and with `CLAUDE_CODE_DISABLE_ADVISOR_TOOL=1`, so that a second model set as the advisor does not add its own tokens. Check that each result names one model only. The notes under the table in `src/content.ts` compare models and versions by hand: read them against the new results. This uses the account's Claude usage.

7. Read "The false alarms, one by one" on the measurements page against the new results. The reasons are copied from the result file, but the texts for what is on the page, what ACT expects and where the difference comes from are written by hand for each ACT rule, in `results.act.alarms.rules` of `src/content.ts`, in English and in Japanese. Review them whenever the set of false alarms changes: write an entry for a new rule, change an entry whose test cases changed, and remove the entry of a rule that has none left. A rule without an entry shows only its test cases, the answer and the reasons.
8. In `src/content.ts`, set `JUDGED` to the day the model made its judgments and `JUDGED_RULES` to the number of rules it judged, and rewrite the note in `results.act.notes` that says how the judgments were made. Set `MATERIAL_CHECKED` to the kikori version whose material the model judged.
9. Run `npm run build`, then `node scripts/og-image.mjs` for the shared images, and read every page once. The text around the numbers is written to stay true when they change, but a sentence can still go stale, for example when a criterion stops failing on the example page.

## Publish

The site is hosted on Cloudflare Pages. The Cloudflare project `kikori` watches this branch: every push is built with `npm run build`, and the `dist` directory is published at `kikori.dev`. Nothing in this repository deploys the site, so there is no workflow to maintain here.

## Accessibility

The site is audited with kikori itself. Start `npm run preview` and audit every page: `http://localhost:4173/`, `how/`, `tools/`, `example/`, `results/`, `start/` and `axe/`, and the same seven under `ja/`.

Also check that the site can be read by programs: each page has an `index.md` with the page's information, `llms.txt` lists every page, and, once deployed, `curl -H "Accept: text/markdown" https://kikori.dev/` returns Markdown.

## Licenses

- The site is MIT licensed, like kikori.
- LINE Seed JP is licensed under the SIL Open Font License 1.1. The license text is published with the site at `licenses/LINE-Seed-JP-OFL.txt`.
