import { describe, expect, it } from "vitest";
import { formatRoute, parseHash } from "../src/lib/route";

describe("routes", () => {
  it("round-trip files and copies", () => {
    for (const r of [
      { kind: "file", path: "maps/scorn/a b#c" },
      { kind: "file", path: "maps/a&b", at: "0123abcd" },
      { kind: "file", path: "maps/x", tile: { x: 3, y: -1 } },
      {
        kind: "file",
        path: "maps/x",
        diff: { from: "abc1234", to: "def5678" },
      },
      { kind: "file", path: "maps/x", at: "abc1234", diff: { to: "abc1234" } },
      { kind: "copy", id: 12 },
      { kind: "copy", id: 3, tile: { x: 0, y: 49 } },
      { kind: "request", id: 7 },
      { kind: "request", id: 7, tile: { x: 2, y: 2 } },
      { kind: "admin", tab: "users" },
      { kind: "admin", tab: "log" },
    ] as const) {
      expect(parseHash(formatRoute(r))).toEqual(r);
    }
  });

  it("default unknown admin tabs and ignore setup links", () => {
    expect(parseHash("#admin")).toEqual({ kind: "admin", tab: "users" });
    expect(parseHash("#admin=nope")).toEqual({ kind: "admin", tab: "users" });
    expect(parseHash("#setup=abc")).toEqual({ kind: "none" });
  });

  it("accept old plain-path links", () => {
    expect(parseHash("#maps%2Fscorn%2Ftown")).toEqual({
      kind: "file",
      path: "maps/scorn/town",
    });
  });

  it("ignore bad commits and half tiles", () => {
    expect(parseHash("#file=maps%2Fx&at=HEAD~1&x=3")).toEqual({
      kind: "file",
      path: "maps/x",
    });
    // A diff needs `to`; a bad `from` is from nothing.
    expect(parseHash("#file=maps%2Fx&from=abc1234")).toEqual({
      kind: "file",
      path: "maps/x",
    });
    expect(parseHash("#file=maps%2Fx&from=HEAD&to=abc1234")).toEqual({
      kind: "file",
      path: "maps/x",
      diff: { to: "abc1234" },
    });
  });

  it("reject bad copy ids and empty hashes", () => {
    expect(parseHash("#copy=abc")).toEqual({ kind: "none" });
    expect(parseHash("#copy=0")).toEqual({ kind: "none" });
    expect(parseHash("#request=x")).toEqual({ kind: "none" });
    expect(parseHash("")).toEqual({ kind: "none" });
  });
});
