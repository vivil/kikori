# Product

English | [日本語](PRODUCT.ja.md)

This page says who kikori is for, what it aims at, what it does not do, and what 1.0.0 means. For what each tool checks and how to run it, see the [README](../README.md).

## Who it is for

kikori is an MCP server that checks web pages against the WCAG success criteria in a real browser. It serves two readers at once:

- **A coding agent** that builds or fixes a page. It needs the success criterion, the element and the reason, in a form it can act on.
- **The person who asked the agent**. They need to know what failed, what still has to be looked at, and what was not checked at all.

kikori checks pages in a desktop browser. [kikori-mobile](../packages/mobile/README.md) runs the shared checks in a browser on an Android device.

## What it aims at

- **Check by operating the page.** Many criteria cannot be decided from the markup alone. kikori narrows the viewport, moves focus, hovers, presses keys and compares what happened.
- **Answer for every criterion.** `audit_page` gives each success criterion up to the target level a status, including the ones that nobody has checked yet.
- **Leave meaning to a judgment, with evidence.** Whether a text alternative fits an image cannot be measured. kikori collects the material and lets the calling model or a person decide. A judged failure has to name the evidence it relies on.
- **Be safe to hand to an agent.** A person decides at startup which hosts may be opened. The agent cannot widen that range. See [SECURITY.md](SECURITY.md).

## How it decides

These rules come first when a check is added or changed.

1. **Do not fail a good page.** A failure (`fail`) is reported only when everything needed to call it one was confirmed. When something is left in doubt, such as an exception that may apply, the result is a review item (`review`).
2. **Base every check on the standard.** The grounds are the text of WCAG, its Understanding documents and failure techniques, the ACT Rules and the ARIA specifications. A check is not fitted to one test case.
3. **Say what was not checked.** A criterion that kikori did not look at is `not_checked`. A part that was left out is written in `note`. Finding nothing is not presented as passing.
4. **Do not claim conformance.** The best verdict is `no_failure_found`: no failure was found within what was checked and judged. It is not proof of conformance. A person has to verify with assistive technology before making a claim.

The first rule has a cost: some real failures come back as review items. kikori accepts that, because an agent may rewrite a good page to satisfy a false failure.

[Reading audit_page](../README.md#reading-audit_page) explains every status, and [Accuracy](../README.md#accuracy) gives the measured results with their date and version.

## What it does not do

- It does not certify a page or a site, and it does not replace an audit by a person.
- It does not run a screen reader or other assistive technology, so it does not show how a page is actually read out.
- It does not change the audited page's source. The agent or a person makes the fix.
- It does not check native apps. kikori-mobile checks web pages in a browser on the device.
- It does not explore a site on its own beyond the limits in the README. For example, `audit_site` never submits a form.

## What 1.0.0 means

1.0.0 is about stability. It does not mean that every criterion can be checked automatically.

- **Compatibility.** From 1.0.0 on, the names and shapes listed under [Compatibility](../README.md#compatibility) change only with a new major version. What the checks find can still change in any version.
- **Old option names end.** The options and environment variables that were renamed, such as `--keep-evidence`, and the form `--experimental states`, are accepted before 1.0.0 with a notice. From 1.0.0 on, using one stops the server at startup, and the error gives the new name.
- **Experimental checks stay outside the promise.** They can still change or go away without notice. The README lists the [conditions](../README.md#experimental-checks) a check has to meet before it runs by default.

kikori-mobile has its own version number and stays at 0.x for now. kikori reaching 1.0.0 does not make kikori-mobile stable. kikori-mobile drops the same old names in a 0.x version released after kikori 1.0.0.

Ideas for later work are in the [roadmap](../README.md#roadmap). They are not commitments, and they are not conditions for 1.0.0.
