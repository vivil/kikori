import act from "./data/act.json";
import statuses from "./data/statuses.json";

// Set these three by hand when the model judges the ACT rules again. kikori's result file holds none of them.
/** The day the model made its judgments. `act.generated` is the day the automatic checks were run. */
const JUDGED = "2026-12-24";
/** How many of the ACT rules need the model's judgment. */
const JUDGED_RULES = 20;
/** The kikori version whose material the model judged, so that a new release does not claim material it was not judged from. */
const MATERIAL_CHECKED = "0.14.0";

/**
 * Numbers that any text in src/locales/ can name, as in {{expected}}, without the component passing them.
 * They come from kikori's own result files: see scripts/import-data.mjs.
 */
export const FACTS = {
  /** The version and the day of the ACT measurement. */
  kikori: act.kikori,
  axeCore: act.axeCore,
  actDate: act.generated,
  rules: act.rules,
  expected: act.expectedFailures,
  judged: JUDGED,
  judgedRules: JUDGED_RULES,
  materialChecked: MATERIAL_CHECKED,
  /** How many success criteria an audit at level AA returns, and the audit the woodpile shows. */
  criteria: statuses.en.length,
  exampleVersion: statuses.kikori,
  exampleDate: statuses.generated,
};
