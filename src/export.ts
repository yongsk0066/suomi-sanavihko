import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config.js";
import {
  getWordsForExport,
  getWordOccurrences,
  markWordsExported,
  type WordRow,
} from "./db.js";

export interface VocabEntry {
  fi: string;
  ko_pron: string;
  en: string;
  ko: string;
  pos: string;
  example: string;
  lesson: string;
  tags: string[];
  added: string;
  notes: string;
}

const vocabJsonPath = () => join(config.vocabPath, "vocabulary.json");

function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

function wordToVocabEntry(w: WordRow): VocabEntry {
  const occs = getWordOccurrences(w.id);
  const example = occs.length > 0 ? occs[0].sentence : "";
  let tags: string[];
  try {
    tags = JSON.parse(w.tags);
  } catch {
    tags = [];
  }
  if (!tags.includes("news")) tags.push("news");

  return {
    fi: w.fi,
    ko_pron: w.ko_pron,
    en: w.en,
    ko: w.ko,
    pos: w.pos,
    example,
    lesson: "",
    tags,
    added: todayStr(),
    notes: "source: YLE News",
  };
}

export function getExistingVocab(): VocabEntry[] {
  const path = vocabJsonPath();
  if (!existsSync(path)) return [];
  return JSON.parse(readFileSync(path, "utf-8"));
}

export function getExistingWords(): Set<string> {
  return new Set(getExistingVocab().map((e) => e.fi.toLowerCase()));
}

export function buildExportEntries(): {
  entries: VocabEntry[];
  words: WordRow[];
} {
  const words = getWordsForExport();
  const entries = words.map(wordToVocabEntry);
  return { entries, words };
}

/**
 * Export unexported words to vocabulary.json.
 * Dedup is already done at import time, so export just does simple exact-match
 * to avoid re-adding words that were exported in a previous session.
 */
export function exportToVocab(dryRun: boolean): {
  exported: VocabEntry[];
  skipped: number;
  total: number;
  path: string;
} {
  const { entries, words } = buildExportEntries();
  const path = vocabJsonPath();

  if (entries.length === 0) {
    return { exported: [], skipped: 0, total: 0, path };
  }

  // Simple exact-match dedup (Voikko dedup already done at import time)
  const existing = getExistingVocab();
  const existingSet = new Set(existing.map((e) => e.fi.toLowerCase()));
  const newEntries = entries.filter(
    (e) => !existingSet.has(e.fi.toLowerCase()),
  );
  const skipped = entries.length - newEntries.length;

  if (dryRun || newEntries.length === 0) {
    return { exported: newEntries, skipped, total: existing.length, path };
  }

  // Merge, sort alphabetically
  const merged = [...existing, ...newEntries].sort((a, b) =>
    a.fi.localeCompare(b.fi, "fi"),
  );

  // Write vocabulary.json
  writeFileSync(path, JSON.stringify(merged, null, 2) + "\n");

  // Write vocabulary.js (viewer wrapper)
  const jsPath = join(config.vocabPath, "vocabulary.js");
  writeFileSync(
    jsPath,
    `const VOCAB_DATA = ${JSON.stringify(merged, null, 2)};\n`,
  );

  // Mark as exported in DB
  const exportedFi = new Set(newEntries.map((e) => e.fi.toLowerCase()));
  const exportedIds = words.filter((w) => exportedFi.has(w.fi)).map((w) => w.id);
  markWordsExported(exportedIds);

  return { exported: newEntries, skipped, total: merged.length, path };
}
