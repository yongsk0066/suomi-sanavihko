import { execSync } from "node:child_process";
import { writeFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_ROOT, TMP_DIR } from "./config.js";
import { getAllWordsFi, type WordInput } from "./db.js";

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
 * Build reference word list from DB (Single Source of Truth).
 * Returns array of {fi: "..."} objects for the dedup script.
 */
function buildReference(): Array<{ fi: string }> {
  return getAllWordsFi().map((fi) => ({ fi }));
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
