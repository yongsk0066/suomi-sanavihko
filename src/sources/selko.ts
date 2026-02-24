/**
 * Selkouutiset (simplified Finnish news) source.
 * Scrapes yle.fi/selkouutiset — no API key required.
 */

import type { CollectedArticle } from "../types.js";
import type { ArticleSource, SourceOptions } from "./types.js";

// ── Types ────────────────────────────────────────────────

interface SelkoArticleMeta {
  contentId: string;
  url: string;
  headline: string;
  publishedAt: string;
}

interface ContentBlock {
  type: string;
  level?: number;
  text?: string;
}

// ── Rate Limiting ────────────────────────────────────────

const THROTTLE_MS = 500;
let lastFetch = 0;

async function throttledFetch(url: string): Promise<string> {
  const wait = THROTTLE_MS - (Date.now() - lastFetch);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastFetch = Date.now();

  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.text();
}

// ── HTML State Extraction ────────────────────────────────

function extractInitialState(html: string): unknown {
  const m = html.match(/__INITIAL__STATE__=(\{.+?\})\s*;?\s*<\/script>/s);
  if (!m) throw new Error("Could not find __INITIAL__STATE__ in HTML");
  return JSON.parse(m[1]);
}

// ── Archive Fetching ─────────────────────────────────────

const ARCHIVE_URL = "https://yle.fi/selkouutiset/kaikki-lahetykset";

async function fetchArchive(limit: number): Promise<SelkoArticleMeta[]> {
  const html = await throttledFetch(ARCHIVE_URL);
  const state = extractInitialState(html) as {
    pageData?: {
      layout?: Array<{
        children?: Array<{
          contentId?: string;
          url?: string;
          texts?: { headline?: { text?: string } };
          publishedAt?: string;
        }>;
      }>;
    };
  };

  const articles: SelkoArticleMeta[] = [];
  for (const section of state.pageData?.layout || []) {
    for (const child of section.children || []) {
      if (!child.url?.includes("/a/74-")) continue;
      articles.push({
        contentId: child.contentId || child.url.split("/a/")[1],
        url: child.url,
        headline: child.texts?.headline?.text || "",
        publishedAt: child.publishedAt || "",
      });
    }
  }

  if (articles.length >= limit) return articles.slice(0, limit);

  if (articles.length > 0) {
    const moreArticles = await crawlFromArticle(
      articles[0].url,
      limit - articles.length,
    );
    const seen = new Set(articles.map((a) => a.contentId));
    for (const a of moreArticles) {
      if (!seen.has(a.contentId)) {
        articles.push(a);
        seen.add(a.contentId);
      }
    }
  }

  return articles.slice(0, limit);
}

async function crawlFromArticle(
  startUrl: string,
  needed: number,
): Promise<SelkoArticleMeta[]> {
  const found: SelkoArticleMeta[] = [];
  let url = startUrl;

  for (let i = 0; i < needed + 2 && found.length < needed; i++) {
    try {
      const html = await throttledFetch(url);
      const state = extractInitialState(html) as {
        pageData?: {
          sidebarLayout?: Array<{
            children?: Array<{
              contentId?: string;
              url?: string;
              texts?: { headline?: { text?: string } };
              publishedAt?: string;
            }>;
          }>;
        };
      };

      for (const section of state.pageData?.sidebarLayout || []) {
        for (const child of section.children || []) {
          if (!child.url?.includes("/a/74-")) continue;
          found.push({
            contentId: child.contentId || child.url.split("/a/")[1],
            url: child.url,
            headline: child.texts?.headline?.text || "",
            publishedAt: child.publishedAt || "",
          });
        }
      }

      if (found.length >= needed) break;
      if (found.length > 0) {
        url = found[found.length - 1].url;
      } else {
        break;
      }
    } catch {
      break;
    }
  }

  return found;
}

// ── Article Fetching ─────────────────────────────────────

async function fetchSelkoArticle(url: string): Promise<{
  headline: string;
  content: ContentBlock[];
}> {
  const html = await throttledFetch(url);
  const state = extractInitialState(html) as {
    pageData?: {
      article?: {
        content?: ContentBlock[];
        headline?: { full?: string };
      };
    };
  };

  const article = state.pageData?.article;
  if (!article?.content) {
    throw new Error(`No article content found at ${url}`);
  }

  return {
    headline: article.headline?.full || "",
    content: article.content,
  };
}

// ── Story Parsing ────────────────────────────────────────

function parseSelkoStories(
  contentId: string,
  broadcastTitle: string,
  blocks: ContentBlock[],
): CollectedArticle[] {
  const pageNum = parseInt(contentId.split("-")[1], 10);
  const stories: CollectedArticle[] = [];

  let currentHeading = "";
  let currentParagraphs: string[] = [];
  let subpage = 0;

  function flush() {
    if (currentHeading && currentParagraphs.length > 0) {
      subpage++;
      stories.push({
        page: pageNum,
        subpage,
        category: currentHeading,
        title: broadcastTitle,
        body: currentParagraphs.join("\n"),
        source: "selko",
      });
    }
    currentParagraphs = [];
  }

  for (const block of blocks) {
    if (block.type === "heading" && block.level === 2 && block.text) {
      flush();
      currentHeading = block.text;
    } else if (block.type === "text" && block.text) {
      const clean = block.text.replace(/\*\*([^*]+)\*\*/g, "$1");
      currentParagraphs.push(clean);
    }
  }
  flush();

  return stories;
}

// ── Public API ───────────────────────────────────────────

export const selko: ArticleSource = {
  name: "selko",

  async *collect(options: SourceOptions): AsyncGenerator<CollectedArticle> {
    const limit = options.limit || 5;
    const broadcasts = await fetchArchive(limit);

    for (const meta of broadcasts) {
      try {
        const { headline, content } = await fetchSelkoArticle(meta.url);
        const title = headline || meta.headline;
        const stories = parseSelkoStories(meta.contentId, title, content);

        for (const story of stories) {
          yield story;
        }
      } catch (err) {
        console.error(
          `  ✗ ${meta.contentId}: ${(err as Error).message}`,
        );
      }
    }
  },
};
