import "./config.js"; // load .env first
import { Command } from "commander";
import { readFileSync, existsSync } from "node:fs";
import { fetchPage, parsePageRange } from "./api.js";
import { parsePage, formatArticleText } from "./parser.js";
import {
  addArticle,
  listArticles,
  getArticle,
  getArticleById,
  markAnalyzed,
  importWords,
  listWords,
  findWord,
  getWordOccurrences,
  ensureVocabArticle,
  type WordInput,
} from "./db.js";
import { exportToVocab } from "./export.js";
import { checkDedup } from "./dedup.js";
import { config } from "./config.js";
import { fetchArchive, fetchSelkoArticle, parseSelkoStories } from "./selko.js";

const DEFAULT_PAGES = "103-112,131-140,161-165";

const program = new Command();
program
  .name("yle-words")
  .description("YLE Finnish word collector (Teletext + Selkouutiset)")
  .version("1.0.0");

// ── fetch ──────────────────────────────────────────────────
program
  .command("fetch")
  .description("Fetch YLE Teletext news pages and store articles")
  .option("-p, --pages <range>", "Page range", DEFAULT_PAGES)
  .action(async (opts: { pages: string }) => {
    const pages = parsePageRange(opts.pages);
    console.log(`Fetching ${pages.length} pages...`);

    let newCount = 0;
    let skipCount = 0;

    for (const page of pages) {
      try {
        const data = await fetchPage(page);
        if (!data) {
          continue; // page doesn't exist
        }

        const articles = parsePage(data);
        for (const article of articles) {
          const isNew = addArticle(
            article.page,
            article.subpage,
            article.category,
            article.title,
            article.body,
          );
          if (isNew) {
            newCount++;
            console.log(
              `  p.${page} \u2713 ${article.category}: ${article.title.slice(0, 50)}`,
            );
          } else {
            skipCount++;
          }
        }
      } catch (err) {
        console.error(`  p.${page} \u2717 ${(err as Error).message}`);
      }
    }

    console.log(
      `\n\u2713 ${newCount} new articles stored, ${skipCount} duplicates skipped`,
    );
  });

// ── list ───────────────────────────────────────────────────
program
  .command("list")
  .description("List fetched articles")
  .option("--json", "Output as JSON (for skill integration)")
  .option("--source <type>", "Filter by source: teletext|selko")
  .action((opts: { json?: true; source?: string }) => {
    const articles = listArticles(opts.source ? { source: opts.source } : undefined);

    if (articles.length === 0) {
      console.log("No articles. Run `yle-words fetch` or `yle-words selko` first.");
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
        fetchedAt: a.fetched_at,
      }));
      console.log(JSON.stringify(data, null, 2));
      return;
    }

    console.log(
      `${"ID".padEnd(5)} ${"Src".padEnd(5)} ${"Category".padEnd(12)} ${"Title".padEnd(42)} Analyzed`,
    );
    console.log("\u2500".repeat(78));
    for (const a of articles) {
      const src = a.source === "selko" ? "selko" : String(a.page);
      console.log(
        `${String(a.id).padEnd(5)} ${src.padEnd(5)} ${(a.category || "-").padEnd(12)} ${a.title.slice(0, 41).padEnd(42)} ${a.analyzed ? "\u2713" : "\u2717"}`,
      );
    }
    console.log(`\n${articles.length} articles`);
  });

