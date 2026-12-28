# kikori website

The source of the [kikori](https://github.com/vivil/kikori) website, published at <https://kikori.dev/>.

This branch holds only the website. The kikori packages live on the `main` branch.

## How it is built

- React and [@lily-ui/react](https://www.npmjs.com/package/@lily-ui/react), bundled with Vite.
- Six pages, each in English and in Japanese (under `ja/`): the home page, `tools/` (what kikori does to a page, and the tools), `example/` (what an audit returns), `results/` (the measurements in a few numbers), `details/` (every table behind them) and `start/` (how to add it). `how/`, `record/`, `evidence/` and `axe/` are gone: `functions/_middleware.js` and `public/_redirects` send their visitors to the pages that took them over.
- `scripts/pages.mjs` is the one list of pages. The page switch, the heads, the development server, the prerender, `llms.txt`, the sitemap, the font subsets and the build checks all read it.
- Every page is made from the one `index.html`. `scripts/head.mjs` fills in its language, title, description, addresses and `og:` tags.
- The text is in `src/locales/<language>/`, one JSON file per page or shared part, and is shown with [react-i18next](https://react.i18next.com/). A page downloads only its own text in its own language. Keys are type-checked (`src/i18next.d.ts`), and a missing text or number stops the build. In a heading, `|` marks where a line may break and `\n` where it always breaks. Titles and descriptions are in `meta.json`.
- The parts that pages share are in `src/components/`, the pages in `src/pages/`, the styles in `src/styles/`.
- Each page is also written as Markdown (`index.md` beside `index.html`) and listed in `llms.txt`, both by `scripts/prerender.mjs`. The same script writes `sitemap.xml` and the structured data (JSON-LD) in the head of each page: the website and the software on the home pages, the breadcrumbs on the others. `functions/_middleware.js` is a Cloudflare Pages function that answers a request with `Accept: text/markdown` with that Markdown; `public/_routes.json` keeps other files away from it.
- The flag in the header changes the language in place: `src/switch.ts` loads the texts of the other language, puts the head of the other page in place of this one and changes the address. Without JavaScript the flag is an ordinary link.
- The numbers are in `src/data/`, copied from kikori's own result files by `scripts/import-data.mjs`. `src/facts.ts` gives the ones that texts name, as in `{{expected}}`. Three are typed there by hand, because the result files do not hold them: the day the model made its judgments, the number of rules it judged and the kikori version whose material it judged (`JUDGED`, `JUDGED_RULES`, `MATERIAL_CHECKED`).
- The pages are rendered to HTML at build time, so they can be read without JavaScript.
- `404.html` and `ja/404.html` are the not-found pages. Cloudflare Pages serves the nearest one for an unknown address, with status 404. Because they appear at any depth, the build makes their asset paths start at the top of the site.
- LINE Seed JP is the only typeface of the site. It is served as two subsets that hold only the characters the site uses. `scripts/subset-fonts.mjs` builds them, and `npm run build` runs it first.

## Develop

```sh
npm ci
npm run dev       # local server with live reload
npm run check     # the page list, the two languages and the types
npm run build     # the checks, fonts, bundle and prerender into dist/
npm run preview   # serve dist/ at http://localhost:4173/
```

The images shown when a link to the site is shared (`public/og-en.png`, `public/og-ja.png`) are drawn by `scripts/og-image.mjs`. It needs Playwright, which is not a dependency of the site. Run it again when the headline, the logo or the benchmark numbers change.

### Add a page

1. Add an entry to `PAGES` in `scripts/pages.mjs`, with the text files it shows and the files that make it up (its component, the parts it renders and the data files it shows).
2. Write its component in `src/pages/`, and add it to `src/routes.ts`. The type check fails until every page in the list has one.
3. Add its text files to `src/locales/en/` and `src/locales/ja/`, name them in `src/i18next.d.ts`, and add its title and description to both `meta.json`.

`npm run build` then does the rest: the page is bundled, prerendered, written as Markdown, listed in `llms.txt` and in the sitemap, and its characters go into the font subsets.

Two scripts stop the build when something does not agree. `scripts/check-locales.mjs` compares the languages: the same files, names, list lengths, `{{variables}}` and tags. `scripts/check-pages.mjs` compares the list with the files before the build, and with `dist/` after it: a unique title, a description, a canonical address, the right alternates, a Markdown version, one `h1`, valid structured data, links and files that exist, and an entry in the sitemap with the same alternates as the HTML.

### The sitemap

`dist/sitemap.xml` is written at build time by `scripts/sitemap.mjs`, from the same list. Each entry carries its language alternates. `public/robots.txt` is written by hand and points at it.

`lastmod` comes from git. For each page it is the time of the last commit that changed one of the files the page is made of: the files named in its `sources`, its text files in that language, and what every page shares, `src/Layout.tsx` (the header and the footer) and `common.json`. Styles, titles and descriptions do not count.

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

   The test pages are copied into `public/benchmarks/operated/` and served under `/benchmarks/operated/` with `X-Robots-Tag: noindex`, so that each result links to the page it was measured on. The names of the success criteria, in `operated.names` of `src/locales/*/details.json`, are typed by hand; add one when a page for a new criterion appears.

6. For the token table, run Claude Code without a prompt window on the two demonstration pages, three times for each task, and save each session's JSON as `{before,after}-{checks,whole}-{1,2,3}.json`. Then copy the numbers in:

   ```sh
   node scripts/import-data.mjs --tokens <directory> --kikori <version> --claude-code <version>
   ```

   When the token table is not measured again for a release, leave `src/data/tokens.json` as it is. The page takes the version from that file and says that the table was not measured again for the current version.

   Each session is `claude -p "<task>" --output-format json --model sonnet --strict-mcp-config --mcp-config <file with kikori only>`, started in an empty directory, with the kikori tools, file reading and commands allowed, and with `CLAUDE_CODE_DISABLE_ADVISOR_TOOL=1`, so that a second model set as the advisor does not add its own tokens. Check that each result names one model only. The notes under the table, in `src/locales/*/details.json`, compare models and versions by hand: read them against the new results. This uses the account's Claude usage.

7. The comparison of models is not measured again for each release. When it is, copy it in from the `summary.json` of the run:

   ```sh
   node scripts/import-data.mjs --models <summary.json>
   ```

   The texts are `models` in `results.json` and `details.json`, in both languages. The notes on the details page name the three model families by hand.

8. Read "The false alarms, one by one" on the details page against the new results. The reasons are copied from the result file, but the texts for what is on the page, what ACT expects and where the difference comes from are written by hand for each ACT rule, in `act.alarms.rules` of `src/locales/*/details.json`. Review them whenever the set of false alarms changes: write an entry for a new rule, change an entry whose test cases changed, and remove the entry of a rule that has none left. A rule without an entry shows only its test cases, the answer and the reasons.
9. In `src/facts.ts`, set `JUDGED` to the day the model made its judgments and `JUDGED_RULES` to the number of rules it judged, and rewrite the note in `act.notes` of `src/locales/*/details.json` that says how the judgments were made. Set `MATERIAL_CHECKED` to the kikori version whose material the model judged.
10. Run `npm run build`, then `node scripts/og-image.mjs` for the shared images, and read every page once. The text around the numbers is written to stay true when they change, but a sentence can still go stale, for example when a criterion stops failing on the example page.

## Publish

The site is hosted on Cloudflare Pages. The Cloudflare project `kikori` watches this branch: every push is built with `npm run build`, and the `dist` directory is published at `kikori.dev`. Nothing in this repository deploys the site, so there is no workflow to maintain here.

## Accessibility

The site is audited with kikori itself. Start `npm run preview` and audit every page: `http://localhost:4173/`, `tools/`, `example/`, `results/`, `details/` and `start/`, and the same six under `ja/`.

Also check that the site can be read by programs: each page has an `index.md` with the page's information, `llms.txt` lists every page, and, once deployed, `curl -H "Accept: text/markdown" https://kikori.dev/` returns Markdown.

## Licenses

- The site is MIT licensed, like kikori.
- LINE Seed JP is licensed under the SIL Open Font License 1.1. The license text is published with the site at `licenses/LINE-Seed-JP-OFL.txt`.
- The icons in the footer come from Octicons, under the MIT License (`licenses/Octicons-MIT.txt`). npm allows its logo only with permission, so it is not used.
