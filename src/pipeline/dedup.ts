import { Voikko } from "@yongsk0066/voikko";
import { getAllWordsFi } from "../store/db.js";
import type { WordInput } from "../types.js";

export interface DedupResult {
  clean: WordInput[];
  duplicates: Array<{ word: WordInput; reason: string }>;
  near_matches: Array<{
    word: WordInput;
    similar: Array<{ fi: string; distance: number }>;
  }>;
}

let voikkoInstance: Voikko | null = null;

async function getVoikko(): Promise<Voikko> {
  if (!voikkoInstance) {
    voikkoInstance = await Voikko.init();
  }
  return voikkoInstance;
}

function getBaseforms(voikko: Voikko, word: string): Set<string> {
  const analyses = voikko.analyze(word);
  const baseforms = new Set<string>();
  for (const a of analyses) {
    if (a.BASEFORM) {
      baseforms.add(a.BASEFORM.toLowerCase());
    }
  }
  baseforms.add(word.toLowerCase().trim());
  return baseforms;
}

function levenshtein(s1: string, s2: string): number {
  if (s1.length < s2.length) return levenshtein(s2, s1);
  if (s2.length === 0) return s1.length;

  let prev = Array.from({ length: s2.length + 1 }, (_, i) => i);
  for (let i = 0; i < s1.length; i++) {
    const curr = [i + 1];
    for (let j = 0; j < s2.length; j++) {
      curr.push(
        Math.min(prev[j + 1] + 1, curr[j] + 1, prev[j] + (s1[i] !== s2[j] ? 1 : 0)),
      );
    }
    prev = curr;
  }
  return prev[s2.length];
}

function buildLemmaIndex(
  voikko: Voikko,
  words: Array<{ fi: string }>,
): Map<string, string[]> {
  const index = new Map<string, string[]>();
  for (const entry of words) {
    if (!entry.fi) continue;
    for (const bf of getBaseforms(voikko, entry.fi)) {
      const existing = index.get(bf);
      if (existing) {
        existing.push(entry.fi);
      } else {
        index.set(bf, [entry.fi]);
      }
    }
  }
  return index;
}

/**
 * Run Voikko-based 3-tier dedup check on new words.
 * Falls back to exact-match-only if Voikko init fails.
 */
export async function checkDedup(newWords: WordInput[]): Promise<DedupResult> {
  if (newWords.length === 0) {
    return { clean: [], duplicates: [], near_matches: [] };
  }

  const reference = getAllWordsFi().map((fi) => ({ fi }));

  let voikko: Voikko;
  try {
    voikko = await getVoikko();
  } catch (err) {
    console.error(
      `Voikko init failed, using exact-match fallback: ${(err as Error).message}`,
    );
    return exactMatchFallback(newWords, reference);
  }

  const refIndex = buildLemmaIndex(voikko, reference);
  const refFi = new Set(reference.map((r) => r.fi.toLowerCase().trim()));

  const clean: WordInput[] = [];
  const duplicates: DedupResult["duplicates"] = [];
  const near_matches: DedupResult["near_matches"] = [];

  for (const entry of newWords) {
    const fi = entry.fi;
    const fiLower = fi.toLowerCase().trim();

    // 1. Exact match
    if (refFi.has(fiLower)) {
      duplicates.push({ word: entry, reason: `exact: ${fi}` });
      continue;
    }

    // 2. Lemma match
    const newBaseforms = getBaseforms(voikko, fi);
    let lemmaMatch: string[] | null = null;
    for (const bf of newBaseforms) {
      const match = refIndex.get(bf);
      if (match) {
        lemmaMatch = match;
        break;
      }
    }

    if (lemmaMatch) {
      duplicates.push({ word: entry, reason: `lemma: ${fi} ↔ ${lemmaMatch}` });
      continue;
    }

    // 3. Levenshtein distance
    const close: Array<{ fi: string; distance: number }> = [];
    for (const existing of refFi) {
      const dist = levenshtein(fiLower, existing);
      const maxLen = Math.max(fiLower.length, existing.length);
      if (maxLen > 3 && dist <= 2) {
        close.push({ fi: existing, distance: dist });
      }
    }

    if (close.length > 0) {
      near_matches.push({ word: entry, similar: close });
    }

    clean.push(entry);
  }

  return { clean, duplicates, near_matches };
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
