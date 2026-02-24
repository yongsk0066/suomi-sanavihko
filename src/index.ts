#!/usr/bin/env bun
import "./config.js";
import { Command } from "commander";
import { collectArticles } from "./commands/collect.js";
import { addWords } from "./commands/add.js";
import { listCmd, readCmd, wordsCmd, lookupCmd } from "./commands/query.js";
import { exportCmd, auditCmd, serveCmd } from "./commands/manage.js";

const program = new Command();
program
  .name("suomi-sanavihko")
  .description("YLE Finnish word collector (Teletext + Selkouutiset)")
  .version("1.0.0");

// ── Article Collection ───────────────────────────────────

program
  .command("fetch")
  .description("Fetch YLE Teletext news pages and store articles")
  .option("-p, --pages <range>", "Page range", "103-112,131-140,161-165")
  .action(async (opts: { pages: string }) => {
    console.log("Fetching Teletext pages...");
    const r = await collectArticles("teletext", { target: opts.pages });
    console.log(`\n✓ ${r.newCount} new articles, ${r.skipCount} skipped`);
  });

program
  .command("selko")
  .description("Fetch Selkouutiset (simple Finnish news) articles")
  .option("-n, --count <n>", "Number of recent broadcasts", "5")
  .action(async (opts: { count: string }) => {
    console.log(`Fetching Selkouutiset broadcasts...`);
    const r = await collectArticles("selko", { limit: Number(opts.count) });
    console.log(`\n✓ ${r.newCount} new stories, ${r.skipCount} skipped`);
  });

// ── Querying ─────────────────────────────────────────────

program
  .command("list")
  .description("List fetched articles")
  .option("--json", "Output as JSON")
  .option("--source <type>", "Filter by source: teletext|selko")
  .action(listCmd);

program
  .command("read [page]")
  .description("Display an article (reading practice)")
  .option("--db", "Read from DB instead of live API")
  .option("--id <n>", "Read by article DB id")
  .action(readCmd);

program
  .command("words")
  .description("List collected words by frequency")
  .option("--min-freq <n>", "Minimum frequency", "1")
  .option("--limit <n>", "Maximum words to show", "50")
  .option("--page <n>", "Only words from specific article page")
  .action(wordsCmd);

program
  .command("lookup <words...>")
  .description("Look up word details with usage context")
  .action(lookupCmd);

// ── Word Pipeline ────────────────────────────────────────

program
  .command("add <file>")
  .description("Add words (parse → enrich → dedup → store → export)")
  .option("--no-enrich", "Skip AI enrichment")
  .option("--no-export", "Skip auto-export after adding")
  .option("--source <name>", "Source tag for notes field")
  .option("--lesson <num>", "Default lesson number")
  .option("--article <id>", "Associate with article DB id")
  .action(addWords);

// ── Management ───────────────────────────────────────────

program
  .command("export")
  .description("Export all DB words to vocabulary.json")
  .option("--dry-run", "Preview without writing")
  .action(exportCmd);

program
  .command("audit")
  .description("Check DB for internal duplicates via Voikko")
  .action(auditCmd);

program
  .command("serve")
  .description("Serve the vocabulary viewer locally")
  .option("-p, --port <n>", "Port number", "3000")
  .action(serveCmd);

program.parse();
