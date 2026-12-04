/** 違うページに付いた同じタイトル。サイトの検査と、1 ページの判断材料 (collect_evidence) の両方で使う。 */
export function sharedTitles(pages: { url: string; title: string }[]): { title: string; urls: string[] }[] {
  const pagesByTitle = new Map<string, string[]>();
  for (const page of pages) {
    const urls = pagesByTitle.get(page.title) ?? [];
    if (!urls.includes(page.url)) pagesByTitle.set(page.title, [...urls, page.url]);
  }
  return [...pagesByTitle].filter(([, urls]) => urls.length > 1).map(([title, urls]) => ({ title, urls }));
}
