import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseInput } from "../src/pipeline/parse.js";

const __dir = dirname(fileURLToPath(import.meta.url));
const TMP = join(__dir, ".tmp-parse");

beforeAll(() => mkdirSync(TMP, { recursive: true }));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));

function writeTmp(name: string, content: string): string {
  const path = join(TMP, name);
  writeFileSync(path, content);
  return path;
}

describe("parseInput — CSV", () => {
  it("parses CSV with header row", () => {
    const path = writeTmp(
      "with-header.csv",
      `fi,en,ko,pos\ntalo,house,집,noun\nkissa,cat,고양이,noun`,
    );
    const result = parseInput(path);
    expect(result).toHaveLength(2);
    expect(result[0].fi).toBe("talo");
    expect(result[0].en).toBe("house");
    expect(result[0].ko).toBe("집");
    expect(result[0].pos).toBe("noun");
  });

  it("parses CSV without header (uses default column order)", () => {
    const path = writeTmp("no-header.csv", `koira,dog,개,noun`);
    const result = parseInput(path);
    expect(result).toHaveLength(1);
    expect(result[0].fi).toBe("koira");
    expect(result[0].en).toBe("dog");
  });

  it("recognizes header aliases (finnish, english, korean)", () => {
    const path = writeTmp(
      "aliases.csv",
      `finnish,english,korean\npäivä,day,날`,
    );
    const result = parseInput(path);
    expect(result).toHaveLength(1);
    expect(result[0].fi).toBe("päivä");
    expect(result[0].en).toBe("day");
    expect(result[0].ko).toBe("날");
  });

  it("handles quoted fields with commas", () => {
    const path = writeTmp(
      "quoted.csv",
      `fi,en,ko\n"hyvää huomenta","good morning","좋은 아침"`,
    );
    const result = parseInput(path);
    expect(result).toHaveLength(1);
    expect(result[0].fi).toBe("hyvää huomenta");
    expect(result[0].en).toBe("good morning");
  });

  it("skips rows without fi field", () => {
    const path = writeTmp("empty-fi.csv", `fi,en\n,hello\ntalo,house`);
    const result = parseInput(path);
    expect(result).toHaveLength(1);
    expect(result[0].fi).toBe("talo");
  });

  it("parses tags with pipe separator", () => {
    const path = writeTmp(
      "tags.csv",
      `fi,en,ko,pos,tags\ntalo,house,집,noun,basic|A1`,
    );
    const result = parseInput(path);
    expect(result[0].tags).toEqual(["basic", "A1"]);
  });
});

describe("parseInput — JSON", () => {
  it("parses JSON array of word objects", () => {
    const data = [
      { fi: "talo", en: "house", ko: "집", pos: "noun" },
      { fi: "kissa", en: "cat", ko: "고양이", pos: "noun" },
    ];
    const path = writeTmp("words.json", JSON.stringify(data));
    const result = parseInput(path);
    expect(result).toHaveLength(2);
    expect(result[0].fi).toBe("talo");
  });

  it("filters out entries without fi field", () => {
    const data = [{ fi: "talo", en: "house" }, { en: "cat" }, { fi: "" }];
    const path = writeTmp("partial.json", JSON.stringify(data));
    const result = parseInput(path);
    expect(result).toHaveLength(1);
  });

  it("throws on non-array JSON", () => {
    const path = writeTmp("object.json", JSON.stringify({ fi: "talo" }));
    expect(() => parseInput(path)).toThrow("array");
  });
});

describe("parseInput — auto-detection", () => {
  it("detects JSON by extension", () => {
    const path = writeTmp("auto.json", JSON.stringify([{ fi: "talo" }]));
    const result = parseInput(path);
    expect(result).toHaveLength(1);
  });

  it("detects CSV by extension", () => {
    const path = writeTmp("auto.csv", "fi,en\ntalo,house");
    const result = parseInput(path);
    expect(result).toHaveLength(1);
  });

  it("tries JSON then CSV for unknown extensions", () => {
    const path = writeTmp("auto.txt", "fi,en\ntalo,house");
    const result = parseInput(path);
    expect(result).toHaveLength(1);
  });
});
