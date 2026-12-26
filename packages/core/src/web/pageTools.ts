import type { Frame, Page } from "playwright";
import { installBoxes } from "./boxes.js";
import { installDom } from "./dom.js";
import { installHelpers } from "./helpers.js";
import { installReaders } from "./readers.js";
import { installSecretRules } from "./secrets.js";

/** ページの中で使う共通の関数を入れる。あとのものは前のものを使うので、この順に入れる。 */
export async function installPageTools(target: Page | Frame): Promise<void> {
  for (const install of [installSecretRules, installDom, installBoxes, installHelpers, installReaders]) await target.evaluate(install);
}
