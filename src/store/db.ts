import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { eq, desc, asc, sql, and, gte, inArray } from "drizzle-orm";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { DATA_DIR } from "../config.js";
import type { WordInput, CollectedArticle } from "../types.js";
import * as schema from "./schema.js";

// ── Init ─────────────────────────────────────────────────

const DB_PATH = join(DATA_DIR, "yle-words.db");
const sqlite = new Database(DB_PATH);
const db = drizzle(sqlite, { schema });

sqlite.exec("PRAGMA journal_mode = WAL");
sqlite.exec("PRAGMA foreign_keys = ON");

// Drizzle schema is the SSOT — push schema to DB if tables don't exist
sqlite.exec(`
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
    source TEXT NOT NULL DEFAULT 'teletext',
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

// ── Types ────────────────────────────────────────────────

export type ArticleRow = typeof schema.articles.$inferSelect;
export type WordRow = typeof schema.words.$inferSelect;

// ── Article Functions ────────────────────────────────────

export function addArticle(article: CollectedArticle): boolean {
  const hash = createHash("md5")
    .update(article.body)
    .digest("hex")
    .slice(0, 16);
  const r = db
    .insert(schema.articles)
    .values({
      page: article.page,
      subpage: article.subpage,
      category: article.category,
      title: article.title,
      body: article.body,
      bodyHash: hash,
      source: article.source,
    })
    .onConflictDoNothing()
    .run();
  return r.changes > 0;
}

export function listArticles(opts?: {
  source?: string;
}): Omit<ArticleRow, "body" | "bodyHash">[] {
  const q = db
    .select({
      id: schema.articles.id,
      page: schema.articles.page,
      subpage: schema.articles.subpage,
      category: schema.articles.category,
      title: schema.articles.title,
      fetchedAt: schema.articles.fetchedAt,
      analyzed: schema.articles.analyzed,
      source: schema.articles.source,
    })
    .from(schema.articles);

  const rows = opts?.source
    ? q
        .where(eq(schema.articles.source, opts.source))
        .orderBy(desc(schema.articles.fetchedAt), asc(schema.articles.page))
        .all()
    : q
        .orderBy(desc(schema.articles.fetchedAt), asc(schema.articles.page))
        .all();

  return rows as Omit<ArticleRow, "body" | "bodyHash">[];
}

export function getArticle(page: number): ArticleRow | undefined {
  return db
    .select()
    .from(schema.articles)
    .where(eq(schema.articles.page, page))
    .orderBy(desc(schema.articles.fetchedAt))
    .limit(1)
    .get();
}

export function getArticleById(id: number): ArticleRow | undefined {
  return db
    .select()
    .from(schema.articles)
    .where(eq(schema.articles.id, id))
    .get();
}

export function markAnalyzed(articleId: number): void {
  db.update(schema.articles)
    .set({ analyzed: 1 })
    .where(eq(schema.articles.id, articleId))
    .run();
}

// ── Word Functions ───────────────────────────────────────

export function importWords(
  wordInputs: WordInput[],
  articleId: number,
): number {
  let count = 0;

  // Raw SQL for UPSERT — Drizzle doesn't support excluded.* references
  const upsertStmt = sqlite.prepare(`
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
  `);

  const getWordStmt = sqlite.prepare("SELECT id FROM words WHERE fi = ?");
  const insertOccStmt = sqlite.prepare(
    "INSERT INTO occurrences (word_id, article_id, sentence) VALUES (?, ?, ?)",
  );

  const tx = sqlite.transaction(() => {
    for (const w of wordInputs) {
      const fi = w.fi?.trim().toLowerCase();
      if (!fi) continue;

      upsertStmt.run(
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

      if (w.example) {
        const row = getWordStmt.get(fi) as { id: number } | null;
        if (row) {
          insertOccStmt.run(row.id, articleId, w.example);
        }
      }
      count++;
    }
  });

  tx();
  return count;
}

export function listWords(opts?: {
  minFreq?: number;
  limit?: number;
  page?: number;
}): WordRow[] {
  const conditions = [];

  if (opts?.minFreq) {
    conditions.push(gte(schema.words.frequency, opts.minFreq));
  }

  if (opts?.page) {
    conditions.push(
      inArray(
        schema.words.id,
        db
          .select({ wordId: schema.occurrences.wordId })
          .from(schema.occurrences)
          .innerJoin(
            schema.articles,
            eq(schema.occurrences.articleId, schema.articles.id),
          )
          .where(eq(schema.articles.page, opts.page)),
      ),
    );
  }

  let q = db
    .select()
    .from(schema.words)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(schema.words.frequency), asc(schema.words.fi))
    .$dynamic();

  if (opts?.limit) {
    q = q.limit(opts.limit);
  }

  return q.all();
}

export function findWord(fi: string): WordRow | undefined {
  return db
    .select()
    .from(schema.words)
    .where(eq(schema.words.fi, fi.toLowerCase()))
    .get();
}

export function getWordOccurrences(
  wordId: number,
): Array<{ sentence: string; page: number; title: string; source: string }> {
  return db
    .select({
      sentence: schema.occurrences.sentence,
      page: schema.articles.page,
      title: schema.articles.title,
      source: schema.articles.source,
    })
    .from(schema.occurrences)
    .innerJoin(
      schema.articles,
      eq(schema.occurrences.articleId, schema.articles.id),
    )
    .where(eq(schema.occurrences.wordId, wordId))
    .orderBy(desc(schema.articles.fetchedAt))
    .limit(5)
    .all();
}

export function getAllWords(): WordRow[] {
  return db.select().from(schema.words).orderBy(asc(schema.words.fi)).all();
}

export function getAllWordsFi(): string[] {
  return db
    .select({ fi: schema.words.fi })
    .from(schema.words)
    .all()
    .map((w) => w.fi);
}

export function ensureVocabArticle(): number {
  const existing = db
    .select({ id: schema.articles.id })
    .from(schema.articles)
    .where(
      and(
        eq(schema.articles.page, 0),
        eq(schema.articles.bodyHash, "vocab_import"),
      ),
    )
    .get();

  if (existing) return existing.id;

  const result = db
    .insert(schema.articles)
    .values({
      page: 0,
      subpage: 0,
      category: "IMPORT",
      title: "vocabulary.json",
      body: "Imported from vocabulary.json",
      bodyHash: "vocab_import",
    })
    .returning({ id: schema.articles.id })
    .get();

  return result!.id;
}
