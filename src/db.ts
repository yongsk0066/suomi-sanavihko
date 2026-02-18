import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { DATA_DIR } from "./config.js";

const DB_PATH = join(DATA_DIR, "yle-words.db");
const db = new Database(DB_PATH);

db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

// --- Schema ---

db.exec(`
  CREATE TABLE IF NOT EXISTS articles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    page INTEGER NOT NULL,
    subpage INTEGER DEFAULT 1,
    category TEXT DEFAULT '',
    title TEXT DEFAULT '',
    body TEXT NOT NULL,
    body_hash TEXT NOT NULL,
    fetched_at TEXT NOT NULL DEFAULT (datetime('now')),
    analyzed INTEGER DEFAULT 0,
    UNIQUE(page, subpage, body_hash)
  );

  CREATE TABLE IF NOT EXISTS words (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    fi TEXT NOT NULL UNIQUE,
    pos TEXT DEFAULT '',
    en TEXT DEFAULT '',
    ko TEXT DEFAULT '',
    ko_pron TEXT DEFAULT '',
    tags TEXT DEFAULT '[]',
    frequency INTEGER DEFAULT 1,
    first_seen TEXT NOT NULL DEFAULT (date('now')),
    last_seen TEXT NOT NULL DEFAULT (date('now')),
    lesson TEXT DEFAULT '',
    notes TEXT DEFAULT '',
    added TEXT DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS occurrences (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    word_id INTEGER NOT NULL REFERENCES words(id),
    article_id INTEGER NOT NULL REFERENCES articles(id),
    sentence TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_words_frequency ON words(frequency DESC);
`);

// --- Migration: add source column ---
const columns = db.pragma("table_info(articles)") as Array<{ name: string }>;
if (!columns.some((c) => c.name === "source")) {
  db.exec(`ALTER TABLE articles ADD COLUMN source TEXT NOT NULL DEFAULT 'teletext'`);
}

// --- Types ---

export interface ArticleRow {
  id: number;
  page: number;
  subpage: number;
  category: string;
  title: string;
  body: string;
  body_hash: string;
  fetched_at: string;
  analyzed: number;
  source: string;
}

export interface WordRow {
  id: number;
  fi: string;
  pos: string;
  en: string;
  ko: string;
  ko_pron: string;
  tags: string; // JSON array as string
  frequency: number;
  first_seen: string;
  last_seen: string;
  lesson: string;
  notes: string;
  added: string;
}

export interface WordInput {
  fi: string;
  pos?: string;
  en?: string;
  ko?: string;
  ko_pron?: string;
  example?: string;
  tags?: string[];
  lesson?: string;
  notes?: string;
  added?: string;
}

// --- Prepared Statements ---

const stmts = {
  insertArticle: db.prepare(`
    INSERT OR IGNORE INTO articles (page, subpage, category, title, body, body_hash, source)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `),
  getArticle: db.prepare(
    `SELECT * FROM articles WHERE page = ? ORDER BY fetched_at DESC LIMIT 1`,
  ),
  getArticleById: db.prepare(`SELECT * FROM articles WHERE id = ?`),
  markAnalyzed: db.prepare(`UPDATE articles SET analyzed = 1 WHERE id = ?`),
  upsertWord: db.prepare(`
    INSERT INTO words (fi, pos, en, ko, ko_pron, tags, lesson, notes, added)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(fi) DO UPDATE SET
      frequency = frequency + 1,
      last_seen = date('now'),
      pos = CASE WHEN excluded.pos != '' THEN excluded.pos ELSE words.pos END,
      en = CASE WHEN excluded.en != '' THEN excluded.en ELSE words.en END,
      ko = CASE WHEN excluded.ko != '' THEN excluded.ko ELSE words.ko END,
      ko_pron = CASE WHEN excluded.ko_pron != '' THEN excluded.ko_pron ELSE words.ko_pron END,
      tags = CASE WHEN excluded.tags != '[]' THEN excluded.tags ELSE words.tags END,
      lesson = CASE WHEN excluded.lesson != '' THEN excluded.lesson ELSE words.lesson END,
      notes = CASE WHEN excluded.notes != '' THEN excluded.notes ELSE words.notes END,
      added = CASE WHEN words.added = '' THEN excluded.added ELSE words.added END
  `),
  getWordByFi: db.prepare(`SELECT * FROM words WHERE fi = ?`),
  insertOccurrence: db.prepare(
    `INSERT INTO occurrences (word_id, article_id, sentence) VALUES (?, ?, ?)`,
  ),
  getOccurrences: db.prepare(`
    SELECT o.sentence, a.page, a.title, a.source
    FROM occurrences o JOIN articles a ON o.article_id = a.id
    WHERE o.word_id = ?
    ORDER BY a.fetched_at DESC LIMIT 5
  `),
};

