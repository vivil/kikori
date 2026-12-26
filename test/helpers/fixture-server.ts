import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before } from "node:test";

/** test/fixtures/ の URL。このファイルは dist/test/helpers から動くので、リポジトリの根は 3 つ上。 */
export const FIXTURES = new URL("../../../test/fixtures/", import.meta.url);

export interface FixtureServer {
  server: Server;
  port: number;
  /** 末尾に / の付いた配信元。例: http://127.0.0.1:12345/ */
  base: string;
  close(): Promise<void>;
}

/**
 * test/fixtures/ のファイルを HTML として配信するテスト用のサーバーを、127.0.0.1 の空いたポートで始める。
 * このコンピューターの外からは届かず、フィクスチャのディレクトリの外のファイルは 404 にする。
 * missing が "page" のときは、ファイルのない URL に、パスを見出しにしたページを返す。リンクの行き先を実際に開く検査のため。
 */
export async function startFixtureServer(fixtures: URL = FIXTURES, missing: "404" | "page" = "404"): Promise<FixtureServer> {
  const server = createServer((req, res) => {
    const notFound = (): void => {
      res.writeHead(404);
      res.end();
    };
    let target: URL;
    try {
      const name = new URL(req.url ?? "/", "http://x").pathname.replace(/^\//, "");
      target = new URL(name, fixtures);
    } catch {
      notFound();
      return;
    }
    // フィクスチャの外は出さない。`..` や、別の scheme、絶対パスを含む宛先は、URL の解決で外を指すので、ここで断る。
    if (target.protocol !== "file:" || !target.href.startsWith(fixtures.href)) {
      notFound();
      return;
    }
    readFile(target)
      .then((body) => {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(body);
      })
      .catch(() => {
        if (missing === "404") return notFound();
        const { pathname } = new URL(target);
        const name = `/${pathname.slice(new URL(fixtures).pathname.length)}`;
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(`<!doctype html><html lang="en"><title>${name}</title><main><h1>${name}</h1></main></html>`);
      });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const { port } = server.address() as AddressInfo;
  return {
    server,
    port,
    base: `http://127.0.0.1:${port}/`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** テストの前にサーバーを始め、終わったら閉じる。サイトの比較のように、同じオリジンのページを使うテストのファイルで、1 度だけ呼ぶ。 */
export function serveFixtures(missing: "404" | "page" = "404"): { readonly origin: string } {
  let running: FixtureServer | undefined;
  before(async () => {
    running = await startFixtureServer(FIXTURES, missing);
  });
  after(() => running?.close());
  return {
    /** 末尾に / の付かない配信元 */
    get origin() {
      return running!.base.slice(0, -1);
    },
  };
}
