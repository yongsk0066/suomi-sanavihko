import { config } from "../config.js";
import type { CollectedArticle } from "../types.js";
import type { ArticleSource, SourceOptions } from "./types.js";

// ── API Types ────────────────────────────────────────────

export interface TeletextPage {
  teletext: {
    page: {
      number: string;
      name: string;
      subpagecount: string;
      time: string;
      subpage: TeletextSubpage[] | TeletextSubpage;
    };
  };
}

interface TeletextSubpage {
  number: string;
  content: TeletextContent[] | TeletextContent;
}

interface TeletextContent {
  type: string;
  line: Array<{ number: string; Text?: string }>;
}

// ── Rate Limiting ────────────────────────────────────────

const MIN_INTERVAL_MS = 120;
let lastRequestTime = 0;

async function throttle(): Promise<void> {
  const elapsed = Date.now() - lastRequestTime;
  if (elapsed < MIN_INTERVAL_MS) {
    await new Promise((r) => setTimeout(r, MIN_INTERVAL_MS - elapsed));
  }
  lastRequestTime = Date.now();
}

// ── Fetching ─────────────────────────────────────────────

const BASE_URL = "https://external.api.yle.fi/v1/teletext/pages";

async function fetchPage(page: number): Promise<TeletextPage | null> {
  await throttle();
  const url = `${BASE_URL}/${page}.json?app_id=${config.appId}&app_key=${config.appKey}`;
  const res = await fetch(url);
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(
      `YLE API error: ${res.status} ${res.statusText} (page ${page})`,
    );
  }
  return res.json() as Promise<TeletextPage>;
}

// ── Parsing ──────────────────────────────────────────────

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

function parsePage(data: TeletextPage): CollectedArticle[] {
  const pageNum = Number(data.teletext.page.number);
  const rawSubpages = data.teletext.page.subpage;
  const subpages = Array.isArray(rawSubpages) ? rawSubpages : [rawSubpages];
  const articles: CollectedArticle[] = [];

  for (const sp of subpages) {
    const lines = extractLines(sp);
    if (lines.length === 0) continue;

    const categoryLine = lines[0]?.trim() ?? "";
    const category = categoryLine.split(/\s+/)[0] ?? "";

    let title = "";
    let bodyStartIdx = 0;
    for (let i = 1; i < lines.length; i++) {
      const trimmed = lines[i].trim();
      if (trimmed) {
        if (/^\d{3}\s/.test(trimmed)) continue;
        title = trimmed;
        bodyStartIdx = i + 1;
        break;
      }
    }

    const bodyLines: string[] = [];
    for (let i = bodyStartIdx; i < lines.length; i++) {
      const trimmed = lines[i].trim();
      if (/^>{2,}/.test(trimmed)) break;
      bodyLines.push(trimmed);
    }

    const body = bodyLines.join(" ").replace(/\s{2,}/g, " ").trim();
    if (!body && !title) continue;

    articles.push({
      page: pageNum,
      subpage: Number(sp.number),
      category,
      title,
      body,
      source: "teletext",
    });
  }

  return articles;
}

// ── Public API ───────────────────────────────────────────

const DEFAULT_PAGES = "103-112,131-140,161-165";

export function parsePageRange(range: string): number[] {
  const pages: number[] = [];
  for (const part of range.split(",")) {
    const trimmed = part.trim();
    if (trimmed.includes("-")) {
      const [start, end] = trimmed.split("-").map(Number);
      for (let i = start; i <= end; i++) pages.push(i);
    } else {
      pages.push(Number(trimmed));
    }
  }
  return pages;
}

export function formatArticleText(data: TeletextPage): string {
  const rawSubpages = data.teletext.page.subpage;
  const subpages = Array.isArray(rawSubpages) ? rawSubpages : [rawSubpages];
  const output: string[] = [];

  for (const sp of subpages) {
    const lines = extractLines(sp);
    for (const line of lines) output.push(line);
    if (subpages.length > 1) output.push("---");
  }

  return output.join("\n");
}

export { fetchPage };

export const teletext: ArticleSource = {
  name: "teletext",

  async *collect(options: SourceOptions): AsyncGenerator<CollectedArticle> {
    const pages = parsePageRange(options.target || DEFAULT_PAGES);

    for (const page of pages) {
      try {
        const data = await fetchPage(page);
        if (!data) continue;

        const articles = parsePage(data);
        for (const article of articles) {
          yield article;
        }
      } catch (err) {
        console.error(`  p.${page} ✗ ${(err as Error).message}`);
      }
    }
  },
};
