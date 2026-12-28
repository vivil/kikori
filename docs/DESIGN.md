# Design

English | [日本語](DESIGN.ja.md)

This page describes how the code is divided and the shared mechanisms that every check goes through. It is about software design, not visual design. The aims behind it are in [PRODUCT.md](PRODUCT.md), and the behaviour and limits of each check are in the [README](../README.md#how-the-checks-work-and-their-limits).

## The parts

| Location | Role |
|---|---|
| `packages/core` | The checks, the criteria, the statuses, the restrictions a page is opened under and the tool definitions |
| `src` | kikori, the desktop version: launches Chromium, handles `file` URLs, reads startup options, installs the browser and serves the skill |
| `packages/mobile` | kikori-mobile: finds the browser on an Android device over `adb`, puts a proxy in front of it and reads its own startup options |

The core is not published on its own. Each package compiles it into its own output. Two rules keep the parts separate:

- **The core does not know its platform.** It neither launches a browser nor talks to a device. Each package passes in a `Platform` (`packages/core/src/web/page.ts`), which opens the browser, says whether `file` URLs work and lists the tools that cannot be used, with the reasons.
- **A tool a platform cannot support is left out openly.** It is not registered, `audit_page` skips it, and the result says what was not covered.

`CORE_VERSION` (`packages/core/src/version.ts`) is part of every audit result, so a result shows which core produced it. The [core README](../packages/core/README.md) says when to raise it.

## What happens in a call

1. `tools.ts` receives the call and starts collecting the values to mask for this call.
2. The check opens the page through `withPage` (`page.ts`). This is the one place that applies the host restrictions, loads a login state and sets the time limit. Each call to `withPage` opens a browser context of its own and closes it afterwards, so checks do not share cookies or focus.
3. The check reads or operates the page and returns findings, the criteria it checked, and what it left out.
4. `audit_page` combines the results of the checks and any supplied judgments into one status for each criterion (`summary.ts`).
5. The response passes through the masking step and goes back to the client.

If one check fails inside the page or runs out of time, the others are kept. The result lists the unfinished check, and the verdict cannot be `no_failure_found`.

## Shared mechanisms

Each of the following questions is answered in one place. When checks answered them separately, the same page could get different answers. A new check uses these mechanisms and does not write its own.

### Failures need evidence

**Where:** `packages/core/src/findings.ts`

A check creates a failure only through `failure()` or `failOrReview()`, and passes in what it confirmed. If any item is missing, false or could not be read, the finding becomes a review item. A failure written by hand does not pass the type check.

This confirms that evidence was given. It cannot tell whether the evidence is right, so each check still needs tests on good pages.

### Text and names

**Where:** `packages/core/src/web/readers.ts`

Text on the page and the accessible names of elements are read by one set of functions. They follow the page as it is drawn, including open shadow roots and slots, so a component gives the same answer as plain HTML. When a name cannot be settled, the reason is returned with it, and a check that relies on the name asks for review.

`closedRoots.ts` finds out whether a closed shadow root holds text or controls. Its content is not used in the result. It only keeps a check from failing something because the content could not be seen.

### Where an element is, and whether it can be seen

**Where:** `packages/core/src/web/dom.ts` and `boxes.ts`

`dom.ts` walks from an element to its parent and children the way the page is drawn, through open shadow roots and slots. `boxes.ts` uses those walks to decide whether an element is visible, cut off by a box around it, covered, or unusable because of `inert`. A part inside a component gets the same answer as one in plain HTML.

Both run inside the page. `pageTools.ts` installs them with the other shared functions, in the order in which they depend on each other.

### Comparing screenshots

**Where:** `packages/core/src/web/pixels.ts`

Relative luminance and the comparison of two screenshots are written here. A page may be moving while it is compared, so a change counts only when it is absent from every shot without focus and present in every shot with it. The functions take plain pixel data and are tested without a browser.

### Distances and areas

**Where:** `packages/core/src/web/geometry.ts`

A check collects the boxes of elements in the page. Whether two targets are too close, how large a focus indicator has to be, and whether text belongs to a field are then calculated here. The calculations do not read the page, so good and bad examples at the exact limit are tested without a browser.

### Addresses and waiting

**Where:** `packages/core/src/web/pageUrls.ts` and `settle.ts`

`pageUrls.ts` decides whether two URLs are the same document or the same screen. A route such as `#/settings` is a screen of its own, and a link to a heading is not. `settle.ts` waits for a layout or an animation to come to rest, and always has a limit.

### What was not looked at

**Where:** `packages/core/src/web/scope.ts`

A check that stops at a limit records which criteria it could not finish. Those criteria then leave the list of what was checked, and the result says why. Doing both in one call keeps a check from counting as finished what it only started.

### What caused a change

**Where:** `packages/core/src/web/causes.ts`

Something that changes right after an action was not always caused by it. A timer may have fired at the same moment. kikori records which event was being handled when the change happened, and follows that event through promises and timers of up to one second.

When the event is unknown, the action is not blamed. The check compares with the page left alone, or repeats the action, and sees whether the same thing happens.

### What leaves kikori

**Where:** `packages/core/src/web/redact.ts`

Checks work with real URLs and HTML. Values that may be secret are masked at the exit: in results, errors, progress messages and the manifest of a kept record. A new check is covered without extra code. What is masked, and what is not, is described in [SECURITY.md](SECURITY.md#values-that-are-masked).

### Evidence for judgments

**Where:** `packages/core/src/web/evidence.ts` and `evidenceIds.ts`

`collect_evidence` gives every piece of material an ID made from its content. A judged failure has to name these IDs, and the audit collects the material again to look them up in the page as it is now. If the material is gone or its content changed, the judgment becomes a review item.

## How the mechanisms are kept in place

| Test | What it guards |
|---|---|
| `test/findings.test.ts` | Failures come only from `findings.ts` and only with evidence |
| `test/reader-guard.test.ts` | Checks do not read text, names, parents or visibility directly. Exceptions are listed with a reason |
| `test/reader-table.test.ts` | Ways of writing text × checks: each gives the same result as plain HTML |
| `test/enclosure-table.test.ts` | A table of kinds of enclosure by check. An element that is cut off or inert is treated the same in every check |
| `test/boxes.test.ts` | The rules of `boxes.ts`, one by one |
| `test/pixels.test.ts` | Screenshot comparison on small made-up images, including moving ones |
| `test/geometry.test.ts` | Distances and areas on both sides of each limit |
| `test/page-urls.test.ts` | Which addresses are the same document and which are the same screen |
| `test/scope.test.ts` | A criterion that was cut short is not in the list of what was checked |
| `test/shadow-targets.test.ts` | Controls and fields inside components, in pairs of good and bad examples |
| `test/cause-table.test.ts` | Kinds of cause × checks: only changes caused by the action are blamed on it |
| `test/output-boundary.test.ts` | Kinds of secret × tools: none of the listed values appears in a response |

When a bug of one of these kinds is found, add a row or a column to its table first, and then fix the shared mechanism. That fixes the other checks too.

Other tests are named after the check they call, such as `reflow.test.ts` or `focus-visible.test.ts`. Where `<check>.test.ts` tests the check as a tool, `<check>-cases.test.ts` holds the pages that were once judged wrongly. Functions that several test files use are in `test/helpers/`.

## Adding or changing a check

1. Start from the success criterion, its Understanding document and its exceptions.
2. Decide what has to be confirmed for a failure. Everything short of that is a review item.
3. Use the shared mechanisms above.
4. Return what was not looked at, so that finding nothing does not read as passing.
5. Add pages that meet the criterion to the tests, as well as pages that fail it.
6. If the behaviour of the core changes, raise `CORE_VERSION`.

A check that is new or acts on the page in a new way starts as an [experimental check](../README.md#experimental-checks). The relations between criteria are recorded in [criteria-implications.md](criteria-implications.md).

## Decisions with a cost

- **No proxy for network restrictions on the desktop.** Requests are checked through the browser's own interception. A few kinds of traffic get past it, and they are listed in [SECURITY.md](SECURITY.md#limits-of-the-restriction). A proxy in front of the browser would close them, but kikori would then stop working where all internet access has to go through another proxy.
- **Many page loads.** Checks open the page separately, so that one check does not disturb the next. An audit takes longer because of it.
- **A proxy for the device connection.** kikori-mobile connects to a browser that is in everyday use. Its proxy (`packages/mobile/src/device/proxy.ts`) passes only traffic that belongs to the context made for the check. It protects the open tabs and cookies, and it does not enforce the host restrictions.
