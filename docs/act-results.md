# ACT Rules benchmark

How axe-core on its own and kikori compare with the expected outcomes of the [W3C ACT Rules test cases](https://www.w3.org/WAI/standards-guidelines/act/rules/).

- Results for kikori 0.8.0 and axe-core 4.14.1 on 2026-12-10
- Source: https://www.w3.org/WAI/content-assets/wcag-act-rules/testcases.json (1211 test cases)
- Reproduce: `npm run benchmark:act`. The raw numbers are in [act-results.json](act-results.json).

## Result

955 test cases from 63 rules, of which 303 are expected to fail.

| | axe-core alone | kikori, automatic checks | kikori with a model's judgment | kikori with `--experimental`, automatic checks | kikori with `--experimental` and a model's judgment |
|---|---|---|---|---|---|
| Rules covered | 39 | 48 | 57 | 49 | 63 |
| Expected failures reported as failures | 166 | 190 | 241 | 190 | 248 |
| Expected failures only flagged for review | 15 | 41 | 37 | 49 | 55 |
| Expected failures missed | 122 | 72 | 25 | 64 | 0 |
| False alarms | 0 | 0 | 6 | 0 | 7 |
| Precision | 100.0% | 100.0% | 97.6% | 100.0% | 97.3% |
| Recall | 54.8% | 62.7% | 79.5% | 62.7% | 81.8% |
| Recall counting review flags | 59.7% | 76.2% | 91.7% | 78.9% | 100.0% |
| Test cases that could not be run | 4 | 0 | 0 | 0 | 0 |
| Test cases whose outcome is consistent with the expected one | 551 | 669 | 790 | 671 | 806 |
| Test cases with exactly the expected outcome | 485 | 588 | 679 | 590 | 691 |
| Rules consistent | 27 | 34 | 44 | 34 | 47 |
| Rules partially consistent | 6 | 11 | 7 | 13 | 9 |
| Rules inconsistent | 3 | 3 | 6 | 2 | 7 |
| Rules untested | 27 | 15 | 6 | 14 | 0 |

The rows from "Expected failures reported as failures" to "Test cases that could not be run" keep their earlier definitions. They can be compared with the numbers for kikori 0.6.0. An expected failure counts as missed when the tool reports passed, inapplicable or untested, or could not run the test case.

The rows below them use the outcome model described under [Outcomes](#outcomes). A test case is consistent when an expected failure is reported as failed, and an expected pass or inapplicable case is reported as passed or inapplicable. An exact match needs the same outcome as expected: passed for passed and inapplicable for inapplicable.

The consistency of a rule follows the code that builds the W3C implementation tables, [act-tools](https://github.com/act-rules/act-tools) (see [Understanding ACT Consistency](https://www.w3.org/WAI/standards-guidelines/act/implementations/)). A rule is inconsistent when the tool fails an expected pass or inapplicable case. It is consistent when, in addition, the tool fails every expected failure, has a result on every test case, and reports under exactly the success criteria the rule requires. It is partially consistent when the tool fails at least one expected failure, or when it flags some case for review and reports every expected inapplicable case as passed or inapplicable. Every other rule is inconsistent. A rule is untested when the tool has no result on any of its test cases. When a rule has approved test cases, only those count, as in act-tools. Each column is rated as one procedure.

The first three columns are what everyone gets by default. The last two are measured with the experimental checks turned on (`--experimental media,form-errors,time-limits,flashes,extra-reviews`), which are off unless asked for. Of those checks only `media` and `extra-reviews` have ACT rules to be measured against; form errors, time limits and flashes have none, so these columns say nothing about them. `extra-reviews` only ever flags for review, which is why the automatic column with `--experimental` gains review flags and no reported failures.

An axe-core finding counts for an ACT rule when axe-core declares that its rule implements it. Three axe-core rules test what an ACT rule tests without declaring it, and are mapped by hand: `summary-name` to the rule about `summary` names (2t702h), `list` to the rule about required owned elements (bc4a75), and `identical-links-same-purpose` to the rule about links with identical names in the same context (fd3a94). axe-core already declares `identical-links-same-purpose` for b20e66. Before the 2t702h and bc4a75 mappings, the four failures they report were counted as missed in every column, axe-core's included. Neither of those mappings adds a false alarm or a review flag on its rule's test cases. The fd3a94 mapping does not report failures. axe-core ships `identical-links-same-purpose` disabled, and its check never returns a violation: differing URLs are incomplete (needs review), and the rest pass. axe-core's default run therefore still leaves every fd3a94 case untested. The table shows 0 / 0 / 0 for that column because the rule is covered, while every outcome stays untested. kikori runs the rule when the level is AAA: the rule is tagged `wcag2aaa`, and a run limited to tags includes a disabled rule that carries one of those tags. The benchmark asks checkAxe for AAA, so the mapping flags fd3a94 for review in kikori's columns. On this rule's test cases it flags all 8 expected failures and reports none of them as failures. It also flags Passed Examples 2, 4, 5, 6, 7 and 9, and Inapplicable Example 6, because fd3a94 allows the same name when the context differs and the axe-core rule does not look at the context. The mapping adds no false alarm, because it never reports a failure. A false alarm is a failure on a case that should pass or be inapplicable. The rule is inconsistent, not partially consistent, because that review flag on an expected inapplicable case keeps it out of the partially-consistent label.

The columns of automatic checks are fully automatic and anyone can reproduce them. The columns with a model's judgment add the step kikori is designed around: the calling model judges the criteria that need a judgment about meaning, from the evidence kikori collects.

### How the columns with a model's judgment were produced

- Claude was the judging model. Each rule was judged once, by one agent, which judged every test case of the rule. It judged 265 test cases from 20 rules. It was given only what `collect_evidence` returns, including its instructions, and a screenshot of each page.
- The expected outcomes were hidden. The page titles, which give them away, were masked, and the cases were ordered by test case id.
- The judgment follows kikori's rules: a failing judgment has to point to the evidence it relies on, and the model answers unsure when the material is not enough. A fail answer counts as a reported failure, a pass or inapplicable answer as passed, and an unsure answer as flagged for review.
- A model's judgment is not a deterministic computation. The same model given the same material can answer differently from one run to the next, and another model or another day will give different numbers. Read the columns with a model's judgment as the result of one measurement, not as a verdict on the rules.
- The automatic checks decide what can be decided mechanically, and anyone can reproduce those columns. What needs a judgment is left to the judgment, and "cannot judge" is a proper answer there: it stays a review item.
- These numbers replace earlier ones that combined several runs per rule. They are not comparable with them.
- The model gave a reason with each answer. The reasons are stored with the answers, and each false alarm is listed below with its reason.
- All rules were judged with the current material and guidance.
- The judgments are in [act-judgments.json](act-judgments.json), and `scripts/act-judge-sheet.mjs` prepares the same material for another model or a person.
- The judgment costs some precision: the judged columns have 6 false alarms more than the automatic ones. Treat a judged failure as a finding to confirm, not a verdict.
- On the two rules about links with identical names, where deciding whether two destinations serve the same purpose is itself a judgment, the judgment reported 8 of the 14 expected failures and flagged 6 for review, with 4 false alarms.
- The six rules about captions, audio description, transcripts and alternatives for video and audio (48 test cases) count only in the last column. They were judged from material that the experimental check `media` collects, including a few frames of each video. The model cannot hear the audio, so it answered unsure for many cases: of the 19 expected failures of these rules it reported 7 and flagged 12 for review, with 1 false alarm.

## False alarms

A false alarm is a test case that ACT expects to pass or to be inapplicable and that a column reported as a failure. The reason is the one the model gave when it answered fail. It is quoted as given and has not been corrected.

| Rule | Success criteria | Test case | Expected | Reported as a failure in | The model's reason |
|---|---|---|---|---|---|
| [Image not in the accessibility tree is decorative](https://www.w3.org/WAI/standards-guidelines/act/rules/e88epe/) | 1.1.1 | [Inapplicable Example 4](https://www.w3.org/WAI/content-assets/wcag-act-rules/testcases/e88epe/9f5f3718830124266a4866dc42f539a5a03e37e5.html) | inapplicable | with judgment, `--experimental` with judgment | The star svg is the only content of a link, so it carries the link's function and is not decorative. It is hidden from assistive technology and the link has no text, so the alternative is empty. |
| [Video element visual-only content has accessible alternative](https://www.w3.org/WAI/standards-guidelines/act/rules/c3232f/) | 1.2.1 | [Passed Example 2](https://www.w3.org/WAI/content-assets/wcag-act-rules/testcases/c3232f/634bb07611c5d126e49caf4bfce8b6d50c872fce.html) | passed | `--experimental` with judgment | The audio-only element has sound (audioSilent false) and no transcript appears in alternatives, textAfter, textBefore or the screenshot. The video-only element also has no text alternative; the audio may be a description of it, but that cannot be heard. |
| [Links with identical accessible names and same context serve equivalent purpose](https://www.w3.org/WAI/standards-guidelines/act/rules/fd3a94/) | 2.4.4 | [Passed Example 5](https://www.w3.org/WAI/content-assets/wcag-act-rules/testcases/fd3a94/b55973d2f813b2fa7d0841202c13f65e41ca8823.html) | passed | with judgment, `--experimental` with judgment | Two "Call us" links in the same paragraph lead to different pages according to the destination entries: "Get in touch" and "Contact us", sameContentAsOthers false. |
| [Links with identical accessible names and same context serve equivalent purpose](https://www.w3.org/WAI/standards-guidelines/act/rules/fd3a94/) | 2.4.4 | [Passed Example 4](https://www.w3.org/WAI/content-assets/wcag-act-rules/testcases/fd3a94/8e6c190e0d2ba8f37707910bd1b984b6885ab548.html) | passed | with judgment, `--experimental` with judgment | Two "Contact us" links in the same paragraph go to about/contact.html and careers/contact.html, and the destination entries report sameContentAsOthers false, although title and heading match. |
| [Heading is descriptive](https://www.w3.org/WAI/standards-guidelines/act/rules/b49b2e/) | 2.4.6 | [Passed Example 3](https://www.w3.org/WAI/content-assets/wcag-act-rules/testcases/b49b2e/14faa79c92b5e281d8694f8a18ec00ba0c11da6b.html) | passed | with judgment, `--experimental` with judgment | The h1 has an empty text, and the screenshot shows only a cropped black shape in its place, so nothing in the heading tells that opening hours follow. It is unclear what the heading refers to. |
| [Links with identical accessible names have equivalent purpose](https://www.w3.org/WAI/standards-guidelines/act/rules/b20e66/) | 2.4.9 | [Passed Example 4](https://www.w3.org/WAI/content-assets/wcag-act-rules/testcases/b20e66/6f97807f5525832037d676099a26cde32e519776.html) | passed | with judgment, `--experimental` with judgment | Two links share the text "Contact us" but go to different pages, and the destination entries mark their content as not the same. |
| [Links with identical accessible names have equivalent purpose](https://www.w3.org/WAI/standards-guidelines/act/rules/b20e66/) | 2.4.9 | [Passed Example 6](https://www.w3.org/WAI/content-assets/wcag-act-rules/testcases/b20e66/11e8780590560ae2acdf79d708b541ca0666def5.html) | passed | with judgment, `--experimental` with judgment | Two links share the text "Call us" but go to different pages, and the destination entries mark them as not the same content (titles "Get in touch" and "Contact us"). |

## Outcomes

Each tool gets one outcome per test case: one of the four ACT outcomes, passed, failed, inapplicable or cantTell (flagged for review), or untested.

- A finding decides first. A failure is failed, and a finding that asks for review is cantTell.
- Without a finding, the tool says whether the rule applied. For axe-core, its own results say so: a mapped rule in its passes is passed, and a rule that is only inapplicable is inapplicable. kikori's axe-core part is read the same way, from a second axe-core run limited to the mapped rules.
- For kikori's own checks, the check's own result says whether the rule applied where it can. Otherwise a small probe in `scripts/act-benchmark.mjs` follows the Applicability section of the ACT rule. A probe that cannot decide assumes that the rule applies, so the outcome is passed.
- A rule that the tool has no check for is untested. Earlier versions of this page counted it as passed.
- A test case that could not be run counts as untested for the consistency of a rule.

## EARL output

The benchmark can also write its results as an EARL report in JSON-LD, in the [format the ACT Rules Community asks for](https://act-rules.github.io/pages/implementations/earl-reports/).

- `npm run benchmark:act -- --earl <file>` writes the report next to the other results.
- `--earl-config default` (the default) reports the column "kikori, automatic checks": what anyone gets without a model and without `--experimental`. `--earl-config experimental` reports the column "kikori with `--experimental`, automatic checks". The columns with a model's judgment are never written as EARL.
- `node scripts/act-benchmark.mjs --report-only --earl <file>` writes the report again from act-results.json, without running the checks.
- Each test case has one assertion per procedure of kikori that covers its rule: the mapped axe-core rules, or one of kikori's own checks. Rules that kikori has no procedure for are left out.

## Method and limits

- Only rules that map to a WCAG success criterion for conformance are evaluated. 245 test cases belong to rules without one, and 11 are not HTML pages; both groups are skipped.
- Results are matched by rule. A finding counts for a rule only when it comes from a check that implements that rule: for axe-core, the rules that list the ACT rule in their own metadata; for kikori's own checks, the mapping in `scripts/act-benchmark.mjs`.
- "axe-core alone" is axe-core as shipped, with its default rules. kikori runs axe-core with a few experimental rules enabled and adds its own checks.
- A tool with no check for a rule gets the outcome untested on that rule's test cases. In the rows comparable with earlier results, it misses every expected failure.
- Precision is the share of reported failures that were expected. Recall is the share of expected failures that were reported as failures.
- The pages are served from a local HTTP server rather than over HTTPS from www.w3.org.
- An inapplicable outcome that comes from axe-core says that the axe-core rule did not apply. An axe-core rule can apply to fewer elements than the ACT rule it is mapped to, so a page can be inapplicable for axe-core and still fail the ACT rule. In this run, for example, the mapped axe-core rules do not apply to iframes named with `aria-label` (4b1c6c, Failed Example 2) or to a grid built with ARIA (d0f69e, Failed Example 3), so kikori's automatic column says inapplicable for these expected failures.
- kikori only loads resources from hosts it is allowed to open. The benchmark allows 127.0.0.1, w3.org, www.w3.org, github.com, fonts.googleapis.com and fonts.gstatic.com. fonts.googleapis.com and fonts.gstatic.com are now allowed so that icon fonts load, including the search icon on 2ee8b8 Passed Example 6: a button named "Find" draws that icon with a font from fonts.googleapis.com, and without the font the word "search" shows as text, which makes axe-core's `label-content-name-mismatch` fail the case. Resources from other hosts are not loaded. In this run the automatic checks have 0 false alarms, and the automatic checks with `--experimental` have 0 false alarms.
- This is not a formal ACT implementation report and must not be presented as one. The EARL file is in the format the ACT Rules Community asks for, but it has not been submitted or reviewed.
- These are measurements on the ACT test cases. They do not show that any page conforms to WCAG.
- The ACT rules mostly cover what can be checked from a page's markup. Checks that kikori performs by operating the page, such as reflow, text spacing after an override, hover content or comparisons between pages, have few or no ACT rules and are barely measured here.

## Per rule

Each cell gives failures found / flagged for review / false alarms. A dash means the rule is not covered. The column "kikori consistency" gives the consistency of the rule for kikori's automatic checks, as described above ("partial" means partially consistent).

| Rule | Success criteria | Expected failures | axe-core alone | kikori, automatic | kikori consistency | kikori with judgment | `--experimental`, automatic | `--experimental` with judgment |
|---|---|---|---|---|---|---|---|---|
| [Image has non-empty accessible name](https://www.w3.org/WAI/standards-guidelines/act/rules/23a2a8/) | 1.1.1 | 5 | 5 / 0 / 0 | 5 / 0 / 0 | consistent | 5 / 0 / 0 | 5 / 0 / 0 | 5 / 0 / 0 |
| [Image button has non-empty accessible name](https://www.w3.org/WAI/standards-guidelines/act/rules/59796f/) | 1.1.1, 4.1.2 | 3 | 3 / 0 / 0 | 3 / 0 / 0 | consistent | 3 / 0 / 0 | 3 / 0 / 0 | 3 / 0 / 0 |
| [SVG element with explicit role has non-empty accessible name](https://www.w3.org/WAI/standards-guidelines/act/rules/7d6734/) | 1.1.1 | 4 | 4 / 0 / 0 | 4 / 0 / 0 | consistent | 4 / 0 / 0 | 4 / 0 / 0 | 4 / 0 / 0 |
| [Object element rendering non-text content has non-empty accessible name](https://www.w3.org/WAI/standards-guidelines/act/rules/8fc3b6/) | 1.1.1 | 6 | 6 / 0 / 0 | 6 / 0 / 0 | consistent | 6 / 0 / 0 | 6 / 0 / 0 | 6 / 0 / 0 |
| [Image not in the accessibility tree is decorative](https://www.w3.org/WAI/standards-guidelines/act/rules/e88epe/) | 1.1.1 | 5 | - | - | untested | 3 / 2 / 1 | - | 3 / 2 / 1 |
| [Image accessible name is descriptive](https://www.w3.org/WAI/standards-guidelines/act/rules/qt1vmo/) | 1.1.1 | 3 | - | - | untested | 3 / 0 / 0 | - | 3 / 0 / 0 |
| [Video element visual-only content has accessible alternative](https://www.w3.org/WAI/standards-guidelines/act/rules/c3232f/) | 1.2.1 | 4 | - | - | untested | - | - | 2 / 2 / 1 |
| [Audio element content has text alternative](https://www.w3.org/WAI/standards-guidelines/act/rules/e7aa44/) | 1.2.1 | 2 | - | - | untested | - | - | 1 / 1 / 0 |
| [Video element auditory content has accessible alternative](https://www.w3.org/WAI/standards-guidelines/act/rules/eac66b/) | 1.2.2 | 2 | 0 / 2 / 0 | 0 / 2 / 0 | inconsistent | 0 / 2 / 0 | 0 / 2 / 0 | 1 / 1 / 0 |
| [Video element visual content has accessible alternative](https://www.w3.org/WAI/standards-guidelines/act/rules/c5a4ea/) | 1.2.3 | 4 | - | - | untested | - | - | 0 / 4 / 0 |
| [Video element visual content has strict accessible alternative](https://www.w3.org/WAI/standards-guidelines/act/rules/1ec09b/) | 1.2.5 | 3 | - | - | untested | - | - | 0 / 3 / 0 |
| [Audio and visuals of video element have transcript](https://www.w3.org/WAI/standards-guidelines/act/rules/1a02b0/) | 1.2.8 | 4 | - | - | untested | - | - | 3 / 1 / 0 |
| [Headers attribute specified on a cell refers to cells in the same table element](https://www.w3.org/WAI/standards-guidelines/act/rules/a25f45/) | 1.3.1 | 4 | 4 / 0 / 0 | 4 / 0 / 0 | consistent | 4 / 0 / 0 | 4 / 0 / 0 | 4 / 0 / 0 |
| [ARIA required owned elements](https://www.w3.org/WAI/standards-guidelines/act/rules/bc4a75/) | 1.3.1 | 10 | 10 / 0 / 0 | 10 / 0 / 0 | consistent | 10 / 0 / 0 | 10 / 0 / 0 | 10 / 0 / 0 |
| [Table header cell has assigned cells](https://www.w3.org/WAI/standards-guidelines/act/rules/d0f69e/) | 1.3.1 | 3 | 0 / 2 / 0 | 0 / 2 / 0 | partial | 0 / 2 / 0 | 0 / 3 / 0 | 0 / 3 / 0 |
| [ARIA required context role](https://www.w3.org/WAI/standards-guidelines/act/rules/ff89c9/) | 1.3.1 | 4 | 4 / 0 / 0 | 4 / 0 / 0 | consistent | 4 / 0 / 0 | 4 / 0 / 0 | 4 / 0 / 0 |
| [Content has alternative for visual reference](https://www.w3.org/WAI/standards-guidelines/act/rules/9bd38c/) | 1.3.3 | 4 | - | 0 / 4 / 0 | partial | 3 / 1 / 0 | 0 / 4 / 0 | 3 / 1 / 0 |
| [Orientation of the page is not restricted using CSS transforms](https://www.w3.org/WAI/standards-guidelines/act/rules/b33eff/) | 1.3.4 | 4 | 0 / 0 / 0 | 4 / 0 / 0 | consistent | 4 / 0 / 0 | 4 / 0 / 0 | 4 / 0 / 0 |
| [`autocomplete` attribute has valid value](https://www.w3.org/WAI/standards-guidelines/act/rules/73f2c2/) | 1.3.5 | 10 | 10 / 0 / 0 | 10 / 0 / 0 | consistent | 10 / 0 / 0 | 10 / 0 / 0 | 10 / 0 / 0 |
| [Audio or video element avoids automatically playing audio](https://www.w3.org/WAI/standards-guidelines/act/rules/80f0bf/) | 1.4.2 | 2 | 0 / 2 / 0 | 2 / 0 / 0 | consistent | 2 / 0 / 0 | 2 / 0 / 0 | 2 / 0 / 0 |
| [Text has minimum contrast](https://www.w3.org/WAI/standards-guidelines/act/rules/afw4f7/) | 1.4.3 | 11 | 8 / 3 / 0 | 8 / 3 / 0 | consistent | 8 / 3 / 0 | 8 / 3 / 0 | 8 / 3 / 0 |
| [Zoomed text node is not clipped with CSS overflow](https://www.w3.org/WAI/standards-guidelines/act/rules/59br37/) | 1.4.4 | 5 | - | 0 / 5 / 0 | partial | 0 / 5 / 0 | 0 / 5 / 0 | 0 / 5 / 0 |
| [Meta viewport allows for zoom](https://www.w3.org/WAI/standards-guidelines/act/rules/b4f0c3/) | 1.4.4 | 7 | 7 / 0 / 0 | 7 / 0 / 0 | consistent | 7 / 0 / 0 | 7 / 0 / 0 | 7 / 0 / 0 |
| [HTML images contain no text](https://www.w3.org/WAI/standards-guidelines/act/rules/0va7u6/) | 1.4.5, 1.4.9 | 5 | - | - | untested | 4 / 1 / 0 | - | 4 / 1 / 0 |
| [Text has enhanced contrast](https://www.w3.org/WAI/standards-guidelines/act/rules/09o5cg/) | 1.4.6 | 13 | 1 / 3 / 0 | 10 / 3 / 0 | consistent | 10 / 3 / 0 | 10 / 3 / 0 | 10 / 3 / 0 |
| [Important letter spacing in style attributes is wide enough](https://www.w3.org/WAI/standards-guidelines/act/rules/24afc2/) | 1.4.12 | 4 | 4 / 0 / 0 | 4 / 0 / 0 | consistent | 4 / 0 / 0 | 4 / 0 / 0 | 4 / 0 / 0 |
| [Important line height in style attributes is wide enough](https://www.w3.org/WAI/standards-guidelines/act/rules/78fd32/) | 1.4.12 | 6 | 6 / 0 / 0 | 6 / 0 / 0 | consistent | 6 / 0 / 0 | 6 / 0 / 0 | 6 / 0 / 0 |
| [Important word spacing in style attributes is wide enough](https://www.w3.org/WAI/standards-guidelines/act/rules/9e45ec/) | 1.4.12 | 4 | 4 / 0 / 0 | 4 / 0 / 0 | consistent | 4 / 0 / 0 | 4 / 0 / 0 | 4 / 0 / 0 |
| [Scrollable content can be reached with sequential focus navigation](https://www.w3.org/WAI/standards-guidelines/act/rules/0ssw9k/) | 2.1.1, 2.1.3 | 2 | 2 / 0 / 0 | 2 / 0 / 0 | consistent | 2 / 0 / 0 | 2 / 0 / 0 | 2 / 0 / 0 |
| [Iframe with interactive elements is not excluded from tab-order](https://www.w3.org/WAI/standards-guidelines/act/rules/akn7bn/) | 2.1.1 | 1 | 0 / 0 / 0 | 0 / 0 / 0 | inconsistent | 0 / 0 / 0 | 0 / 1 / 0 | 0 / 1 / 0 |
| [Focusable element has no keyboard trap](https://www.w3.org/WAI/standards-guidelines/act/rules/80af7b/) | 2.1.2 | 5 | - | 2 / 3 / 0 | consistent | 2 / 3 / 0 | 2 / 3 / 0 | 2 / 3 / 0 |
| [No keyboard shortcut uses only printable characters](https://www.w3.org/WAI/standards-guidelines/act/rules/ffbc54/) | 2.1.4 | 2 | - | 0 / 0 / 0 | partial | 0 / 0 / 0 | 0 / 2 / 0 | 0 / 2 / 0 |
| [Meta element has no refresh delay](https://www.w3.org/WAI/standards-guidelines/act/rules/bc659a/) | 2.2.1 | 4 | 4 / 0 / 0 | 4 / 0 / 0 | consistent | 4 / 0 / 0 | 4 / 0 / 0 | 4 / 0 / 0 |
| [Text content that changes automatically can be paused, stopped or hidden](https://www.w3.org/WAI/standards-guidelines/act/rules/efbfc7/) | 2.2.2 | 1 | - | - | untested | - | 0 / 1 / 0 | 0 / 1 / 0 |
| [Meta element has no refresh delay (no exception)](https://www.w3.org/WAI/standards-guidelines/act/rules/bisz58/) | 2.2.4, 3.2.5 | 3 | 1 / 0 / 0 | 3 / 0 / 0 | consistent | 3 / 0 / 0 | 3 / 0 / 0 | 3 / 0 / 0 |
| [Bypass Blocks of Repeated Content](https://www.w3.org/WAI/standards-guidelines/act/rules/cf77f2/) | 2.4.1 | 1 | 0 / 1 / 0 | 0 / 1 / 0 | partial | 0 / 1 / 0 | 0 / 1 / 0 | 0 / 1 / 0 |
| [HTML page has non-empty title](https://www.w3.org/WAI/standards-guidelines/act/rules/2779a5/) | 2.4.2 | 6 | 6 / 0 / 0 | 6 / 0 / 0 | consistent | 6 / 0 / 0 | 6 / 0 / 0 | 6 / 0 / 0 |
| [HTML page title is descriptive](https://www.w3.org/WAI/standards-guidelines/act/rules/c4a8a4/) | 2.4.2 | 3 | - | - | untested | 2 / 1 / 0 | - | 2 / 1 / 0 |
| [Link in context is descriptive](https://www.w3.org/WAI/standards-guidelines/act/rules/5effbb/) | 2.4.4 | 6 | - | 2 / 0 / 0 | partial | 6 / 0 / 0 | 2 / 0 / 0 | 6 / 0 / 0 |
| [Link has non-empty accessible name](https://www.w3.org/WAI/standards-guidelines/act/rules/c487ae/) | 2.4.4, 4.1.2 | 11 | 11 / 0 / 0 | 11 / 0 / 0 | consistent | 11 / 0 / 0 | 11 / 0 / 0 | 11 / 0 / 0 |
| [Links with identical accessible names and same context serve equivalent purpose](https://www.w3.org/WAI/standards-guidelines/act/rules/fd3a94/) | 2.4.4 | 8 | 0 / 0 / 0 | 0 / 8 / 0 | inconsistent | 6 / 2 / 2 | 0 / 8 / 0 | 6 / 2 / 2 |
| [Heading is descriptive](https://www.w3.org/WAI/standards-guidelines/act/rules/b49b2e/) | 2.4.6 | 4 | - | - | untested | 3 / 1 / 1 | - | 3 / 1 / 1 |
| [Form field label is descriptive](https://www.w3.org/WAI/standards-guidelines/act/rules/cc0f0a/) | 2.4.6 | 6 | - | - | untested | 6 / 0 / 0 | - | 6 / 0 / 0 |
| [Element in sequential focus order has visible focus](https://www.w3.org/WAI/standards-guidelines/act/rules/oj04fd/) | 2.4.7 | 1 | - | 1 / 0 / 0 | consistent | 1 / 0 / 0 | 1 / 0 / 0 | 1 / 0 / 0 |
| [Link is descriptive](https://www.w3.org/WAI/standards-guidelines/act/rules/aizyf1/) | 2.4.9 | 5 | - | 2 / 0 / 0 | partial | 5 / 0 / 0 | 2 / 0 / 0 | 5 / 0 / 0 |
| [Links with identical accessible names have equivalent purpose](https://www.w3.org/WAI/standards-guidelines/act/rules/b20e66/) | 2.4.9 | 6 | 0 / 0 / 0 | 0 / 6 / 0 | partial | 2 / 4 / 2 | 0 / 6 / 0 | 2 / 4 / 2 |
| [Visible label is part of accessible name](https://www.w3.org/WAI/standards-guidelines/act/rules/2ee8b8/) | 2.5.3 | 16 | 16 / 0 / 0 | 16 / 0 / 0 | consistent | 16 / 0 / 0 | 16 / 0 / 0 | 16 / 0 / 0 |
| [Device motion based changes to the content can also be created from the user interface](https://www.w3.org/WAI/standards-guidelines/act/rules/7677a9/) | 2.5.4 | 1 | - | 0 / 1 / 0 | partial | 0 / 1 / 0 | 0 / 1 / 0 | 0 / 1 / 0 |
| [Device motion based changes to the content can be disabled](https://www.w3.org/WAI/standards-guidelines/act/rules/c249d5/) | 2.5.4 | 1 | - | 0 / 1 / 0 | partial | 0 / 1 / 0 | 0 / 1 / 0 | 0 / 1 / 0 |
| [HTML page has lang attribute](https://www.w3.org/WAI/standards-guidelines/act/rules/b5c3f8/) | 3.1.1 | 4 | 4 / 0 / 0 | 4 / 0 / 0 | consistent | 4 / 0 / 0 | 4 / 0 / 0 | 4 / 0 / 0 |
| [HTML page `lang` attribute has valid language tag](https://www.w3.org/WAI/standards-guidelines/act/rules/bf051a/) | 3.1.1 | 4 | 4 / 0 / 0 | 4 / 0 / 0 | consistent | 4 / 0 / 0 | 4 / 0 / 0 | 4 / 0 / 0 |
| [HTML page language subtag matches default language](https://www.w3.org/WAI/standards-guidelines/act/rules/ucwvc8/) | 3.1.1 | 5 | - | - | untested | 5 / 0 / 0 | - | 5 / 0 / 0 |
| [Element with lang attribute has valid language tag](https://www.w3.org/WAI/standards-guidelines/act/rules/de46e4/) | 3.1.2 | 9 | 9 / 0 / 0 | 9 / 0 / 0 | consistent | 9 / 0 / 0 | 9 / 0 / 0 | 9 / 0 / 0 |
| [HTML element language subtag matches language](https://www.w3.org/WAI/standards-guidelines/act/rules/off6ek/) | 3.1.2 | 4 | - | - | untested | 4 / 0 / 0 | - | 4 / 0 / 0 |
| [Error message describes invalid form field value](https://www.w3.org/WAI/standards-guidelines/act/rules/36b590/) | 3.3.1 | 5 | - | - | untested | 3 / 2 / 0 | - | 3 / 2 / 0 |
| [Summary element has non-empty accessible name](https://www.w3.org/WAI/standards-guidelines/act/rules/2t702h/) | 4.1.2 | 3 | 3 / 0 / 0 | 3 / 0 / 0 | consistent | 3 / 0 / 0 | 3 / 0 / 0 | 3 / 0 / 0 |
| [Element with presentational children has no focusable content](https://www.w3.org/WAI/standards-guidelines/act/rules/307n5z/) | 4.1.2 | 5 | 5 / 0 / 0 | 5 / 0 / 0 | consistent | 5 / 0 / 0 | 5 / 0 / 0 | 5 / 0 / 0 |
| [Iframe elements with identical accessible names have equivalent purpose](https://www.w3.org/WAI/standards-guidelines/act/rules/4b1c6c/) | 4.1.2 | 4 | 0 / 1 / 0 | 0 / 1 / 0 | partial | 0 / 1 / 0 | 0 / 4 / 0 | 0 / 4 / 0 |
| [Element with aria-hidden has no content in sequential focus navigation](https://www.w3.org/WAI/standards-guidelines/act/rules/6cfa84/) | 4.1.2 | 6 | 5 / 1 / 0 | 5 / 1 / 0 | consistent | 5 / 1 / 0 | 5 / 1 / 0 | 5 / 1 / 0 |
| [Button has non-empty accessible name](https://www.w3.org/WAI/standards-guidelines/act/rules/97a4e1/) | 4.1.2 | 5 | 5 / 0 / 0 | 5 / 0 / 0 | consistent | 5 / 0 / 0 | 5 / 0 / 0 | 5 / 0 / 0 |
| [Iframe element has non-empty accessible name](https://www.w3.org/WAI/standards-guidelines/act/rules/cae760/) | 4.1.2 | 4 | 4 / 0 / 0 | 4 / 0 / 0 | consistent | 4 / 0 / 0 | 4 / 0 / 0 | 4 / 0 / 0 |
| [Form field has non-empty accessible name](https://www.w3.org/WAI/standards-guidelines/act/rules/e086e5/) | 4.1.2 | 9 | 9 / 0 / 0 | 9 / 0 / 0 | consistent | 9 / 0 / 0 | 9 / 0 / 0 | 9 / 0 / 0 |
| [Menuitem has non-empty accessible name](https://www.w3.org/WAI/standards-guidelines/act/rules/m6b1q3/) | 4.1.2 | 2 | 2 / 0 / 0 | 2 / 0 / 0 | consistent | 2 / 0 / 0 | 2 / 0 / 0 | 2 / 0 / 0 |
