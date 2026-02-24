import type { TeletextPage, TeletextSubpage, TeletextContent } from "./api.js";

export interface Article {
  page: number;
  subpage: number;
  category: string;
  title: string;
  body: string;
  fetchedAt: string;
}

function extractLines(subpage: TeletextSubpage): string[] {
  const contents = Array.isArray(subpage.content)
    ? subpage.content
    : [subpage.content];

  const lines: string[] = [];
  for (const content of contents) {
    if (content.type !== "text" || !content.line) continue;
    for (const line of content.line) {
      lines.push(line.Text?.trimEnd() ?? "");
    }
  }
  return lines;
}

export function parsePage(data: TeletextPage): Article[] {
  const pageNum = Number(data.teletext.page.number);
  const rawSubpages = data.teletext.page.subpage;
  const subpages = Array.isArray(rawSubpages) ? rawSubpages : [rawSubpages];
  const now = new Date().toISOString();
  const articles: Article[] = [];

  for (const sp of subpages) {
    const lines = extractLines(sp);
    if (lines.length === 0) continue;

    // Line 1 is typically the category header (e.g. "KOTIMAA  YLE  TIISTAI")
    const categoryLine = lines[0]?.trim() ?? "";
    const category = categoryLine.split(/\s+/)[0] ?? "";

    // Find title: first non-empty line after header (usually line 3)
    let title = "";
    let bodyStartIdx = 0;
    for (let i = 1; i < lines.length; i++) {
      const trimmed = lines[i].trim();
      if (trimmed) {
        // Skip lines that look like page references (e.g. " 103 Some headline")
        if (/^\d{3}\s/.test(trimmed)) {
          // This is a headline index page, treat each ref as a title
          continue;
        }
        title = trimmed;
        bodyStartIdx = i + 1;
        break;
      }
    }

    // Collect body lines
    const bodyLines: string[] = [];
    for (let i = bodyStartIdx; i < lines.length; i++) {
      const trimmed = lines[i].trim();
      // Stop at footer/navigation lines (e.g. ">>>", page refs)
      if (/^>{2,}/.test(trimmed)) break;
      bodyLines.push(trimmed);
    }

    const body = bodyLines
      .join(" ")
      .replace(/\s{2,}/g, " ")
      .trim();

    if (!body && !title) continue;

    articles.push({
      page: pageNum,
      subpage: Number(sp.number),
      category,
      title,
      body,
      fetchedAt: now,
    });
  }

  return articles;
}

export function formatArticleText(data: TeletextPage): string {
  const rawSubpages = data.teletext.page.subpage;
  const subpages = Array.isArray(rawSubpages) ? rawSubpages : [rawSubpages];
  const output: string[] = [];

  for (const sp of subpages) {
    const lines = extractLines(sp);
    for (const line of lines) {
      output.push(line);
    }
    if (subpages.length > 1) output.push("---");
  }

  return output.join("\n");
}
