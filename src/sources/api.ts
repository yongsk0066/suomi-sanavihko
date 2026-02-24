import { config } from "../config.js";

const BASE_URL = "https://external.api.yle.fi/v1/teletext/pages";

// Rate limit: 10 req/s → 120ms between requests
const MIN_INTERVAL_MS = 120;
let lastRequestTime = 0;

async function throttle(): Promise<void> {
  const now = Date.now();
  const elapsed = now - lastRequestTime;
  if (elapsed < MIN_INTERVAL_MS) {
    await new Promise((r) => setTimeout(r, MIN_INTERVAL_MS - elapsed));
  }
  lastRequestTime = Date.now();
}

export interface TeletextPage {
  teletext: {
    page: {
      number: string;
      name: string;
      subpagecount: string;
      time: string;
      subpage: TeletextSubpage[] | TeletextSubpage;
    };
  };
}

export interface TeletextSubpage {
  number: string;
  content: TeletextContent[] | TeletextContent;
}

export interface TeletextContent {
  type: string;
  line: TeletextLine[];
}

export interface TeletextLine {
  number: string;
  Text?: string;
}

export async function fetchPage(page: number): Promise<TeletextPage | null> {
  await throttle();
  const url = `${BASE_URL}/${page}.json?app_id=${config.appId}&app_key=${config.appKey}`;
  const res = await fetch(url);
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(
      `YLE API error: ${res.status} ${res.statusText} (page ${page})`,
    );
  }
  return res.json() as Promise<TeletextPage>;
}

export function parsePageRange(range: string): number[] {
  const pages: number[] = [];
  for (const part of range.split(",")) {
    const trimmed = part.trim();
    if (trimmed.includes("-")) {
      const [start, end] = trimmed.split("-").map(Number);
      for (let i = start; i <= end; i++) pages.push(i);
    } else {
      pages.push(Number(trimmed));
    }
  }
  return pages;
}
