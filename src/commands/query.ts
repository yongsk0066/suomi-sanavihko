import {
  listArticles,
  getArticle,
  getArticleById,
  listWords,
  findWord,
  getWordOccurrences,
} from "../store/db.js";
import { fetchPage, formatArticleText } from "../sources/teletext.js";

// ── list ─────────────────────────────────────────────────

export function listCmd(opts: { json?: true; source?: string }): void {
  const articles = listArticles(
    opts.source ? { source: opts.source } : undefined,
  );

  if (articles.length === 0) {
    console.log(
      "No articles. Run `suomi-sanavihko fetch` or `suomi-sanavihko selko` first.",
    );
    return;
  }

  if (opts.json) {
    const data = articles.map((a) => ({
      id: a.id,
      page: a.page,
      source: a.source,
      category: a.category,
      title: a.title,
      analyzed: a.analyzed === 1,
      fetchedAt: a.fetchedAt,
    }));
    console.log(JSON.stringify(data, null, 2));
    return;
  }

  console.log(
    `${"ID".padEnd(5)} ${"Src".padEnd(5)} ${"Category".padEnd(12)} ${"Title".padEnd(42)} Analyzed`,
  );
  console.log("─".repeat(78));
  for (const a of articles) {
    const src = a.source === "selko" ? "selko" : String(a.page);
    console.log(
      `${String(a.id).padEnd(5)} ${src.padEnd(5)} ${(a.category || "-").padEnd(12)} ${(a.title || "-").slice(0, 41).padEnd(42)} ${a.analyzed ? "✓" : "✗"}`,
    );
  }
  console.log(`\n${articles.length} articles`);
}

// ── read ─────────────────────────────────────────────────

export async function readCmd(
  page?: string,
  opts?: { db?: true; id?: string },
): Promise<void> {
  if (opts?.id) {
    const article = getArticleById(Number(opts.id));
    if (!article) {
      console.error(`Article #${opts.id} not found in DB.`);
      return;
    }
    const src = article.source === "selko" ? "SELKO" : `p.${article.page}`;
    console.log(`─── ${article.category} (${src}) ───`);
    console.log(article.title);
    console.log();
    console.log(article.body);
    return;
  }

  const pageNum = Number(page ?? 100);

  if (opts?.db) {
    const article = getArticle(pageNum);
    if (!article) {
      console.error(
        `Page ${pageNum} not in DB. Run fetch first or omit --db.`,
      );
      return;
    }
    console.log(`─── ${article.category} (p.${article.page}) ───`);
    console.log(article.title);
    console.log();
    console.log(article.body);
    return;
  }

  try {
    const data = await fetchPage(pageNum);
    if (!data) {
      console.error(`Page ${pageNum} not found.`);
      return;
    }
    console.log(formatArticleText(data));
  } catch (err) {
    console.error((err as Error).message);
  }
}

// ── words ────────────────────────────────────────────────

export function wordsCmd(opts: {
  minFreq: string;
  limit: string;
  page?: string;
}): void {
  const words = listWords({
    minFreq: Number(opts.minFreq),
    limit: Number(opts.limit),
    page: opts.page ? Number(opts.page) : undefined,
  });

  if (words.length === 0) {
    console.log(
      "No words found. Run `suomi-sanavihko fetch` then analyze articles.",
    );
    return;
  }

  console.log(
    `${"WORD".padEnd(22)} ${"FREQ".padStart(4)} ${"POS".padEnd(10)} ${"EN".padEnd(22)} KO`,
  );
  console.log("─".repeat(80));
  for (const w of words) {
    console.log(
      `${w.fi.padEnd(22)} ${String(w.frequency).padStart(4)} ${(w.pos || "-").padEnd(10)} ${(w.en || "-").padEnd(22)} ${w.ko || "-"}`,
    );
  }
  console.log(`\n${words.length} words`);
}

// ── save ─────────────────────────────────────────────────

export function lookupCmd(wordList: string[]): void {
  for (const input of wordList) {
    const w = findWord(input);
    if (!w) {
      console.error(`  ✗ "${input}" not found in DB`);
      continue;
    }

    console.log(
      `  ✓ ${w.fi} (${w.pos || "?"}) — ${w.en || "?"} / ${w.ko || "?"} [×${w.frequency}]`,
    );

    const occs = getWordOccurrences(w.id);
    if (occs.length > 0) {
      for (const occ of occs) {
        const src = occ.source === "selko" ? "selko" : `p.${occ.page}`;
        console.log(`    ${src}: "${occ.sentence}"`);
      }
    }
    console.log();
  }
}
