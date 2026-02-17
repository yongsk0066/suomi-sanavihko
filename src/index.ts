import "./config.js"; // load .env first
import { Command } from "commander";
import { readFileSync, existsSync } from "node:fs";
import { fetchPage, parsePageRange } from "./api.js";
import { parsePage, formatArticleText } from "./parser.js";
import {
  addArticle,
  listArticles,
  getArticle,
  markAnalyzed,
  importWords,
  listWords,
  findWord,
  getWordOccurrences,
  type WordInput,
} from "./db.js";
import { exportToVocab, getExistingWords } from "./export.js";
import { checkDedup } from "./dedup.js";
import { config } from "./config.js";
import { join } from "node:path";

const DEFAULT_PAGES = "103-112,131-140,161-165";

const program = new Command();
program
  .name("yle-words")
  .description("YLE Teletext Finnish word collector")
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
  .action((opts: { json?: true }) => {
    const articles = listArticles();

    if (articles.length === 0) {
      console.log("No articles. Run `yle-words fetch` first.");
      return;
    }

    if (opts.json) {
      const data = articles.map((a) => ({
        id: a.id,
        page: a.page,
        category: a.category,
        title: a.title,
        analyzed: a.analyzed === 1,
        fetchedAt: a.fetched_at,
      }));
      console.log(JSON.stringify(data, null, 2));
      return;
    }

    console.log(
      `${"Page".padEnd(6)} ${"Category".padEnd(12)} ${"Title".padEnd(45)} Analyzed`,
    );
    console.log("\u2500".repeat(75));
    for (const a of articles) {
      console.log(
        `${String(a.page).padEnd(6)} ${(a.category || "-").padEnd(12)} ${a.title.slice(0, 44).padEnd(45)} ${a.analyzed ? "\u2713" : "\u2717"}`,
      );
    }
    console.log(`\n${articles.length} articles`);
  });

// ── read ───────────────────────────────────────────────────
program
  .command("read [page]")
  .description("Display a teletext page (reading practice)")
  .option("--db", "Read from DB instead of live API")
  .action(async (page?: string, opts?: { db?: true }) => {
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
  .action((file: string, opts: { page?: string }) => {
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
    if (opts.page) {
      const article = getArticle(Number(opts.page));
      if (article) {
        articleId = article.id;
        markAnalyzed(article.id);
      }
    }

    const count = importWords(clean, articleId || 0);
    console.log(`\n\u2713 Imported ${count} words (${duplicates.length} duplicates skipped)`);

    if (articleId) {
      console.log(`  Associated with article p.${opts.page}`);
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

// ── words ──────────────────────────────────────────────────
program
  .command("words")
  .description("List collected words by frequency")
  .option("--min-freq <n>", "Minimum frequency", "1")
  .option("--limit <n>", "Maximum words to show", "50")
  .option("--new", "Only words not in vocabulary.json")
  .option("--page <n>", "Only words from specific article page")
  .action(
    (opts: {
      minFreq: string;
      limit: string;
      new?: true;
      page?: string;
    }) => {
      let words = listWords({
        minFreq: Number(opts.minFreq),
        limit: opts.new ? 10000 : Number(opts.limit),
        page: opts.page ? Number(opts.page) : undefined,
      });

      if (opts.new) {
        const vocabWords = getExistingWords();
        words = words.filter((w) => !vocabWords.has(w.fi));
        words = words.slice(0, Number(opts.limit));
      }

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
          console.log(`    p.${occ.page}: "${occ.sentence}"`);
        }
      }
      console.log();
    }
  });

// ── export ─────────────────────────────────────────────────
program
  .command("export")
  .description("Export words to vocabulary.json")
  .option("--dry-run", "Preview without writing")
  .action((opts: { dryRun?: true }) => {
    const { exported, skipped, total, path } = exportToVocab(!!opts.dryRun);

    if (exported.length === 0 && skipped === 0) {
      console.log("No unexported words. Import words first.");
      return;
    }

    if (opts.dryRun) {
      console.log(`Would export ${exported.length} words to ${path}`);
      if (skipped > 0) console.log(`  (${skipped} already in vocabulary, skipped)`);
      console.log();
      for (const e of exported) {
        console.log(`  ${e.fi.padEnd(20)} ${e.en.padEnd(22)} ${e.ko}`);
      }
    } else {
      console.log(`\u2713 Exported ${exported.length} words to ${path}`);
      if (skipped > 0) console.log(`  ${skipped} duplicates skipped`);
      console.log(`  Vocabulary total: ${total} words`);
      for (const e of exported) {
        console.log(`  + ${e.fi}`);
      }
    }
  });

program.parse();
