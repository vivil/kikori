/**
 * 違うページに付いた同じタイトル。サイトの検査と、1 ページの判断材料 (collect_evidence) の両方で使う。
 * タイトルは、空白 (改行やノーブレークスペースを含む) の違いをならしてから比べる。読み上げでは同じに聞こえるため。
 * 返すタイトルも、ならした形にする。
 */
export function sharedTitles(pages: { url: string; title: string }[]): { title: string; urls: string[] }[] {
  const pagesByTitle = new Map<string, string[]>();
  for (const page of pages) {
    const title = page.title.replace(/\s+/g, " ").trim();
    const urls = pagesByTitle.get(title) ?? [];
    if (!urls.includes(page.url)) pagesByTitle.set(title, [...urls, page.url]);
  }
  return [...pagesByTitle].filter(([, urls]) => urls.length > 1).map(([title, urls]) => ({ title, urls }));
}
