import { describe, it, expect } from "vitest";
import type { RawWord, WordInput, CollectedArticle } from "../src/types.js";

describe("shared types", () => {
  it("RawWord requires only fi field", () => {
    const word: RawWord = { fi: "talo" };
    expect(word.fi).toBe("talo");
    expect(word.en).toBeUndefined();
  });

  it("WordInput extends RawWord with added field", () => {
    const word: WordInput = { fi: "talo", added: "2024-01-01" };
    expect(word.added).toBe("2024-01-01");
  });

  it("CollectedArticle has all required fields", () => {
    const article: CollectedArticle = {
      page: 103,
      subpage: 1,
      category: "KOTIMAA",
      title: "Test",
      body: "Content here",
      source: "teletext",
    };
    expect(article.source).toBe("teletext");
  });
});
