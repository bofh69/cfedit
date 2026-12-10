import { describe, expect, it } from "vitest";
import type { Changes } from "../src/lib/api";
import { bothChanged, runs, touchedLines } from "../src/lib/threeway";

function text(hunks: Changes["hunks"]): Changes {
  return {
    binary: false,
    hunks,
    added: 0,
    removed: 0,
    truncated: false,
    structure: null,
    structure_truncated: false,
  };
}

function map(header: string[], tiles: [number, number][]): Changes {
  return {
    ...text([]),
    structure: {
      kind: "map",
      header: header.map((key) => ({ key, from: "a", to: "b" })),
      tiles: tiles.map(([x, y]) => ({ x, y, objects: [] })),
    },
  };
}

describe("the three-way comparison", () => {
  it("finds the origin's lines a diff touches", () => {
    const c = text([
      { old_start: 2, new_start: 2, lines: [" a", "-b", "+B", " c", "+d"] },
    ]);
    // b (line 3) changed; d added before line 5.
    expect([...touchedLines(c)].sort()).toEqual([3, 5]);
  });

  it("finds lines both changed", () => {
    const request = text([
      { old_start: 1, new_start: 1, lines: ["-one", "+One", " two", " three"] },
    ]);
    const git = text([
      { old_start: 1, new_start: 1, lines: ["-one", "+ONE", " two", "-three"] },
    ]);
    expect(bothChanged(request, git).lines).toEqual([1]);
    const elsewhere = text([
      { old_start: 2, new_start: 2, lines: ["-two", "+2"] },
    ]);
    expect(bothChanged(request, elsewhere).lines).toEqual([]);
  });

  it("finds tiles and header keys both changed on a map", () => {
    const both = bothChanged(
      map(
        ["name"],
        [
          [1, 1],
          [2, 3],
        ],
      ),
      map(
        ["name", "region"],
        [
          [2, 3],
          [4, 4],
        ],
      ),
    );
    expect(both.tiles).toEqual([{ x: 2, y: 3 }]);
    expect(both.header).toEqual(["name"]);
  });

  it("writes runs of lines", () => {
    expect(runs([7, 3, 5, 6])).toEqual(["3", "5–7"]);
  });
});
