# kikori core

Source shared by the packages in this repository. It is not published on its own: each package compiles these files into its own output.

It holds what both platforms use:

- the catalogue of WCAG success criteria (`criteria.ts`),
- the types of findings and check results (`types.ts`),
- the per-criterion summary and the way judgments are applied (`summary.ts`),
- the language of messages (`i18n.ts`),
- the core version (`version.ts`),
- the checks that run on a browser page, the restrictions a page is opened under, and the tool definitions (`web/`).

## Rules

- The core checks a page it is given. It does not launch a browser, talk to a device or read platform-specific settings. Each package supplies its browser through `Platform` (`web/page.ts`).
- Nothing here may know which platform it runs on. What differs between platforms is passed in by the package.
- Lists that depend on what a platform can gather evidence for, such as the criteria that always need a judgment, reach the summary as arguments (`PlatformRules` in `summary.ts`), not as constants inside it. Today there are four: `ALWAYS_JUDGED` in `web/evidence.ts`, and `ALWAYS_SATISFIED`, `PASS_CAVEATS` and `MANUAL_REASONS` in `web/checks/audit.ts`. `web/checks/audit.ts` passes all four in for every package.
- Raise `CORE_VERSION` when the catalogue, the statuses, the way judgments are applied or what the page checks do changes. Every package reports it in its results, so a result shows which core produced it. When the behaviour of the core changes, release the packages in the same cycle.
