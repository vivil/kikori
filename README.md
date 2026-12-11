# kikori website

The source of the [kikori](https://github.com/vivil/kikori) website, published at <https://kikori.dev/>.

This branch holds only the website. The kikori packages live on the `main` branch.

## How it is built

- React and [@lily-ui/react](https://www.npmjs.com/package/@lily-ui/react), bundled with Vite.
- Six pages, each in English and in Japanese (under `ja/`): the home page, `how/` (how it works), `tools/` (the tools), `example/` (what an audit returns), `results/` (the measurements) and `start/` (how to add it). Their text is in `src/content.ts`.
- Each page is also written as Markdown (`index.md` beside `index.html`) and listed in `llms.txt`, both by `scripts/prerender.mjs`. `functions/_middleware.js` is a Cloudflare Pages function that answers a request with `Accept: text/markdown` with that Markdown; `public/_routes.json` keeps other files away from it.
- The numbers are in `src/data/`, copied from kikori's own result files by `scripts/import-data.mjs`. Three things are typed by hand in `src/content.ts`, because the result files do not hold them: the day the model made its judgments and the number of rules it judged (`JUDGED`, `JUDGED_RULES`), and the part that compares a release with the one before it (`results.act.alarms.since`).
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

`public/robots.txt` and `public/sitemap.xml` are written by hand. When a page is added, add it to `sitemap.xml` with its language alternates, to the inputs in `vite.config.ts`, to `PAGES` in `scripts/prerender.mjs`, to `SOURCES` in `scripts/subset-fonts.mjs`, to `PAGES` in `src/main.tsx` and to the page switch in `src/App.tsx`. Give its HTML file a `<link rel="alternate" type="text/markdown">` like the others.

After changing any text, run `npm run build` (or `npm run fonts`) so that the font subsets include the new characters, and commit the files in `src/fonts/`.

## Update the numbers

Do this for each kikori release, after the release is published.

1. On kikori's `main` branch, `docs/act-results.json` holds the ACT numbers of the release.
2. Run kikori's live-page benchmark with the released version. It writes `site-results.json`.
3. For the example page, call `audit_page` on the two home pages of the [W3C Before and After Demonstration](https://www.w3.org/WAI/demos/bad/) and `collect_evidence` on the one with barriers, once with `KIKORI_LANG=en` and once with `ja`, and save the results as `audit-{before,after}-{en,ja}.json` (an object with `seconds` and `audit`) and `evidence-before-{en,ja}.json`.
4. Copy the numbers in:

   ```sh
   node scripts/import-data.mjs --act <act-results.json> --sites <site-results.json> --example <directory>
   ```

5. For the token table, run Claude Code without a prompt window on the two demonstration pages, three times for each task, and save each session's JSON as `{before,after}-{checks,whole}-{1,2,3}.json`. Then copy the numbers in:

   ```sh
   node scripts/import-data.mjs --tokens <directory> --kikori <version> --claude-code <version>
   ```

   When the token table is not measured again for a release, leave `src/data/tokens.json` as it is. The page takes the version from that file and says that the table was not measured again for the current version.

   Each session is `claude -p "<task>" --output-format json --model sonnet --strict-mcp-config --mcp-config <file with kikori only>`, started in an empty directory, with the kikori tools, file reading and commands allowed. This uses the account's Claude usage.

6. Read "The false alarms, one by one" on the measurements page against the new results. The reasons are copied from the result file, but the texts for what is on the page, what ACT expects and where the difference comes from are written by hand for each ACT rule, in `results.act.alarms.rules` of `src/content.ts`, in English and in Japanese. Review them whenever the set of false alarms changes: write an entry for a new rule, change an entry whose test cases changed, and remove the entry of a rule that has none left. A rule without an entry shows only its test cases, the answer and the reasons.
7. In `src/content.ts`, set `JUDGED` to the day the model made its judgments and `JUDGED_RULES` to the number of rules it judged, and rewrite the note in `results.act.notes` that says how the judgments were made. Then rewrite or remove "What changed since kikori 0.8.0" (`results.act.alarms.since`): it is history written for one release, with its versions and numbers typed.
8. Run `npm run build`, then `node scripts/og-image.mjs` for the shared images, and read every page once. The text around the numbers is written to stay true when they change, but a sentence can still go stale, for example when a criterion stops failing on the example page.

## Publish

The site is hosted on Cloudflare Pages. The Cloudflare project `kikori` watches this branch: every push is built with `npm run build`, and the `dist` directory is published at `kikori.dev`. Nothing in this repository deploys the site, so there is no workflow to maintain here.

## Accessibility

The site is audited with kikori itself. Start `npm run preview` and audit every page: `http://localhost:4173/`, `how/`, `tools/`, `example/`, `results/` and `start/`, and the same six under `ja/`.

Also check that the site can be read by programs: each page has an `index.md` with the page's information, `llms.txt` lists every page, and, once deployed, `curl -H "Accept: text/markdown" https://kikori.dev/` returns Markdown.

## Licenses

- The site is MIT licensed, like kikori.
- LINE Seed JP is licensed under the SIL Open Font License 1.1. The license text is published with the site at `licenses/LINE-Seed-JP-OFL.txt`.