// --- Article Functions ---

export function addArticle(
  page: number,
  subpage: number,
  category: string,
  title: string,
  body: string,
  source: string = "teletext",
): boolean {
  const hash = createHash("md5").update(body).digest("hex").slice(0, 16);
  const r = stmts.insertArticle.run(page, subpage, category, title, body, hash, source);
  return r.changes > 0; // true if inserted (new article)
}

export function listArticles(opts?: { source?: string }): Omit<ArticleRow, "body" | "body_hash">[] {
  if (opts?.source) {
    return db.prepare(
      `SELECT id, page, subpage, category, title, fetched_at, analyzed, source
       FROM articles WHERE source = ? ORDER BY fetched_at DESC, page ASC`,
    ).all(opts.source) as Omit<ArticleRow, "body" | "body_hash">[];
  }
  return db.prepare(
    `SELECT id, page, subpage, category, title, fetched_at, analyzed, source
     FROM articles ORDER BY fetched_at DESC, page ASC`,
  ).all() as Omit<ArticleRow, "body" | "body_hash">[];
}

export function getArticle(page: number): ArticleRow | undefined {
  return stmts.getArticle.get(page) as ArticleRow | undefined;
}

export function getArticleById(id: number): ArticleRow | undefined {
  return stmts.getArticleById.get(id) as ArticleRow | undefined;
}

export function markAnalyzed(articleId: number): void {
  stmts.markAnalyzed.run(articleId);
}

// --- Word Functions ---

export function importWords(words: WordInput[], articleId: number): number {
  let count = 0;
  const tx = db.transaction((items: WordInput[]) => {
    for (const w of items) {
      const fi = w.fi?.trim().toLowerCase();
      if (!fi) continue;
      stmts.upsertWord.run(
        fi,
        w.pos || "",
        w.en || "",
        w.ko || "",
        w.ko_pron || "",
        JSON.stringify(w.tags || []),
        w.lesson || "",
        w.notes || "",
        w.added || "",
      );
      const row = stmts.getWordByFi.get(fi) as WordRow | undefined;
      if (row && w.example) {
        stmts.insertOccurrence.run(row.id, articleId, w.example);
      }
      count++;
    }
  });
  tx(words);
  return count;
}

export function listWords(opts?: {
  minFreq?: number;
  limit?: number;
  page?: number;
}): WordRow[] {
  const clauses: string[] = ["1=1"];
  const params: unknown[] = [];

  if (opts?.minFreq) {
    clauses.push("w.frequency >= ?");
    params.push(opts.minFreq);
  }
  if (opts?.page) {
    clauses.push(
      "w.id IN (SELECT DISTINCT o.word_id FROM occurrences o JOIN articles a ON o.article_id = a.id WHERE a.page = ?)",
    );
    params.push(opts.page);
  }

  let sql = `SELECT w.* FROM words w WHERE ${clauses.join(" AND ")} ORDER BY w.frequency DESC, w.fi ASC`;
  if (opts?.limit) {
    sql += " LIMIT ?";
    params.push(opts.limit);
  }

  return db.prepare(sql).all(...params) as WordRow[];
}

export function findWord(fi: string): WordRow | undefined {
  return stmts.getWordByFi.get(fi.toLowerCase()) as WordRow | undefined;
}

export function getWordOccurrences(
  wordId: number,
): Array<{ sentence: string; page: number; title: string; source: string }> {
  return stmts.getOccurrences.all(wordId) as Array<{
    sentence: string;
    page: number;
    title: string;
    source: string;
  }>;
}

/** All words in DB, sorted alphabetically. For full export. */
export function getAllWords(): WordRow[] {
  return db
    .prepare("SELECT * FROM words ORDER BY fi ASC")
    .all() as WordRow[];
}

/** Ensure a sentinel article exists for vocabulary.json imports. */
export function ensureVocabArticle(): number {
  const existing = db.prepare(
    "SELECT id FROM articles WHERE page = 0 AND body_hash = 'vocab_import'",
  ).get() as { id: number } | undefined;
  if (existing) return existing.id;

  const r = db.prepare(
    `INSERT INTO articles (page, subpage, category, title, body, body_hash)
     VALUES (0, 0, 'IMPORT', 'vocabulary.json', 'Imported from vocabulary.json', 'vocab_import')`,
  ).run();
  return Number(r.lastInsertRowid);
}

/** All DB word `fi` values — for building dedup reference. */
export function getAllWordsFi(): string[] {
  return (
    db.prepare("SELECT fi FROM words").all() as { fi: string }[]
  ).map((w) => w.fi);
}

export { db };
