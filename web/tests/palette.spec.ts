import { describe, expect, it } from "vitest";
import { matchScore, typedTile } from "../src/lib/palette";

describe("typedTile", () => {
  it("reads x, y and x y", () => {
    expect(typedTile("12, 4")).toEqual({ x: 12, y: 4 });
    expect(typedTile(" 3 7 ")).toEqual({ x: 3, y: 7 });
    expect(typedTile("3,7")).toEqual({ x: 3, y: 7 });
  });
  it("is null for anything else", () => {
    expect(typedTile("12")).toBeNull();
    expect(typedTile("a, b")).toBeNull();
    expect(typedTile("-1, 2")).toBeNull();
  });
});

describe("matchScore", () => {
  it("needs every word", () => {
    expect(matchScore("maps/test/start", "test start")).not.toBeNull();
    expect(matchScore("maps/test/start", "test dest")).toBeNull();
  });
  it("ignores case", () => {
    expect(matchScore("Tool: Paint", "paint")).not.toBeNull();
  });
  it("puts starts of words first", () => {
    const start = matchScore("start", "st")!;
    const word = matchScore("maps/start", "st")!;
    const inside = matchScore("maps/test", "st")!;
    expect(start).toBeLessThan(word);
    expect(word).toBeLessThan(inside);
  });
  it("matches anything with an empty query", () => {
    expect(matchScore("Undo", "")).not.toBeNull();
  });
});
