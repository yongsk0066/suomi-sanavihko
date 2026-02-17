import { execSync } from "node:child_process";
import { writeFileSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_ROOT, TMP_DIR, config } from "./config.js";
import { getAllWordsFi, type WordInput } from "./db.js";
import { getExistingVocab } from "./export.js";

export interface DedupResult {
  clean: WordInput[];
  duplicates: Array<{ word: WordInput; reason: string }>;
  near_matches: Array<{
    word: WordInput;
    similar: Array<{ fi: string; distance: number }>;
  }>;
}

const DEDUP_SCRIPT = join(PROJECT_ROOT, "scripts", "dedup.py");

/**
 * Build reference word list: vocabulary.json + DB words combined.
 * Returns array of {fi: "..."} objects for the dedup script.
 */
function buildReference(): Array<{ fi: string }> {
  const vocabWords = getExistingVocab().map((e) => ({ fi: e.fi }));
  const dbWords = getAllWordsFi().map((fi) => ({ fi }));

  // Combine and deduplicate
  const seen = new Set<string>();
  const combined: Array<{ fi: string }> = [];
  for (const w of [...vocabWords, ...dbWords]) {
    const key = w.fi.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      combined.push(w);
    }
  }
  return combined;
}

/**
 * Run Voikko-based 3-tier dedup check on new words.
 * Falls back to exact-match-only if Voikko/uv unavailable.
 */
export function checkDedup(newWords: WordInput[]): DedupResult {
  if (newWords.length === 0) {
    return { clean: [], duplicates: [], near_matches: [] };
  }

  const reference = buildReference();

  // Try Voikko-based dedup via Python
  const newPath = join(TMP_DIR, "_dedup_new.json");
  const refPath = join(TMP_DIR, "_dedup_ref.json");

  try {
    writeFileSync(newPath, JSON.stringify(newWords));
    writeFileSync(refPath, JSON.stringify(reference));

    const stdout = execSync(
      `DYLD_LIBRARY_PATH=/opt/homebrew/lib uv run "${DEDUP_SCRIPT}" "${newPath}" "${refPath}"`,
      { encoding: "utf-8", timeout: 30000, cwd: PROJECT_ROOT },
    );

    return JSON.parse(stdout) as DedupResult;
  } catch (err) {
    console.error(
      `Voikko dedup unavailable, using exact-match fallback: ${(err as Error).message.split("\n")[0]}`,
    );
    return exactMatchFallback(newWords, reference);
  } finally {
    try { unlinkSync(newPath); } catch {}
    try { unlinkSync(refPath); } catch {}
  }
}

/** Simple exact-match dedup (no Voikko). */
function exactMatchFallback(
  newWords: WordInput[],
  reference: Array<{ fi: string }>,
): DedupResult {
  const refSet = new Set(reference.map((r) => r.fi.toLowerCase()));
  const clean: WordInput[] = [];
  const duplicates: DedupResult["duplicates"] = [];

  for (const w of newWords) {
    const fi = w.fi?.trim().toLowerCase();
    if (fi && refSet.has(fi)) {
      duplicates.push({ word: w, reason: `exact: ${w.fi}` });
    } else {
      clean.push(w);
    }
  }

  return { clean, duplicates, near_matches: [] };
}
