<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/kikori-logo-dark.svg">
    <img src="assets/kikori-logo-light.svg" alt="" width="320">
  </picture>
</p>

# kikori

[![npm version](https://img.shields.io/npm/v/kikori)](https://www.npmjs.com/package/kikori)

English | [日本語](README.ja.md) | [Website](https://kikori.dev/)

Kikori (木こり, "lumberjack") is an MCP server that audits WCAG 2.2 success criteria by driving a real browser. It can audit against WCAG 2.1 as well.
When a coding agent such as Claude Code or Codex calls it, findings come back with the success criterion number and a CSS selector, so the agent can go straight to the fix.

For criteria that cannot be decided mechanically, kikori returns evidence and screenshots and lets the calling model judge. Automated checks and model judgments together reach a conclusion for every success criterion.

kikori checks pages in a browser on this computer. To check them in a browser on an Android device, use [kikori-mobile](packages/mobile/README.md), which runs the same checks on the device.

The name comes from the lumberjack who swings the axe: kikori uses axe-core as one of its tools and goes on to check what axe alone cannot reach. It is not an official product of Deque Systems or of axe-core.

## What it checks

| Tool | Success criteria | What it does |
|---|---|---|
| `audit_site` | All of WCAG 2.2 or 2.1 | Audits several pages and compares them for consistency |
| `audit_page` | All of WCAG 2.2 or 2.1 | Runs every check below and returns a status for each success criterion |
| `check_axe` | Criteria covered by axe-core | Detects problems with text alternatives, contrast, labels, ARIA, language declarations and more |
| `check_reflow` | 1.4.4 / 1.4.10 | Renders at 320px wide and detects horizontal scrolling, overflowing elements and clipped text. Renders at 640px wide in place of 200% zoom and detects clipped text and text that does not grow |
| `check_text_spacing` | 1.4.12 Text Spacing | Widens line height and spacing, compares before and after, and detects clipped or overlapping text |
| `check_keyboard_focus` | 2.1.1 / 2.1.2 / 2.4.3 / 2.4.7 / 2.4.11 / 2.4.12 / 2.4.13 / 3.2.1 | Tabs through the page and checks focus order, focus indicators, obscured focus, traps and context changes on focus |
| `check_link_purpose` | 2.4.4 / 2.4.9 | Fails a link whose accessible name is only a generic phrase, such as "here" or "more", when no sentence, paragraph, list item, table cell or header, or `aria-describedby` gives it context (2.4.4). The phrase alone fails 2.4.9. Asks for review when the context or the name cannot be determined, or when the heading before the link may give its purpose |
| `check_presentation` | 2.5.5 / 2.5.8 / 1.4.8 / 2.2.2 / 1.4.2 / 1.3.5 / 1.3.3 / 1.3.1 / 3.3.2 / 3.1.1 / 3.1.2 | Detects small or crowded targets, hard-to-read text layout, content that keeps moving, autoplaying sound, fields without autocomplete or with an `autocomplete` value that does not fit their `type`, fields whose only visible cue is a placeholder, and `lang` attributes that do not fit the script of their text. Text that looks like a heading but is not marked up as one is passed on as candidates for judgment, and so are fields that take input, for their labels or instructions |
| `check_interaction` | 1.4.13 / 2.1.4 / 3.2.2 / 2.5.1 / 2.5.2 / 2.5.4 / 2.5.7 / 3.3.8 / 1.4.11 / 2.3.1 / 2.3.3 / 4.1.3 | Tries hover, character keys, input changes and pressing and moving the pointer, and inspects event listeners, boundary contrast, dragging and obstacles to authentication |
| `check_form_errors` | 3.3.1 / 3.3.3 / 3.3.4 / 4.1.3 | Experimental (`form-errors`). Submits each form empty and with wrongly formatted values, with the network blocked, and records how errors are shown, tied to fields and announced |
| `check_time_limits` | 2.2.1 | Experimental (`time-limits`). Advances the page's clock by two hours and looks for script-driven moves to another page, dialogs and notices of expiry |
| `check_ja_reading` | 1.3.2 / 3.1.6 | Experimental (`ja-reading`). Finds Japanese text that a screen reader is likely to read differently from what the author meant |
| `check_states` | 4.1.2 / 2.4.3 and what axe covers | Available only with `--states`. Presses controls that declare they open something, such as menus, dialogs, tabs and accordions, and checks the content that appears |
| `check_extra_reviews` | 4.1.2 / 2.1.1 / 1.3.1 / 2.2.2 / 2.1.4 | Experimental (`extra-reviews`). Looks at patterns the default checks leave out and returns them for review: iframes that share a name, iframes taken out of the tab order, header cells with no cell assigned, text that keeps being rewritten, and shortcuts on symbol keys |
| `list_site_urls` | - | Experimental (`site-scope`). Collects the URLs that could be audited, from links and `sitemap.xml`. Audits nothing |
| `audit_urls` | All of WCAG 2.2 or 2.1 | Experimental (`site-scope`). Audits only the URLs it is given, one at a time, and reports per URL |
| `collect_evidence` | Criteria that need a look at the content | Returns the question to answer, the failure condition, the evidence and a full-page screenshot |
| `capture_screenshot` | - | Returns a screenshot of the page or an element, for a closer look |

The audits target WCAG 2.2 by default. Pass `wcag: "2.1"` to audit against WCAG 2.1 instead. The criteria added in 2.2 that kikori checked are then returned separately in `beyondTarget` and left out of the verdict.

| Added in WCAG 2.2 | Level | How kikori handles it |
|---|---|---|
| 2.4.11 Focus Not Obscured (Minimum) | AA | Fails when the focused element is entirely hidden behind another element |
| 2.4.12 Focus Not Obscured (Enhanced) | AAA | Fails when any part of it is hidden by something drawn over it. Asks for review when the element in front paints nothing there |
| 2.4.13 Focus Appearance | AAA | Measures the area of the pixels that change by at least 3:1 between the focused and unfocused states. Fails when it is smaller than a 2px thick perimeter. Asks for review when an exception may apply or the result is not certain |
| 2.5.7 Dragging Movements | AA | Asks for review of elements operated by dragging: those with the `draggable` attribute or a `dragstart` listener, and those that follow the pointer while it is held down and moved. The finding names buttons and fields beside the element that may be the alternative |
| 2.5.8 Target Size (Minimum) | AA | Fails for targets below 24 × 24px that are also too close to a neighbour. Asks for review instead when an exception of the criterion may apply: a control of the browser whose size the author did not change, or another control on the page that seems to do the same and is large enough |
| 3.2.6 Consistent Help | A | `audit_site` fails when help or contact links change position between pages |
| 3.3.7 Redundant Entry | A | `audit_site` asks for review when the same field appears on several pages, or when a search results page leaves the search field empty. A search field that is merely on every page is not reported |
| 3.3.8 Accessible Authentication (Minimum) | AA | Asks for review of password fields whose paste handler cancels paste, of `autocomplete="off"` and of candidates for a cognitive function test (CAPTCHAs, arithmetic questions, selected characters of a password) |
| 3.3.9 Accessible Authentication (Enhanced) | AAA | Asks for review of the same candidates for a cognitive function test |

4.1.1 Parsing was removed in WCAG 2.2 and is listed only when auditing against 2.1.

## Reading audit_page

`audit_page` lists every success criterion up to the target level (`A`, `AA` or `AAA`; default `AA`) and gives each a status. For WCAG 2.2 that is 55 criteria at Level AA and 86 at AAA; for WCAG 2.1, 50 and 78.

| Status | Meaning |
|---|---|
| `fail` | A failure was found |
| `review` | Automation found spots it could not fully decide. Look at the findings and decide |
| `needs_judgment` | The content has to be looked at. `collect_evidence` gathers the material |
| `no_issue_found` | Nothing was found within what automation covers. This is not a guarantee of conformance. When an [experimental check](#experimental-checks) that is turned off would look further, `note` says so |
| `judged_pass` | A supplied judgment says it is satisfied |
| `inapplicable` | No relevant element was found on the page, so it is presumed not to apply |
| `not_checked` | kikori has no way to check it, and no material can be gathered. A person has to check. Called `manual` up to 0.11.0 |

A failure of a criterion is also reported for a stricter criterion that it always fails, such as 1.4.6 when 1.4.3 fails. The row of the stricter criterion lists the lower criterion in `impliedBy`, and when it had no failure of its own, `note` says where the failure came from. A criterion is presumed `inapplicable` only when the checks that found nothing cover everything the criterion applies to. That an axe-core rule found nothing to test is not enough. [docs/criteria-implications.md](docs/criteria-implications.md) lists these relations and the reasons for them.

`conformance.verdict` is one of:

- `nonconformant`: a failure was found.
- `undetermined`: no failure was found, but something is still open.
- `no_failure_found`: combining the automated checks and the supplied judgments, no failure was found in any success criterion.

## Letting the model judge

Whether a text alternative matches the image, or whether a heading describes what follows, cannot be decided mechanically. The calling model judges these criteria as follows.

1. Run `audit_page`. Criteria that need a judgment come back as `needs_judgment`. Some always do, even when the automated checks found nothing, because those checks only see that something is there, not whether it fits: text alternatives (1.1.1), reading order (1.3.2), sensory characteristics (1.3.3), images of text (1.4.5, 1.4.9), page titles (2.4.2), link purpose (2.4.4, 2.4.9), headings and labels (2.4.6) and language (3.1.1, 3.1.2). Other criteria become `needs_judgment` only when a check finds material to judge, for example text styled like a heading that may not be marked up as one (1.3.1), or fields that take input, whose labels or instructions need a look (3.3.2).
2. Run `collect_evidence`. Each criterion comes with a question (`question`), the failure condition (`failWhen`), when to answer `unsure` (`unsureWhen`) and the material (`evidence`), plus a full-page screenshot. Every piece of material carries an `evidenceId`: each entry of a list in `evidence` (an image, a link and so on) has one, and the criterion itself has one that stands for its material as a whole.
3. Use `capture_screenshot` to zoom in on an element when detail is needed.
4. Run `audit_page` again with the decisions in `judgments`.

```json
{
  "url": "http://localhost:3000/",
  "judgments": [
    { "id": "2.4.4", "verdict": "pass", "reason": "The link text alone identifies each destination" },
    { "id": "1.1.1", "verdict": "fail", "reason": "The text alternative is a file name", "evidenceIds": ["1.1.1:3f9a1c2e"] },
    { "id": "2.4.9", "verdict": "unsure", "reason": "Two \"Details\" links go to different URLs and the destinations could not be read" }
  ]
}
```

`verdict` is `pass`, `fail`, `inapplicable` or `unsure`. A criterion that failed an automated check stays failed even if `pass` is supplied.

kikori keeps a model's judgment from turning into a failure too easily:

- A `fail` must name the material it relies on in `evidenceIds`, with the `evidenceId` values that `collect_evidence` returned. `reason` stays free text. When the material is not a list, or the failure is that something is missing, use the `evidenceId` of the criterion itself (such as `2.4.2:all`).
- kikori checks the IDs against the material of the page as it is now. It uses the material it collected last; when it has none, for example after a restart, it collects the material for that criterion again. A `fail` without IDs, or with an ID that is not in the material, becomes `review`. An ID is made from the content of the material, so it stops matching when that part of the page changes.
- In the result, the judgment lists what its IDs point to (`evidence`: the selector and text of each piece of material), so a failure can be traced back to what it was judged from.
- Moving from 0.10.1 or earlier: a judgment used to carry its evidence as a string, `"evidence": "#chart"`. That field was removed. Replace it with `"evidenceIds": ["1.1.1:3f9a1c2e"]`, copying the `evidenceId` values from `collect_evidence`. A `fail` that still passes the string is not rejected: it becomes `review`, and the note on the criterion says that `evidence` was removed. `pass`, `inapplicable` and `unsure` need no change.
- `unsure` says that the material is not enough to decide. The criterion becomes `review` and is handed to a person.

`no_failure_found` is not proof of conformance. Automated checks cover a limited range and some judgments are made by a model. Have a person verify with assistive technology before claiming conformance.

`collect_evidence` returns material for these criteria:

| Success criterion | Material |
|---|---|
| 1.1.1 Non-text Content | Images, including `canvas` and `svg`, with their names and whether assistive technology ignores them. For an image inside a link or a button, the accessible name of that component and where the name comes from (`aria-labelledby`, `aria-label`, its text, the text alternative of an image, or `title`) |
| 1.2.1 / 1.2.2 / 1.2.3 / 1.2.5 / 1.2.8 Time-based Media | Experimental (`media`). Each `video` and `audio`: whether it has an audio track, its caption and description tracks with their first cues and where the last cue ends, the text and alternatives before and after it (text hidden from assistive technology is shown apart), an audio-only element directly next to a video without sound (and the reverse), embedded players with their hosts, the tracks that streaming manifests declare, and a few frames of each video |
| 1.3.1 Info and Relationships | Candidates for short text that is styled larger or bolder than the body text and is not marked up as a heading. The body text size, the size and weight of each candidate, the start of the text that follows it, and the headings on the page |
| 1.3.2 Meaningful Sequence | Text in HTML order, and places where it differs from the visual order |
| 1.3.3 Sensory Characteristics | Candidate sentences that mention shape, color, position or sound |
| 1.3.6 Identify Purpose | Landmarks and the content outside them. For each icon, such as a small image, its name and the text in the same component or, for an icon outside a link or a button, the text beside it. The `autocomplete` of input fields. Links and buttons without a name |
| 1.4.5 / 1.4.9 Images of Text | Images and background images |
| 1.4.11 Non-text Contrast | Number of icons. Field boundaries are measured by `check_interaction` |
| 1.4.2 Audio Control | Experimental (`media`). Media that plays automatically with an audio track, and the buttons and sliders near the top of the page |
| 2.2.1 Timing Adjustable / 2.2.3 No Timing | Experimental (`time-limits`). What happened when the page's clock was advanced: moves to another page, dialogs and notices of expiry, with the time at which each occurred |
| 2.3.1 Three Flashes or Below Threshold | Videos, GIFs and canvases |
| 2.4.2 Page Titled | The title, the first headings and a sample of the text |
| 2.4.4 / 2.4.9 Link Purpose | Link text, with surrounding context for links whose text alone is unclear (2.4.4 only). For links that share a text and go to different URLs, the title and heading displayed at each destination, the start of its main content, and whether the text of the main content is identical or differs. For a link without `href` that navigates by script, the destination read from the text of its `onclick`, or, when that cannot be read, found by clicking the link with the navigation cancelled (`urlFrom`) |
| 2.4.6 Headings and Labels | Headings and labels. Their text includes the text alternatives of images inside them, with the number of images that have none. For a label, the visible part and the surrounding text placed off screen are shown apart |
| 2.4.10 Section Headings | The writing divided at each heading: the number of paragraphs in each part and the opening of each paragraph. Candidate text that is styled to stand out like a heading |
| 2.5.1 / 2.5.2 | Draggable elements. Used on pages where a framework receives events in one place |
| 3.1.1 / 3.1.2 Language | The `lang` attributes and the text they apply to. A name taken from another element counts toward the language of the element it names |
| 3.1.3 Unusual Words | The writing and the mechanisms for finding definitions: `dfn` elements, definition lists, links from the writing to the same page, and links that look like a glossary or a dictionary |
| 3.1.4 Abbreviations | Candidate abbreviations with clues for each: the text around its first occurrence, words given in parentheses, the `title` of an `abbr` element, the destination of a link, and the description in a definition list |
| 3.1.5 Reading Level | The writing, the length of its sentences and words as a rough guide, and its longest sentences. Links that look like a summary or an easier version, large images, and the number of videos and audio clips |
| 3.1.6 Pronunciation | Experimental (`ja-reading`). Japanese words with more than one reading, with the text around them |
| 3.3.2 Labels or Instructions | Each field that takes input: its name and where the name comes from, the part of its label that is visible on screen, its placeholder, the nearest visible text on each side with its distance, the nearest heading before it, and for a `select` the option chosen now and the first options |
| 3.3.1 Error Identification / 3.3.3 Error Suggestion | Fields marked invalid and their messages. With the experimental check `form-errors`, also 3.3.3 and what appeared when each form was submitted empty and with wrongly formatted values |
| 3.3.4 Error Prevention | Visible buttons and links whose names suggest deleting, paying, ordering, transferring money or submitting answers. On a page with such an action, 3.3.4 is not assumed to be inapplicable even without fields, and awaits judgment. With the experimental check (`form-errors`), what each form is for is added: its name, its submit button, the purposes of its fields, and controls that look like confirmation or undo |
| 3.3.5 Help | The material for 3.3.2, plus the description tied to each field, its `title` attribute, the format and limits set on it, the text at the start of the form, and links that look like help |
| 3.3.6 Error Prevention (All) | Experimental (`form-errors`). The material for 3.3.4, plus what happened when the form was submitted and the error text that appeared |
| 4.1.3 Status Messages | Live regions and forms. With the experimental check `form-errors`, also whether the errors that appeared on submission were announced |

Among the Level AAA criteria, 1.3.6, 2.4.10, 3.1.3, 3.1.4, 3.1.5 and 3.3.5 become `needs_judgment` only when the page has something they apply to. Paragraphs of writing bring 3.1.3 and 3.1.5, three or more paragraphs bring 2.4.10, and candidate abbreviations bring 3.1.4. A field that takes input brings 3.3.5, and a landmark, an icon or a control brings 1.3.6. When nothing is found, they stay `not_checked`: the search is limited, so kikori does not say they are inapplicable. The exception is 3.3.5, which is presumed `inapplicable` on a page with no form controls, as before, and is `not_checked` only when the page has controls but no field that takes input. kikori never reports a failure or a review item for these criteria on its own.

These criteria stay `not_checked` because no material can be gathered, and `note` says why. Sign language (1.2.6) takes watching the video. Extended audio description (1.2.7) and background audio (1.4.7) take listening to the audio. Re-authenticating (2.2.5) and timeouts (2.2.6) depend on what the server does. Concurrent input mechanisms (2.5.6) takes operating real input devices.

## Auditing several pages with audit_site

`audit_site` compares pages to check criteria that a single page cannot decide. It also accepts `judgments` and reflects them in the site-wide list.

| Success criterion | What is checked |
|---|---|
| 3.2.3 Consistent Navigation | Whether shared items keep the same order within `nav` elements of the same name |
| 3.2.4 Consistent Identification | Whether links to the same destination in headers, footers and navigation have different names |
| 2.4.2 Page Titled | Whether different pages share the same title |
| 2.4.5 Multiple Ways | Whether at least two of navigation, site search and a sitemap exist |
| 2.4.8 Location (AAA) | Whether there is a breadcrumb trail or `aria-current="page"` |
| 3.2.6 Consistent Help | Whether help or contact links keep the same position relative to the other repeated links |
| 3.3.7 Redundant Entry | Whether the same field appears on several pages, and whether a search results page keeps the search term in the search field |

There are two ways to choose the pages.

- Pass only `url` to follow same-site links on that page, up to `maxPages` (default 5, maximum 20).
- Pass a list in `urls` to audit only `url` and that list, without following links.

`crawl` in the result says how far the audit went. `stoppedAtMaxPages` is `true` when pages were left out because of `maxPages`. `unvisited` lists the same-site pages that were found and not audited, up to 50, and `unvisitedCount` is their number. With `urls` or a loaded login state, links are not followed by choice, so the remaining links are not listed there. The `reason` of each is `max_pages` for a page left out by the limit, or `not_on_start_page` for a link found on a page other than the start page. `formsNotSubmitted` is the number of forms on the audited pages. `notes` says the same in words. None of this is a finding.

`criteria` in the result is the status across all pages: one failing page makes the criterion `fail`. Findings from comparing pages are in `crossPage`, and per-page findings are in `pages`.

The browser is launched seven times per page, so each page takes around ten seconds, including about three seconds of watching the page for flashes. Pages with hover content, or with a part that switches every few seconds, take longer. The time taken is in `durationMs` (milliseconds) of the `audit_page` result, and the time of each check is in `durationMs` of each entry in `results`. Most checks run alongside each other, so the times of the checks do not add up to the whole. The experimental checks `form-errors` and `time-limits` each open more pages: with both, a page takes around eight seconds, and a few seconds more when it has forms. `states` opens the page once more for each control it presses, which adds about half a second per control, up to ten controls. `interaction-motion` opens the page twice more to scroll and hover, which adds about five seconds per page. `audit_page` and `audit_site` run it only when the target is Level AAA, because 2.3.3 is a Level AAA criterion.

## Getting started

Node.js 22 or later is required.

kikori is an MCP server that talks over standard input and output, so any agent that supports MCP can use it. The command to register with your agent is this one.

```sh
npx -y kikori
```

How a server is registered depends on the agent. In Claude Code:

```sh
claude mcp add kikori -- npx -y kikori
```

In Codex:

```sh
codex mcp add kikori -- npx -y kikori
```

Agents that configure MCP servers in JSON usually take an entry of this shape.

```json
{
  "mcpServers": {
    "kikori": { "command": "npx", "args": ["-y", "kikori"] }
  }
}
```

For other agents, such as Cursor or Gemini CLI, register the same command in the way their documentation describes.

The examples in the rest of this README show only the command that starts the server. Add the options after the command you registered with your agent.

The first check downloads the browser kikori uses (headless Chromium, about 300 MB on disk). This happens once and takes a few seconds to a minute, depending on the network.

- On Linux, the browser may need system libraries. Install them together with the browser by running `npx kikori install --with-deps`.
- To download the browser ahead of time, for example in a container image, run `npx kikori install`.
- To forbid the automatic download, start the server with `--no-auto-install`.

The download is done by the Playwright that kikori depends on, so the browser always matches. Running `npx playwright install` yourself may fetch a browser for a different Playwright version.

### Agent skill (optional)

The repository also ships an agent skill that teaches the agent how to run an audit with kikori: which tool to call first, how to read each status, how to gather evidence and pass judgments back, and what it must not claim. Install it with the [skills CLI](https://github.com/vercel-labs/skills).

```sh
npx skills add vivil/kikori
```

The skill only adds instructions. The MCP server still has to be registered as shown above.

The server also serves the same skill itself, through the MCP [Skills extension](https://github.com/modelcontextprotocol/ext-skills) (`io.modelcontextprotocol/skills`). A client that supports the extension finds it with `skills/list` and reads it at `skill://kikori/SKILL.md`, so nothing has to be installed, and the skill always matches the version of the server. Whether a skill served this way is loaded, and when, is up to the client. To a client that does not support the extension, it is an ordinary resource, and the tools work the same either way. kikori-mobile does not serve a skill.

Then you can ask, for example:

```text
Audit http://localhost:3000/ with audit_page up to Level AA and fix the findings marked fail
```

## Startup options

The language of the results and the range that may be audited are decided when the server starts.

Results include screenshots and text from the page. So that a misled model cannot use kikori to read internal servers or local files, the range it may open is fixed at startup and cannot be changed through tool arguments.

| Option | Environment variable | Description |
|---|---|---|
| `--lang <ja\|en>` | `KIKORI_LANG` | Language for results and errors. Defaults to `ja` when the system locale is Japanese, otherwise `en` |
| `--allow-host <host>` | `KIKORI_ALLOWED_HOSTS` | Host that may be opened. Repeatable, or comma-separated. When omitted, only `localhost`, `*.localhost`, `127.0.0.1` and `[::1]` may be opened. `*` allows every host |
| `--allow-frame-host <host>` | `KIKORI_ALLOWED_FRAME_HOSTS` | Host that iframes in the page may load. When omitted, every iframe load is blocked |
| `--file-root <path>` | `KIKORI_FILE_ROOT` | Directory that `file` URLs may be opened from. Defaults to the directory the server was started in |
| `--no-file` | `KIKORI_NO_FILE=1` | Refuse `file` URLs |
| `--storage-state <path>` | `KIKORI_STORAGE_STATE` | File holding a logged-in state. Pages are opened with its cookies and local storage |
| `--keep-record <directory>` | `KIKORI_KEEP_RECORD` | Keep a record of the checks (screenshots and a manifest) in this directory, one folder for each page. See [Keeping a record of the checks](#keeping-a-record-of-the-checks) |
| `--keep-record-scope <review\|all>` | `KIKORI_KEEP_RECORD_SCOPE` | Which pages to keep. `review` (default) keeps pages with a failed or to-review criterion, `all` keeps every page |
| `--keep-record-trace` | `KIKORI_KEEP_RECORD_TRACE=1` | Also keep a Playwright trace of the checks that operate the page |
| `--experimental <name>` | `KIKORI_EXPERIMENTAL` | Turns on an experimental check: `media`, `form-errors`, `time-limits`, `interaction-motion`, `ja-reading`, `site-scope` or `extra-reviews`. Repeatable, or comma-separated. See [Experimental checks](#experimental-checks) |
| `--states` | `KIKORI_STATES=1` | Turns on the check `states`, which presses controls that declare they open something and checks what appears. See [Checks that run only when asked](#checks-that-run-only-when-asked) |
| `--no-auto-install` | `KIKORI_NO_AUTO_INSTALL=1` | Do not download the browser automatically when it is missing |

With no options, only servers on your own machine (`localhost`, `*.localhost`, `127.0.0.1`, `[::1]`) can be audited. Auditing a site under development needs no configuration.

To audit a public site, name its host. Giving `--allow-host` replaces the default list, so list `localhost` as well if you also audit a dev server.

```sh
npx -y kikori --allow-host localhost --allow-host example.com
```

Hosts can be written in three ways.

- `localhost:3000` matches that port only.
- `example.com` matches every port. It does not match subdomains.
- `*.example.com` matches subdomains. It does not match `example.com` itself.

The restriction applies in these situations.

- When the URL passed to a tool is not on the list, an error is returned without opening the page.
- When a link or script in the page tries to move to a host that is not on the list, the navigation is blocked.
- When the page tries to load an image or script from a host that is not on the list, the load is blocked.
- When a listed host redirects a page or an iframe to another host, the redirect is stopped before it is sent, and an error is returned instead of a result. When it redirects an image, a script or another resource, that load is stopped before it is sent and noted, and the result is returned.

Images, scripts, styles and connections (fetch and WebSocket) follow the same list. Two kinds of traffic do not pass these checks; see [How the checks work, and their limits](#how-the-checks-work-and-their-limits).

When loads are blocked, the `notes` of the result give the destinations. A page that takes fonts or styles from a CDN is then audited looking different from what users see. Add the hosts named in `notes` to `--allow-host`.

```sh
npx -y kikori --allow-host localhost --allow-host fonts.googleapis.com --allow-host fonts.gstatic.com
```

To allow every host, pass `--allow-host '*'`.

### Iframes

Every iframe load is blocked by default. If the audited page embeds an internal server in an iframe, its content would appear in the screenshots. Iframes whose content comes from the parent page itself, such as `srcdoc` or `data:`, are not blocked.

When loads are blocked, the `notes` of the result give the count and the destinations. Iframe content is not included in the checks or the screenshots.

To let iframes load, name their destinations with `--allow-frame-host`.

- `self` allows iframes on the same host as the audited page.
- `player.example.com` or `*.example.com` allows iframes on that host. The syntax is the same as `--allow-host`.
- `*` allows every iframe.

```sh
npx -y kikori --allow-host localhost:3000 --allow-frame-host self
```

`--allow-frame-host` is a separate list from `--allow-host`. Allowing a video host as an iframe does not make that host auditable directly.

Only `.html`, `.htm` and `.xhtml` files inside the allowed directory may be opened through `file` URLs.

### Pages behind a login

To audit pages that need a login, save a logged-in state to a file and pass it with `--storage-state`. The file uses Playwright's storageState format: cookies and local storage.

One way to create it is Playwright's code generator. It opens a browser; log in there, then close the window.

```sh
npx playwright codegen --save-storage=auth.json https://app.example.com/login
```

Then start kikori with the file and the host.

```sh
npx -y kikori --allow-host app.example.com --storage-state /path/to/auth.json
```

Keep the following in mind.

- The file holds session cookies. Treat it like a password and keep it out of version control.
- Use a test account. Results contain the text and screenshots of what that account can see, and they are handed to the model.
- Only cookies and local storage that belong to a host listed in `--allow-host` are loaded. The rest of the file is ignored.
- The session can be used to act as that account. While `check_interaction` tries key presses, hover and input changes with a login state loaded, it blocks every request and closes open WebSockets, so nothing can be triggered with the account's rights. Hover content that is fetched over the network is not detected in that mode.
- With a login state loaded, `audit_site` does not follow links on its own, because a link may log the account out or delete something. List the pages to audit in `urls`.
- A site that changes state when a page is merely loaded with GET can still be affected by the pages you list.
- kikori reads the file and never updates it. When the session expires, pages redirect to the login screen again; create the file anew.

### Keeping a record of the checks

To keep a record of what was checked, start kikori with `--keep-record <directory>`. It is off by default, and without it kikori writes nothing.

```sh
npx -y kikori --keep-record ./kikori-record
npx -y kikori --keep-record ./kikori-record --keep-record-scope all --keep-record-trace
```

Moving from 0.11.0: these options were called `--keep-evidence`, `--keep-evidence-scope` and `--keep-evidence-trace` (`KIKORI_KEEP_EVIDENCE…`), the field in the result was `evidence`, and the resources were at `kikori-evidence://`. The word also named the material that `collect_evidence` hands to the agent, so what is kept is now called the record. The old options and variables still work and make kikori say that they were renamed. They stop working in kikori 1.0.0. The field and the resource addresses have changed already.

Each page that a tool call checks gets a folder of its own in that directory, named `<date and time>-<host>-<short hash>`. The folder holds:

- `manifest.json`: the URL, when it was checked (ISO 8601), the versions of kikori and of the core, the tool and its arguments, the result for each success criterion, and a list of the saved files. Each file is listed with the check, what it shows, the element and the criteria it relates to, and its size.
- Screenshots of the screens the checks looked at (see the table below). They are JPEG, except the images of focused elements, which are saved as the PNG the check itself took.
- With `--keep-record-trace`, a Playwright trace for each check that operates the page: `keyboard_focus`, `interaction`, `states`, `form_errors`, `time_limits` and the motion check. Open one with `npx playwright show-trace <file>`.

| Check | Screenshots |
|---|---|
| Every check | The page as loaded, before the check changed anything |
| `check_reflow` | The page at 200% zoom and at 320px wide |
| `check_text_spacing` | The page with the text spacing applied |
| `check_keyboard_focus` | Each element while it has keyboard focus |
| `check_interaction` | Each control with the content that appeared on hover |
| `check_states` | The page after each control was pressed |
| `collect_evidence`, `capture_screenshot` | The screenshots they return, saved as they are |

`--keep-record-scope` decides which pages are kept. With `review`, the default, a page is kept when a criterion failed or is to be reviewed, and the folder of any other page is removed when the tool call ends. With `all`, every page is kept, so the folders also show what was checked and came out clean. The record of tools that return no check result, such as `collect_evidence`, is always kept.

The result of the tool call gains `record`, which names the folder (`directory`, or `directories` for several pages) and counts the pages that were not kept (`notKept`). The images and traces themselves are not put into the response. If something cannot be saved, the checks still finish, and `record.errors` says what failed.

The result also carries a resource link to the `manifest.json` of each page kept (up to 20), at `kikori-record://<folder>/manifest.json`. A client that reads MCP resources can read the manifest there, and any file it lists at `kikori-record://<folder>/<file>`, so the agent can look at one screenshot without all of them being sent. Only files that kikori wrote into the record directory can be read this way, and a file over 8 MB (a large trace) has to be opened from the directory itself. These resources exist only when the server was started with `--keep-record`.

Keep the following in mind.

- Screenshots and traces show the page as it was displayed, including personal data and the values typed into it. A trace also holds the page's DOM and its network traffic. They are written to the local directory only; kikori sends them nowhere. With a login state loaded, treat the folder like the pages themselves.
- With a login state (`--storage-state`), a trace holds what the login uses, such as cookies and `Authorization` headers, as they were sent. When both `--storage-state` and `--keep-record-trace` are given, kikori says so at startup and at the end of each tool result, and carries on. Do not hand such trace files to anyone; to share the record, keep only the screenshots and the manifest.
- `manifest.json` records the arguments of the tool call as they were given, including the query string of the URL. Look for tokens in URLs before sharing a manifest.
- What is kept is a record of what one version of the checks saw on one day. It does not show that the page conforms to WCAG.
- A page with many focusable elements gives one image for each of them, and each check that operates the page writes a trace of its own (`check_states` one for each control it presses), so a folder can hold dozens of files.

## Checks that run only when asked

With `--states` (or the environment variable `KIKORI_STATES=1`), the check `states` runs. It presses controls that declare they open something, such as menus, dialogs, tabs and accordions, and checks the content that appears (4.1.2, 2.4.3 and what axe covers). The tool `check_states` becomes available, and `audit_page` runs it too. Findings say which control was pressed.

```sh
npx -y kikori --states
```

This check is not experimental. It acts on the page, though, so it does not run by default, since kikori may run on pages behind a login.

`states` makes each page take longer. On 11 JIS X 8341-3 test results (404 pages), the median went from 58 to 65 seconds (7 seconds, or 12%), and the slowest tenth of the pages went from 88 to 92 seconds.

The older form `--experimental states` (`KIKORI_EXPERIMENTAL=states`) is still accepted. It will stop working in the next major version (1.0.0), so switch to `--states`. When started the older way, kikori writes a notice that asks for the change, in the language set by `--lang`: to standard error, to the server instructions (`instructions`) and at the end of every tool response. The AI in an MCP client often cannot see standard error. The notice asks the AI to tell the user how to change the settings at the end of its reply, once it has finished the user's request.

## Experimental checks

Some checks are new and have not been tried on enough real pages yet. They do not run unless they are turned on at startup, so results stay the same as before for everyone who has not asked for them. An experimental check can change its name, what it does and what it returns, or go away, without notice (see [Compatibility](#compatibility)).

```sh
npx -y kikori --experimental media,form-errors,time-limits,interaction-motion,ja-reading,site-scope,extra-reviews
```

| Name | Criteria | What it adds |
|---|---|---|
| `media` | 1.2.1 / 1.2.2 / 1.2.3 / 1.2.5 / 1.2.8 / 1.4.2 | `collect_evidence` describes each video and audio: its tracks and their cues, whether it has sound, transcripts and alternatives near it, and a few frames. `audit_page` marks these criteria as needing a judgment instead of `not_checked`, and flags captions that are empty or stop early for review |
| `form-errors` | 3.3.1 / 3.3.3 / 3.3.4 / 3.3.6 / 4.1.3 | The tool `check_form_errors`, which `audit_page` then also runs. When the page has a form, 3.3.6 awaits judgment |
| `time-limits` | 2.2.1 / 2.2.3 | The tool `check_time_limits`, which `audit_page` then also runs. When something happened as the clock was advanced, 2.2.3 awaits judgment too |
| `interaction-motion` | 2.3.3 | `check_interaction` scrolls and hovers with and without the reduced motion preference, and flags for review the motion that runs either way. It returns review items only, never failures. In `audit_page` and `audit_site` it runs only when the target is Level AAA |
| `ja-reading` | 1.3.2 / 3.1.6 | The tool `check_ja_reading`, which `audit_page` then also runs. `collect_evidence` returns words with more than one reading for 3.1.6, and when the target is Level AAA, `audit_page` marks 3.1.6 as `needs_judgment` when it finds such words |
| `extra-reviews` | 4.1.2 / 2.1.1 / 1.3.1 / 2.2.2 / 2.1.4 | The tool `check_extra_reviews`, which `audit_page` then also runs. It returns review items only, never failures |
| `site-scope` | - | The tools `list_site_urls` and `audit_urls`, for auditing a set of URLs that a person decided on. `audit_page` and `audit_site` do not change |

A check that is not turned on does nothing: its tool is not listed, `audit_page` does not run it, and `collect_evidence` returns no material for its criteria. With `media` turned on, a single call can still skip it with `media: false`.

The result says what was left out for that reason. When a page has something that only a check that is turned off looks at, the `note` of the criterion says what was not looked at and names the check, and the result of the default check lists the same in `unexamined`, as criterion, check and explanation. A page with a `video` or `audio` element gets this note on the criteria about captions and audio description, a page with a form that has a field and a submit button on 3.3.1, 3.3.3, 3.3.4 and 4.1.3, and a page with scripts on 2.2.1, 2.2.2, 2.1.4 and 2.3.1. Text marked as Japanese, controls that declare that they open something, iframes that share a name and tables built with ARIA are handled the same way. When `media` is on and a call passes `media: false`, the note says that instead. A page without such content gets no note. The exception is 2.3.3, which is noted on every page, because motion started by an interaction can be made with CSS alone. A criterion with such a note is not presumed `inapplicable`, even when another page of the same audit has nothing it applies to.

The note does not change a status, with one exception. By default, 2.3.1 is checked only for animations declared with CSS or the Web Animations API. On a page with scripts, flashing made by a script cannot be ruled out that way, so 2.3.1 is not reported as `no_issue_found` there. It stays `not_checked`, or `needs_judgment` when the page has a video, a canvas or a GIF. A fast animation that was found is a review item as before.

No experimental check runs by default yet, because none of them meets the conditions below. `form-errors` and `time-limits` also act on the page: they submit forms and advance the clock. They stay opt-in for that reason as well, since kikori may run on pages behind a login. Even once they meet the conditions below, they will not run by default; like `states`, they will become checks that run when their own option is given.

These checks may change. A check starts to run by default when all of the following hold:

- The default columns of the ACT benchmark do not get worse, and the precision of the automatic checks stays at 99% or above.
- It has been tried on at least 20 real pages that have what it looks at. Every failure and review item it reported there was checked by a person: no failure was a false alarm, and at least half of the review items were real problems.
- Its tests cover the hard cases: forms validated on the server, multi-step forms, overlapping animations with different periods.
- The time it adds to an audit has been measured and is stated in this README.
- It has been released as an experimental check in at least one version.

A media file on a host outside `--allow-host` is not loaded, as with any other resource, so its tracks and audio cannot be looked at. Add the host that serves the media to `--allow-host`.
 Their limits are listed under [How the checks work, and their limits](#how-the-checks-work-and-their-limits).

## Input

Every tool requires `url`, except `audit_urls`, which takes `urls`. A URL may be an `http`, `https` or `file` URL.

| Argument | Tools | Description |
|---|---|---|
| `url` | All but `audit_urls` | URL of the page to check, or the page to start from for `audit_site` and `list_site_urls` |
| `waitForSelector` | All | After load, wait until this element appears. Use it to wait for an SPA to render |
| `waitMs` | All | Extra time to wait after load, in milliseconds |
| `allowErrorPage` | All | Also check a page that was answered with an HTTP status of 400 or above, such as a 404 or 403 page. Without it, such a page is not checked and the tool returns an error that names the status. Default: `false` |
| `urls` | `audit_site`, `list_site_urls`, `audit_urls` | Pages to audit, or URLs to start from. Required for `audit_urls` |
| `maxPages` | `audit_site` | Maximum number of pages |
| `sources` / `depth` | `list_site_urls` | Where to collect URLs from, and how many links deep to follow |
| `budgetMinutes` | `audit_urls` | Time limit for the whole run, in minutes |
| `level` | `audit_site`, `audit_page`, `audit_urls`, `check_axe`, `check_states` | Target conformance level (`A`, `AA`, `AAA`). Default `AA` |
| `wcag` | `audit_site`, `audit_page`, `audit_urls`, `check_axe`, `check_states` | WCAG version (`2.2` or `2.1`). Default `2.2` |
| `judgments` | `audit_site`, `audit_page`, `audit_urls` | Judgments made by a model or a person |
| `motion` | `audit_site`, `audit_page`, `audit_urls`, `check_presentation` | Whether to compare screenshots to find moving content. Default `true`; `false` skips the 5-second wait |
| `criteria` / `screenshot` | `collect_evidence` | Criteria to gather material for, and whether to attach a screenshot |
| `media` | `audit_site`, `audit_page`, `audit_urls`, `check_presentation`, `collect_evidence` | Whether to look at video and audio. `false` keeps kikori from reading the media files. Default `true`. Only with the experimental check `media` |
| `mediaFrames` | `collect_evidence` | Whether to attach frames taken partway through each video. Default `true`. Only with the experimental check `media` |
| `selector` / `fullPage` | `capture_screenshot` | Element to capture, and whether to capture the full page |
| `width` / `height` | Individual checks | Viewport size. Default 320 × 256 for reflow, 1280 × 720 otherwise |
| `maxSteps` | `check_keyboard_focus` | Maximum number of Tab presses. Default 150 |

## Output

Results are JSON. Individual checks return findings in this shape.

`audit_page`, `audit_site` and `audit_urls` take a while. When the client asks for progress (a `progressToken` on the call), they send a progress notification each time a check starts, for example `Page 2 of 5 (https://example.com/about): Running the reflow check`. The count goes up by one each time; no total is given, because the number of steps is not known in advance. Without a `progressToken` nothing is sent, and the result is the same either way.

```json
{
  "check": "reflow",
  "url": "http://localhost:3000/",
  "viewport": { "width": 320, "height": 256 },
  "summary": { "fail": 1, "review": 0 },
  "checked": ["1.4.10"],
  "findings": [
    {
      "sc": { "id": "1.4.10", "name": "Reflow", "level": "AA", "since": "2.1" },
      "severity": "fail",
      "selector": "#wide",
      "message": "Overflows the right edge by 580px at 320px wide and makes the page scroll horizontally.",
      "details": { "overflowPx": 580, "text": "A region with a fixed width.", "viewportWidth": 320 }
    }
  ]
}
```

There are two severities.

- `fail`: a failure confirmed mechanically.
- `review`: a spot that needs a human decision. This includes cases that may be exempt, such as an overflowing table.

`check_keyboard_focus` returns the focus order in `data.sequence`. Use it to judge whether the order makes sense.

## How the checks work, and their limits

- kikori checks HTML pages. For an XML document without a stylesheet, the browser shows its own viewer, and axe-core is not run on it. On other documents that are not HTML, such as an SVG image opened by itself, checks that need an HTML body are left out of `audit_page` with a note; called on their own, they return an error that names the document type.
- Reflow compares 320px wide against a 1280px baseline. Text that is already clipped at the baseline is not reported.
- Text spacing compares before and after the style override. Text that already overlaps is not reported.
- A focus indicator is looked for by comparing screenshots with and without focus. When the two are the same, the element is measured again and compared a second time before 2.4.7 is failed. An element that moved in between, such as a link in a slide that changes by itself, is a review item instead.
- An element that gives up focus as soon as Tab moves it there, for example with `onfocus="blur()"`, is reported as a failure of 2.1.1, 2.4.7 and 3.2.1 (WCAG failure F55), and the Tab sequence goes on past it. Such elements are listed in `droppedFocus`, not in the sequence. An element that moves focus to another element, or is removed when it receives focus, is not reported this way.
- A focusable control whose only handlers are pointer events (`mousedown`, `mouseup`, `pointerdown`, `pointerup`, `touchstart`, `touchend`) does nothing when Enter or Space is pressed (WCAG failure F54). It is a failure of 2.1.1 only when it is known to be a control, a `button` element or an element with the role of a control such as `button` or `tab`, and neither it nor anything around it has a click or key handler. Otherwise it is a review item: when an ancestor or the document handles click or key events, when the element has no role of a control (it may be an area to swipe or drag, or an element that only records presses), and when its handlers are touch events only. Native links and form controls, submit buttons, `canvas` and `svg` are not reported.
- Content that appears on hover and holds links or buttons is a review item for 2.1.1 when focusing the control that opens it does not show it.
- An element with a widget role such as `role="button"` or `role="checkbox"` that the Tab key does not reach is a failure of 2.1.1, with the following exceptions. An item that a container points to with `aria-activedescendant`, or that sits inside that container, is not reported when the container is shown and the Tab key reaches it, because focus is meant to stay on the container there. Inside an element that the container links with `aria-controls` or `aria-owns`, only items inside a composite widget (a list box, grid, tree, tree grid, menu, menu bar, tab list, toolbar or radio group) are left out. When the container can take focus but the Tab key does not reach it, its items are review items. An element inside an ancestor that the Tab key reaches is a review item, because the ancestor may handle the keys for it. kikori follows slots and shadow roots up to such an ancestor. An ancestor with a negative `tabindex`, such as the container of a dialog, does not count, and neither do `body` and `html`. An element with such a role and a negative `tabindex` of its own is a review item, because the Tab key does not reach it, unless it is an item of a widget that moves focus with the arrow keys (a toolbar, tab list, menu bar, list box, tree, grid or radio group) and the Tab key reaches another item of that widget. A menu needs no such item, because a script moves focus into it when it opens. `tabindex` is read the way HTML reads integers: `"0abc"` counts as 0 and `"-1x"` as -1, and a value that does not start with a number, such as `""` or `"abc"`, counts as no `tabindex`. An element with `contenteditable="false"` cannot take focus. Up to 20 failures and up to 20 review items are reported, and a note says when some were left out.
- For target size (2.5.5 and 2.5.8), kikori applies exceptions of the criteria. A link inside a sentence is left out, and the label of a field counts as part of its target. A field, select or text area whose size the author did not change is a review item (user agent control). kikori draws the same control inside a shadow tree, where the page's style sheets do not reach, with the writing mode and direction of the original, and compares the sizes. The author is taken to have changed the size only when `appearance`, or `zoom`, `transform` or `scale` on the control itself, differs from the browser's default, or when a side that falls short of the target size differs from the default. That side is compared before zoom and transforms, so zooming an ancestor until a shrunk control looks as large as the default does not hide the change. A side drawn shorter than the default because an ancestor is scaled down counts as a change too. A reset such as `box-sizing: border-box` that leaves the rendered size alone does not count, and neither does a side that is already long enough, such as the width of a field with `width: 100%`. When the comparison cannot be made, for example because the page overrides `attachShadow` or `cloneNode`, the target is a review item, even a control that the author shrank. A target that is too small while another control on the same page does the same and meets the criterion is a review item too (equivalent), and the finding names that control. For links kikori looks for the same destination, and for other controls the same name. A control meets the criterion when it is large enough or is a link inside a sentence, and for 2.5.8 also when it is spaced far enough from other targets. Whether the two do the same is for a person to confirm. Buttons and links are never treated as sized by the browser, because their content decides their size. Up to 15 failures and up to 15 review items are reported for each criterion, smallest first.
- A window that the page opens is closed at once and not audited. A window that opens as soon as the page loads, before any user action, is a failure of 3.2.1 and 3.2.5 (WCAG failures F52 and F22) and a review item for 2.2.4. A link with `target="_blank"` whose name and description do not say that it opens a new window is a review item for 3.2.5.
- A `meta refresh` with a delay is reported by the axe check. A delay above 0 seconds and up to 20 hours is a failure of 2.2.1, and at level AAA also a review item for 2.2.4 and 3.2.5 (WCAG failures F40 and F41). The two are review items because they are not failures when the user can turn the refresh off or postpone it, which kikori cannot check. The 2.2.1 failure comes from axe and assumes that there is no such way and that the time limit is not essential. A delay over 20 hours is reported by axe's `meta-refresh-no-exceptions` rule as a failure of 2.2.4 and 3.2.5 only, following ACT rule bisz58; F40 and F41 do not list such a delay as a failure of 2.2.4. A delay of 0 is not reported.
- An element that tries to move the page to another document as soon as it receives focus is a failure of 3.2.1. A reload and a move back in the history count too. A field that tries to move the page as soon as focus leaves it is a failure of 3.2.5 (WCAG failure F9) and a review item for 3.2.1: F9 is a failure of 3.2.5, and whether it also falls under 3.2.1 is open to interpretation. On an element that is not a form control, 3.2.5 is a review item as well. The cause of a move is the event whose handler was running when the move started (receiving focus, losing focus or a change of value), so a move on losing focus is not reported under 3.2.2. In `audit_page`, when `check_keyboard_focus` and `check_interaction` report the same cause on the same element, only the more severe finding is kept (a failure over a review item). When both are equally severe, the `check_keyboard_focus` finding is kept.
- An element that, while receiving focus from Tab, moves focus on to another element that it does not contain is reported under 3.2.1. It is a failure when the element removed itself from the page, or when focus went into a dialog (`dialog`, `role="dialog"` or `aria-modal="true"`) that did not contain it, which means focus opened the dialog. Otherwise it is a review item, because moving focus within the page is not always a change of context. A dialog that keeps focus inside by sending it back to its first element is not reported, because focus was already in the dialog before Tab. A change of the page title on Tab, with no focus move, is a review item for 3.2.1 too.
- On a page with an element fixed near the top (`position: fixed` or `sticky`, at least half the width, in the upper half of the screen), `check_keyboard_focus` also moves focus back with Shift+Tab, up to 60 times, after the forward cycle. Moving forward, an element scrolls in from the bottom edge and never goes under a bar at the top, so a fixed header can only hide it when focus moves back. An element that is entirely hidden then is a failure of 2.4.11.
- `check_reflow` measures the text size of each text element at 1280px and at 640px wide. Halving the width stands in for 200% zoom, so the size at 640px times two, divided by the size at 1280px, is how much the text grows. Text that grows to less than 180% is a review item for 1.4.4, because a heading can get smaller on narrow screens on purpose. When at least half of the measured elements, and at least three, do not grow beyond 110%, the page sizes its text by the viewport width (WCAG failure F94), and the finding is a failure.
- For 1.4.10, kikori also looks for text that was visible at 1280px wide and is not shown at 320px, because content hidden with `display: none` is not found as clipped text. Text is left out when a button shown at that width points at it with `aria-controls`, when the parent of a button with `aria-expanded` contains it, when it is inside a `details` opened by a `summary`, or when the same text is visible elsewhere at that width. Any text left is reported as one review item with the count and examples, and the message lists the buttons shown at that width, because whether the content can be read some other way cannot be decided mechanically.
- `check_keyboard_focus` also looks for elements made focusable with `tabindex="0"` (or more) that have no role, or a generic one, and no native control inside. When such an element has its own click handler, it is a failure of 4.1.2 (WCAG failure F59): screen readers cannot tell users that it is a control. One with only key handlers and no click handler is a review item, since it may not be a control, such as an area moved with the arrow keys. When only an element up to three levels outside it has such a handler (a handler shared by several items), it is a review item, because kikori cannot confirm that the handler makes this element a control. Handlers on `body`, `main`, `form` and other wrappers of the whole page or a large section are not counted, and scrollable regions, which should have `tabindex="0"`, are left out. With `states` turned on, the same search runs on the content that appears when a control is pressed.
- `check_interaction` changes the value of each select, check box, radio button and text field. A text field gets a value that fits it, read from its type, `inputmode`, `autocomplete`, `maxlength` and `pattern` (digits up to the maximum length for a card security code, for example), so that a script that acts when the value is complete runs. A field that tries to move the page as soon as its value changes is a failure of 3.2.2. When the field carries a description (`aria-describedby` or `aria-description`, also on its `fieldset` or group), the finding is a review item instead and quotes the description, because a warning given beforehand makes the behaviour conform (WCAG technique G13) and kikori cannot tell whether the description is such a warning. When the page stays at the same address but its title or its first `h1` changes, or the changed field disappears, the finding is a review item for 3.2.2, because content replaced in place can be a change of context. A focus move made by the script is reported with it. A move of focus alone, as in fields that advance to the next field, is not reported.
- Every check holds back moves that the page starts by itself and examines the document as it was loaded. The move is cancelled inside the page, so it is stopped on `file` pages and for reloads too, and the check goes on past the element that started it. A move is attributed to an action only when it starts inside the handler of that action, or when the handler delays it with a timer of at most one second or by submitting a form. Any other move, for example one from a timer set when the page loaded that happens to fire during the check, is a review item for 3.2.1 or 3.2.2 and never a failure, and it is not counted as a reaction to a character key. The checks that do not operate the page (`check_axe`, `check_reflow`, `check_text_spacing`, `check_presentation`) add a note that names where the page tried to go. A move that a script on the page takes over with `intercept()` of the Navigation API is not held back, because the document stays. When focus changes only the URL and the document stays (`history.pushState`), that is a review item for 3.2.1 and the Tab sequence goes on.
- A move that had already started when the check began, such as a redirect by script right after loading, is not held back: kikori waits for it and audits the destination as the loaded page. A page that moves again every time it loads cannot be audited, and the error says so. A move cannot be held back when a script on the page blocks the cancelling and no load request is made, as with a move to `about:blank`. `check_keyboard_focus` then stops and returns the findings gathered before the move. `check_interaction` reopens the page, leaves out the interaction it was trying, says so in a note and goes on with the rest. The other checks fail and say that the page moved. `audit_page` then leaves that check's result empty with a note, returns the results of the other checks, and names the unfinished checks in `notes` at the top of the result, because the numbers of failures and review items may be lower than they really are. Criteria that only that check covers stay unchecked.
- To hold moves back, kikori replaces `setTimeout`, the form methods `submit()` and `requestSubmit()`, and `history.back()` and `history.go()` inside the page while a check runs. It also wraps `intercept()` of the Navigation API and listens for input events on `window`, and it cancels navigations that the page starts. So during a check the page can behave slightly differently from what a visitor sees. A page that reloads when its time runs out, for example, does not reload during a check. When a page tries to move before the last motion screenshot is taken (about 6.3 seconds after load, or about 8 when something changed), only the held document is examined: motion on the destination, and motion that goes on after a reload, are not part of the 2.2.2 check. `check_presentation` says so in a note and does not count 2.2.2 as checked, so the criterion stays `not_checked` unless there is a finding. A navigation whose response never arrives (a file download, for example) makes that check wait for it for up to 5 seconds.
- An element that only calls `history.pushState` on focus is a review item for 3.2.1 from core version 1.9.0 on. Before that it was a failure. The document stays and only the URL changes, so kikori cannot tell whether the content of the page was replaced. If the content changes substantially, that is a change of context, which is why it asks for a check.
- Focus indicators are detected by comparing a screenshot taken while focused with one taken right after blurring. Because focus is removed once along the way, results can be off on pages that show a validation error on `blur`. On a page where something keeps moving (scripts, videos, GIFs), kikori takes one more screenshot without focus and leaves the moving part out of the comparison. When the whole element keeps moving, it cannot tell and reports the element for review. A change that happens to fall between the screenshots can still be missed.
- 2.4.7 sets no contrast or size for the focus indicator. When the appearance changes, a faint indicator is not reported as a failure. When no pixel changes by 3:1 or more, kikori asks for review of whether users can tell where focus is.
- 2.4.13 is measured from the same two screenshots. The area of the pixels whose contrast ratio changed by at least 3:1 is compared with the area of a 2px thick perimeter. The perimeter area comes from the width, height and `border-radius` of the unfocused element. The threshold is the area of a 2px thick line drawn just inside the edge of the element. For a link that wraps, kikori uses the shorter perimeter of two shapes: the link laid out on one line, and its lines joined together. When the `outline` is solid, at least 2px thick and not inset away from the edge, anti-aliased pixels are also counted, using the declared colour. When the area falls short, kikori also takes a screenshot of the whole viewport and counts an indicator that appears away from the element. It may remove focus once more to do so. If the area still falls short, that is a failure.
- A shortfall under 2.4.13 stays a review item in these cases: the `outline` is the browser default `auto`, so the exception of 2.4.13 may apply; kikori cannot tell whether the element is an operable component, as with an element that only has `tabindex`; the element is not a plain rectangle or is rotated; it has `aria-activedescendant`, so the indicator may be on an item inside it; the shortfall consists of faint pixels next to the strong part; the area is enough if the component looks smaller than the element's box; the declared `outline` is enough, but some of its pixels do not change by 3:1, for example where it overlaps text or a dark colour; something on the page keeps moving. For an element that cannot be a certain failure from the start, the whole viewport is not captured.
- For an element that is partly hidden or at the edge of the viewport, the screenshots do not show the whole indicator. When its `outline` is 2px or more, 2.4.13 is not reported. When the inside of the element keeps moving, pixels are not measured, and kikori asks for review when the `outline` is thinner than 2px or not set.
- For 2.1.2, when Tab cannot leave a place, kikori presses Tab, Shift+Tab, Esc, the arrow keys and End to see whether one of them does. These keys can change the state of the page, for example by closing a dialog or changing a selection. It reports a failure only when it can confirm all of the following. None of the keys leaves. The page has no handler that receives key presses or clicks. The elements in that place hold no value that a key changes, as a field or a checkbox does, and do not scroll. None of them does something else when activated, as a link does. If any of these is missing, another way out may exist and users may be told about it, so the finding stays a review item. When one of the keys does leave, the finding also stays a review item and names the key. Focus that moves out to the browser itself, such as the address bar, counts as having left. Whether the page stops pulling focus back after a while is not checked. In date and time fields, and in videos and audio with controls shown, the browser creates tab stops inside the element. There kikori keeps pressing Tab until it has passed through, and reports nothing. While a modal dialog is open (a dialog with `aria-modal="true"`, or a `dialog` opened with `showModal()`), Tab is meant to cycle inside it, so that alone is not reported. kikori then looks for a way to close it, without pressing any control. Nothing is reported when a control certainly closes it: a button that submits a form with `method="dialog"`, or a name that only means closing, such as Close, Close dialog, Cancel or ×. Nothing is reported either when Esc or another standard key really closes the modal; focus leaving while the modal stays open does not count. Otherwise the finding is a review item, never a failure. When the only candidate has a name that may close the dialog or may move on, such as OK, Done or Back, the review item names that control. A place with the role `dialog` but without `aria-modal="true"` is checked like any other.
- For 1.4.2, kikori reports a failure only when it can confirm all of the following (WCAG failure F93). The element has `autoplay` and neither `muted` nor `controls`. It plays for more than 3 seconds. For a video, the audio track has sound in it. The page has no links, no controls and no scripts. On a page with links or controls, kikori cannot tell whether one of them stops the sound, so the finding stays a review item and says why. A video without sound is not reported. Neither is sound that ends within 3 seconds on a page without scripts. The browser used for the checks does not start autoplay with sound, so the time the sound actually played is not measured. To confirm the sound of a video, kikori loads the file of the autoplaying video and moves its playback position. Other videos and audio are not touched.
- For the boundary of a field under 1.4.11, kikori reports a failure only when it can confirm all of the following. The author styled the border or the background. The field is empty, with no placeholder and no associated visible label. Nothing in the same row, or just above or below the field, differs by 3:1 or more. This is the case the Understanding document gives as a failure: a field whose boundary alone shows that it is there. A label or a note that is not associated with the field also shows that it is there. So kikori measures the full width of the viewport, from three times the height of the field above it (at least 72px) to once its height below it (at least 24px). These sizes are not values from WCAG. A field with a label, or one left in the browser's default appearance, stays a review item with the reason.
- Iframe loads are blocked by default. Even when allowed with `--allow-frame-host`, elements inside iframes are outside the axe and focus checks.
- Line length is an estimate that counts a CJK character as 1em and a Latin character as 0.5em.
- `audit_page` works on one page. Criteria that compare pages, such as 3.2.3 and 3.2.4, come back as `not_checked`; use `audit_site` for those.
- `audit_site` follows only the links on the start page. Screens that appear after an action cannot be audited. It never submits a form, not even one sent with GET: kikori cannot tell whether sending a form changes something on the server, and a step of a process usually needs valid input that kikori would have to make up. Pages that appear only after a form is submitted are audited only when they can be opened by URL and are listed in `urls`. Pages behind a login need `--storage-state`, and then the pages have to be listed in `urls`.
- For 3.3.7, a search field is recognised by `type="search"`, the role `searchbox`, or a place inside a `search` element or an element with the role `search`. A search field that repeats on several pages is not reported, because the criterion covers information asked for again in the same process. When an ordinary field with the same name or `autocomplete` value is on another page, kikori still asks for review: a search, a choice and an order can be one process. On a page whose URL carries a value for the search field, kikori asks for review when the field is still empty two seconds after the page loaded. When several search fields share the name, a visible one that holds a value is enough. The Understanding document gives a results page that keeps the search term as an example of meeting the criterion. When no such page was audited, a note says so, and a site whose only fields are search fields is `not_checked` for 3.3.7. A search field marked up as a plain text field outside a search landmark is treated like any other field.
- When auditing against WCAG 2.1, 4.1.1 is treated as always satisfied for HTML content, per the WCAG 2.1 errata.
- The checks for the criteria added in WCAG 2.2 are heuristics. 3.3.8 and 3.3.9 look for password fields and for candidates for a cognitive function test, and do not follow a login flow. A candidate is one of these: common CAPTCHA markup; Japanese or English wording such as "画像認証", "I'm not a robot" or "characters in the image" in the label of a field or the text alternative of an image; a field that asks for selected characters of a password or code (WCAG failure F109); an arithmetic question, counted only in a form that has a password or one-time-code field or login wording; a text field of unknown purpose with an image beside it that has no text alternative, counted only in a form that has a password or one-time-code field. A field that is not inside a `form` element, or an element with the role `form` or `dialog`, has no such context, so the last two are not looked for there. A rule for input, such as "the first character must be a letter", is not a candidate. Candidates are review items, never failures: the criteria are met when there is another way to authenticate or a mechanism that helps, 3.3.8 also excepts object recognition and images the user provided, and kikori cannot tell whether the form is a step of authentication. A test worded in another way, drawn only inside an image or a canvas, or loaded in an iframe that is blocked is missed. A plain field for a verification code is not reported, and whether it takes paste is not checked.
- When a page has no media or no form fields, the related criteria are presumed not to apply. Elements loaded later may be missed.
- With the experimental check `media`, video and audio (1.2.1, 1.2.2, 1.2.3, 1.2.5, 1.2.8) are judged from what can be read without listening: the tracks, the text near the media and a few frames. The model cannot hear the audio, so whether captions match what is said, and whether they are in sync, is never checked. For the same reason, when an audio-only element is the element just before or after a video without sound, kikori reports that it is there, and the model answers `unsure` for 1.2.1 on both: the audio may describe the video, or may not, and nothing here can tell. Media separated by other elements, two audio elements and two videos without sound are not reported this way. A `pass` for these criteria carries a note saying so. The automated part reports at most a review item, for captions that are empty, start after the first half of the media or stop before the second half. Whether an audio track is silent is checked only for short media that the page may read (up to 5 minutes and 30 MB each, 60 MB per page, same origin or allowed by CORS); for other media a silent track counts as an audio track. A text track of kind `descriptions` does not count as an audio description on its own, because browsers do not present it to users. For streamed media (HLS, DASH), the manifests that the page loads are read for the caption and audio description tracks they declare, because some players, and the browser when it plays HLS itself, do not put those tracks on the video element. Only the declaration is read, not the content of the track, and kikori sends no request of its own for it. Whether a streamed audio track is silent cannot be checked. An embedded player such as YouTube is another site, so kikori reports that it is there, its host and whether the embed has a name, and says that its captions cannot be checked. Live streams (1.2.4, 1.2.9) are only pointed out for review, and only on a signal stronger than a missing length: the element plays a `MediaStream` that has an audio track, or the page loaded a manifest that declares no end (HLS without `EXT-X-ENDLIST`, DASH with `type="dynamic"`). When a script feeds the element (Media Source Extensions), kikori cannot tie the element to a manifest, so every such element on a page that loaded a manifest with no end is pointed out, and the message says so. A length that cannot be read is not a signal on its own, because a file from a server that does not answer range requests looks the same to the browser. Nor is a response that has not ended, because the browser stops reading ahead in a large file that declares no length. When all the data of such a file has arrived, it is not treated as live. Otherwise a note says that it could not be decided, and 1.2.4 and 1.2.9 are not presumed inapplicable. So a live stream sent as one endless response, as internet radio often is, gets this note and no review item.
- `check_interaction` blocks navigation requests and non-GET requests while it operates the page. It does not change data on the server, but a site that changes state on GET may still be affected.
- With the experimental check `form-errors`, `check_form_errors` blocks every request before it touches a form, so nothing is submitted. It enters only predefined values and tries each form twice, each time on a freshly opened page: empty, and with wrongly formatted values in typed fields. Fields for numbers (`type="number"`, or an `inputmode` of `numeric` or `decimal`) get a number out of range, taken from the `max` and `min` attributes, or 9999 when there are none. A range given only in text is not read, and values outside other conditions given only in text, such as opening hours, are not tried. Errors that come from validation on the server never appear with the network blocked, and the result says so. A form that relies on the browser's built-in validation is treated as identifying its errors. Only the first three forms and the first screen of a multi-step form are tried. The automated part reports at most a review item; whether the text says what is wrong and how to fix it is judged by the model.
- Flashes (2.3.1) are measured for animations declared with CSS or the Web Animations API that are running when the page is shown and repeat within two seconds. This used to be the experimental check `flashes`; it now runs by default, and naming `flashes` changes nothing. The animation clock is stepped through one period, a frame is taken at each step, and the number of flashes per second, the flashing area and the change in luminance are computed. A failure is reported only when all three are well above the thresholds; near the thresholds the result is a review item. A red flash, where saturated red changes with little change in luminance, is counted separately and reported as a review item at most. Animations that start on scroll or hover are not measured, and neither are overlapping animations with different periods. Changes made by scripts cannot be stepped this way, so a second measurement follows: for 2.5 seconds kikori receives the frames the browser draws at the top of the page, each with the time it was drawn. For each small part of the screen it counts the opposing changes in luminance within every one-second period, and adds up the area that flashes at the same time inside a 341 × 256 pixel rectangle. Only parts that change together count towards the area: when text or a picture slides across the screen, each point turns dark and light many times, but not in step with its neighbours, so the luminance of the area hardly changes. That is motion, not a flash, and it is not counted. A fine pattern whose average luminance stays the same, such as a small checkerboard that inverts, is not counted. A failure is reported only when the count is above three flashes a second with one change to spare, the area is at least twice the threshold and the change in luminance is at least twice the minimum; otherwise the result is a review item. Changes that fall between two frames are not seen, so this can count too few flashes but not too many. It sees only the top of the page as first shown, so flashing that starts later, further down, or after an action is missed. Videos, GIFs and canvases are still handed to the model.
- With the experimental check `interaction-motion`, `check_interaction` looks for motion animation that an interaction starts (2.3.3). It opens the page twice, without and with `prefers-reduced-motion: reduce`. Each time it scrolls down up to six steps and hovers over up to ten elements, taking first those that declare a transition. It records the animations that begin then and change position, size or shape; a change of colour or opacity alone is not motion. An element that moves in both runs is reported as a review item, never as a failure: the criterion excepts motion that is essential, and a page may have its own setting that turns motion off. Animations that were running before the interaction, or that begin while nothing is being done, belong to 2.2.2 and are left out. An animation started by a timer can happen to begin during the scrolling. So when something seems to move on scroll, kikori opens the page a third time, waits for the same length of time without doing anything, and drops the elements that move then too. Only motion declared with CSS transitions, CSS animations, the Web Animations API or scroll-driven timelines is seen. Motion that a script makes by rewriting styles step by step is not seen, and neither is motion started by a click or by focus. Finding nothing is therefore not reported as "checked", and 2.3.3 stays `not_checked`. 2.3.3 is a Level AAA criterion, so `audit_page` and `audit_site` skip this check when the target is A or AA; `check_interaction` called directly always runs it.
- With the experimental check `time-limits`, `check_time_limits` installs a fake clock before the page loads and advances it in steps up to two hours. For the first two minutes it runs every timer in turn, so a countdown that ticks every second runs to the end. After that the clock jumps ahead, and timers in between run only once. Dialogs, elements with the role `alert`, and text about running out of time or time remaining are recorded as notices. It finds limits set with `setTimeout` or `setInterval`. A session that expires on the server, and a `meta refresh` with a delay, are not found this way. Finding nothing is not reported as "checked". Moves to another page are stopped, and requests other than GET are blocked.
- With the experimental check `ja-reading`, `check_ja_reading` looks at horizontal text in parts whose `lang` is `ja`, and leaves out text with ruby. It reports as review items for 1.3.2 only what can be told mechanically: three or more single characters separated by spaces or line breaks, and a line break inside a katakana word. A two-character word spaced apart is not caught, because it cannot be told from a list of words. Half-width katakana, characters such as circled numbers, symbols in the names of headings, links and buttons, text art and abbreviated dates do not map to a WCAG criterion, so they are returned apart from the findings, in `data.readingNotes`, and do not change any status. Words with more than one reading come from a short list in `packages/core/src/web/jaReadings.ts`, which is not exhaustive. A word is a candidate when it stands on word boundaries, as the browser's word segmentation (`Intl.Segmenter`) finds them, so a word that follows a kanji or a number, as in 今日人気の店 or 12月1日, is found, and a part of what the browser's dictionary treats as one longer word, as in 大人気 or 21日, is not. The boundaries depend on that dictionary, so a part of a longer word can still appear, as 開いた does in 見開いた. A word that ends in okurigana, such as 行った, only has to start on a boundary, so that 行ったら is found too. A candidate with a kanji right before or after it has `besideKanji: true`, because it may be part of a compound whose reading is fixed, as in 市場調査. The list holds at most 20 candidates, and those without `besideKanji` come first. When there is a candidate and the target is Level AAA, 3.1.6 becomes `needs_judgment`, and never a failure or a review item, because whether the meaning is ambiguous in context cannot be told mechanically. When there is none, 3.1.6 stays `not_checked`. A judgment of pass carries a note that words outside the list were not looked at. How text is actually read differs between screen readers; this check only says where a misreading is likely.
- With the experimental feature `site-scope`, `list_site_urls` collects the URLs that could be audited, and `audit_urls` audits the URLs it is given. The two are separate so that a person decides the range in between: show the candidates to the user, and pass on only the URLs they chose. kikori cannot check that a person made that choice; it only guarantees that `audit_urls` opens nothing but the URLs it was given, and that it follows no links. Candidates are URLs on the origin of the start page and on a host allowed at startup. They come from the links on pages (depth 1 by default, 3 at most, and at most 30 pages opened) and from `sitemap.xml`, including the ones `robots.txt` names. A sitemap is read only from the origin of the start page, as plain text: at most 5 files of 1 MB each, one level of index and only the first index, no compressed files, and no external entities. A redirect is followed while it stays on that origin; one that leaves it is not read, and the result says so. `robots.txt` is fetched the same way. URLs that differ only in tracking parameters, the order of the query, a trailing slash or a fragment count as one page; a fragment starting with `#/` or `#!` is kept, as a screen of a single-page app. Above 30 candidates the list is grouped by the shape of the paths, and collection stops at 500. With a login state loaded, no page beyond the start page is opened. A URL that suggests logging out or deleting is marked `caution`, and one that `robots.txt` disallows is marked `disallowed`; neither is opened to collect links, but a URL passed to `audit_urls` is audited even when `robots.txt` disallows it, since a person chose it. `audit_urls` takes at most 20 URLs per call. For more, split them over several calls and merge the results yourself; kikori keeps nothing between calls, and the comparison between pages covers only the URLs of one call. The time budget (`budgetMinutes`, 15 by default, 60 at most) is looked at only between pages, so one slow page can run past it; the URLs left over come back as `not_audited`. A URL that redirects to another URL in the list is recorded as `duplicate_of`, and one that lands outside the list as `redirected_out_of_scope`; neither is audited, except when only `http` became `https`. A page answered with an error status, such as 404, is audited as it is shown, because an error page should be accessible too; its `status` is in the result, with a note, so that a mistyped URL can be told apart. When the URL changes while a check runs, the failures of that check are lowered to review items, because it cannot be told which screen they belong to. The `summary` counts results per URL and per criterion. It is not a verdict on the site: pages that were not audited exist.
- With `--states`, `check_states` presses controls that reveal content and checks what appears. It presses controls whose markup declares that they open something: `aria-expanded="false"`, `aria-haspopup`, an unselected `role="tab"`, the `summary` of a closed `details`, and buttons with `popovertarget` or `commandfor`. The caller cannot choose what is pressed. Links that lead to another page, form submit buttons, toggles that change a state (`aria-pressed`, switches, names such as "favorite"), and controls whose names suggest deleting, buying, sending or logging out are not pressed. A button that declares nothing is not pressed either, with one exception: when the page has a hidden dialog or menu (a closed `dialog`, or a `role="dialog"`, `role="alertdialog"` or `role="menu"` that is not shown), up to 3 such buttons are pressed too, still leaving out submit buttons and the names above. A button pressed this way has the `kind` `undeclared` in the result, and the notes name it. A button called "menu" that declares nothing is reported as a review item for 4.1.2; when it was not pressed, the item also says that what it opens was not checked. The page is opened anew for each control, and one control is pressed; nested controls are not opened. Before pressing, requests other than GET are blocked, and with a login state loaded every request is blocked, so content fetched on opening does not appear. A site that changes state on a GET request can still be affected; the destinations of the GET requests sent after pressing are listed in the result, without their query strings. The rule applies to the whole browser context, so a window that a control opens loads nothing. A control that moves to another page, or opens a window, is recorded and left out. After pressing, kikori waits until animations have finished, then runs axe on the revealed content only. For a dialog it checks whether focus moved into it, whether Tab stays inside a modal one, and whether focus returns to the control after Escape; these are review items for 2.4.3 at most. A control that reveals content without changing `aria-expanded` or `aria-selected` is a review item for 4.1.2, and so is one whose state changes while no revealed content can be identified. Switches in the revealed content (`role="switch"`, a `role="checkbox"` that is not an `input`, buttons with `aria-pressed` and the like) are pressed one at a time, up to 3; one whose class, style attribute or text changes while `aria-checked` or `aria-pressed` does not is a review item for 4.1.2. Switches whose names suggest deleting, buying, sending and the like are not pressed. At most 10 controls are pressed per page, and the first 2 of each run of similar controls; the result says how many were left out and why. Because only some controls are pressed, finding nothing is not reported as "checked". `collect_evidence` does not gather material in the opened state, so whether the link text or the text alternatives in the opened content fit cannot be judged; the result says so. Controls inside an iframe are not pressed.
- With the experimental check `extra-reviews`, `check_extra_reviews` looks at five patterns on which the default checks say nothing. It returns review items only, because none of them can be called a failure mechanically, and it never reports a criterion as checked. The first is iframes that share a name while their content differs (4.1.2); whether they serve the same purpose is for a person to decide. The second is an iframe with a negative `tabindex` that holds elements taking keyboard focus (2.1.1); whether the Tab key reaches them depends on the browser. An `inert` iframe, and one outside an open modal, are left out. The third is a header cell with no cell assigned to it, in a table built with ARIA roles (1.3.1). Tables built with the `table` element are left to axe, and tables that span cells or use `aria-owns` are skipped. The fourth is text that is still being rewritten more than 5 seconds after load (2.2.2). Comparing screenshots can miss a change when the interval lines up, so this check counts DOM changes for 3 seconds instead. It does not look for a way to pause, and it skips a page that has no content besides the changing text. The fifth is shortcuts on symbol keys (2.1.4). The default `check_interaction` tries only letters, digits, `?` and `/`; this check presses the remaining symbol keys one at a time and watches whether the page changes. On a page that keeps rewriting itself a change caused by a key cannot be told apart, so the keys are not tried and the result says so. Navigation and requests other than GET are blocked meanwhile; with a login state loaded, every request is blocked. The check takes around 10 seconds per page.
- When links share the same text and go to different URLs, `collect_evidence` opens the destinations in the browser and reads what is displayed (2.4.4, 2.4.9). It compares the text of the main content: the `main` element when there is one, otherwise the body without the page's header, navigation, footer and complementary regions. The evidence says only whether that text is identical or differs, and gives the first 300 characters of each destination, with the text around the first difference when the start is the same. Text that differs can mean different facts or the same facts in other words, so the model reads the excerpts: links fail when what the link text names differs between the destinations (another phone number, department or product, or a page that shows only a notice), and the model answers `unsure` when the excerpts do not settle it. A difference that shows only in images can be missed. Only URLs on the origin of the current page are opened, up to 4 groups of 4. Nothing is opened when a login state is loaded. Scripts on the opened pages run, so requests such as analytics beacons may be sent. The URLs that were opened are listed in `openedDestinations` in the evidence. The evidence for 2.4.9 leaves out the context around each link, because that criterion asks whether the text alone gives the purpose.
- A link that navigates by script, such as `<span role="link" onclick="location='/a'">` or a link whose `href` starts with `javascript:`, does not give its destination in `href`. `collect_evidence` looks for the destination in two steps (2.4.4, 2.4.9). First it reads the text of the `onclick` attribute, or of the `javascript:` href, without running it. It reads only destinations written as a plain string: `location='…'`, `location.href='…'`, `window.location`, `document.location`, `location.assign('…')`, `location.replace('…')`, `window.open('…')`, and moves within the page such as `location.hash='x'`. It reads nothing when the same handler also contains a move it cannot read, such as a destination held in a variable. When that finds nothing and the link shares its text with another link, kikori opens the same page a second time and clicks the link there, at most 4 links on a page. The page that the rest of the evidence comes from is not touched. Moves to another document are cancelled before a request is sent, and requests other than GET are blocked. For `window.open()` no window is opened and only the URL it was asked to open is recorded; windows opened in other ways are closed without loading. In that second copy kikori only records the URL the link tried to go to and does not follow it. Before clicking, kikori checks that the element still has the text it had when the evidence was collected, and it reloads the page after each click. When a handler has not returned after 3 seconds, kikori stops clicking. Buttons, form fields and links whose text suggests deleting, buying, sending or logging out are not clicked, and nothing is clicked when a login state is loaded. Even so, clicking runs the page's own handler. GET requests such as analytics beacons may be sent, and whatever the handler does inside the page happens in that second copy. Such a link carries `urlFrom`: `onclick`, `href-script`, `click-probe`, or `not-found` when the destination could not be found, in which case `clickTried` says whether the link was clicked. A destination found this way is compared like that of any other link: when it differs from the destination of a link with the same text, kikori opens it to read its content. A URL that may perform an action when opened, one that contains a word such as `cart`, `add` or `delete`, is not opened. A window opened by submitting a form does not count as a destination. When links with the same text have a `not-found` destination, the model first compares the links whose destinations are known: it answers fail when those already show a failure, and `unsure` otherwise. The destination of a handler that moves after a POST, or after waiting more than 0.6 seconds, is not found.
- For 2.4.2, `collect_evidence` opens up to 4 other pages on the origin of the current page, from its links, and reads their titles, because one page alone cannot show whether another page uses the same title. Links in navigation are opened first. Links whose text or URL suggests logging out or deleting are not opened, and nothing is opened when a login state is loaded. The titles are in `otherPagesOnSite`, and pages that share the current page's title are in `sameTitleAs`. A shared title is a reason to answer unsure, as in `audit_site`, which reports it as a review item. Only a few pages are read, so a title shared with a page that was not opened is not found.
- For 1.3.1, `check_presentation` looks for text that is styled to stand out like a heading but is not marked up as one, because axe's `p-as-heading` only looks at a `p` followed by a sibling `p`. The body text size and weight are the most common values over the visible text, weighted by the number of characters. Sizes are measured on the element that holds the text, so an inner `font` or `span` that sets the size counts. A candidate is a run of 2 to 120 characters with at most one sentence end, at least 1.4 times the body size, or at least 1.15 times with a weight 150 or more above the body or in italics. It is kept only when, within the next 5 runs, body-size text longer than the candidate follows. Text inside headings, links, buttons, labels, `legend`, `caption`, table header cells, `summary`, form fields, `figcaption` and navigation, and runs that contain them, are left out. 1.3.1 becomes `needs_judgment` only when a candidate exists, and no finding is reported, because whether text is a heading cannot be told from its looks; slogans, prices and statistics become candidates too. A failure found by axe stays a failure. Bold or italic emphasis inside a sentence is neither a candidate nor a reason to fail. The candidates are a hint only, and some headings are missed; for example, a heading that is only bold, at the body text size, is not a candidate. These thresholds are provisional. They were checked only on the four pages of the W3C demo, and will be reviewed against how often they fire on other pages and how often the judgment finds a heading.
- For 3.3.2, a pass of axe's `form-field-multiple-labels` does not count as checking the criterion, because that rule only checks that a field has no more than one label element, not that it has a label or instruction. Violations of that rule are still reported. 3.3.2 becomes `needs_judgment` when the page has a visible field that is not disabled and takes input: an `input` other than a hidden field or a button, a `select`, a `textarea`, an element that can be edited, or an element with an ARIA role such as `textbox`, `combobox` or `checkbox`. A page whose only form controls are buttons keeps 3.3.2 as not applicable. One finding is reported automatically, as a review item: a field whose only visible cue seems to be its placeholder, because a placeholder disappears once the user starts typing and the Understanding document asks for labels and instructions to stay available. A field counts as having another cue when it has a visible label tied to it, visible text within 150px on any side with no other field in between, or a button or an icon next to it on the same row, with or without text. Fields that sit next to each other on one row are treated as one run, such as a telephone number split into three fields. An icon is an image no wider or taller than 48px or an element with an icon class. In a table, a header cell in the same row, a cell with text only before the field, and a header cell above in the same column count at any distance, provided the cell holds no field other than this one and its run; in a layout table one cell can hold a whole form. So does the `dt` before the `dd` that holds the field. The visible name of a group, such as the `legend` of a `fieldset`, counts only when all the fields of the group sit on one row. A heading counts when the form has a single field; for a field outside any `form` element, the fields of the whole page are counted. A field with only an unrelated button or icon next to it is not reported. On a page with more than 100 fields with a placeholder, only the first 100 are examined, and `notes` gives the number left out. A name that is not visible on screen, such as `aria-label`, does not count as a label for this criterion. Visible text that is not associated with its field in the markup is left to 1.3.1 and 4.1.2. The nearby text is picked by position, within 150px on each side, so it can include text that belongs to something else.
- For 2.4.10, 3.1.3, 3.1.4 and 3.1.5 at Level AAA, `check_presentation` counts the visible paragraphs of writing and the candidate abbreviations. A paragraph is a run of text about as long as a sentence. Text in navigation, buttons, labels, headings and code is not counted. Candidate abbreviations are only words with two or more capital letters and words with a full stop after each letter. Abbreviations in Japanese cannot be picked up. Idioms and jargon are not searched for mechanically: the model reads the writing to find them. The writing in the material is cut at 3000 characters, the list of headings at 40 and the list of candidate abbreviations at 30; candidates that occur in the running text are kept first. The length of sentences and words is a rough guide, not a measure of reading level. Icons for 1.3.6 are images no wider or taller than 48px and elements with an icon class. A landmark is listed when it has visible content, even when its own box is empty, as with a header whose content is fixed in place.
- For 1.3.2, tables with no header cells and no caption, or with `role="presentation"`, are treated as layout tables. For the outermost of them, the cells are listed in HTML order with their position on screen (`layoutTables`), so that the order a screen reader reads them in can be compared with the order they are shown in. A cell that holds another table is listed with only its own text outside that table. `blocks` groups the visible text by its nearest block-level or floated element. Long text keeps only its start and end, and lists that were cut off are marked `blocksTruncated` or `cellsTruncated`. `rowOrderedColumns` lists groups of blocks shown side by side that are followed, in HTML order, by another group at the same left positions, outside tables with header cells or a caption. It is a hint only: it also lists grids that read fine row by row.
- For 3.1.1 and 3.1.2, `check_presentation` compares the language that a `lang` attribute names with the script the text is written in. It looks at visible text, leaves out `code`, `pre`, `kbd`, `samp` and `var`, and does not tell languages apart. A mix-up between languages that share a script, such as `lang="en"` on French text, stays with the judgment. The check knows the script only for languages that are written in one script, such as `en`, `fr`, `de`, `ru`, `el`, `ja` and `ko`; the list is in `packages/core/src/web/language.ts`. It is checked against the likely scripts in CLDR, not against the IANA language subtag registry. Languages that are mainly written in Latin letters but have another known written form are not on the list: `ro`, `vi`, `id`, `sw`, `tr` and `tl`. Values that are not on the list, such as `zh`, and tags with a script subtag, such as `ja-Latn`, are left alone. 3.1.1 is a failure when the text under the `html` element's `lang` has at least 50 letters in scripts that the language is not written in, and those letters are at least 90% of all the letters on the page. ACT rule ucwvc8 maps a `lang` that differs from the most used language of the page to 3.1.1. Text under another `lang` attribute counts in the total, so a page whose body sits in a part with its own `lang` is not failed. The same test is applied under 3.1.2 to each part that has a `lang` attribute. When the text that does not fit is in Latin letters, the finding is a review item and not a failure, because a language can also be written in Latin letters, as romanized Japanese is. When the page's `lang` fits, a passage in another script without a `lang` attribute is a review item under 3.1.2. A passage is eight or more words of which at least half are all lower case. Items of up to three words that are set apart by commas or similar marks are taken as a list of terms and are not counted. In a script without case, a passage is 30 or more letters with a sentence end: a full stop of that script such as `。`, or a full stop that is followed by more text in that script. It is never a failure, because proper names, technical terms and words that have become part of the surrounding language are exempt, and that cannot be told mechanically. A few foreign words, a list of names, a postal address, a list of terms with commas and a URL are not reported. Eight or more lower-case terms in a row without commas cannot be told from a sentence and are reported as a review item. At most five passages are reported. A review item changes 3.1.2 from `needs_judgment` to `review`, yet passages in another language of the same script were not looked for. The finding and `notes` say so, and 3.1.2 still needs a judgment from `collect_evidence`. These numbers are margins chosen to stay on the certain side, not values from WCAG. When nothing is found, both criteria stay `needs_judgment` as before, and a judgment can still be given for a review item.
- For 3.1.2, the evidence also holds the text that is in the page's language (`textInPageLanguage`, up to 1,500 characters), so that a passage in another language without a `lang` attribute can be found. Proper names, technical terms, words of indeterminate language and words that have become part of the surrounding language do not count. The judgment looks only at `textInPageLanguage` and the parts with a `lang` attribute. Material collected for other criteria, such as the names taken from other elements for 3.1.1, is not grounds for 3.1.2.
- Moving content (2.2.2) is found in two ways: from the animations the page declares with CSS or the Web Animations API, and by comparing screenshots taken more than 5 seconds after load. The second way also catches changes made by scripts, videos, GIFs and canvas. Seven screenshots are taken over 1.3 seconds, at uneven intervals so that a blink does not show the same state in every one of them, and content that is rewritten only once a second, such as a countdown of seconds, changes at least once in that span. When something changed, the page is watched for another 1.3 seconds, after a short pause, to see whether the same place changes again. A place that changed again is reported as still changing. A place that changed only once is reported with a message that says so: a notice that appears late changes once and stays, and that is outside 2.2.2, but a carousel that switches every few seconds also changes only once in that time. Separately, from just after load, kikori records rewrites that switch what is shown (`hidden`, `class`, `style`, `aria-hidden`, and replaced children). A part whose content switches at least twice, at least 0.5 seconds apart, once of them more than 5 seconds after load, is reported for review even when the screenshots did not catch it. This finds carousels that switch every few seconds. The message lists the buttons nearby, so that you can check whether one of them pauses it. When a part has switched only once, kikori waits until 10 seconds after load to see whether it switches again; pages without such a part take no longer. Content that blinks faster than every 50 milliseconds, or that changes only for an instant, can be missed, and so can content that switches less often than every 10 seconds. This way only sees the part of the page inside the viewport, and it cannot tell whether the content can be paused, so every finding is for review. `check_presentation` therefore takes about 7 seconds, and about 8.5 when something changed. `audit_page` runs it alongside the other checks, which adds about 2 seconds per page. Pass `motion: false` to skip the comparison when speed matters more; the result then says so in `notes`.
- Hover content is detected only if it appears within 250 milliseconds. Native tooltips from the `title` attribute are out of scope.
- Content that appears is watched for 3 seconds with the pointer kept over it. Content that disappears later than that is not found. At most 8 pieces of content are checked, so on pages with hover content the audit can take up to about 24 seconds longer.
- For 2.5.1, besides elements that listen for `touchmove` or the `gesture` events, elements that listen for `pointerdown` and have a `touch-action` of `none`, `pan-x`, `pan-y` or `pinch-zoom` are flagged for review, when something on the page also listens for `pointermove` or `pointerup`, because swipes and pinches can be built on pointer events. The names of the buttons in the innermost section that contains the element (`section`, `article`, `li` and so on) are listed as candidates for the alternative. They are not pressed, so whether they do the same thing is not tested. With or without buttons, the finding stays a review item.
- For 2.5.7, `check_interaction` holds the pointer down on up to 8 elements that listen for `mousedown` or `pointerdown` and moves it 40px diagonally. When nothing moves, it tries again at 80px, because some reordering does not start until the pointer passes the middle of the next row. When something moves, it also moves the pointer the same distance in four directions. An element is reported when it, an element inside it or a sibling follows the pointer and returns when the pointer returns, which is how WCAG defines a dragging movement. An element that also follows the pointer with no button held down is not reported. This check really presses the element, so the `mousedown` and `pointerdown` handlers of a tried element run, and an element that acts on the down event performs its function. To limit this, controls that are activated by pressing are not pressed: buttons, links and elements with a role such as `button` or `menuitem`. Those with a `cursor` of `grab` or `move`, or with `touch-action: none`, are taken as drag handles and tried. When nothing moved, the pointer is moved off the element before it is released, so that a handler that acts on release does not run. When something moved, the pointer is released where it was pressed. The click that would follow the release is stopped before it reaches the page. `notes` gives the number of controls that were not pressed and of elements that could not be pressed because another element covers them. When pressing and moving could not be completed, 2.5.7 does not count as checked. Native controls such as `input type="range"` are not tried, because their dragging is the browser's own. Dragging built on touch events only, dragging drawn on a canvas, handlers registered on `document`, and dragging by a button with no such hint are not found this way. The finding stays a review item: whether a single click or tap can do the same, and whether dragging is essential, cannot be decided mechanically. Buttons and fields inside or right beside the element, and controls that point at it with `aria-controls`, are listed in the finding as candidates for the alternative; they are not clicked, so whether they do the same thing is not tested.
- For 1.3.5, an `autocomplete` value is compared with the field's `type` using the control groups of the HTML autofill table, for the types that themselves state what the field is for: `email` and `url`. `type="email"` with `autocomplete="tel"` is reported. `number`, `date` and `month` are not compared: `postal-code` on `type="number"` is not valid HTML, but it still states the purpose of the field. `type="tel"` and `type="password"` accept any text and are not compared, and `username` on `type="email"` is accepted. This is a review item and not a failure: the criterion covers only fields that collect information about the user, and the ACT rule for `autocomplete` passes a value that does not suit the control, since browsers fill it in anyway.
- Detection of framework event handlers has been verified with React, Vue and Angular samples. React receives events in one place, so handlers are read from internal properties on the elements. With a framework built the same way whose properties cannot be read, 2.5.1 and 2.5.2 become `needs_judgment`.
- Pointer handlers registered directly on `window` (`mousedown`, `pointerdown` and the like) are not read. Click and key handlers on `window` are read, leaving out kikori's own, and count like handlers on the document: a control whose only handlers are pointer events then becomes a review item for 2.1.1, not a failure. A button with a valid `popovertarget` or `commandfor` is activated by the browser and is not reported for F54. When a page has more than 300 event listeners to read, the F54 failures become review items and a note says so.
- Where a list of findings is cut at its limit, failures and review items are counted separately, so review items cannot push a failure out of the report, and a note says how many were left out.
- For 2.5.5 and 2.5.8, an input that is hidden or moved off the page, or a hidden label, does not widen the target of the other. A link inside a sentence counts as inline even when it is wrapped in `em`, `strong` or `span`. Links inside sentences also count as neighbours for the spacing of 2.5.8, measured line by line; a target that is crowded only by such a link is a review item (`doubt: "inline-neighbour"`).
- For 1.4.8, only blocks of text are checked: a block must hold more than one sentence and run over at least two lines, and lines are counted from the text itself, not from the height of the box. In Thai and Lao, which do not mark the ends of sentences, the result is a review item (`doubt: "sentences"`).
- For 1.4.10, content that is cut off because `html` or `body` hides horizontal overflow is a review item, since the page does not scroll and kikori cannot tell whether information is lost (`clippedBy`). On a page written vertically, overflow past the 256px height is checked and horizontal scrolling is allowed; an element whose writing direction differs from the page is a review item. On a right-to-left page, an element that overflows the left edge is named.
- For 2.3.1, the flashing area of a declared animation is measured inside the 341 × 256 pixel rectangle where it is largest, and an animation that runs a fixed number of times is judged by the flashes it really makes: three flashes in all are not a failure.
- For 2.4.7, before a failure is reported, the whole viewport is compared with and without focus. When something away from the element changes, such as a ring drawn with a large `outline-offset` or a parent styled with `:focus-within`, the result is a review item (`doubt: "changed-elsewhere"`).
- For 2.4.12, an element over part of the focused element that paints nothing there, such as a transparent positioned box, gives a review item (`doubt: "cover-paints-nothing"`). A cover that paints anything, a dimmed or translucent overlay included, is still a failure.
- For 2.1.2, Tab moving through an element with a closed shadow root is not taken as a trap. Its inner elements cannot be seen, so they are not listed or checked, and a note says so; after 50 presses inside it, the result is a review item (`doubt: "closed-shadow-root"`). When the walk stops at a trap, a note says that the elements after it were not checked.
- For 3.2.1, a window that opens while focus moves is a failure only when a focus handler opened it. Otherwise it is a review item (`trigger: "unknown"` or `"blur"`). The finding gives the address of the new window, and the walk goes on.
- For 3.3.8, a password field whose paste handler cancels paste is a review item (`pasteIntercepted`), not a failure: the handler may insert the value itself, and a password manager may still fill the field. kikori does not try a real paste.
- For 3.2.2, a field that changes the context when its value changes, with no description tied to it, is a review item that asks a person to look for an advance notice near the field (technique G13).
- For 1.4.13, the content checked for each trigger is the one the trigger points to with `aria-describedby`, `aria-controls`, `aria-details` or `aria-owns`, or else the new content nearest to it. When more than 8 hover contents are found, the rest are not checked, a note says so, and 1.4.13 is not counted as checked.
- Violations of axe-core rules tagged experimental (such as `td-has-header`, `table-fake-caption`, `css-orientation-lock` and `p-as-heading`) are review items, marked `experimental`.
- For 2.4.4 and 2.4.9, a link named with `aria-labelledby` gets its name as accname 1.2 computes it: the `aria-label` of the referenced element, else its content with image alternatives and without hidden parts. When the name may be inaccurate, the result is a review item (`uncertain: ["labelledby"]`).
- For 3.2.3, navigation that looks like pagination is not compared. A `nav` named with `aria-labelledby` takes its name from all the referenced elements. Unnamed `nav` elements are paired by the links they share; when the pairing is unclear, the result is a review item (`doubt: "unmatched-navigation"`).
- A page that moves by script or `meta refresh` to a page answered with an HTTP status of 400 or above is treated like an error page. A document that is neither HTML nor XML, such as plain text, JSON or an image, is not audited. Each check stops after 10 minutes and reports a timeout, so a page that keeps the browser busy cannot hang it.
- `collect_evidence` lists in `skipped` the requested criteria it gathered nothing for, with the reason: an unknown number, a criterion it does not judge, or an experimental check or `media` that is turned off.
- The check `states` closes the page's WebSockets before it presses anything. Its names for controls include the value of an input button, the alternative of an image button and the text of the label, so a dangerous button is not pressed for lack of a name, and a button tied to a form with the `form` attribute counts as a submit button. A native check box with a switch role is recorded by its checked state.
- When a page has more than 10 media elements, the rest are not examined, and 1.2.2, 1.2.3, 1.2.5 and 1.2.8 are not reported as not applicable.
- The experimental check `form-errors` also takes fields and submit buttons tied to a form with the `form` attribute.
- The experimental check `form-errors` also records error text that is shown by adding a class to a wrapper or to the form.
- For 2.5.5 and 2.5.8, a control clipped to nothing, such as a skip link hidden with `.sr-only` (`clip`, `clip-path: inset(50%)` or a box of 1px), is neither a target nor a neighbour.
- For 1.4.8, justified text and line height below 1.5 are review items, not failures: the criterion is met when users have a mechanism to change them, and the browser may provide it (Understanding 1.4.8, G172, F88). No ACT rule or public test suite that kikori is measured against treats them as failures.
- For 1.4.10, overflow inside `role="table"`, `grid`, `treegrid`, `img` or `application` is a review item, like a native table. Content inside a `position: fixed` box, such as a cookie banner, is never said to make the page scroll. When the page scrolls but no visible element overflows, the page-level finding is a review item, because something hidden may widen the page. Text that runs past the edge out of its own box is named as the overflowing element.
- For 2.3.1, the flashes of a declared animation are counted for each small part of the element, and only parts that flash more than three times a second count towards the area. A small strip that flashes fast beside a large area that changes slowly is not a failure.
- `audit_site` does not report a criterion as not applicable when another page needs a judgment on it, for example 3.3.2 when only some pages have a form. A judgment of `inapplicable` does not hide automated review items: the criterion stays a review item, and the note says why.
- For 3.2.3, two navigation regions with the same name on one page, such as a header and a footer, are not compared with each other. When regions on two pages cannot be paired with confidence, the result is a review item. For 3.2.6, help links are compared in the order of the links that appear once on both pages; a help link that is itself repeated and whose position is unclear is a review item (`doubt: "repeated-help-link"`).
- For 2.4.7, an input moved off the screen, as in a custom check box, is judged by its label. An off-screen element without a label fails only when nothing on the screen changes on focus, and is a review item otherwise.
- For 3.2.1, a re-render that replaces the focused element with an identical copy and keeps focus on it is not reported. A copy at another position is a review item (`doubt: "replaced-by-similar"`).
- For 2.4.4, a link inside an `inline-block` box is read as part of the sentence around it. A generic link in a flex or grid row whose other items hold text is a review item (`uncertain` includes `"layout"`).
- When the Tab walk does not go round the page, 2.4.7, 2.4.11 and 2.4.13 say in `unexamined` which part was not checked, and a note says when the Shift+Tab check for 2.4.11 was not run.
- `collect_evidence` names links as assistive technology does: icon text hidden with `aria-hidden` is not part of the name, and the alternative of an image in the link is. Links whose address or text suggests an action, such as signing out, unsubscribing or deleting, are never opened to compare destinations; they are listed in `destinationsNotOpened`. For 3.3.1 it reads both `aria-describedby` and `aria-errormessage`, the latter only while the field is invalid, and gives the visibility of each referenced message in `referencedMessages`. An image with an empty `alt` or the role `none` that is named with `aria-label` or `aria-labelledby` is not treated as decorative. Lists that are cut at a limit (40 images, 80 links, 60 headings, 40 labels, 20 messages, 20 language parts) come with `…Total` and `…Truncated`.
- Pages are opened without `SharedWorker`, `RTCPeerConnection`, `webkitRTCPeerConnection` and `WebTransport`, because requests from shared workers, WebRTC traffic and WebTransport do not pass kikori's request checks. The desktop browser also does not send WebRTC over UDP and does not use HTTP/3 (QUIC).
- Before kikori tries controls, presses keys, hovers or moves the clock (the checks `interaction`, `extra_reviews`, `states`, `interaction-motion` and `time-limits`), and when it freezes the network, it closes the page's WebSockets and stops the page's workers from opening new ones.
- Two kinds of traffic still do not pass kikori's request checks, so they can reach hosts that `--allow-host` does not list. Prefetch and prerender requests from speculation rules: the browser may fetch the listed addresses, also after the network is frozen; in the bundled Chromium, a prerendered page was not seen sending anything else. WebSockets opened in a worker: once kikori closes WebSockets, it takes `WebSocket` away from the page's workers, but a socket a worker already has open stays open, a worker that kept its own reference to `WebSocket` can still open one, and a worker started later can open one in its first script. Workers inside an iframe from another origin are not covered by these measures.
- An option that takes no value, such as `--no-file`, stops the server with an error when it is given as `--no-file=value`.
- With `ja-reading`, the items for 1.3.2 that need review are capped at 20, apart from the other notes (40), and a note says when some were left out.
- For 3.1.4, abbreviations are found in Japanese sentences, and abbreviations in full-width letters count together with their ASCII form.
- Checks run only in Chromium on this computer. For results under the engine, fonts and screen size of a browser on a device, use [kikori-mobile](packages/mobile/README.md).
- Zero findings is not a guarantee that a criterion is satisfied. Finish with human eyes and assistive technology.

## Accuracy

kikori is compared with axe-core on its own against the [W3C ACT Rules test cases](https://www.w3.org/WAI/standards-guidelines/act/rules/). These are results for kikori 0.12.0 and axe-core 4.14.1 on 2026-12-15: 966 test cases from the 63 rules that map to a WCAG success criterion. Of these, 303 are expected to fail. The 11 test cases that are SVG or XML documents are counted from this release on. Up to 0.11.0 they were skipped.

| | axe-core alone | kikori, automatic checks | kikori with a model's judgment | With `--experimental` and a model's judgment |
|---|---|---|---|---|
| Rules covered | 39 | 48 | 57 | 63 |
| Expected failures reported | 166 (54.8%) | 190 (62.7%) | 245 (80.9%) | 252 (83.2%) |
| Reported or flagged for review | 181 (59.7%) | 231 (76.2%) | 278 (91.7%) | 303 (100%) |
| False alarms | 1 | 0 | 1 | 1 |
| Precision | 99.4% | 100% | 99.6% | 99.6% |

The first three columns are what kikori does by default. The last one is measured with the [experimental checks](#experimental-checks) `media`, `form-errors`, `time-limits` and `extra-reviews` turned on; `interaction-motion`, `ja-reading` and `site-scope` are not. Of those turned on, only `media` and `extra-reviews` have ACT rules to be measured against, so the column says nothing about form errors and time limits. On their own the experimental checks report at most a review item: with `--experimental` the automatic checks report the same 190 failures and flag 8 more for review.

With the model's judgment, the expected failures that go unreported drop from 122 with axe-core alone to 25, and to none with the experimental checks. Most of the gain is in rules that need a judgment about meaning: text alternatives, link text, headings and labels, images of text, and language. axe-core can tell whether such text is present, not whether it fits.

The benchmark understates one part of kikori. The ACT rules mostly cover what can be read from a page's markup, so the checks kikori performs by operating the page, such as reflow, text spacing, hover content and comparisons between pages, are barely measured here.

The first two columns are fully automatic. Run `npm run benchmark:act` to reproduce them.

The two columns with a model's judgment add the step kikori is designed around, where the calling model judges the criteria that need a judgment about meaning. For this run Claude was the judging model. Each rule was judged once, by one agent, given only what `collect_evidence` returns and screenshots, with the expected outcomes hidden. A fail answer counts as a reported failure and an unsure answer as flagged for review. All rules were judged on 2026-12-15, from the material that kikori 0.12.0 gives for them. The answers are recorded in [docs/act-judgments.json](docs/act-judgments.json), each with the reason the model gave. A fail answer names its evidence by ID, and the benchmark hands it to kikori as a caller would: kikori found the evidence of all 67 fail answers in the material of their pages, so none was turned into a review item.

A model's judgment is not a deterministic computation: the same model given the same material can answer differently from one run to the next, and another model or another day will give different numbers. Read these columns as the result of one measurement, not as a verdict. Whether a title describes a page, or whether a text alternative fits an image, is a question that human auditors also disagree on. kikori decides mechanically what can be decided mechanically, in a way anyone can reproduce, and leaves the rest to a judgment in which "cannot judge" is a proper answer that stays a review item.

The judgment finds more failures and costs some precision: the one false alarm in the third column and in the last comes from it. [docs/act-results.md](docs/act-results.md#false-alarms) shows it with the model's reason. kikori's guide judges the success criterion as a whole, and the ACT rule looks at a narrower question. The case is Inapplicable Example 7 of ACT rule qt1vmo: an image hidden from assistive technology that is the only content of its page. kikori's guide for 1.1.1 judges the criterion as a whole, so a hidden image that conveys information not given elsewhere fails. The ACT rule checks only whether the names that reach assistive technology describe their images, so it treats the hidden image as inapplicable. Treat a judged failure as a finding to confirm. The false alarm of axe-core alone is Inapplicable Example 2 of ACT rule b5c3f8: an XML document, which the browser shows in its own viewer. axe-core reports that viewer's HTML for having no `lang`. kikori does not run axe-core on such a document. The rules about captions, audio description and alternatives for video and audio count only in the last column. They were judged with the experimental check `media` turned on. There the model sees the tracks, the text near the media and a few frames, but cannot hear the audio. It answered unsure for many of those cases: of their 19 expected failures it reported 7 and flagged the other 12 for review.

The benchmark now gives each test case one of the four ACT outcomes (passed, failed, inapplicable or cantTell), or untested when the tool has no check for the rule. The numbers above keep their earlier definitions, so they can be compared with earlier results. Compared with kikori 0.7.1, the automatic checks report 4 more failures (190, from 186) and flag 12 more for review (41, from 29). The gain comes from the link purpose check, the comparison of links with the same name, and the review items for 1.3.3. The automatic checks still have no false alarms. Rated with the consistency rules of the ACT Rules Community's [act-tools](https://github.com/act-rules/act-tools), kikori's automatic checks are consistent on 34 of the 63 rules, partially consistent on 11 and inconsistent on 3, and have no check for 15. For axe-core alone, the counts are 27, 5, 4 and 27. The definitions and the label for every rule are in [docs/act-results.md](docs/act-results.md).

`npm run benchmark:act -- --earl <file>` also writes the results as an ACT implementation report (EARL), in the format W3C asks for. W3C does not verify such reports. The method, its limits and the numbers for every rule are in [docs/act-results.md](docs/act-results.md).

## Compatibility

From 1.0.0 on, kikori does not change the following without a new major version.

- The names of the tools and of their arguments
- The names of the startup options and environment variables
- The names of the criterion statuses (`fail`, `review`, `needs_judgment`, `no_issue_found`, `judged_pass`, `inapplicable`, `not_checked`) and the values of `conformance.verdict`
- The names and shapes of the fields in the JSON results. Fields can be added

The following can change in a minor or patch version.

- What the checks find. When a check is added or improved, a page that had no findings can get some. When a false alarm is fixed, findings can go away. Neither counts as a breaking change.
- The wording of a finding (`message`) and what is in `details`. Do not branch on the wording. Branch on the number of the success criterion, on `severity` and on the status.
- The material that `collect_evidence` returns, and the values of `evidenceId`. An `evidenceId` holds only within the material gathered from the same page with the same version.
- How the files of a kept record are named. `manifest.json` can gain fields.
- The [experimental checks](#experimental-checks). Their names, what they do and what they return can change or go away without notice.

Before 1.0.0, a minor version can break compatibility. When it does, the section of this README that covers the change says how to move.

## Development

This repository holds two packages. kikori checks pages in a desktop browser, and [kikori-mobile](packages/mobile/README.md) checks them in a browser on an Android device.

| Location | Contents |
|---|---|
| `packages/core` | What both packages use: the checks, the restrictions a page is opened under, the tool definitions and the catalogue of success criteria. It is not published on its own; each package compiles it into its own output |
| `src` | What is specific to kikori: launching the browser, handling `file` URLs and its startup options |
| `packages/mobile` | What is specific to kikori-mobile: talking to the device and its startup options |

To work on kikori itself, build it from source.

```sh
npm install
npm run build
node dist/src/index.js install
npm test
```

To try a local build, register `node /path/to/kikori/dist/src/index.js` with your agent under another name, such as `kikori-dev`.

`test/fixtures` holds pages with and without problems.

`fixtures-src/frameworks` holds samples with the same defects written in React, Vue and Angular. `npm test` bundles them with esbuild and checks that all three produce the same findings.

Every pull request and every push to `main` runs the same tests in GitHub Actions, except changes that touch only Markdown files or `LICENSE`. Changes under `skills/`, which the server serves and the tests read, always run them.

Commit messages and pull request titles follow [Conventional Commits](https://www.conventionalcommits.org) with the types of the Angular convention: `build`, `chore`, `ci`, `docs`, `feat`, `fix`, `perf`, `refactor`, `revert`, `style` and `test`. GitHub Actions checks them with commitlint. To check locally, run `npx commitlint --from main`.

## Releasing

1. Update `version` in `package.json` (for example with `npm version minor`) and the two `version` fields in `server.json`, and merge the change into `main`. A test fails when they differ.
2. Publish a GitHub release whose tag is `v` followed by that version, such as `v0.2.0`.
3. The release workflow runs the tests, publishes the package to npm and then publishes `server.json` to the MCP Registry.

The workflow authenticates with npm trusted publishing, so no npm token is stored in the repository. It stops if the tag does not match the version in `package.json`.

kikori is listed in the [MCP Registry](https://registry.modelcontextprotocol.io/) as `io.github.vivil/kikori`. The registry reads `server.json` and checks that the published package carries the same name in `mcpName`. The release workflow publishes `server.json` to the registry with `mcp-publisher` after the npm publish, signing in through GitHub Actions OIDC. When the registry step fails, run the workflow by hand (`workflow_dispatch`) with the tag; a manual run publishes to the registry only.

kikori-mobile is versioned and released on its own. Update `version` in `packages/mobile/package.json` and publish a release whose tag is `mobile-v` followed by that version, such as `mobile-v0.1.0`. When a change alters the behaviour of the shared core in `packages/core`, raise `CORE_VERSION` and release both packages in the same cycle.

## Roadmap

- **Experimental checks**: try `media`, `form-errors`, `time-limits`, `interaction-motion`, `ja-reading`, `site-scope` and `extra-reviews` on real sites, and make each one run by default once it has proved itself.
- **Precision**: links that share a name (2.4.4), information carried by colour alone (1.4.1), and the one false alarm left in the benchmark, which comes from a model judgment on a hidden image (ACT rule qt1vmo, Inapplicable Example 7).
- **After an action**: the check `states` (`--states`) looks at content that a control opens, such as dialogs and menus. Still to come are material for judging that content, and flows that span several pages; the design of the latter is not settled.
- **Japanese reading**: more of the misreadings that are common when Japanese text is read aloud. A two-character word spaced apart, vertical text, and a longer list of words with more than one reading.

## License

[MIT](LICENSE)
