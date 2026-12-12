# Pages that have to be operated

Measured on 2026-12-12 with kikori 0.9.0 and axe-core 4.14.1.

The ACT Rules test cases can mostly be answered by reading a page's markup. These 174 pages cannot. Each one has to be resized, tabbed through, hovered, submitted or left alone for a while before it shows whether it meets its success criterion.

The pages were written for this benchmark, from the text of WCAG 2.2. The author did not see kikori's code, and the expected outcomes were fixed before kikori was run on them. They are still pages made by the same project as the tool, so this is weaker evidence than the ACT Rules, which a W3C group maintains. The pages are in [benchmarks/operated/cases](../benchmarks/operated/cases), and every result is listed below.

kikori runs axe-core as part of its own audit. The axe-core column therefore shows what the same audit finds without the checks that operate the page, and the difference between the columns is what operating the page adds. The pages were chosen because they cannot be judged without operating them, so axe-core finding almost nothing here says nothing about how axe-core does on other pages.

## Totals

79 pages are expected to fail their criterion and 90 are expected to pass it. 5 more pages, listed under [Disputed pages](#disputed-pages), are left out of the counts because reviewers can disagree on their expected outcome. The percentages are of the 79 pages expected to fail, except for false alarms.

| | Reported as failing | Reported or flagged | Asks for a judgment | Missed | False alarms (of 90) |
|---|---|---|---|---|---|
| axe-core alone | 0 (0.0%) | 2 (2.5%) | 0 (0.0%) | 77 (97.5%) | 0 |
| kikori | 26 (32.9%) | 55 (69.6%) | 5 (6.3%) | 19 (24.1%) | 0 |
| kikori + experimental checks | 27 (34.2%) | 67 (84.8%) | 6 (7.6%) | 6 (7.6%) | 0 |

Time for one `audit_page` call, in seconds (kikori: median 9 s, longest 22.4 s; kikori + experimental checks: median 22.3 s, longest 50.6 s). 3 pages were audited at the same time, so a page audited alone takes less.

"Flagged" means the tool pointed at the place and left the decision to a person. "Asks for a judgment" means kikori found no failure by itself and returned the criterion as `needs_judgment`, which hands the page to a model or a person without pointing at a place. Neither counts as right or wrong. The model's judgment was not measured here.

## By success criterion

Each cell gives the pages expected to fail that the tool reported or flagged, out of those expected to fail. "Missed" and "False alarms" are for kikori with the experimental checks. A page expected to fail that is neither found nor missed is one where kikori asked for a judgment.

| Success criterion | Level | axe-core alone | kikori | kikori + experimental checks | Missed | False alarms |
|---|---|---|---|---|---|---|
| 1.3.2 | A | 0 of 2 | 0 of 2 | 1 of 2 | 0 | 0 |
| 1.4.2 | A | 2 of 3 | 2 of 3 | 2 of 3 | **1** | 0 |
| 1.4.4 | AA | 0 of 2 | 2 of 2 | 2 of 2 | 0 | 0 |
| 1.4.10 | AA | 0 of 3 | 3 of 3 | 3 of 3 | 0 | 0 |
| 1.4.12 | AA | 0 of 2 | 2 of 2 | 2 of 2 | 0 | 0 |
| 1.4.13 | AA | 0 of 3 | 3 of 3 | 3 of 3 | 0 | 0 |
| 2.1.1 | A | 0 of 3 | 1 of 3 | 1 of 3 | **2** | 0 |
| 2.1.2 | A | 0 of 3 | 3 of 3 | 3 of 3 | 0 | 0 |
| 2.1.4 | A | 0 of 3 | 3 of 3 | 3 of 3 | 0 | 0 |
| 2.2.1 | A | 0 of 3 | 0 of 3 | 3 of 3 | 0 | 0 |
| 2.2.2 | A | 0 of 3 | 3 of 3 | 3 of 3 | 0 | 0 |
| 2.3.1 | A | 0 of 3 | 3 of 3 | 3 of 3 | 0 | 0 |
| 2.3.3 | AAA | 0 of 3 | 0 of 3 | 2 of 3 | **1** | 0 |
| 2.4.3 | A | 0 of 3 | 2 of 3 | 2 of 3 | **1** | 0 |
| 2.4.7 | AA | 0 of 3 | 3 of 3 | 3 of 3 | 0 | 0 |
| 2.4.11 | AA | 0 of 3 | 3 of 3 | 3 of 3 | 0 | 0 |
| 2.5.1 | A | 0 of 3 | 3 of 3 | 3 of 3 | 0 | 0 |
| 2.5.2 | A | 0 of 3 | 3 of 3 | 3 of 3 | 0 | 0 |
| 2.5.7 | AA | 0 of 3 | 3 of 3 | 3 of 3 | 0 | 0 |
| 2.5.8 | AA | 0 of 3 | 3 of 3 | 3 of 3 | 0 | 0 |
| 3.2.1 | A | 0 of 3 | 3 of 3 | 3 of 3 | 0 | 0 |
| 3.2.2 | A | 0 of 3 | 3 of 3 | 3 of 3 | 0 | 0 |
| 3.3.1 | A | 0 of 3 | 0 of 3 | 3 of 3 | 0 | 0 |
| 3.3.3 | AA | 0 of 2 | 0 of 2 | 0 of 2 | 0 | 0 |
| 3.3.4 | AA | 0 of 3 | 0 of 3 | 0 of 3 | 0 | 0 |
| 3.3.8 | AA | 0 of 2 | 2 of 2 | 2 of 2 | 0 | 0 |
| 4.1.2 | A | 0 of 3 | 0 of 3 | 2 of 3 | **1** | 0 |
| 4.1.3 | AA | 0 of 3 | 2 of 3 | 3 of 3 | 0 | 0 |

## Missed pages and false alarms

The 19 counted pages where kikori, with or without the experimental checks, missed a failure or reported one that is not there.

| Page | Expected | axe-core alone | kikori | kikori + experimental checks |
|---|---|---|---|---|
| [2.1.1-fail-hover-only-submenu](../benchmarks/operated/cases/2-1-1/fail-hover-only-submenu.html): Department links shown only on mouse hover | fail | nothing (**missed**) | nothing (**missed**) | nothing (**missed**) |
| [2.1.1-fail-mousedown-only-handler](../benchmarks/operated/cases/2-1-1/fail-mousedown-only-handler.html): Buttons whose action is bound to mousedown only | fail | nothing (**missed**) | nothing (**missed**) | nothing (**missed**) |
| [2.4.3-fail-dialog-not-adjacent-in-focus-order](../benchmarks/operated/cases/2-4-3/fail-dialog-not-adjacent-in-focus-order.html): Delivery dialog that opens at the end of the focus order | fail | nothing (**missed**) | nothing (**missed**) | nothing (**missed**) |
| [3.3.1-fail-error-icon-without-text-on-blur](../benchmarks/operated/cases/3-3-1/fail-error-icon-without-text-on-blur.html): Warning icon with no text appears beside a field when it is left | fail | nothing (**missed**) | nothing (**missed**) | flagged (left open) |
| [3.3.1-fail-error-shown-by-colour-only](../benchmarks/operated/cases/3-3-1/fail-error-shown-by-colour-only.html): Invalid fields are marked only by a red border | fail | nothing (**missed**) | nothing (**missed**) | flagged (left open) |
| [3.3.1-fail-generic-message-field-not-identified](../benchmarks/operated/cases/3-3-1/fail-generic-message-field-not-identified.html): Only a generic failure message, the field in error is not identified | fail | nothing (**missed**) | nothing (**missed**) | flagged (left open) |
| [3.3.3-fail-quantity-range-not-suggested](../benchmarks/operated/cases/3-3-3/fail-quantity-range-not-suggested.html): Out-of-range quantity rejected without saying the allowed range | fail | nothing (**missed**) | nothing (**missed**) | asks for a judgment (left open) |
| [3.3.3-fail-unavailable-time-without-alternatives](../benchmarks/operated/cases/3-3-3/fail-unavailable-time-without-alternatives.html): Time outside collection hours rejected without saying which hours are available | fail | nothing (**missed**) | nothing (**missed**) | asks for a judgment (left open) |
| [3.3.4-fail-bank-transfer-sent-immediately](../benchmarks/operated/cases/3-3-4/fail-bank-transfer-sent-immediately.html): Bank payment is sent on a single submit with no check, review or undo | fail | nothing (**missed**) | nothing (**missed**) | asks for a judgment (left open) |
| [2.2.1-fail-extend-warning-only-5-seconds-before-expiry](../benchmarks/operated/cases/2-2-1/fail-extend-warning-only-5-seconds-before-expiry.html): Seat hold can be extended, but the warning comes only 5 seconds before expiry | fail | nothing (**missed**) | nothing (**missed**) | flagged (left open) |
| [2.2.1-fail-script-redirect-after-10-seconds](../benchmarks/operated/cases/2-2-1/fail-script-redirect-after-10-seconds.html): Script redirects to another page after 10 seconds with no way to stop it | fail | nothing (**missed**) | nothing (**missed**) | flagged (left open) |
| [2.2.1-fail-session-ends-after-15-seconds-without-warning](../benchmarks/operated/cases/2-2-1/fail-session-ends-after-15-seconds-without-warning.html): Session ends 15 seconds after load with no warning and no way to extend | fail | nothing (**missed**) | nothing (**missed**) | flagged (left open) |
| [2.3.3-fail-hover-card-zoom-and-tilt-ignores-reduced-motion](../benchmarks/operated/cases/2-3-3/fail-hover-card-zoom-and-tilt-ignores-reduced-motion.html): Cards lift, zoom and tilt on hover or focus with no way to disable it | fail | nothing (**missed**) | nothing (**missed**) | flagged (left open) |
| [2.3.3-fail-parallax-scroll-ignores-reduced-motion](../benchmarks/operated/cases/2-3-3/fail-parallax-scroll-ignores-reduced-motion.html): Parallax layers move with scrolling and cannot be turned off | fail | nothing (**missed**) | nothing (**missed**) | nothing (**missed**) |
| [2.3.3-fail-scroll-reveal-slide-in-ignores-reduced-motion](../benchmarks/operated/cases/2-3-3/fail-scroll-reveal-slide-in-ignores-reduced-motion.html): Sections fly in from the side as they scroll into view, with no way to disable it | fail | nothing (**missed**) | nothing (**missed**) | flagged (left open) |
| [1.4.2-fail-script-plays-8-second-audio-on-load](../benchmarks/operated/cases/1-4-2/fail-script-plays-8-second-audio-on-load.html): Script creates and plays an 8 second sound on load with no control | fail | nothing (**missed**) | nothing (**missed**) | nothing (**missed**) |
| [4.1.2-fail-dialog-icon-buttons-without-names](../benchmarks/operated/cases/4-1-2-opened/fail-dialog-icon-buttons-without-names.html): Dialog opened by a button contains icon-only buttons with no accessible name | fail | nothing (**missed**) | nothing (**missed**) | reported (right) |
| [4.1.2-fail-opened-menu-items-are-divs-without-role](../benchmarks/operated/cases/4-1-2-opened/fail-opened-menu-items-are-divs-without-role.html): Menu opened by a button is built from focusable divs with no role | fail | nothing (**missed**) | nothing (**missed**) | flagged (left open) |
| [4.1.2-fail-opened-switches-state-not-exposed](../benchmarks/operated/cases/4-1-2-opened/fail-opened-switches-state-not-exposed.html): Switches in a panel opened by a button never update aria-checked | fail | nothing (**missed**) | nothing (**missed**) | nothing (**missed**) |

## Disputed pages

These pages are not counted. Their results are listed under [Every page](#every-page).

| Page | Expected | Why it is disputed |
|---|---|---|
| [1.4.4-fail-zoom-disabled-meta-viewport](../benchmarks/operated/cases/1-4-4/fail-zoom-disabled-meta-viewport.html): Meta viewport disables user scaling | fail | This follows the ACT rule on meta viewport. Desktop browsers still zoom the page, so a reading of the criterion that tests only desktop browsers would call it a pass. |
| [1.4.12-fail-truncated-tab-labels](../benchmarks/operated/cases/1-4-12/fail-truncated-tab-labels.html): Fixed-width tab labels truncated with an ellipsis | fail | Whether a label is cut off depends on the font the browser falls back to, so the outcome can change between machines. |
| [3.3.8-fail-memorable-word-characters](../benchmarks/operated/cases/3-3-8/fail-memorable-word-characters.html): Sign-in step asking for the 2nd, 5th and 7th characters of a memorable word | fail | Asking for some characters of a memorable word is judged a cognitive function test here. The Understanding document does not name this pattern. |
| [3.3.3-fail-email-format-error-without-suggestion](../benchmarks/operated/cases/3-3-3/fail-email-format-error-without-suggestion.html): Malformed email address rejected with 'not valid' only | fail | Whether 'Email address is not valid.' already tells the user what to fix is a matter of reading. The two other 3.3.3 failures, which withhold a known range, are clearer. |
| [1.3.2-fail-one-character-per-line-with-br](../benchmarks/operated/cases/1-3-2-ja/fail-one-character-per-line-with-br.html): Vertical heading faked by putting a line break after every character | fail | WCAG's failure F32 is about white space inside a word. Splitting a word with line breaks is the same defect only by analogy, and the characters stay in the right order, so reviewers can disagree. |

## Every page

In the order of the success criteria. Only "missed" and "false alarm" are in bold.

| Page | Expected | axe-core alone | kikori | kikori + experimental checks |
|---|---|---|---|---|
| [1.3.2-fail-fullwidth-spaces-inside-words](../benchmarks/operated/cases/1-3-2-ja/fail-fullwidth-spaces-inside-words.html): Full-width spaces inserted inside Japanese words to even out label widths | fail | nothing (**missed**) | asks for a judgment (left open) | asks for a judgment (left open) |
| [1.3.2-fail-halfwidth-spaces-between-characters](../benchmarks/operated/cases/1-3-2-ja/fail-halfwidth-spaces-between-characters.html): Half-width spaces between every character of Japanese headings | fail | nothing (**missed**) | asks for a judgment (left open) | flagged (left open) |
| [1.3.2-fail-one-character-per-line-with-br](../benchmarks/operated/cases/1-3-2-ja/fail-one-character-per-line-with-br.html): Vertical heading faked by putting a line break after every character (disputed) | fail | nothing (**missed**) | asks for a judgment (left open) | flagged (left open) |
| [1.3.2-pass-justified-labels-with-text-align-last](../benchmarks/operated/cases/1-3-2-ja/pass-justified-labels-with-text-align-last.html): Labels of different lengths evened out with text-align-last: justify | pass | nothing (right) | asks for a judgment (left open) | asks for a judgment (left open) |
| [1.3.2-pass-letter-spacing-instead-of-spaces](../benchmarks/operated/cases/1-3-2-ja/pass-letter-spacing-instead-of-spaces.html): Same spaced-out look produced with CSS letter-spacing | pass | nothing (right) | asks for a judgment (left open) | asks for a judgment (left open) |
| [1.3.2-pass-spaces-between-words-and-names](../benchmarks/operated/cases/1-3-2-ja/pass-spaces-between-words-and-names.html): Full-width spaces used legitimately between family and given names and address parts | pass | nothing (right) | asks for a judgment (left open) | asks for a judgment (left open) |
| [1.3.2-pass-vertical-heading-with-writing-mode](../benchmarks/operated/cases/1-3-2-ja/pass-vertical-heading-with-writing-mode.html): Vertical heading produced with CSS writing-mode | pass | nothing (right) | asks for a judgment (left open) | asks for a judgment (left open) |
| [1.4.2-fail-autoplay-audio-element-without-controls](../benchmarks/operated/cases/1-4-2/fail-autoplay-audio-element-without-controls.html): Audio element autoplays a looping 5 second tone with no controls | fail | flagged (left open) | reported (right) | reported (right) |
| [1.4.2-fail-script-plays-8-second-audio-on-load](../benchmarks/operated/cases/1-4-2/fail-script-plays-8-second-audio-on-load.html): Script creates and plays an 8 second sound on load with no control | fail | nothing (**missed**) | nothing (**missed**) | nothing (**missed**) |
| [1.4.2-fail-short-clip-looped-continuously](../benchmarks/operated/cases/1-4-2/fail-short-clip-looped-continuously.html): A 1.5 second chime is looped, so sound plays continuously with no control | fail | flagged (left open) | reported (right) | reported (right) |
| [1.4.2-pass-audio-plays-only-when-user-presses-play](../benchmarks/operated/cases/1-4-2/pass-audio-plays-only-when-user-presses-play.html): Sound starts only when the user presses Play | pass | nothing (right) | nothing (right) | nothing (right) |
| [1.4.2-pass-autoplay-audio-with-native-controls-at-top](../benchmarks/operated/cases/1-4-2/pass-autoplay-audio-with-native-controls-at-top.html): Autoplaying looping audio has native player controls directly under the heading | pass | nothing (right) | nothing (right) | nothing (right) |
| [1.4.2-pass-chime-shorter-than-3-seconds-plays-once](../benchmarks/operated/cases/1-4-2/pass-chime-shorter-than-3-seconds-plays-once.html): A 1.5 second chime plays once on load | pass | nothing (right) | nothing (right) | nothing (right) |
| [1.4.2-pass-muted-autoplay-video-with-audio-track](../benchmarks/operated/cases/1-4-2/pass-muted-autoplay-video-with-audio-track.html): Autoplaying video has an audio track but is muted | pass | nothing (right) | nothing (right) | nothing (right) |
| [1.4.2-pass-script-audio-with-pause-button-first-on-page](../benchmarks/operated/cases/1-4-2/pass-script-audio-with-pause-button-first-on-page.html): Script-played looping sound with a 'Pause background sound' button as the first control | pass | nothing (right) | nothing (right) | nothing (right) |
| [1.4.4-fail-clipped-recipe-cards](../benchmarks/operated/cases/1-4-4/fail-clipped-recipe-cards.html): Recipe cards with fixed pixel height clip text when zoomed | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [1.4.4-fail-viewport-unit-font-sizes](../benchmarks/operated/cases/1-4-4/fail-viewport-unit-font-sizes.html): Article text sized only in viewport units | fail | nothing (**missed**) | reported (right) | reported (right) |
| [1.4.4-fail-zoom-disabled-meta-viewport](../benchmarks/operated/cases/1-4-4/fail-zoom-disabled-meta-viewport.html): Meta viewport disables user scaling (disputed) | fail | reported (right) | reported (right) | reported (right) |
| [1.4.4-pass-min-height-recipe-cards](../benchmarks/operated/cases/1-4-4/pass-min-height-recipe-cards.html): Recipe cards with a minimum height grow with zoomed text | pass | nothing (right) | nothing (right) | nothing (right) |
| [1.4.4-pass-pixel-font-sizes](../benchmarks/operated/cases/1-4-4/pass-pixel-font-sizes.html): Article with font sizes in px and a fluid layout | pass | nothing (right) | nothing (right) | nothing (right) |
| [1.4.4-pass-repair-form-wraps](../benchmarks/operated/cases/1-4-4/pass-repair-form-wraps.html): Booking form whose labels and controls wrap at 200% | pass | nothing (right) | nothing (right) | nothing (right) |
| [1.4.10-fail-clipped-by-overflow-hidden](../benchmarks/operated/cases/1-4-10/fail-clipped-by-overflow-hidden.html): Fixed-width layout cut off by overflow-x: hidden | fail | nothing (**missed**) | reported (right) | reported (right) |
| [1.4.10-fail-content-hidden-when-narrow](../benchmarks/operated/cases/1-4-10/fail-content-hidden-when-narrow.html): Features and delivery details removed in the narrow layout | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [1.4.10-fail-fixed-width-layout](../benchmarks/operated/cases/1-4-10/fail-fixed-width-layout.html): Product page with a 960 px fixed-width layout | fail | nothing (**missed**) | reported (right) | reported (right) |
| [1.4.10-pass-data-table-scroll-region](../benchmarks/operated/cases/1-4-10/pass-data-table-scroll-region.html): Wide data table scrolls inside its own region | pass | nothing (right) | nothing (right) | nothing (right) |
| [1.4.10-pass-long-strings-wrap](../benchmarks/operated/cases/1-4-10/pass-long-strings-wrap.html): Order confirmation with long email, reference and URL that wrap | pass | nothing (right) | nothing (right) | nothing (right) |
| [1.4.10-pass-nav-collapses-to-menu](../benchmarks/operated/cases/1-4-10/pass-nav-collapses-to-menu.html): Navigation collapses behind a Menu button at narrow widths | pass | nothing (right) | nothing (right) | nothing (right) |
| [1.4.12-fail-clipped-book-descriptions](../benchmarks/operated/cases/1-4-12/fail-clipped-book-descriptions.html): Book descriptions clipped by a fixed-height box | fail | nothing (**missed**) | reported (right) | reported (right) |
| [1.4.12-fail-overlapping-event-cards](../benchmarks/operated/cases/1-4-12/fail-overlapping-event-cards.html): Event cards whose text runs over the booking link | fail | nothing (**missed**) | reported (right) | reported (right) |
| [1.4.12-fail-truncated-tab-labels](../benchmarks/operated/cases/1-4-12/fail-truncated-tab-labels.html): Fixed-width tab labels truncated with an ellipsis (disputed) | fail | nothing (**missed**) | reported (right) | reported (right) |
| [1.4.12-pass-min-height-book-descriptions](../benchmarks/operated/cases/1-4-12/pass-min-height-book-descriptions.html): Book cards with minimum-height descriptions | pass | nothing (right) | nothing (right) | nothing (right) |
| [1.4.12-pass-nowrap-chips-grow](../benchmarks/operated/cases/1-4-12/pass-nowrap-chips-grow.html): Filter chips with nowrap labels that grow and wrap as a group | pass | nothing (right) | nothing (right) | nothing (right) |
| [1.4.12-pass-rounded-cards-overflow-hidden](../benchmarks/operated/cases/1-4-12/pass-rounded-cards-overflow-hidden.html): Rounded cards that use overflow: hidden with automatic height | pass | nothing (right) | nothing (right) | nothing (right) |
| [1.4.13-fail-tooltip-not-dismissible](../benchmarks/operated/cases/1-4-13/fail-tooltip-not-dismissible.html): Tooltip covering the next field cannot be dismissed with Escape | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [1.4.13-fail-tooltip-not-hoverable](../benchmarks/operated/cases/1-4-13/fail-tooltip-not-hoverable.html): Tooltip disappears when the pointer moves onto it | fail | nothing (**missed**) | reported (right) | reported (right) |
| [1.4.13-fail-tooltip-times-out](../benchmarks/operated/cases/1-4-13/fail-tooltip-times-out.html): Tooltip closes by itself after 1.5 seconds | fail | nothing (**missed**) | reported (right) | reported (right) |
| [1.4.13-pass-dropdown-menu-compliant](../benchmarks/operated/cases/1-4-13/pass-dropdown-menu-compliant.html): Navigation dropdowns that open on hover and focus and close with Escape | pass | nothing (right) | nothing (right) | nothing (right) |
| [1.4.13-pass-native-title-tooltips](../benchmarks/operated/cases/1-4-13/pass-native-title-tooltips.html): Abbreviations with browser title tooltips | pass | nothing (right) | nothing (right) | nothing (right) |
| [1.4.13-pass-tooltip-compliant](../benchmarks/operated/cases/1-4-13/pass-tooltip-compliant.html): Tooltip that is dismissible, hoverable and persistent | pass | nothing (right) | nothing (right) | nothing (right) |
| [2.1.1-fail-div-button-not-focusable](../benchmarks/operated/cases/2-1-1/fail-div-button-not-focusable.html): Add to basket controls that cannot be reached with Tab | fail | nothing (**missed**) | reported (right) | reported (right) |
| [2.1.1-fail-hover-only-submenu](../benchmarks/operated/cases/2-1-1/fail-hover-only-submenu.html): Department links shown only on mouse hover | fail | nothing (**missed**) | nothing (**missed**) | nothing (**missed**) |
| [2.1.1-fail-mousedown-only-handler](../benchmarks/operated/cases/2-1-1/fail-mousedown-only-handler.html): Buttons whose action is bound to mousedown only | fail | nothing (**missed**) | nothing (**missed**) | nothing (**missed**) |
| [2.1.1-pass-custom-button-with-keys](../benchmarks/operated/cases/2-1-1/pass-custom-button-with-keys.html): Custom div buttons with tabindex and Enter/Space handling | pass | nothing (right) | nothing (right) | nothing (right) |
| [2.1.1-pass-freehand-drawing-exception](../benchmarks/operated/cases/2-1-1/pass-freehand-drawing-exception.html): Freehand sketch pad drawn with a pointer | pass | nothing (right) | nothing (right) | nothing (right) |
| [2.1.1-pass-submenu-opens-on-focus](../benchmarks/operated/cases/2-1-1/pass-submenu-opens-on-focus.html): Dropdown navigation that also opens on keyboard focus | pass | nothing (right) | nothing (right) | nothing (right) |
| [2.1.2-fail-chat-pulls-focus-back](../benchmarks/operated/cases/2-1-2/fail-chat-pulls-focus-back.html): Chat widget that pulls focus back when it leaves | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [2.1.2-fail-editor-captures-tab](../benchmarks/operated/cases/2-1-2/fail-editor-captures-tab.html): Code editor that swallows Tab and Shift+Tab | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [2.1.2-fail-plan-picker-cycles-tab](../benchmarks/operated/cases/2-1-2/fail-plan-picker-cycles-tab.html): Plan picker that cycles Tab among its own buttons | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [2.1.2-pass-editor-escape-releases-tab](../benchmarks/operated/cases/2-1-2/pass-editor-escape-releases-tab.html): Code editor that captures Tab but releases it after Escape | pass | nothing (right) | flagged (left open) | flagged (left open) |
| [2.1.2-pass-modal-closes-with-escape](../benchmarks/operated/cases/2-1-2/pass-modal-closes-with-escape.html): Modal dialog that contains focus but closes with Escape | pass | nothing (right) | nothing (right) | nothing (right) |
| [2.1.2-pass-toolbar-roving-tabindex](../benchmarks/operated/cases/2-1-2/pass-toolbar-roving-tabindex.html): Formatting toolbar that handles arrow keys but lets Tab leave | pass | nothing (right) | nothing (right) | nothing (right) |
| [2.1.4-fail-inbox-letters-fire-while-typing](../benchmarks/operated/cases/2-1-4/fail-inbox-letters-fire-while-typing.html): Mail shortcuts E, R, J, K that fire even in the search box | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [2.1.4-fail-player-letter-digit-symbol-keys](../benchmarks/operated/cases/2-1-4/fail-player-letter-digit-symbol-keys.html): Podcast player controlled by K, J, L, M, digits and < > | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [2.1.4-fail-task-board-uppercase-shortcuts](../benchmarks/operated/cases/2-1-4/fail-task-board-uppercase-shortcuts.html): Task board with Shift+letter and ? shortcuts | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [2.1.4-pass-inbox-shortcuts-can-be-turned-off](../benchmarks/operated/cases/2-1-4/pass-inbox-shortcuts-can-be-turned-off.html): Mail shortcuts that a setting turns off | pass | nothing (right) | flagged (left open) | flagged (left open) |
| [2.1.4-pass-listbox-type-ahead-on-focus](../benchmarks/operated/cases/2-1-4/pass-listbox-type-ahead-on-focus.html): Country list with letter type-ahead only while it has focus | pass | nothing (right) | nothing (right) | nothing (right) |
| [2.1.4-pass-modifier-key-shortcuts](../benchmarks/operated/cases/2-1-4/pass-modifier-key-shortcuts.html): Compose form with Ctrl+Enter and Ctrl+S shortcuts | pass | nothing (right) | nothing (right) | nothing (right) |
| [2.2.1-fail-extend-warning-only-5-seconds-before-expiry](../benchmarks/operated/cases/2-2-1/fail-extend-warning-only-5-seconds-before-expiry.html): Seat hold can be extended, but the warning comes only 5 seconds before expiry | fail | nothing (**missed**) | nothing (**missed**) | flagged (left open) |
| [2.2.1-fail-script-redirect-after-10-seconds](../benchmarks/operated/cases/2-2-1/fail-script-redirect-after-10-seconds.html): Script redirects to another page after 10 seconds with no way to stop it | fail | nothing (**missed**) | nothing (**missed**) | flagged (left open) |
| [2.2.1-fail-session-ends-after-15-seconds-without-warning](../benchmarks/operated/cases/2-2-1/fail-session-ends-after-15-seconds-without-warning.html): Session ends 15 seconds after load with no warning and no way to extend | fail | nothing (**missed**) | nothing (**missed**) | flagged (left open) |
| [2.2.1-pass-live-auction-countdown-real-time-exception](../benchmarks/operated/cases/2-2-1/pass-live-auction-countdown-real-time-exception.html): Live auction lot closes after a 20 second countdown (real-time exception) | pass | nothing (right) | nothing (right) | nothing (right) |
| [2.2.1-pass-session-warning-with-extend-25-seconds](../benchmarks/operated/cases/2-2-1/pass-session-warning-with-extend-25-seconds.html): Session timeout warns 25 seconds before expiry and can be extended without limit | pass | nothing (right) | nothing (right) | flagged (left open) |
| [2.2.1-pass-sign-out-after-21-hours](../benchmarks/operated/cases/2-2-1/pass-sign-out-after-21-hours.html): Script signs the user out after 21 hours (20 hour exception) | pass | nothing (right) | nothing (right) | nothing (right) |
| [2.2.1-pass-timer-can-be-turned-off-before-starting](../benchmarks/operated/cases/2-2-1/pass-timer-can-be-turned-off-before-starting.html): Quiz time limit can be turned off before the quiz starts | pass | nothing (right) | nothing (right) | nothing (right) |
| [2.2.2-fail-carousel-no-pause](../benchmarks/operated/cases/2-2-2/fail-carousel-no-pause.html): Offers carousel that auto-advances every 4 seconds with no pause | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [2.2.2-fail-live-prices-no-pause](../benchmarks/operated/cases/2-2-2/fail-live-prices-no-pause.html): Share price table that refreshes every 2 seconds with no pause | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [2.2.2-fail-scrolling-news-ticker](../benchmarks/operated/cases/2-2-2/fail-scrolling-news-ticker.html): Headline ticker that scrolls forever with no pause | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [2.2.2-pass-animation-under-five-seconds](../benchmarks/operated/cases/2-2-2/pass-animation-under-five-seconds.html): Delivery van animation that plays once for 3 seconds | pass | nothing (right) | nothing (right) | nothing (right) |
| [2.2.2-pass-carousel-with-pause](../benchmarks/operated/cases/2-2-2/pass-carousel-with-pause.html): Auto-advancing carousel with a Pause button | pass | nothing (right) | flagged (left open) | flagged (left open) |
| [2.2.2-pass-live-prices-with-pause](../benchmarks/operated/cases/2-2-2/pass-live-prices-with-pause.html): Auto-updating price table with a Pause updates button | pass | nothing (right) | flagged (left open) | flagged (left open) |
| [2.3.1-fail-canvas-strobe-white-on-dark](../benchmarks/operated/cases/2-3-1/fail-canvas-strobe-white-on-dark.html): Canvas redraws a full-width lightning strobe about six times a second | fail | nothing (**missed**) | reported (right) | reported (right) |
| [2.3.1-fail-css-animation-large-banner-5-flashes-per-second](../benchmarks/operated/cases/2-3-1/fail-css-animation-large-banner-5-flashes-per-second.html): Large banner flashes black/white five times a second by CSS animation | fail | nothing (**missed**) | reported (right) | reported (right) |
| [2.3.1-fail-script-toggles-large-panel-yellow-navy](../benchmarks/operated/cases/2-3-1/fail-script-toggles-large-panel-yellow-navy.html): Script switches a large panel between yellow and navy every 100 ms | fail | nothing (**missed**) | reported (right) | reported (right) |
| [2.3.1-pass-canvas-low-contrast-flicker](../benchmarks/operated/cases/2-3-1/pass-canvas-low-contrast-flicker.html): Canvas flickers six times a second between two close greys | pass | nothing (right) | asks for a judgment (left open) | asks for a judgment (left open) |
| [2.3.1-pass-css-animation-large-banner-2-flashes-per-second](../benchmarks/operated/cases/2-3-1/pass-css-animation-large-banner-2-flashes-per-second.html): Large banner flashes black/white twice a second by CSS animation | pass | nothing (right) | nothing (right) | nothing (right) |
| [2.3.1-pass-small-indicator-flashes-fast](../benchmarks/operated/cases/2-3-1/pass-small-indicator-flashes-fast.html): A 12 by 12 pixel 'live' dot flashes five times a second | pass | nothing (right) | nothing (right) | nothing (right) |
| [2.3.3-fail-hover-card-zoom-and-tilt-ignores-reduced-motion](../benchmarks/operated/cases/2-3-3/fail-hover-card-zoom-and-tilt-ignores-reduced-motion.html): Cards lift, zoom and tilt on hover or focus with no way to disable it | fail | nothing (**missed**) | nothing (**missed**) | flagged (left open) |
| [2.3.3-fail-parallax-scroll-ignores-reduced-motion](../benchmarks/operated/cases/2-3-3/fail-parallax-scroll-ignores-reduced-motion.html): Parallax layers move with scrolling and cannot be turned off | fail | nothing (**missed**) | nothing (**missed**) | nothing (**missed**) |
| [2.3.3-fail-scroll-reveal-slide-in-ignores-reduced-motion](../benchmarks/operated/cases/2-3-3/fail-scroll-reveal-slide-in-ignores-reduced-motion.html): Sections fly in from the side as they scroll into view, with no way to disable it | fail | nothing (**missed**) | nothing (**missed**) | flagged (left open) |
| [2.3.3-pass-hover-card-zoom-removed-by-media-query](../benchmarks/operated/cases/2-3-3/pass-hover-card-zoom-removed-by-media-query.html): Card hover zoom is removed inside a prefers-reduced-motion media query | pass | nothing (right) | nothing (right) | nothing (right) |
| [2.3.3-pass-hover-colour-fade-is-not-motion](../benchmarks/operated/cases/2-3-3/pass-hover-colour-fade-is-not-motion.html): Cards fade their colours on hover; nothing moves and no reduced-motion rule exists | pass | nothing (right) | nothing (right) | nothing (right) |
| [2.3.3-pass-parallax-scroll-disabled-by-reduced-motion](../benchmarks/operated/cases/2-3-3/pass-parallax-scroll-disabled-by-reduced-motion.html): Parallax layers stop moving when prefers-reduced-motion is set | pass | nothing (right) | nothing (right) | nothing (right) |
| [2.3.3-pass-scroll-reveal-with-on-page-off-switch](../benchmarks/operated/cases/2-3-3/pass-scroll-reveal-with-on-page-off-switch.html): Scroll slide-in ignores prefers-reduced-motion but an on-page checkbox turns it off | pass | nothing (right) | nothing (right) | flagged (left open) |
| [2.4.3-fail-css-reversed-form-order](../benchmarks/operated/cases/2-4-3/fail-css-reversed-form-order.html): Form displayed top to bottom but focused bottom to top | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [2.4.3-fail-dialog-not-adjacent-in-focus-order](../benchmarks/operated/cases/2-4-3/fail-dialog-not-adjacent-in-focus-order.html): Delivery dialog that opens at the end of the focus order | fail | nothing (**missed**) | nothing (**missed**) | nothing (**missed**) |
| [2.4.3-fail-positive-tabindex-checkout](../benchmarks/operated/cases/2-4-3/fail-positive-tabindex-checkout.html): Checkout form whose positive tabindex values scramble the order | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [2.4.3-pass-dialog-moves-focus](../benchmarks/operated/cases/2-4-3/pass-dialog-moves-focus.html): Delivery dialog that receives focus when opened | pass | nothing (right) | nothing (right) | nothing (right) |
| [2.4.3-pass-roving-tabindex-and-skip-target](../benchmarks/operated/cases/2-4-3/pass-roving-tabindex-and-skip-target.html): Tabs with roving tabindex and a skip link target with tabindex=-1 | pass | nothing (right) | nothing (right) | nothing (right) |
| [2.4.3-pass-two-column-natural-order](../benchmarks/operated/cases/2-4-3/pass-two-column-natural-order.html): Two-column contact page with matching DOM and visual order | pass | nothing (right) | flagged (left open) | flagged (left open) |
| [2.4.7-fail-custom-switches-no-focus-style](../benchmarks/operated/cases/2-4-7/fail-custom-switches-no-focus-style.html): Custom toggle switches with no visible focus | fail | nothing (**missed**) | reported (right) | reported (right) |
| [2.4.7-fail-focus-visible-outline-removed](../benchmarks/operated/cases/2-4-7/fail-focus-visible-outline-removed.html): Buttons that show a focus ring for mouse clicks but not for keyboard | fail | nothing (**missed**) | reported (right) | reported (right) |
| [2.4.7-fail-links-outline-removed](../benchmarks/operated/cases/2-4-7/fail-links-outline-removed.html): Article whose links show no focus indicator | fail | nothing (**missed**) | reported (right) | reported (right) |
| [2.4.7-pass-box-shadow-focus-ring](../benchmarks/operated/cases/2-4-7/pass-box-shadow-focus-ring.html): Buttons with a box-shadow focus ring instead of an outline | pass | nothing (right) | nothing (right) | nothing (right) |
| [2.4.7-pass-links-background-change-on-focus](../benchmarks/operated/cases/2-4-7/pass-links-background-change-on-focus.html): Links that invert colours on focus instead of showing an outline | pass | nothing (right) | nothing (right) | nothing (right) |
| [2.4.7-pass-outline-on-focus-visible-only](../benchmarks/operated/cases/2-4-7/pass-outline-on-focus-visible-only.html): Switches and links that show an outline only for keyboard focus | pass | nothing (right) | nothing (right) | nothing (right) |
| [2.4.11-fail-fixed-basket-bar-covers-items](../benchmarks/operated/cases/2-4-11/fail-fixed-basket-bar-covers-items.html): Fixed basket bar hides the products behind it | fail | nothing (**missed**) | reported (right) | reported (right) |
| [2.4.11-fail-fixed-summary-panel-covers-column](../benchmarks/operated/cases/2-4-11/fail-fixed-summary-panel-covers-column.html): Fixed booking summary panel covers the Extras checkboxes | fail | nothing (**missed**) | reported (right) | reported (right) |
| [2.4.11-fail-tall-fixed-header-covers-items](../benchmarks/operated/cases/2-4-11/fail-tall-fixed-header-covers-items.html): Tall fixed header hides items when moving focus backwards | fail | nothing (**missed**) | reported (right) | reported (right) |
| [2.4.11-pass-fixed-bar-with-scroll-padding](../benchmarks/operated/cases/2-4-11/pass-fixed-bar-with-scroll-padding.html): Fixed basket bar with scroll-padding that keeps focus clear of it | pass | nothing (right) | nothing (right) | nothing (right) |
| [2.4.11-pass-short-sticky-header-partial-cover](../benchmarks/operated/cases/2-4-11/pass-short-sticky-header-partial-cover.html): 40 px sticky header can only partly cover the 96 px class cards | pass | nothing (right) | nothing (right) | nothing (right) |
| [2.4.11-pass-sticky-summary-in-own-column](../benchmarks/operated/cases/2-4-11/pass-sticky-summary-in-own-column.html): Booking summary that sticks within its own grid column | pass | nothing (right) | nothing (right) | nothing (right) |
| [2.5.1-fail-pinch-only-floor-plan](../benchmarks/operated/cases/2-5-1/fail-pinch-only-floor-plan.html): Floor plan that zooms only with a two-finger pinch | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [2.5.1-fail-swipe-only-photo-gallery](../benchmarks/operated/cases/2-5-1/fail-swipe-only-photo-gallery.html): Property photo gallery changed only by swiping | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [2.5.1-fail-swipe-to-archive-only](../benchmarks/operated/cases/2-5-1/fail-swipe-to-archive-only.html): Notifications archived only by swiping left | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [2.5.1-pass-pinch-floor-plan-with-zoom-buttons](../benchmarks/operated/cases/2-5-1/pass-pinch-floor-plan-with-zoom-buttons.html): Pinch-zoom floor plan with Zoom in and Zoom out buttons | pass | nothing (right) | flagged (left open) | flagged (left open) |
| [2.5.1-pass-swipe-gallery-with-buttons](../benchmarks/operated/cases/2-5-1/pass-swipe-gallery-with-buttons.html): Swipeable photo gallery with Previous and Next buttons | pass | nothing (right) | flagged (left open) | flagged (left open) |
| [2.5.1-pass-swipe-list-with-archive-buttons](../benchmarks/operated/cases/2-5-1/pass-swipe-list-with-archive-buttons.html): Swipe-to-archive notifications that also have Archive buttons | pass | nothing (right) | flagged (left open) | flagged (left open) |
| [2.5.2-fail-delete-on-pointerdown](../benchmarks/operated/cases/2-5-2/fail-delete-on-pointerdown.html): File Delete buttons that act on pointerdown | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [2.5.2-fail-place-order-on-mousedown](../benchmarks/operated/cases/2-5-2/fail-place-order-on-mousedown.html): Place order button that charges the card on mousedown | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [2.5.2-fail-send-on-pointerdown](../benchmarks/operated/cases/2-5-2/fail-send-on-pointerdown.html): Message Send button that sends on pointerdown | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [2.5.2-pass-hold-to-show-password-up-reversal](../benchmarks/operated/cases/2-5-2/pass-hold-to-show-password-up-reversal.html): Hold-to-show password button that reverses on release | pass | nothing (right) | flagged (left open) | flagged (left open) |
| [2.5.2-pass-piano-keys-essential](../benchmarks/operated/cases/2-5-2/pass-piano-keys-essential.html): Piano keyboard that plays notes on pointerdown | pass | nothing (right) | flagged (left open) | flagged (left open) |
| [2.5.2-pass-pointerdown-for-pressed-style-only](../benchmarks/operated/cases/2-5-2/pass-pointerdown-for-pressed-style-only.html): Delete buttons with pressed styling on pointerdown and action on click | pass | nothing (right) | flagged (left open) | flagged (left open) |
| [2.5.7-fail-kanban-drag-only](../benchmarks/operated/cases/2-5-7/fail-kanban-drag-only.html): Task board where cards move between columns only by dragging | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [2.5.7-fail-playlist-reorder-drag-only](../benchmarks/operated/cases/2-5-7/fail-playlist-reorder-drag-only.html): Playlist reordered only by dragging a handle | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [2.5.7-fail-price-slider-thumb-drag-only](../benchmarks/operated/cases/2-5-7/fail-price-slider-thumb-drag-only.html): Price slider that changes only by dragging its thumb | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [2.5.7-pass-kanban-drag-with-move-menu](../benchmarks/operated/cases/2-5-7/pass-kanban-drag-with-move-menu.html): Draggable task cards that also have a Move to menu | pass | nothing (right) | nothing (right) | nothing (right) |
| [2.5.7-pass-playlist-reorder-with-buttons](../benchmarks/operated/cases/2-5-7/pass-playlist-reorder-with-buttons.html): Playlist with drag handles and Move up / Move down buttons | pass | nothing (right) | flagged (left open) | flagged (left open) |
| [2.5.7-pass-price-slider-track-click-and-buttons](../benchmarks/operated/cases/2-5-7/pass-price-slider-track-click-and-buttons.html): Price slider that also responds to track clicks and step buttons | pass | nothing (right) | flagged (left open) | flagged (left open) |
| [2.5.8-fail-cramped-pagination-links](../benchmarks/operated/cases/2-5-8/fail-cramped-pagination-links.html): Pagination with 18 px page links 2 px apart | fail | nothing (**missed**) | reported (right) | reported (right) |
| [2.5.8-fail-small-adjacent-rating-stars](../benchmarks/operated/cases/2-5-8/fail-small-adjacent-rating-stars.html): Star rating whose 18 px stars touch each other | fail | nothing (**missed**) | reported (right) | reported (right) |
| [2.5.8-fail-tiny-toolbar-buttons](../benchmarks/operated/cases/2-5-8/fail-tiny-toolbar-buttons.html): Formatting toolbar with 16 px buttons 2 px apart | fail | nothing (**missed**) | reported (right) | reported (right) |
| [2.5.8-pass-inline-links-in-text](../benchmarks/operated/cases/2-5-8/pass-inline-links-in-text.html): Help page with links inside sentences | pass | nothing (right) | nothing (right) | nothing (right) |
| [2.5.8-pass-native-checkboxes-user-agent-size](../benchmarks/operated/cases/2-5-8/pass-native-checkboxes-user-agent-size.html): Unstyled native checkboxes at the browser's default size | pass | nothing (right) | nothing (right) | nothing (right) |
| [2.5.8-pass-small-toolbar-buttons-spaced](../benchmarks/operated/cases/2-5-8/pass-small-toolbar-buttons-spaced.html): 20 px toolbar buttons with 8 px between them | pass | nothing (right) | nothing (right) | nothing (right) |
| [3.2.1-fail-focus-opens-modal-dialog](../benchmarks/operated/cases/3-2-1/fail-focus-opens-modal-dialog.html): Help link that opens a modal dialog as soon as it is focused | fail | nothing (**missed**) | reported (right) | reported (right) |
| [3.2.1-fail-form-submits-when-field-focused](../benchmarks/operated/cases/3-2-1/fail-form-submits-when-field-focused.html): Registration form that submits when the last field gets focus | fail | nothing (**missed**) | reported (right) | reported (right) |
| [3.2.1-fail-section-link-navigates-on-focus](../benchmarks/operated/cases/3-2-1/fail-section-link-navigates-on-focus.html): Report section links that navigate when they receive focus | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [3.2.1-pass-combobox-suggestions-on-focus](../benchmarks/operated/cases/3-2-1/pass-combobox-suggestions-on-focus.html): Station field that lists recent stations when focused | pass | nothing (right) | nothing (right) | nothing (right) |
| [3.2.1-pass-hint-shown-on-focus](../benchmarks/operated/cases/3-2-1/pass-hint-shown-on-focus.html): Form fields that show a help hint when focused | pass | nothing (right) | nothing (right) | nothing (right) |
| [3.2.1-pass-tabs-activate-on-focus](../benchmarks/operated/cases/3-2-1/pass-tabs-activate-on-focus.html): Product tabs that show their panel when focused | pass | nothing (right) | nothing (right) | nothing (right) |
| [3.2.2-fail-country-select-reloads-page](../benchmarks/operated/cases/3-2-2/fail-country-select-reloads-page.html): Country selector that reloads the page as soon as it changes | fail | nothing (**missed**) | reported (right) | reported (right) |
| [3.2.2-fail-delivery-radio-advances-step](../benchmarks/operated/cases/3-2-2/fail-delivery-radio-advances-step.html): Delivery option radios that jump to the payment step | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [3.2.2-fail-payment-submits-on-last-digit](../benchmarks/operated/cases/3-2-2/fail-payment-submits-on-last-digit.html): Payment form that submits when the security code is complete | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [3.2.2-pass-country-select-advised-beforehand](../benchmarks/operated/cases/3-2-2/pass-country-select-advised-beforehand.html): Country selector that warns before the control that it reloads the page | pass | nothing (right) | flagged (left open) | flagged (left open) |
| [3.2.2-pass-country-select-with-button](../benchmarks/operated/cases/3-2-2/pass-country-select-with-button.html): Country selector that only applies when its button is pressed | pass | nothing (right) | nothing (right) | nothing (right) |
| [3.2.2-pass-filter-select-updates-list](../benchmarks/operated/cases/3-2-2/pass-filter-select-updates-list.html): Event filter that updates the list in place | pass | nothing (right) | nothing (right) | nothing (right) |
| [3.3.1-fail-error-icon-without-text-on-blur](../benchmarks/operated/cases/3-3-1/fail-error-icon-without-text-on-blur.html): Warning icon with no text appears beside a field when it is left | fail | nothing (**missed**) | nothing (**missed**) | flagged (left open) |
| [3.3.1-fail-error-shown-by-colour-only](../benchmarks/operated/cases/3-3-1/fail-error-shown-by-colour-only.html): Invalid fields are marked only by a red border | fail | nothing (**missed**) | nothing (**missed**) | flagged (left open) |
| [3.3.1-fail-generic-message-field-not-identified](../benchmarks/operated/cases/3-3-1/fail-generic-message-field-not-identified.html): Only a generic failure message, the field in error is not identified | fail | nothing (**missed**) | nothing (**missed**) | flagged (left open) |
| [3.3.1-pass-blur-error-text-in-alert-with-red-border](../benchmarks/operated/cases/3-3-1/pass-blur-error-text-in-alert-with-red-border.html): Leaving an invalid field shows a red border plus a text message in a role=alert region | pass | nothing (right) | nothing (right) | asks for a judgment (left open) |
| [3.3.1-pass-error-summary-with-links-to-fields](../benchmarks/operated/cases/3-3-1/pass-error-summary-with-links-to-fields.html): Error summary at the top lists each field and its error as links | pass | nothing (right) | nothing (right) | flagged (left open) |
| [3.3.1-pass-text-errors-tied-with-aria-describedby](../benchmarks/operated/cases/3-3-1/pass-text-errors-tied-with-aria-describedby.html): Each invalid field gets a text error linked with aria-describedby | pass | nothing (right) | nothing (right) | asks for a judgment (left open) |
| [3.3.3-fail-email-format-error-without-suggestion](../benchmarks/operated/cases/3-3-3/fail-email-format-error-without-suggestion.html): Malformed email address rejected with 'not valid' only (disputed) | fail | nothing (**missed**) | nothing (**missed**) | asks for a judgment (left open) |
| [3.3.3-fail-quantity-range-not-suggested](../benchmarks/operated/cases/3-3-3/fail-quantity-range-not-suggested.html): Out-of-range quantity rejected without saying the allowed range | fail | nothing (**missed**) | nothing (**missed**) | asks for a judgment (left open) |
| [3.3.3-fail-unavailable-time-without-alternatives](../benchmarks/operated/cases/3-3-3/fail-unavailable-time-without-alternatives.html): Time outside collection hours rejected without saying which hours are available | fail | nothing (**missed**) | nothing (**missed**) | asks for a judgment (left open) |
| [3.3.3-pass-date-error-gives-format-and-example](../benchmarks/operated/cases/3-3-3/pass-date-error-gives-format-and-example.html): Date error explains the expected format with an example | pass | nothing (right) | nothing (right) | asks for a judgment (left open) |
| [3.3.3-pass-quantity-range-suggested](../benchmarks/operated/cases/3-3-3/pass-quantity-range-suggested.html): Out-of-range quantity error states the allowed range | pass | nothing (right) | nothing (right) | asks for a judgment (left open) |
| [3.3.3-pass-sign-in-failure-withholds-hint-for-security](../benchmarks/operated/cases/3-3-3/pass-sign-in-failure-withholds-hint-for-security.html): Failed sign-in does not say which credential is wrong (security exception) | pass | nothing (right) | nothing (right) | asks for a judgment (left open) |
| [3.3.4-fail-bank-transfer-sent-immediately](../benchmarks/operated/cases/3-3-4/fail-bank-transfer-sent-immediately.html): Bank payment is sent on a single submit with no check, review or undo | fail | nothing (**missed**) | nothing (**missed**) | asks for a judgment (left open) |
| [3.3.4-fail-saved-address-deleted-on-one-click](../benchmarks/operated/cases/3-3-4/fail-saved-address-deleted-on-one-click.html): Stored address is deleted permanently by one click with no confirmation or undo | fail | nothing (**missed**) | asks for a judgment (left open) | asks for a judgment (left open) |
| [3.3.4-fail-test-answers-submitted-with-no-review](../benchmarks/operated/cases/3-3-4/fail-test-answers-submitted-with-no-review.html): Test responses are recorded finally on one click, even when unanswered | fail | nothing (**missed**) | asks for a judgment (left open) | asks for a judgment (left open) |
| [3.3.4-pass-bank-transfer-review-and-confirm-step](../benchmarks/operated/cases/3-3-4/pass-bank-transfer-review-and-confirm-step.html): Bank payment has a review step with Change and Confirm before it is sent | pass | nothing (right) | nothing (right) | asks for a judgment (left open) |
| [3.3.4-pass-saved-address-delete-can-be-restored](../benchmarks/operated/cases/3-3-4/pass-saved-address-delete-can-be-restored.html): Deleted address moves to a 'Recently deleted' list where it can be restored | pass | nothing (right) | asks for a judgment (left open) | asks for a judgment (left open) |
| [3.3.4-pass-test-answers-confirm-dialog-before-submit](../benchmarks/operated/cases/3-3-4/pass-test-answers-confirm-dialog-before-submit.html): Test responses are shown in a confirmation dialog before final submission | pass | nothing (right) | asks for a judgment (left open) | asks for a judgment (left open) |
| [3.3.8-fail-arithmetic-security-check](../benchmarks/operated/cases/3-3-8/fail-arithmetic-security-check.html): Sign-in form with an arithmetic puzzle | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [3.3.8-fail-memorable-word-characters](../benchmarks/operated/cases/3-3-8/fail-memorable-word-characters.html): Sign-in step asking for the 2nd, 5th and 7th characters of a memorable word (disputed) | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [3.3.8-fail-password-paste-blocked](../benchmarks/operated/cases/3-3-8/fail-password-paste-blocked.html): Sign-in form that blocks pasting into the password field | fail | nothing (**missed**) | reported (right) | reported (right) |
| [3.3.8-pass-email-link-sign-in](../benchmarks/operated/cases/3-3-8/pass-email-link-sign-in.html): Passwordless sign-in by emailed link | pass | nothing (right) | nothing (right) | nothing (right) |
| [3.3.8-pass-password-allows-paste-and-autofill](../benchmarks/operated/cases/3-3-8/pass-password-allows-paste-and-autofill.html): Username and password form that allows paste and password managers | pass | nothing (right) | nothing (right) | nothing (right) |
| [3.3.8-pass-split-code-with-paste](../benchmarks/operated/cases/3-3-8/pass-split-code-with-paste.html): Six-box one-time code entry that accepts paste and autofill | pass | nothing (right) | nothing (right) | nothing (right) |
| [4.1.2-fail-dialog-icon-buttons-without-names](../benchmarks/operated/cases/4-1-2-opened/fail-dialog-icon-buttons-without-names.html): Dialog opened by a button contains icon-only buttons with no accessible name | fail | nothing (**missed**) | nothing (**missed**) | reported (right) |
| [4.1.2-fail-opened-menu-items-are-divs-without-role](../benchmarks/operated/cases/4-1-2-opened/fail-opened-menu-items-are-divs-without-role.html): Menu opened by a button is built from focusable divs with no role | fail | nothing (**missed**) | nothing (**missed**) | flagged (left open) |
| [4.1.2-fail-opened-switches-state-not-exposed](../benchmarks/operated/cases/4-1-2-opened/fail-opened-switches-state-not-exposed.html): Switches in a panel opened by a button never update aria-checked | fail | nothing (**missed**) | nothing (**missed**) | nothing (**missed**) |
| [4.1.2-pass-dialog-icon-buttons-named](../benchmarks/operated/cases/4-1-2-opened/pass-dialog-icon-buttons-named.html): Dialog opened by a button contains icon-only buttons named with aria-label and hidden text | pass | nothing (right) | nothing (right) | nothing (right) |
| [4.1.2-pass-opened-list-of-native-buttons-without-menu-roles](../benchmarks/operated/cases/4-1-2-opened/pass-opened-list-of-native-buttons-without-menu-roles.html): Disclosure opened by a button contains native buttons in a list, with no ARIA menu roles | pass | nothing (right) | nothing (right) | nothing (right) |
| [4.1.2-pass-opened-switches-state-updated](../benchmarks/operated/cases/4-1-2-opened/pass-opened-switches-state-updated.html): Switches in a panel opened by a button keep aria-checked in step with the visual state | pass | nothing (right) | nothing (right) | nothing (right) |
| [4.1.3-fail-basket-message-in-plain-div](../benchmarks/operated/cases/4-1-3/fail-basket-message-in-plain-div.html): 'Added to basket' message is written into a plain div | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [4.1.3-fail-export-progress-with-aria-live-off](../benchmarks/operated/cases/4-1-3/fail-export-progress-with-aria-live-off.html): Export progress and completion messages sit in an element with aria-live=off | fail | nothing (**missed**) | flagged (left open) | flagged (left open) |
| [4.1.3-fail-result-count-updated-in-plain-paragraph](../benchmarks/operated/cases/4-1-3/fail-result-count-updated-in-plain-paragraph.html): Number of filter results is updated in a paragraph with no role or live property | fail | nothing (**missed**) | asks for a judgment (left open) | flagged (left open) |
| [4.1.3-pass-basket-message-in-role-status](../benchmarks/operated/cases/4-1-3/pass-basket-message-in-role-status.html): 'Added to basket' message is written into an existing role=status region | pass | nothing (right) | asks for a judgment (left open) | asks for a judgment (left open) |
| [4.1.3-pass-calculated-price-in-output-element](../benchmarks/operated/cases/4-1-3/pass-calculated-price-in-output-element.html): Calculated result is written into an output element (implicit status role) | pass | nothing (right) | asks for a judgment (left open) | flagged (left open) |
| [4.1.3-pass-confirmation-receives-focus-no-live-region](../benchmarks/operated/cases/4-1-3/pass-confirmation-receives-focus-no-live-region.html): Confirmation replaces the form and receives focus; no live region is used | pass | nothing (right) | asks for a judgment (left open) | asks for a judgment (left open) |
| [4.1.3-pass-result-count-in-aria-live-polite-paragraph](../benchmarks/operated/cases/4-1-3/pass-result-count-in-aria-live-polite-paragraph.html): Number of filter results is in a paragraph with aria-live=polite and no role | pass | nothing (right) | asks for a judgment (left open) | asks for a judgment (left open) |

## Reproduce

```sh
npm run benchmark:operated
```
