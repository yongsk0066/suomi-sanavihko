import type { CollectedArticle } from "../types.js";

/** Common interface for all article sources */
export interface ArticleSource {
  readonly name: string;
  collect(options: SourceOptions): AsyncGenerator<CollectedArticle>;
}

export interface SourceOptions {
  /** Source-specific limit (page count for teletext, broadcast count for selko) */
  limit?: number;
  /** Source-specific target (page range for teletext) */
  target?: string;
}

export interface CollectResult {
  newCount: number;
  skipCount: number;
  errors: Array<{ id: string; message: string }>;
}
