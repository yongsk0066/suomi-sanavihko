import { readFileSync, existsSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export const PROJECT_ROOT = join(__dirname, "..");
export const DATA_DIR = join(PROJECT_ROOT, "data");
export const TMP_DIR = join(PROJECT_ROOT, "tmp");

// Ensure directories exist
mkdirSync(DATA_DIR, { recursive: true });
mkdirSync(TMP_DIR, { recursive: true });

// Load .env (simple key=value parser, no dependency)
const envPath = join(PROJECT_ROOT, ".env");
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, "utf-8").split("\n")) {
    const m = line.match(/^([^#=\s]+)\s*=\s*(.*)$/);
    if (m) process.env[m[1]] ??= m[2].trim();
  }
}

export const config = {
  appId: process.env.YLE_APP_ID || "",
  appKey: process.env.YLE_APP_KEY || "",
  vocabPath: process.env.VOCAB_PATH || "",
};
