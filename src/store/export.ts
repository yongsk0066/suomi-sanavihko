import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { WEB_DIR } from "../config.js";
import { getAllWords, getWordOccurrences, type WordRow } from "./db.js";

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

const vocabJsonPath = () => join(WEB_DIR, "vocabulary.json");

function wordToVocabEntry(w: WordRow): VocabEntry {
  const occs = getWordOccurrences(w.id);
  const example = occs.length > 0 ? occs[0].sentence : "";
  let tags: string[];
  try {
    tags = JSON.parse(w.tags || "[]");
  } catch {
    tags = [];
  }

  return {
    fi: w.fi,
    ko_pron: w.koPron,
    en: w.en,
    ko: w.ko,
    pos: w.pos,
    example,
    lesson: w.lesson,
    tags,
    added: w.added || w.firstSeen,
    notes: w.notes,
  };
}

/**
 * Full dump: export ALL words from DB to vocabulary.json.
 * DB is the Single Source of Truth — vocabulary.json is a derivative.
 */
export function exportToVocab(dryRun: boolean): {
  entries: VocabEntry[];
  total: number;
  path: string;
} {
  const words = getAllWords();
  const path = vocabJsonPath();

  if (words.length === 0) {
    return { entries: [], total: 0, path };
  }

  const entries = words.map(wordToVocabEntry);

  if (!dryRun) {
    writeFileSync(path, JSON.stringify(entries, null, 2) + "\n");
  }

  return { entries, total: entries.length, path };
}
