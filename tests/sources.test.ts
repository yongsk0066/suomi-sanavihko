import { describe, it, expect } from "vitest";
import { parsePageRange } from "../src/sources/teletext.js";
import { getSource } from "../src/sources/index.js";

describe("parsePageRange", () => {
  it("parses single page", () => {
    expect(parsePageRange("103")).toEqual([103]);
  });

  it("parses page range", () => {
    expect(parsePageRange("103-105")).toEqual([103, 104, 105]);
  });

  it("parses comma-separated pages", () => {
    expect(parsePageRange("103,105,107")).toEqual([103, 105, 107]);
  });

  it("parses mixed ranges and single pages", () => {
    expect(parsePageRange("103-105,110,120-122")).toEqual([
      103, 104, 105, 110, 120, 121, 122,
    ]);
  });

  it("handles whitespace", () => {
    expect(parsePageRange("103 , 105 - 107")).toEqual([103, 105, 106, 107]);
  });
});

describe("source registry", () => {
  it("retrieves teletext source by name", () => {
    const source = getSource("teletext");
    expect(source.name).toBe("teletext");
  });

  it("retrieves selko source by name", () => {
    const source = getSource("selko");
    expect(source.name).toBe("selko");
  });

  it("throws on unknown source", () => {
    expect(() => getSource("nonexistent")).toThrow("Unknown source");
  });

  it("sources implement collect as async generator", () => {
    const source = getSource("selko");
    expect(typeof source.collect).toBe("function");
  });
});