// ── read ───────────────────────────────────────────────────
program
  .command("read [page]")
  .description("Display an article (reading practice)")
  .option("--db", "Read from DB instead of live API")
  .option("--id <n>", "Read by article DB id (works for selko)")
  .action(async (page?: string, opts?: { db?: true; id?: string }) => {
    if (opts?.id) {
      const article = getArticleById(Number(opts.id));
      if (!article) {
        console.error(`Article #${opts.id} not found in DB.`);
        return;
      }
      const src = article.source === "selko" ? "SELKO" : `p.${article.page}`;
      console.log(`\u2500\u2500\u2500 ${article.category} (${src}) \u2500\u2500\u2500`);
      console.log(article.title);
      console.log();
      console.log(article.body);
      return;
    }

    const pageNum = Number(page ?? 100);

    if (opts?.db) {
      const article = getArticle(pageNum);
      if (!article) {
        console.error(`Page ${pageNum} not in DB. Run fetch first or omit --db.`);
        return;
      }
      console.log(`\u2500\u2500\u2500 ${article.category} (p.${article.page}) \u2500\u2500\u2500`);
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
  });

// ── import ─────────────────────────────────────────────────
program
  .command("import <file>")
  .description("Import extracted words from JSON file into DB")
  .option("--page <n>", "Associate with article page number")
  .option("--article <id>", "Associate with article DB id")
  .action((file: string, opts: { page?: string; article?: string }) => {
    if (!existsSync(file)) {
      console.error(`File not found: ${file}`);
      process.exit(1);
    }

    let words: WordInput[];
    try {
      const raw = readFileSync(file, "utf-8");
      words = JSON.parse(raw);
      if (!Array.isArray(words)) {
        console.error("JSON must be an array of word objects.");
        process.exit(1);
      }
    } catch (err) {
      console.error(`Failed to parse JSON: ${(err as Error).message}`);
      process.exit(1);
    }

    // Validate required field
    const valid = words.filter((w) => w.fi?.trim());
    if (valid.length === 0) {
      console.error("No valid words found (each must have 'fi' field).");
      process.exit(1);
    }

    // Dedup check (Voikko 3-tier: exact → lemma → levenshtein)
    console.log(`Checking ${valid.length} words for duplicates...`);
    const { clean, duplicates, near_matches } = checkDedup(valid);

    if (duplicates.length > 0) {
      console.log(`\n\u274c Duplicates (${duplicates.length}, skipped):`);
      for (const d of duplicates) {
        console.log(`  ${d.word.fi} — ${d.reason}`);
      }
    }

    if (near_matches.length > 0) {
      console.log(`\n\u26a0\ufe0f  Near matches (${near_matches.length}, imported but flagged):`);
      for (const nm of near_matches) {
        const sims = nm.similar.map((s) => `${s.fi}(d=${s.distance})`).join(", ");
        console.log(`  ${nm.word.fi} ~ ${sims}`);
      }
    }

    if (clean.length === 0) {
      console.log("\nNo new words to import (all duplicates).");
      return;
    }

    // Find article to associate with
    let articleId = 0;
    if (opts.article) {
      const article = getArticleById(Number(opts.article));
      if (article) {
        articleId = article.id;
        markAnalyzed(article.id);
      }
    } else if (opts.page) {
      const article = getArticle(Number(opts.page));
      if (article) {
        articleId = article.id;
        markAnalyzed(article.id);
      }
    }

    const count = importWords(clean, articleId || ensureVocabArticle());
    console.log(`\n\u2713 Imported ${count} words (${duplicates.length} duplicates skipped)`);

    if (articleId) {
      console.log(`  Associated with article #${articleId}`);
    }

    // Show summary
    console.log(`\nImported words:`);
    for (const w of clean.slice(0, 20)) {
      const en = w.en ? ` \u2014 ${w.en}` : "";
      const ko = w.ko ? ` / ${w.ko}` : "";
      console.log(`  ${w.fi} (${w.pos || "?"})${en}${ko}`);
    }
    if (clean.length > 20) {
      console.log(`  ... and ${clean.length - 20} more`);
    }
  });

// ── vocab-import ──────────────────────────────────────────
program
  .command("vocab-import <file>")
  .description("Import vocabulary.json into DB (one-time migration)")
  .action((file: string) => {
    if (!existsSync(file)) {
      console.error(`File not found: ${file}`);
      process.exit(1);
    }

    interface VocabJsonEntry {
      fi: string;
      en?: string;
      ko?: string;
      ko_pron?: string;
      pos?: string;
      example?: string;
      lesson?: string;
      tags?: string[];
      added?: string;
      notes?: string;
    }

    let entries: VocabJsonEntry[];
    try {
      const raw = readFileSync(file, "utf-8");
      entries = JSON.parse(raw);
      if (!Array.isArray(entries)) {
        console.error("JSON must be an array of vocabulary entries.");
        process.exit(1);
      }
    } catch (err) {
      console.error(`Failed to parse JSON: ${(err as Error).message}`);
      process.exit(1);
    }

    const valid = entries.filter((e) => e.fi?.trim());
    if (valid.length === 0) {
      console.error("No valid entries found.");
      process.exit(1);
    }

    console.log(`Found ${valid.length} entries in vocabulary.json`);

    // Convert to WordInput
    const words: WordInput[] = valid.map((e) => ({
      fi: e.fi,
      pos: e.pos,
      en: e.en,
      ko: e.ko,
      ko_pron: e.ko_pron,
      example: e.example,
      tags: e.tags,
      lesson: e.lesson,
      notes: e.notes,
      added: e.added,
    }));

    // Dedup check (safety net — vocabulary.json should already be deduped)
    console.log("Checking for duplicates...");
    const { clean, duplicates } = checkDedup(words);

    if (duplicates.length > 0) {
      console.log(`\n\u274c Duplicates (${duplicates.length}, skipped):`);
      for (const d of duplicates.slice(0, 20)) {
        console.log(`  ${d.word.fi} — ${d.reason}`);
      }
      if (duplicates.length > 20) {
        console.log(`  ... and ${duplicates.length - 20} more`);
      }
    }

    if (clean.length === 0) {
      console.log("\nNo new words to import (all duplicates).");
      return;
    }

    // Create sentinel article for vocab imports (for occurrences FK)
    const articleId = ensureVocabArticle();

    const count = importWords(clean, articleId);
    console.log(`\n\u2713 Imported ${count} words from vocabulary.json`);
    if (duplicates.length > 0) {
      console.log(`  ${duplicates.length} duplicates skipped`);
    }

    // Show summary
    const sample = clean.slice(0, 10);
    for (const w of sample) {
      const en = w.en ? ` \u2014 ${w.en}` : "";
      const ko = w.ko ? ` / ${w.ko}` : "";
      console.log(`  ${w.fi} (${w.pos || "?"})${en}${ko}`);
    }
    if (clean.length > 10) {
      console.log(`  ... and ${clean.length - 10} more`);
    }
  });

// ── words ──────────────────────────────────────────────────
program
  .command("words")
  .description("List collected words by frequency")
  .option("--min-freq <n>", "Minimum frequency", "1")
  .option("--limit <n>", "Maximum words to show", "50")
  .option("--page <n>", "Only words from specific article page")
  .action(
    (opts: {
      minFreq: string;
      limit: string;
      page?: string;
    }) => {
      const words = listWords({
        minFreq: Number(opts.minFreq),
        limit: Number(opts.limit),
        page: opts.page ? Number(opts.page) : undefined,
      });

      if (words.length === 0) {
        console.log("No words found. Run `yle-words fetch` then analyze articles.");
        return;
      }

      console.log(
        `${"WORD".padEnd(22)} ${"FREQ".padStart(4)} ${"POS".padEnd(10)} ${"EN".padEnd(22)} KO`,
      );
      console.log("\u2500".repeat(80));
      for (const w of words) {
        console.log(
          `${w.fi.padEnd(22)} ${String(w.frequency).padStart(4)} ${(w.pos || "-").padEnd(10)} ${(w.en || "-").padEnd(22)} ${w.ko || "-"}`,
        );
      }
      console.log(`\n${words.length} words`);
    },
  );

// ── save ───────────────────────────────────────────────────
program
  .command("save <words...>")
  .description("Show word details with context")
  .action((wordList: string[]) => {
    for (const input of wordList) {
      const w = findWord(input);
      if (!w) {
        console.error(`  \u2717 "${input}" not found in DB`);
        continue;
      }

      console.log(
        `  \u2713 ${w.fi} (${w.pos || "?"}) — ${w.en || "?"} / ${w.ko || "?"} [\u00d7${w.frequency}]`,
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
  });

// ── export ─────────────────────────────────────────────────
program
  .command("export")
  .description("Export all DB words to vocabulary.json (full dump)")
  .option("--dry-run", "Preview without writing")
  .action((opts: { dryRun?: true }) => {
    const { entries, total, path } = exportToVocab(!!opts.dryRun);

    if (entries.length === 0) {
      console.log("No words in DB. Import words first.");
      return;
    }

    if (opts.dryRun) {
      console.log(`Would export ${total} words to ${path}`);
      console.log();
      for (const e of entries.slice(0, 30)) {
        console.log(`  ${e.fi.padEnd(20)} ${e.en.padEnd(22)} ${e.ko}`);
      }
      if (entries.length > 30) {
        console.log(`  ... and ${entries.length - 30} more`);
      }
    } else {
      console.log(`\u2713 Exported ${total} words to ${path}`);
      console.log(`  vocabulary.json + vocabulary.js updated`);
    }
  });

// ── selko ─────────────────────────────────────────────────
program
  .command("selko")
  .description("Fetch Selkouutiset (simple Finnish news) articles")
  .option("-n, --count <n>", "Number of recent broadcasts to fetch", "5")
  .action(async (opts: { count: string }) => {
    const limit = Number(opts.count);
    console.log(`Fetching up to ${limit} recent Selkouutiset broadcasts...`);

    let broadcasts: Awaited<ReturnType<typeof fetchArchive>>;
    try {
      broadcasts = await fetchArchive(limit);
    } catch (err) {
      console.error(`Failed to fetch archive: ${(err as Error).message}`);
      return;
    }

    if (broadcasts.length === 0) {
      console.log("No broadcasts found.");
      return;
    }

    console.log(`Found ${broadcasts.length} broadcasts\n`);

    let newCount = 0;
    let skipCount = 0;

    for (const meta of broadcasts) {
      try {
        const { headline, content } = await fetchSelkoArticle(meta.url);
        const title = headline || meta.headline;
        const stories = parseSelkoStories(meta.contentId, title, content);

        for (const story of stories) {
          const isNew = addArticle(
            story.page,
            story.subpage,
            story.category,
            story.title,
            story.body,
            "selko",
          );
          if (isNew) {
            newCount++;
            console.log(`  \u2713 ${story.category}: ${story.body.slice(0, 50)}...`);
          } else {
            skipCount++;
          }
        }
      } catch (err) {
        console.error(`  \u2717 ${meta.contentId}: ${(err as Error).message}`);
      }
    }

    console.log(
      `\n\u2713 ${newCount} new stories stored, ${skipCount} duplicates skipped`,
    );
  });

program.parse();
