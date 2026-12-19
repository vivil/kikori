# How kikori relates success criteria to each other

This page records two decisions that change the status of a success criterion without a check of its own:

1. When a failure of one criterion is also reported as a failure of a stricter one.
2. When an axe-core rule that found nothing to test lets kikori presume that a criterion does not apply.

Each decision was checked against the normative text of [WCAG 2.2](https://www.w3.org/TR/WCAG22/) and the Understanding documents. Pairs and rules that did not hold up are listed with the reason, so that they are not added back by accident.

## Failures carried to a stricter criterion

A failure of the lower criterion is reported as a failure of the higher one too, because every failure of the lower criterion is also a failure of the higher one. The higher row lists the lower criterion in `impliedBy`. When the higher criterion had no failure of its own, `note` says where the failure came from. The table is `IMPLIED_FAILURES` in `packages/core/src/criteria.ts`.

| Lower | Higher | Why every failure carries over |
|---|---|---|
| 1.2.3 | 1.2.5 | A 1.2.3 failure has neither an alternative nor audio description. 1.2.5 requires audio description for the same content. |
| 1.2.3 | 1.2.8 | A 1.2.3 failure has no alternative for time-based media. 1.2.8 requires one for all prerecorded synchronized media and does not accept audio description instead. |
| 1.4.3 | 1.4.6 | Same scope and exceptions, higher thresholds. F24 and F83 are listed as failures of both. |
| 1.4.5 | 1.4.9 | An image of text that conveys information is not pure decoration, and the Essential exception is worded the same. 1.4.9 drops the other exceptions. |
| 2.1.1 | 2.1.3 | 2.1.3 is 2.1.1 without the path-dependent exception. |
| 2.3.1 | 2.3.2 | 2.3.2 forbids more than three flashes a second with no threshold exception. |
| 2.4.4 | 2.4.9 | Link text alone is stricter than link text plus context. Both have the same exception for links ambiguous to users in general. |
| 2.4.11 | 2.4.12 | A component that is entirely hidden has some part hidden. 2.4.12 has no exception that 2.4.11 lacks. |
| 3.3.4 | 3.3.6 | The three options (reversible, checked, confirmed) are worded the same. 3.3.6 applies to all submissions, which include those of 3.3.4. |
| 3.3.8 | 3.3.9 | Same scope; 3.3.9 keeps only two of the four exceptions. |

When the higher criterion was judged to pass, the failure of the lower criterion still wins, and the row says that the judgment was not applied.

### Pairs that are not carried over

| Lower | Higher | Why not |
|---|---|---|
| 2.4.7 | 2.4.13 | 2.4.13 applies only "when the keyboard focus indicator is visible". A missing indicator is a failure of 2.4.7 that the normative text of 2.4.13 does not reach. |
| 2.5.8 | 2.5.5 | The inline exceptions differ. A small target in a block of text, whose size is not constrained by the line height, fails 2.5.8 and is exempt from 2.5.5. |
| 2.4.11 | 2.4.13 | 2.4.11 is about the focused component being hidden; 2.4.13 is about the size and contrast of the indicator. |
| 1.2.1 | 1.2.8 | 1.2.8 does not cover audio-only content. |
| 1.2.2 | 1.2.6 | Captions and sign language are different requirements. |
| 1.2.5 | 1.2.7 | 1.2.7 applies only where the pauses are too short for audio description. |
| 1.2.4 | 1.2.9 | 1.2.4 covers live synchronized media and 1.2.9 live audio-only content. |
| 1.3.5 | 1.3.6 | The normative text does not settle it, and no failure technique links them. |
| 1.4.2 | 1.4.7 | 1.4.7 is about background sound in prerecorded speech, not about controls. |
| 1.4.4 | 1.4.8 | 1.4.8 applies only to blocks of text. |
| 2.2.1 | 2.2.3 | 2.2.3 exempts all real-time events; 2.2.1 exempts them only when no alternative is possible. |
| 2.2.1 | 2.2.6 | 2.2.6 covers only inactivity that loses data, and asks only for a warning. |
| 2.4.6 | 2.4.10 | 2.4.10 asks for section headings, not for descriptive ones, and excludes labels. |
| 3.2.1, 3.2.2 | 3.2.5 | 3.2.5 is also met when a mechanism turns such changes off, which 3.2.1 and 3.2.2 do not accept. |
| 3.3.1 | 3.3.3 | 3.3.3 applies only when a correction is known, and has a security exception. |
| 3.3.2 | 3.3.5 | Context-sensitive help can be present where labels or instructions are missing. |

## When an axe rule that found nothing means the criterion does not apply

axe-core reports a rule as inapplicable when nothing on the page matches what the rule tests. That says the criterion does not apply only when the rule tests everything the criterion covers. Of the criteria that axe-core 4.14 maps rules to, that holds only for these two:

| Criterion | Rules | Why |
|---|---|---|
| 2.4.2 | `document-title` | The rule applies to the root of every HTML document, and so does the criterion. |
| 3.1.1 | `html-has-lang` and two others | The same. |

Both apply to every page, so in practice an axe rule no longer makes any criterion inapplicable. The rules test only documents whose root is the HTML `html` element. In a document with another root, such as an SVG document, they find nothing to test, but the page still needs a title and a language. So kikori treats them as inapplicable only when the root is the HTML `html` element; otherwise the two criteria stay `not_checked`. For every other criterion, an inapplicable rule is ignored, and the criterion stays `not_checked` unless another check looked at it. Examples of content that the rules do not see:

| Criterion | Rules | Content the rules do not see |
|---|---|---|
| 1.1.1 | `image-alt` and others | CSS background images, `canvas` |
| 1.2.1, 1.2.2 | `audio-caption`, `video-caption` | Players in an `iframe` |
| 1.3.1 | list, table and ARIA rules | Headings and relationships shown only by styling |
| 1.4.1 | `link-in-text-block` | Required fields or states shown only by colour |
| 1.4.2 | `no-autoplay-audio` | Sound played by script |
| 1.4.3, 1.4.6 | `color-contrast`, `color-contrast-enhanced` | Images of text |
| 2.1.1, 2.1.3 | `scrollable-region-focusable` and others | Controls that respond only to the mouse |
| 2.2.1, 2.2.4, 3.2.5 | `meta-refresh`, `meta-refresh-no-exceptions` | Time limits, updates and redirects run by script |
| 2.4.4 | `link-name`, `area-alt` | Elements with `role="link"` (tested under 4.1.2 only) |
| 3.3.2 | `form-field-multiple-labels` | Fields with no label at all |
| 4.1.2 | name, role and ARIA rules | Custom controls without a role |

The list of criteria that may become inapplicable through axe is `INAPPLICABLE_MEANS_NOTHING_TO_CHECK` in `packages/core/src/web/checks/axe.ts`.

### Other checks that presume a criterion does not apply

kikori's own checks also presume that some criteria do not apply when the page has nothing they concern. These were reviewed on the same principle:

| Criteria | Presumed not to apply when | Change |
|---|---|---|
| 1.2.1 to 1.2.9, 1.4.7 | The page has no `video`, `audio`, `iframe`, `object` or `embed` | Unchanged |
| 1.4.2 | The same | No longer presumed: a script can play sound without an element |
| 1.2.4, 1.2.9 | With the experimental check `media`: the page has `video` or `audio` elements, none of them shows a signal of a live stream, and no `iframe`, `object` or `embed` is on the page | A length that cannot be read is no longer taken as a live stream on its own. Not presumed when the length of some media cannot be read and its data was not seen to arrive to the end |
| 1.3.5, 3.3.1, 3.3.3 to 3.3.6 | The page has no field that takes input | Fields made with ARIA roles now count as fields |
| 3.2.2 | The page has no native field | No longer presumed when the page has controls made with ARIA roles, which are not tried |
| 3.3.8, 3.3.9 | The page has no password field and no candidate for a cognitive function test (CAPTCHA, arithmetic question, selected characters of a password) | Now presumed only when the page also has no field at all: an authentication step can ask for a code or an answer instead of a password |
| 4.1.3 | The page has no script and no form | Unchanged |
| 3.2.6 | No page of the site has help links (`audit_site`) | Unchanged |
| 3.3.7 | No page of the site has fields (`audit_site`) | Search fields now count as fields: a search and its results page can be one process, so a site with a search field is no longer presumed inapplicable |

### Content that only an experimental check looks at

A check that is turned off looks at nothing, so the default result must not read as if it had. Each default check lists, in `unexamined`, the criteria for which the page has something that only a check that is turned off would look at. In the list of criteria this has two effects:

- The `note` of the criterion says what was not looked at and names the check that looks at it.
- The criterion is not presumed inapplicable. This matters when several pages are summarised together: one page without fields makes 3.3.1 inapplicable for that page, but another page with a form that was never submitted leaves it `not_checked`.

| Check that is off | Criteria | Noted when the page has |
|---|---|---|
| `media` | 1.2.1, 1.2.2, 1.2.3, 1.2.4, 1.2.5, 1.2.8, 1.2.9 | A `video` or `audio` element. The inside of an `iframe` is not noted, because `media` does not look there either |
| `form-errors` | 3.3.1, 3.3.3, 3.3.4, 4.1.3 | A `form` element with a visible, enabled field and a visible submit button, which is what `form-errors` submits |
| `time-limits` | 2.2.1 | A script |
| `flashes` | 2.3.1 | A script. With `flashes` on, the criterion is still not reported as checked when the drawn frames could not be received |
| `extra-reviews` | 2.2.2, 2.1.4 | A script |
| `extra-reviews` | 4.1.2 | Two or more iframes with the same accessible name |
| `extra-reviews` | 2.1.1 | An iframe with a negative `tabindex` |
| `extra-reviews` | 1.3.1 | A header cell made with an ARIA role |
| `ja-reading` | 1.3.2, 3.1.6 | Text in a part whose `lang` is `ja` |
| `states` | 4.1.2, 2.4.3 | A control that declares that it opens something |
| `interaction-motion` | 2.3.3 | Any page: such motion can be made with CSS alone |

With `media` turned on, a call that passes `media: false` gets a note on the same criteria that names the argument instead of the switch.

The note leaves the status as it is, except for 2.3.1. By default that criterion is checked only for animations declared with CSS or the Web Animations API, while the criterion covers anything on the page that flashes. On a page with scripts where the drawn frames were not measured (`flashes` is off, or the frames could not be received), 2.3.1 is therefore not reported as checked, and stays `not_checked` when nothing else was found. For the other criteria the default check does look at the same kind of content, only less of it (frames compared over a shorter time for 2.2.2, fewer keys for 2.1.4), so `no_issue_found` stays and the note says what is left.
