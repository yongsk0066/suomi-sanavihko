import { mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dir = import.meta.dir ?? dirname(fileURLToPath(import.meta.url));
export const PROJECT_ROOT = join(__dir, "..");
export const DATA_DIR = join(PROJECT_ROOT, "data");
export const WEB_DIR = join(PROJECT_ROOT, "web");
export const TMP_DIR = join(PROJECT_ROOT, "tmp");

mkdirSync(DATA_DIR, { recursive: true });
mkdirSync(TMP_DIR, { recursive: true });

// Bun auto-loads .env
export const config = {
  appId: process.env.YLE_APP_ID || "",
  appKey: process.env.YLE_APP_KEY || "",
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || "",
};
