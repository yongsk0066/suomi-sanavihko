import { readFileSync } from "node:fs";
import { extname } from "node:path";

export interface RawWord {
  fi: string;
  en?: string;
  ko?: string;
  ko_pron?: string;
  pos?: string;
  example?: string;
  tags?: string[];
  lesson?: string;
  notes?: string;
}

// Header aliases: alternative column names → canonical field names
const HEADER_ALIASES: Record<string, string> = {
  finnish: "fi",
  fin: "fi",
  word: "fi",
  english: "en",
  eng: "en",
  meaning: "en",
  korean: "ko",
  kor: "ko",
  context: "notes",
  note: "notes",
  "context/note": "notes",
  "part of speech": "pos",
  type: "pos",
  tag: "tags",
};

// Default column order when no header detected
const DEFAULT_COLUMNS = ["fi", "en", "ko", "pos", "tags", "notes", "lesson"];

function normalizeHeader(name: string): string {
  const n = name.trim().toLowerCase();
  return HEADER_ALIASES[n] ?? n;
}

function detectHeader(firstRow: string[]): boolean {
  const normalized = new Set(firstRow.map((c) => c.trim().toLowerCase()));
  return (
    normalized.has("fi") ||
    normalized.has("finnish") ||
    normalized.has("fin") ||
    normalized.has("word")
  );
}

function parseCSVLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      fields.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

function parseCSV(text: string): RawWord[] {
  const lines = text
    .trim()
    .split("\n")
    .filter((l) => l.trim());
  if (lines.length === 0) return [];

  const firstRow = parseCSVLine(lines[0]);
  let header: string[];
  let dataLines: string[];

  if (detectHeader(firstRow)) {
    header = firstRow.map(normalizeHeader);
    dataLines = lines.slice(1);
  } else {
    header = DEFAULT_COLUMNS.slice(0, firstRow.length);
    dataLines = lines;
  }

  const words: RawWord[] = [];
  for (const line of dataLines) {
    const row = parseCSVLine(line);
    if (!row[0]?.trim()) continue;

    const entry: Record<string, unknown> = {};
    for (let i = 0; i < header.length && i < row.length; i++) {
      const val = row[i].trim();
      if (!val) continue;

      if (header[i] === "tags") {
        entry[header[i]] = val
          .split("|")
          .map((t) => t.trim())
          .filter(Boolean);
      } else {
        entry[header[i]] = val;
      }
    }

    if (entry.fi && typeof entry.fi === "string") {
      words.push(entry as unknown as RawWord);
    }
  }

  return words;
}

function parseJSON(text: string): RawWord[] {
  const data = JSON.parse(text);
  if (!Array.isArray(data)) {
    throw new Error("JSON must be an array of word objects.");
  }
  return data.filter(
    (w: Record<string, unknown>) => typeof w.fi === "string" && w.fi.trim(),
  ) as RawWord[];
}

/**
 * Parse input file (CSV or JSON) into RawWord array.
 * Format is auto-detected by file extension.
 */
export function parseInput(filePath: string): RawWord[] {
  const text = readFileSync(filePath, "utf-8");
  const ext = extname(filePath).toLowerCase();

  if (ext === ".json") {
    return parseJSON(text);
  }
  if (ext === ".csv") {
    return parseCSV(text);
  }

  // Try JSON first, fallback to CSV
  try {
    return parseJSON(text);
  } catch {
    return parseCSV(text);
  }
}
