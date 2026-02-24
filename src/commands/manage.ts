import { existsSync } from "node:fs";
import { join, extname } from "node:path";
import { WEB_DIR } from "../config.js";
import { exportToVocab } from "../store/export.js";
import { getAllWordsFi } from "../store/db.js";
import { checkDedup } from "../pipeline/dedup.js";
import type { WordInput } from "../types.js";

// ── export ───────────────────────────────────────────────

export function exportCmd(opts: { dryRun?: true }): void {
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
    console.log(`✓ Exported ${total} words to ${path}`);
    console.log(`  vocabulary.json updated`);
  }
}

// ── audit ────────────────────────────────────────────────

export async function auditCmd(): Promise<void> {
  const allWords = getAllWordsFi();
  if (allWords.length === 0) {
    console.log("No words in DB.");
    return;
  }

  console.log(`Auditing ${allWords.length} words for internal duplicates...`);
  const asInputs: WordInput[] = allWords.map((fi) => ({ fi }));
  const { duplicates, near_matches } = await checkDedup(asInputs);

  if (duplicates.length === 0 && near_matches.length === 0) {
    console.log("✓ No duplicates found.");
    return;
  }

  if (duplicates.length > 0) {
    console.log(`\n❌ Exact/lemma duplicates (${duplicates.length}):`);
    for (const d of duplicates) {
      console.log(`  ${d.word.fi} — ${d.reason}`);
    }
  }

  if (near_matches.length > 0) {
    console.log(`\n⚠️  Near matches (${near_matches.length}):`);
    for (const nm of near_matches) {
      const sims = nm.similar
        .map((s) => `${s.fi}(d=${s.distance})`)
        .join(", ");
      console.log(`  ${nm.word.fi} ~ ${sims}`);
    }
  }
}

// ── serve ────────────────────────────────────────────────

export async function serveCmd(opts: { port: string }): Promise<void> {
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
      const filePath = join(WEB_DIR, pathname === "/" ? "/index.html" : pathname);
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
}
