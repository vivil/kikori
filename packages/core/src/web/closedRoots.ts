import type { Page } from "playwright";

/** 閉じた shadow root を持つ要素のうち、中に文字や部品があるもの。中の内容は、判定にも結果にも使わない。 */
export interface ClosedRoots {
  /** 中に文字か数字があるもの */
  text: Set<Element>;
  /** 中に、ブラウザ標準の部品 (リンク、ボタン、入力欄など) があるもの */
  controls: Set<Element>;
}

declare global {
  interface Window {
    /** rereadWithClosedRoots が、渡された処理の間だけ置く。読めなかったときは、置かない。 */
    __kikoriClosedRoots?: ClosedRoots;
  }
}

interface DomNode {
  nodeType: number;
  nodeName: string;
  nodeValue: string;
  backendNodeId: number;
  attributes?: string[];
  children?: DomNode[];
  shadowRoots?: (DomNode & { shadowRootType?: string })[];
}

const NOT_TEXT = new Set(["STYLE", "SCRIPT", "NOSCRIPT", "TEMPLATE"]);
const CONTROLS = new Set(["BUTTON", "INPUT", "SELECT", "TEXTAREA", "SUMMARY"]);

/**
 * 閉じた shadow root に、文字や部品があるかを調べる。あれば window.__kikoriClosedRoots に置いて run をもう一度実行し、その結果を返す。なければ first を返す。
 * 不適合が見つかったときにだけ呼ぶ。文書の木をすべて読むので、どのページでも行うと遅くなる。
 *
 * 閉じた shadow root は、ページの中からは見えない (shadowRoot が null になる)。中に文字があるのに、無いものとして不適合にしないために使う。
 * 見えているか、どこに描かれるかまでは確かめないので、使う側は、文脈や文があると言い切らずに要確認にする。
 * アイコンだけの部品のように、中に文字のないものは含めない。閉じた shadow root があるだけで、本当の不適合を要確認に下げないため。
 */
export async function rereadWithClosedRoots<T>(page: Page, first: T, run: () => Promise<T>): Promise<T> {
  const marked = await markClosedRoots(page).catch(() => false);
  if (!marked) return first;
  try {
    return await run();
  } finally {
    await page.evaluate(() => delete window.__kikoriClosedRoots).catch(() => undefined);
  }
}

/** 印を付けた要素があれば true を返す。 */
async function markClosedRoots(page: Page): Promise<boolean> {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { root } = (await cdp.send("DOM.getDocument", { depth: -1, pierce: true })) as { root: DomNode };
    const hosts: { id: number; text: boolean; controls: boolean }[] = [];
    // iframe の中の文書 (contentDocument) には入らない。
    const visit = (node: DomNode): void => {
      for (const shadow of node.shadowRoots ?? []) {
        if (shadow.shadowRootType === "user-agent") continue;
        if (shadow.shadowRootType === "closed") {
          const text = holds(shadow, isText);
          const controls = holds(shadow, isControl);
          if (text || controls) hosts.push({ id: node.backendNodeId, text, controls });
        } else visit(shadow);
      }
      for (const child of node.children ?? []) visit(child);
    };
    visit(root);
    for (const { id, text, controls } of hosts) {
      const { object } = await cdp.send("DOM.resolveNode", { backendNodeId: id, objectGroup: "kikori-closed-roots" });
      if (!object.objectId) continue;
      await cdp.send("Runtime.callFunctionOn", {
        objectId: object.objectId,
        functionDeclaration: `function (text, controls) {
          const found = (window.__kikoriClosedRoots ??= { text: new Set(), controls: new Set() });
          if (text) found.text.add(this);
          if (controls) found.controls.add(this);
        }`,
        arguments: [{ value: text }, { value: controls }],
      });
    }
    return hosts.length > 0;
  } finally {
    await cdp.send("Runtime.releaseObjectGroup", { objectGroup: "kikori-closed-roots" }).catch(() => undefined);
    await cdp.detach().catch(() => undefined);
  }
}

/** node の中 (その中の shadow root を含む) に、match に当たるものがあるか。支援技術から隠した部分は数えない。 */
function holds(node: DomNode, match: (node: DomNode) => boolean): boolean {
  if (match(node)) return true;
  if (NOT_TEXT.has(node.nodeName.toUpperCase()) || attribute(node, "aria-hidden") === "true") return false;
  const shadows = (node.shadowRoots ?? []).filter((shadow) => shadow.shadowRootType !== "user-agent");
  return [...shadows, ...(node.children ?? [])].some((child) => holds(child, match));
}

const isText = (node: DomNode): boolean => node.nodeType === 3 && /[\p{L}\p{N}]/u.test(node.nodeValue);

const isControl = (node: DomNode): boolean => {
  const name = node.nodeName.toUpperCase();
  if (name === "INPUT") return attribute(node, "type")?.toLowerCase() !== "hidden";
  return CONTROLS.has(name) || (name === "A" && attribute(node, "href") !== null);
};

function attribute(node: DomNode, name: string): string | null {
  const list = node.attributes ?? [];
  for (let i = 0; i < list.length; i += 2) if (list[i] === name) return list[i + 1] ?? "";
  return null;
}
