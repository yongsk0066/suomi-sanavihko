#!/usr/bin/env bun
import "./config.js";
import { Command } from "commander";
import { existsSync } from "node:fs";
import { fetchPage, parsePageRange } from "./sources/api.js";
import { parsePage, formatArticleText } from "./sources/parser.js";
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
  getAllWordsFi,
  ensureVocabArticle,
  type WordInput,
} from "./store/db.js";
import { exportToVocab } from "./store/export.js";
import { checkDedup } from "./pipeline/dedup.js";
import { parseInput } from "./pipeline/parse.js";
import { enrich } from "./pipeline/enrich.js";
import {
  fetchArchive,
  fetchSelkoArticle,
  parseSelkoStories,
} from "./sources/selko.js";

const DEFAULT_PAGES = "103-112,131-140,161-165";

const program = new Command();
program
  .name("suomi-sanavihko")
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
      console.log(
        `\u2500\u2500\u2500 ${article.category} (${src}) \u2500\u2500\u2500`,
      );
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
      console.log(
        `\u2500\u2500\u2500 ${article.category} (p.${article.page}) \u2500\u2500\u2500`,
      );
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

// ── add ───────────────────────────────────────────────────
program
  .command("add <file>")
  .description(
    "Add words to vocabulary (parse → enrich → dedup → store → export)",
  )
  .option("--no-enrich", "Skip AI enrichment (for pre-enriched data)")
  .option("--no-export", "Skip auto-export after adding")
  .option("--source <name>", "Source tag for notes field")
  .option("--lesson <num>", "Default lesson number")
  .option("--article <id>", "Associate with article DB id")
  .action(
    async (
      file: string,
      opts: {
        enrich: boolean;
        export: boolean;
        source?: string;
        lesson?: string;
        article?: string;
      },
    ) => {
      if (!existsSync(file)) {
        console.error(`File not found: ${file}`);
        process.exit(1);
      }

      // 1. Parse (CSV or JSON)
      let words;
      try {
        words = parseInput(file);
      } catch (err) {
        console.error(`Failed to parse input: ${(err as Error).message}`);
        process.exit(1);
      }

      if (words.length === 0) {
        console.error("No valid words found (each must have 'fi' field).");
        process.exit(1);
      }

      console.log(`Parsed ${words.length} words from ${file}`);

      // 2. Enrich (fill missing fields via Claude)
      const enriched = opts.enrich === false ? words : await enrich(words);

      // 3. Attach metadata
      const today = new Date().toISOString().slice(0, 10);
      const prepared: WordInput[] = enriched.map((w) => {
        let notes = w.notes?.trim() || "";
        if (opts.source) {
          notes = notes
            ? `source: ${opts.source}; ${notes}`
            : `source: ${opts.source}`;
        }
        return {
          fi: w.fi,
          en: w.en,
          ko: w.ko,
          ko_pron: w.ko_pron,
          pos: w.pos,
          example: w.example,
          tags: w.tags,
          lesson: w.lesson || opts.lesson,
          notes,
          added: today,
        };
      });

      // 4. Dedup (check against DB via Voikko)
      console.log(`Checking ${prepared.length} words for duplicates...`);
      const { clean, duplicates, near_matches } = await checkDedup(prepared);

      if (duplicates.length > 0) {
        console.log(`\n\u274c Duplicates (${duplicates.length}, skipped):`);
        for (const d of duplicates) {
          console.log(`  ${d.word.fi} — ${d.reason}`);
        }
      }

      if (near_matches.length > 0) {
        console.log(
          `\n\u26a0\ufe0f  Near matches (${near_matches.length}, imported but flagged):`,
        );
        for (const nm of near_matches) {
          const sims = nm.similar
            .map((s) => `${s.fi}(d=${s.distance})`)
            .join(", ");
          console.log(`  ${nm.word.fi} ~ ${sims}`);
        }
      }

      if (clean.length === 0) {
        console.log("\nNo new words to add (all duplicates).");
        return;
      }

      // 5. Store in DB
      let articleId = 0;
      if (opts.article) {
        const article = getArticleById(Number(opts.article));
        if (article) {
          articleId = article.id;
          markAnalyzed(article.id);
        }
      }

      const count = importWords(clean, articleId || ensureVocabArticle());
      console.log(
        `\n\u2713 Added ${count} words (${duplicates.length} duplicates skipped)`,
      );

      // Show summary
      for (const w of clean.slice(0, 20)) {
        const en = w.en ? ` \u2014 ${w.en}` : "";
        const ko = w.ko ? ` / ${w.ko}` : "";
        console.log(`  ${w.fi} (${w.pos || "?"})${en}${ko}`);
      }
      if (clean.length > 20) {
        console.log(`  ... and ${clean.length - 20} more`);
      }

      // 6. Export
      if (opts.export !== false) {
        exportToVocab(false);
        console.log(`  vocabulary.json updated`);
      }
    },
  );

