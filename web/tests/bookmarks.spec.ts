import { describe, expect, it } from "vitest";
import { readPaths, withFirst } from "../src/lib/bookmarks.svelte";

describe("recent maps and bookmarks", () => {
  it("reads only paths, each once", () => {
    expect(readPaths(["a", 3, "", "b", "a"])).toEqual(["a", "b"]);
    expect(readPaths("a")).toEqual([]);
    expect(readPaths(undefined)).toEqual([]);
  });

  it("puts a path first, once, and keeps the list short", () => {
    expect(withFirst(["a", "b", "c"], "c", 10)).toEqual(["c", "a", "b"]);
    expect(withFirst(["a", "b", "c"], "d", 3)).toEqual(["d", "a", "b"]);
  });
});
