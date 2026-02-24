import type { ArticleSource } from "./types.js";
import { teletext } from "./teletext.js";
import { selko } from "./selko.js";

/** Registry of all available article sources */
const sources: Record<string, ArticleSource> = {
  teletext,
  selko,
};

export function getSource(name: string): ArticleSource {
  const source = sources[name];
  if (!source) {
    const available = Object.keys(sources).join(", ");
    throw new Error(`Unknown source: "${name}". Available: ${available}`);
  }
  return source;
}
