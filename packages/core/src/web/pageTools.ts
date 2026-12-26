import type { Frame, Page } from "playwright";
import { installBoxes } from "./boxes.js";
import { installDom } from "./dom.js";
import { installGeometry } from "./geometry.js";
import { installHelpers } from "./helpers.js";
import { installUrls } from "./pageUrls.js";
import { installReaders } from "./readers.js";
import { installSecretRules } from "./secrets.js";
import { installSettle } from "./settle.js";

/** ページの中で使う共通の関数を入れる。あとのものは前のものを使うので、この順に入れる。 */
export async function installPageTools(target: Page | Frame): Promise<void> {
  for (const install of [installSecretRules, installGeometry, installUrls, installSettle, installDom, installBoxes, installHelpers, installReaders]) await target.evaluate(install);
}
