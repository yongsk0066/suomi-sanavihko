/**
 * Selkouutiset (simplified Finnish news) fetcher and parser.
 * Scrapes yle.fi/selkouutiset — no API key required.
 */

export interface SelkoArticleMeta {
  contentId: string; // "74-20210834"
  url: string;
  headline: string;
  publishedAt: string;
}

interface ContentBlock {
  type: string; // "heading" | "text" | "video" | "image" | ...
  level?: number;
  text?: string;
}

export interface SelkoStory {
  page: number; // numeric part of contentId
  subpage: number; // story index (1-based)
  category: string; // level-2 heading (story topic)
  title: string; // broadcast headline
  body: string; // story body text
}

const ARCHIVE_URL = "https://yle.fi/selkouutiset/kaikki-lahetykset";
const THROTTLE_MS = 500;

let lastFetch = 0;
async function throttledFetch(url: string): Promise<string> {
  const now = Date.now();
  const wait = THROTTLE_MS - (now - lastFetch);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastFetch = Date.now();

  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.text();
}

/**
 * Extract window.__INITIAL__STATE__ JSON from YLE HTML page.
 */
function extractInitialState(html: string): unknown {
  const m = html.match(/__INITIAL__STATE__=(\{.+?\})\s*;?\s*<\/script>/s);
  if (!m) throw new Error("Could not find __INITIAL__STATE__ in HTML");
  return JSON.parse(m[1]);
}

/**
 * Fetch recent Selkouutiset broadcast listing from archive page.
 */
export async function fetchArchive(
  limit: number = 5,
): Promise<SelkoArticleMeta[]> {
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

  // Archive page may have limited items due to SSR.
  // If we got fewer than requested, try crawling individual article pages
  // to find more via their "related" links.
  if (articles.length >= limit) return articles.slice(0, limit);

  // If archive gave us at least one, fetch the latest article to find more
  if (articles.length > 0) {
    const latest = articles[0];
    const moreArticles = await crawlFromArticle(
      latest.url,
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

/**
 * Crawl linked articles from a single article page to discover more broadcasts.
 */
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
        page?: { article?: { content?: ContentBlock[] } };
        pageData?: {
          article?: {
            content?: ContentBlock[];
            headline?: { full?: string };
            datePublished?: string;
            url?: { full?: string };
          };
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

      // Look in sidebar for related articles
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
      // Try next found article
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

/**
 * Fetch a single Selkouutiset article and return its content blocks.
 */
export async function fetchSelkoArticle(url: string): Promise<{
  headline: string;
  content: ContentBlock[];
  publishedAt: string;
}> {
  const html = await throttledFetch(url);
  const state = extractInitialState(html) as {
    pageData?: {
      article?: {
        content?: ContentBlock[];
        headline?: { full?: string };
        datePublished?: string;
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
    publishedAt: article.datePublished || "",
  };
}

/**
 * Parse Selkouutiset content blocks into individual stories.
 * Splits on level-2 headings — each broadcast has 4-5 stories.
 */
export function parseSelkoStories(
  contentId: string,
  broadcastTitle: string,
  blocks: ContentBlock[],
): SelkoStory[] {
  const pageNum = parseInt(contentId.split("-")[1], 10);
  const stories: SelkoStory[] = [];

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
      });
    }
    currentParagraphs = [];
  }

  for (const block of blocks) {
    if (block.type === "heading" && block.level === 2 && block.text) {
      flush();
      currentHeading = block.text;
    } else if (block.type === "text" && block.text) {
      // Strip bold markdown (**text**)
      const clean = block.text.replace(/\*\*([^*]+)\*\*/g, "$1");
      currentParagraphs.push(clean);
    }
    // skip video, image, audio blocks
  }
  flush();

  return stories;
}
