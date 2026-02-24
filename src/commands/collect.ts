import { getSource } from "../sources/index.js";
import { addArticle } from "../store/db.js";
import type { CollectResult } from "../sources/types.js";

/**
 * Collect articles from a named source and store them in DB.
 * Shared logic for all article sources (teletext, selko, etc.)
 */
export async function collectArticles(
  sourceName: string,
  options: { limit?: number; target?: string } = {},
): Promise<CollectResult> {
  const source = getSource(sourceName);
  const result: CollectResult = { newCount: 0, skipCount: 0, errors: [] };

  for await (const article of source.collect(options)) {
    const isNew = addArticle(article);
    if (isNew) {
      result.newCount++;
      const label =
        sourceName === "teletext" ? `p.${article.page}` : article.category;
      console.log(
        `  ✓ ${label}: ${(article.title || article.body).slice(0, 50)}`,
      );
    } else {
      result.skipCount++;
    }
  }

  return result;
}
