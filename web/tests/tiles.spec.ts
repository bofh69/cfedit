import { describe, expect, it } from "vitest";
import type { ArchIndex, MapView } from "../src/lib/api";
import {
  archColour,
  coverLookup,
  lineTiles,
  outOfBounds,
  tileStacks,
} from "../src/lib/tiles";
import { encodePath } from "../src/lib/api";

const map: MapView = {
  name: "Test",
  width: 2,
  height: 2,
  header: [],
  objects: [
    { arch: "grass", x: 0, y: 0, attrs: [] },
    { arch: "chest", x: 0, y: 0, attrs: [] },
    { arch: "wall", x: 1, y: 1, attrs: [] },
    { arch: "lost", x: 5, y: 0, attrs: [] },
  ],
};

describe("tileStacks", () => {
  it("groups objects per tile, bottom first", () => {
    const stacks = tileStacks(map);
    expect(stacks.map((s) => s.map((o) => o.arch))).toEqual([
      ["grass", "chest"],
      [],
      [],
      ["wall"],
    ]);
  });

  it("reports objects outside the map", () => {
    expect(outOfBounds(map).map((o) => o.arch)).toEqual(["lost"]);
  });
});

describe("coverLookup", () => {
  const index = {
    commit: "x",
    tile_size: 32,
    arches: {
      grass: { is_floor: true },
      // A 2×2 house whose head is its top-left part.
      house: { bounds: [0, 0, 1, 1] },
    },
    animations: {},
    smooth_faces: {},
  } as unknown as ArchIndex;
  const big: MapView = {
    ...map,
    width: 3,
    height: 3,
    objects: [
      { arch: "sign", x: 0, y: 0, attrs: [] },
      { arch: "house", x: 0, y: 0, attrs: [] },
      { arch: "torch", x: 0, y: 0, attrs: [] },
      { arch: "chest", x: 1, y: 1, attrs: [] },
      { arch: "grass", x: 1, y: 1, attrs: [] },
      { arch: "rock", x: 2, y: 2, attrs: [] },
    ],
  };
  const stacks = tileStacks(big);
  const at = (x: number, y: number, i: ArchIndex | null = index) =>
    coverLookup(big, stacks, i)(x, y).map((o) => o.arch);

  it("adds big objects with a part on the tile, in drawing order", () => {
    // Floors, other objects, then big objects, whatever the file order.
    expect(at(1, 1)).toEqual(["grass", "chest", "house"]);
    expect(at(0, 0)).toEqual(["sign", "torch", "house"]);
    expect(at(2, 2)).toEqual(["rock"]);
    expect(at(2, 0)).toEqual([]);
  });

  it("shows only the head tile's objects without an arch index", () => {
    expect(at(1, 1, null)).toEqual(["chest", "grass"]);
    expect(at(0, 0, null)).toEqual(["sign", "house", "torch"]);
  });

  it("includes parts of big objects whose head is off the map", () => {
    const off: MapView = {
      ...big,
      objects: [{ arch: "house", x: -1, y: 0, attrs: [] }],
    };
    const look = coverLookup(off, tileStacks(off), index);
    expect(look(0, 0).map((o) => o.arch)).toEqual(["house"]);
    expect(look(0, 1).map((o) => o.arch)).toEqual(["house"]);
    expect(look(1, 0)).toEqual([]);
  });
});

describe("archColour", () => {
  it("is stable and differs between arches", () => {
    expect(archColour("wall")).toBe(archColour("wall"));
    expect(archColour("wall")).not.toBe(archColour("grass"));
  });
});

describe("encodePath", () => {
  it("encodes segments but keeps slashes", () => {
    expect(encodePath("maps/a b/c#d")).toBe("maps/a%20b/c%23d");
  });
});

describe("lineTiles", () => {
  it("fills the gaps of a straight drag", () => {
    expect(lineTiles({ x: 2, y: 4 }, { x: 2, y: 7 })).toEqual([
      { x: 2, y: 5 },
      { x: 2, y: 6 },
      { x: 2, y: 7 },
    ]);
  });

  it("steps one axis at a time on diagonals and ends at the target", () => {
    const line = lineTiles({ x: 0, y: 0 }, { x: 3, y: -2 });
    expect(line.at(-1)).toEqual({ x: 3, y: -2 });
    let prev = { x: 0, y: 0 };
    for (const p of line) {
      expect(Math.abs(p.x - prev.x) + Math.abs(p.y - prev.y)).toBe(1);
      prev = p;
    }
    expect(line.length).toBe(5);
  });

  it("is empty for the same tile", () => {
    expect(lineTiles({ x: 1, y: 1 }, { x: 1, y: 1 })).toEqual([]);
  });
});
