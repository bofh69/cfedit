import { describe, expect, it } from "vitest";
import { formatRoute, parseHash } from "../src/lib/route";

describe("routes", () => {
  it("round-trip files and copies", () => {
    for (const r of [
      { kind: "file", path: "maps/scorn/a b#c" },
      { kind: "copy", id: 12 },
    ] as const) {
      expect(parseHash(formatRoute(r))).toEqual(r);
    }
  });

  it("accept old plain-path links", () => {
    expect(parseHash("#maps%2Fscorn%2Ftown")).toEqual({
      kind: "file",
      path: "maps/scorn/town",
    });
  });

  it("reject bad copy ids and empty hashes", () => {
    expect(parseHash("#copy=abc")).toEqual({ kind: "none" });
    expect(parseHash("#copy=0")).toEqual({ kind: "none" });
    expect(parseHash("")).toEqual({ kind: "none" });
  });
});
