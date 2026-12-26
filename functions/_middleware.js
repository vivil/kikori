// Cloudflare Pages runs this before it serves a page. A request that asks for Markdown
// ("Accept: text/markdown") gets the Markdown version of the page, which the build writes as
// index.md beside each index.html. Every other request is served as before.
// public/_routes.json keeps images, fonts, scripts and other files away from this function.

/** True when the Accept header prefers text/markdown to text/html, or names it and not text/html. */
function wantsMarkdown(accept) {
  const quality = (type) => {
    const entry = accept.split(",").map((part) => part.trim()).find((part) => part.split(";")[0].trim().toLowerCase() === type);
    if (!entry) return 0;
    const q = entry.split(";").map((part) => part.trim()).find((part) => part.startsWith("q="));
    const value = q ? Number(q.slice(2)) : 1;
    return Number.isFinite(value) ? value : 0;
  };
  const markdown = quality("text/markdown");
  return markdown > 0 && markdown >= quality("text/html");
}

// Pages that moved. What kikori does to a page is on tools/ now, and keeping a record is a part of start/. That one was
// at /evidence/ until kikori 0.12.0 renamed the option, and at /record/ after that. How kikori differs from axe-core
// was at /axe/ and is a part of tools/. The part goes last, after any query.
const MOVED = {
  "/how": ["/tools/"],
  "/ja/how": ["/ja/tools/"],
  "/record": ["/start/", "#record"],
  "/ja/record": ["/ja/start/", "#record"],
  "/axe": ["/tools/", "#axe"],
  "/ja/axe": ["/ja/tools/", "#axe"],
  "/evidence": ["/start/", "#record"],
  "/ja/evidence": ["/ja/start/", "#record"],
};

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);
  const moved = MOVED[url.pathname.replace(/\/(index\.html)?$/, "")];
  if (moved) return Response.redirect(new URL(moved[0] + url.search + (moved[1] ?? ""), url).href, 301);
  const isPage = url.pathname.endsWith("/") || url.pathname.endsWith("/index.html");
  if (!isPage || (request.method !== "GET" && request.method !== "HEAD")) return next();

  if (wantsMarkdown(request.headers.get("Accept") ?? "")) {
    const markdown = new URL(url.pathname.replace(/index\.html$/, "") + "index.md", url);
    const found = await env.ASSETS.fetch(new Request(markdown, { method: request.method }));
    if (found.ok) {
      const headers = new Headers(found.headers);
      // public/_headers keeps the index.md files out of search indexes. This answer is for the page's own address, so it
      // must not carry that rule.
      headers.delete("X-Robots-Tag");
      headers.set("Content-Type", "text/markdown; charset=utf-8");
      headers.set("Vary", "Accept");
      return new Response(found.body, { status: 200, headers });
    }
  }
  // The same address answers in two formats, so a cache must keep them apart.
  const response = await next();
  const headers = new Headers(response.headers);
  headers.append("Vary", "Accept");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
