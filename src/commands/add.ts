import { existsSync } from "node:fs";
import { parseInput } from "../pipeline/parse.js";
import { enrich } from "../pipeline/enrich.js";
import { checkDedup } from "../pipeline/dedup.js";
import {
  importWords,
  getArticleById,
  markAnalyzed,
  ensureVocabArticle,
} from "../store/db.js";
import { exportToVocab } from "../store/export.js";
import type { RawWord, WordInput } from "../types.js";

export interface AddOptions {
  enrich: boolean;
  export: boolean;
  source?: string;
  lesson?: string;
  article?: string;
}

/**
 * Full word import pipeline: parse → enrich → metadata → dedup → store → export
 */
export async function addWords(file: string, opts: AddOptions): Promise<void> {
  if (!existsSync(file)) {
    console.error(`File not found: ${file}`);
    process.exit(1);
  }

  // 1. Parse (RawWord[])
  const raw = parseOrExit(file);
  console.log(`Parsed ${raw.length} words from ${file}`);

  // 2. Enrich (fill missing en, ko, pos, etc.)
  const enriched = opts.enrich === false ? raw : await enrich(raw);

  // 3. Attach metadata → WordInput[]
  const prepared = attachMetadata(enriched, opts);

  // 4. Dedup
  console.log(`Checking ${prepared.length} words for duplicates...`);
  const { clean, duplicates, near_matches } = await checkDedup(prepared);

  printDedupReport(duplicates, near_matches);

  if (clean.length === 0) {
    console.log("\nNo new words to add (all duplicates).");
    return;
  }

  // 5. Store
  const articleId = resolveArticleId(opts.article);
  const count = importWords(clean, articleId);
  console.log(
    `\n✓ Added ${count} words (${duplicates.length} duplicates skipped)`,
  );
  printWordSummary(clean);

  // 6. Export
  if (opts.export !== false) {
    exportToVocab(false);
    console.log(`  vocabulary.json updated`);
  }
}

function parseOrExit(file: string): RawWord[] {
  try {
    const words = parseInput(file);
    if (words.length === 0) {
      console.error("No valid words found (each must have 'fi' field).");
      process.exit(1);
    }
    return words;
  } catch (err) {
    console.error(`Failed to parse input: ${(err as Error).message}`);
    process.exit(1);
  }
}

function attachMetadata(
  words: RawWord[],
  opts: Pick<AddOptions, "source" | "lesson">,
): WordInput[] {
  const today = new Date().toISOString().slice(0, 10);
  return words.map((w) => {
    let notes = w.notes?.trim() || "";
    if (opts.source) {
      notes = notes
        ? `source: ${opts.source}; ${notes}`
        : `source: ${opts.source}`;
    }
    return {
      ...w,
      lesson: w.lesson || opts.lesson,
      notes,
      added: today,
    };
  });
}

function resolveArticleId(articleOpt?: string): number {
  if (articleOpt) {
    const article = getArticleById(Number(articleOpt));
    if (article) {
      markAnalyzed(article.id);
      return article.id;
    }
  }
  return ensureVocabArticle();
}

function printDedupReport(
  duplicates: Array<{ word: WordInput; reason: string }>,
  nearMatches: Array<{
    word: WordInput;
    similar: Array<{ fi: string; distance: number }>;
  }>,
): void {
  if (duplicates.length > 0) {
    console.log(`\n❌ Duplicates (${duplicates.length}, skipped):`);
    for (const d of duplicates) {
      console.log(`  ${d.word.fi} — ${d.reason}`);
    }
  }

  if (nearMatches.length > 0) {
    console.log(
      `\n⚠️  Near matches (${nearMatches.length}, imported but flagged):`,
    );
    for (const nm of nearMatches) {
      const sims = nm.similar
        .map((s) => `${s.fi}(d=${s.distance})`)
        .join(", ");
      console.log(`  ${nm.word.fi} ~ ${sims}`);
    }
  }
}

function printWordSummary(words: WordInput[]): void {
  for (const w of words.slice(0, 20)) {
    const en = w.en ? ` — ${w.en}` : "";
    const ko = w.ko ? ` / ${w.ko}` : "";
    console.log(`  ${w.fi} (${w.pos || "?"})${en}${ko}`);
  }
  if (words.length > 20) {
    console.log(`  ... and ${words.length - 20} more`);
  }
}
