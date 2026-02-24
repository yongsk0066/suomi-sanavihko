import { mkdirSync } from "node:fs";
import { join } from "node:path";

export const PROJECT_ROOT = join(import.meta.dir, "..");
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
