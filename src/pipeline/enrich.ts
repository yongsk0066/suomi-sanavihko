import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { RawWord } from "../types.js";

const BATCH_SIZE = Number(process.env.VOCAB_BATCH_SIZE) || 50;
const MAX_CONCURRENCY = 4;
const MAX_RETRIES = 2;

const ENRICH_PROMPT = `\
핀란드어 단어 목록을 완성해줘. 각 단어에 빠진 필드를 채워줘.

필드:
- fi: 핀란드어 단어 (이미 있음)
- en: 영어 뜻 (간결하게, 동사는 to 붙여)
- ko: 한국어 뜻 (간결하게)
- ko_pron: 한국어 발음 (핀란드어→한국어 음차)
- pos: 품사 (noun|verb|adjective|adverb|pronoun|conjunction|phrase|numeral)
- example: 핀란드어 예문 (짧은 문장 1개)

발음 규칙:
- 핀란드어 철자와 발음 1:1
- ä→애, ö→외, y→위, j→이(반모음)
- 겹자음(kk,tt,pp)→된소리(까,따,빠)
- 장모음(aa,ee)→반복(아아,에에)
- r→ㄹ(약한 전동음)

품사 판단:
- 활용형(격변화, 시제)이면 기본형의 품사
- 숙어/구문이면 phrase

이미 값이 있는 필드는 그대로 유지. 빈 필드만 채워줘.`;

const EnrichedWordSchema = z.object({
  fi: z.string(),
  en: z.string().optional().default(""),
  ko: z.string().optional().default(""),
  ko_pron: z.string().optional().default(""),
  pos: z
    .enum([
      "noun",
      "verb",
      "adjective",
      "adverb",
      "pronoun",
      "conjunction",
      "phrase",
      "numeral",
    ])
    .optional()
    .default("noun"),
  example: z.string().optional().default(""),
});

const EnrichedWordsSchema = z.array(EnrichedWordSchema);

const outputSchema = z.toJSONSchema(EnrichedWordsSchema, { reused: "ref" });

/**
 * Enrich a single batch of words via Anthropic API with structured output.
 */
async function enrichBatch(
  client: Anthropic,
  chunk: RawWord[],
  batchNum: number,
  totalBatches: number,
): Promise<RawWord[]> {
  const userMessage = ENRICH_PROMPT + "\n" + JSON.stringify(chunk, null, 0);

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const label = `  → batch ${batchNum}/${totalBatches} (${chunk.length} words)`;
    console.error(label + (attempt ? ` retry ${attempt}` : "") + "...");

    try {
      const response = await client.messages.create({
        model: "claude-sonnet-4-6",
        max_tokens: 8192,
        messages: [{ role: "user", content: userMessage }],
        output_config: {
          format: {
            type: "json_schema" as const,
            schema: outputSchema,
          },
        },
      });

      const text =
        response.content[0].type === "text" ? response.content[0].text : "";
      if (!text) throw new Error("Empty response");

      return EnrichedWordsSchema.parse(JSON.parse(text));
    } catch (err) {
      if (attempt === MAX_RETRIES) {
        console.error(
          `  ✗ Batch ${batchNum} failed after retries: ${(err as Error).message}`,
        );
        return chunk; // return original on failure
      }
    }
  }

  return chunk;
}

/**
 * Fill missing fields (en, ko, ko_pron, pos, example) via Anthropic API.
 * Processes in batches with concurrency control.
 */
export async function enrich(words: RawWord[]): Promise<RawWord[]> {
  if (words.length === 0) return [];

  let client: Anthropic;
  try {
    client = new Anthropic(); // auto-reads ANTHROPIC_API_KEY from env (or Claude Code's env)
  } catch {
    console.error("ANTHROPIC_API_KEY not set — skipping enrichment");
    return words;
  }
  const totalBatches = Math.ceil(words.length / BATCH_SIZE);
  const t0 = Date.now();

  // Split into batches
  const batches: Array<{ chunk: RawWord[]; batchNum: number }> = [];
  for (let i = 0; i < words.length; i += BATCH_SIZE) {
    batches.push({
      chunk: words.slice(i, i + BATCH_SIZE),
      batchNum: Math.floor(i / BATCH_SIZE) + 1,
    });
  }

  // Process with concurrency limit
  const results: RawWord[][] = new Array(batches.length);
  for (let i = 0; i < batches.length; i += MAX_CONCURRENCY) {
    const group = batches.slice(i, i + MAX_CONCURRENCY);
    const groupResults = await Promise.all(
      group.map((b) => enrichBatch(client, b.chunk, b.batchNum, totalBatches)),
    );
    for (let j = 0; j < groupResults.length; j++) {
      results[i + j] = groupResults[j];
    }
  }

  const allResults = results.flat();
  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  console.error(`  ✓ Enriched ${allResults.length} entries in ${elapsed}s`);

  // Merge: enriched values fill gaps but don't overwrite existing data
  const enrichMap = new Map(allResults.map((e) => [e.fi, e]));
  return words.map((w) => {
    const e = enrichMap.get(w.fi);
    if (!e) return w;
    return {
      ...w,
      en: w.en || e.en,
      ko: w.ko || e.ko,
      ko_pron: w.ko_pron || e.ko_pron,
      pos: w.pos || e.pos,
      example: w.example || e.example,
    };
  });
}