// ── audit ─────────────────────────────────────────────────
program
  .command("audit")
  .description("Check DB for internal duplicates via Voikko")
  .action(async () => {
    const allWords = getAllWordsFi();
    if (allWords.length === 0) {
      console.log("No words in DB.");
      return;
    }

    console.log(`Auditing ${allWords.length} words for internal duplicates...`);
    const asInputs: WordInput[] = allWords.map((fi) => ({ fi }));
    const { duplicates, near_matches } = await checkDedup(asInputs);

    if (duplicates.length === 0 && near_matches.length === 0) {
      console.log("\u2713 No duplicates found.");
      return;
    }

    if (duplicates.length > 0) {
      console.log(`\n\u274c Exact/lemma duplicates (${duplicates.length}):`);
      for (const d of duplicates) {
        console.log(`  ${d.word.fi} — ${d.reason}`);
      }
    }

    if (near_matches.length > 0) {
      console.log(`\n\u26a0\ufe0f  Near matches (${near_matches.length}):`);
      for (const nm of near_matches) {
        const sims = nm.similar
          .map((s) => `${s.fi}(d=${s.distance})`)
          .join(", ");
        console.log(`  ${nm.word.fi} ~ ${sims}`);
      }
    }
  });

// ── words ──────────────────────────────────────────────────
program
  .command("words")
  .description("List collected words by frequency")
  .option("--min-freq <n>", "Minimum frequency", "1")
  .option("--limit <n>", "Maximum words to show", "50")
  .option("--page <n>", "Only words from specific article page")
  .action((opts: { minFreq: string; limit: string; page?: string }) => {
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
    console.log("\u2500".repeat(80));
    for (const w of words) {
      console.log(
        `${w.fi.padEnd(22)} ${String(w.frequency).padStart(4)} ${(w.pos || "-").padEnd(10)} ${(w.en || "-").padEnd(22)} ${w.ko || "-"}`,
      );
    }
    console.log(`\n${words.length} words`);
  });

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
      console.log(`  vocabulary.json updated`);
    }
  });

// ── serve ─────────────────────────────────────────────────
program
  .command("serve")
  .description("Serve the vocabulary viewer on a local HTTP server")
  .option("-p, --port <n>", "Port number", "3000")
  .action(async (opts: { port: string }) => {
    const { existsSync } = await import("node:fs");
    const { join, extname } = await import("node:path");
    const { WEB_DIR } = await import("./config.js");

    const port = Number(opts.port);
    const MIME: Record<string, string> = {
      ".html": "text/html",
      ".js": "text/javascript",
      ".json": "application/json",
      ".css": "text/css",
    };

    Bun.serve({
      port,
      fetch(req) {
        const pathname = new URL(req.url).pathname;
        const path = pathname === "/" ? "/index.html" : pathname;
        const filePath = join(WEB_DIR, path);
        if (!existsSync(filePath)) {
          return new Response("Not found", { status: 404 });
        }
        const mime = MIME[extname(filePath)] || "application/octet-stream";
        return new Response(Bun.file(filePath), {
          headers: { "Content-Type": `${mime}; charset=utf-8` },
        });
      },
    });
    console.log(`Serving vocabulary viewer at http://localhost:${port}`);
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
            console.log(
              `  \u2713 ${story.category}: ${story.body.slice(0, 50)}...`,
            );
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
