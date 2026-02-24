import {
  sqliteTable,
  text,
  integer,
  uniqueIndex,
  index,
} from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

export const articles = sqliteTable(
  "articles",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    page: integer("page").notNull(),
    subpage: integer("subpage").default(1),
    category: text("category").default(""),
    title: text("title").default(""),
    body: text("body").notNull(),
    bodyHash: text("body_hash").notNull(),
    fetchedAt: text("fetched_at")
      .notNull()
      .default(sql`(datetime('now'))`),
    analyzed: integer("analyzed").default(0),
    source: text("source").notNull().default("teletext"),
  },
  (t) => [
    uniqueIndex("articles_page_subpage_hash").on(t.page, t.subpage, t.bodyHash),
  ],
);

export const words = sqliteTable(
  "words",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    fi: text("fi").notNull().unique(),
    pos: text("pos").default(""),
    en: text("en").default(""),
    ko: text("ko").default(""),
    koPron: text("ko_pron").default(""),
    tags: text("tags").default("[]"),
    frequency: integer("frequency").default(1),
    firstSeen: text("first_seen")
      .notNull()
      .default(sql`(date('now'))`),
    lastSeen: text("last_seen")
      .notNull()
      .default(sql`(date('now'))`),
    lesson: text("lesson").default(""),
    notes: text("notes").default(""),
    added: text("added").default(""),
  },
  (t) => [index("idx_words_frequency").on(t.frequency)],
);

export const occurrences = sqliteTable("occurrences", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  wordId: integer("word_id")
    .notNull()
    .references(() => words.id),
  articleId: integer("article_id")
    .notNull()
    .references(() => articles.id),
  sentence: text("sentence").notNull(),
});
