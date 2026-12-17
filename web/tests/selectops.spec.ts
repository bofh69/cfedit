import { describe, expect, it } from "vitest";
import type { ArchIndex } from "../src/lib/api";
import {
  copyIn,
  inRect,
  paint,
  objectsAt,
  rectFrom,
  rectOfTiles,
  tilesOf,
  type Rect,
} from "../src/lib/editor";
import {
  growSelection,
  invertSelection,
  pasteTiled,
  shrinkSelection,
} from "../src/lib/selectops";
import { MapDocument } from "../src/lib/mapdoc";

const index: ArchIndex = {
  commit: "c",
  tile_size: 32,
  arches: {
    grass: { is_floor: true },
    stone: { is_floor: true },
    chest: {},
    wall: {},
  },
  animations: {},
  smooth_faces: {},
};

const blank = (w: number, h: number) =>
  MapDocument.parse(`arch map\nwidth ${w}\nheight ${h}\nend\n`);

const archesAt = (doc: MapDocument, x: number, y: number) =>
  objectsAt(doc, x, y).map((o) => o.arch);

/** The selected tiles as sorted "x,y" keys; none for null. */
const keys = (r: Rect | null) => (r ? [...tilesOf(r)].sort() : []);

/** A rectangle of tiles from corner to corner. */
const box = (x0: number, y0: number, x1: number, y1: number): Rect =>
  rectFrom({ x: x0, y: y0 }, { x: x1, y: y1 });

describe("growSelection", () => {
  it("adds the 8 neighbours of a single tile", () => {
    const g = growSelection(box(0, 0, 0, 0), 3, 3);
    expect(keys(g)).toEqual(["0,0", "0,1", "1,0", "1,1"]);
  });

  it("grows a rectangle into a rectangle without a tile set", () => {
    const g = growSelection(box(1, 1, 1, 1), 3, 3);
    expect(g.tiles).toBeUndefined();
    expect(keys(g)).toHaveLength(9);
  });

  it("grows every part of an odd shape and keeps the shape", () => {
    const r = rectOfTiles(["1,1", "3,3"]) as Rect;
    const g = growSelection(r, 5, 5);
    expect(keys(g)).toContain("2,2");
    expect(keys(g)).toContain("4,4");
    expect(keys(g)).not.toContain("0,4");
    expect(keys(g)).not.toContain("4,0");
    expect(g.tiles).toBeDefined();
  });

  it("drops the objects of a wand selection", () => {
    const r = { ...box(0, 0, 0, 0), objects: new Set([1]) };
    expect(growSelection(r, 2, 2).objects).toBeUndefined();
  });
});

describe("shrinkSelection", () => {
  it("keeps the interior of a rectangle", () => {
    expect(keys(shrinkSelection(box(1, 1, 3, 3), 5, 5))).toEqual(["2,2"]);
  });

  it("keeps a whole map whole, since off-map neighbours count", () => {
    expect(keys(shrinkSelection(box(0, 0, 2, 2), 3, 3))).toHaveLength(9);
  });

  it("drops the edges that touch the selection's inside", () => {
    // Columns 1..3 of a 5x3 map: the tiles at x=1 and x=3 have neighbours
    // outside the selection, but the top and bottom rows touch the map edge,
    // so only the middle column keeps its top and bottom tiles too.
    const s = shrinkSelection(box(1, 0, 3, 2), 5, 3);
    expect(keys(s)).toEqual(["2,0", "2,1", "2,2"]);
  });

  it("returns null when nothing is left", () => {
    expect(shrinkSelection(box(1, 1, 1, 1), 3, 3)).toBeNull();
  });

  it("removes everything around a hole", () => {
    const hole = rectOfTiles(
      [...tilesOf(box(0, 0, 2, 2))].filter((k) => k !== "1,1"),
    ) as Rect;
    expect(shrinkSelection(hole, 3, 3)).toBeNull();
  });

  it("shrinks an odd shape to the tiles still fully surrounded", () => {
    const r = rectOfTiles(
      [...tilesOf(box(0, 0, 4, 4))].filter((k) => k !== "0,4"),
    ) as Rect;
    const s = shrinkSelection(r, 5, 5);
    // (0,4) is gone, so its neighbours (0,3), (1,3), (1,4) fall out too.
    expect(keys(s)).not.toContain("1,3");
    expect(keys(s)).toContain("2,2");
    expect(keys(s)).not.toContain("0,4");
  });
});

describe("invertSelection", () => {
  it("selects the whole map when nothing was selected", () => {
    expect(keys(invertSelection(null, 2, 2))).toEqual([
      "0,0",
      "0,1",
      "1,0",
      "1,1",
    ]);
  });

  it("selects the rest of the map", () => {
    const inv = invertSelection(box(0, 0, 0, 0), 2, 2);
    expect(keys(inv)).toEqual(["0,1", "1,0", "1,1"]);
    expect(inv?.tiles).toBeDefined();
  });

  it("returns null when the selection is the whole map", () => {
    expect(invertSelection(box(0, 0, 1, 1), 2, 2)).toBeNull();
  });

  it("returns null for an empty map", () => {
    expect(invertSelection(null, 0, 0)).toBeNull();
  });

  it("inverts an odd shape back to the other tiles", () => {
    const r = rectOfTiles(["0,0", "1,1"]) as Rect;
    const inv = invertSelection(r, 2, 2) as Rect;
    expect(keys(inv)).toEqual(["0,1", "1,0"]);
    expect(inRect(inv, 0, 1)).toBe(true);
    expect(inRect(inv, 0, 0)).toBe(false);
  });
});

describe("pasteTiled", () => {
  it("repeats the clip over the whole selection", () => {
    // The clip is one chest.
    const src = paint(blank(3, 2), "chest", 0, 0, index);
    const clip = copyIn(src, box(0, 0, 0, 0));
    const p = pasteTiled(blank(3, 2), clip, box(0, 0, 2, 1), 3, 2, index);
    expect(p.pasted).toBe(6);
    for (let y = 0; y < 2; y++)
      for (let x = 0; x < 3; x++)
        expect(archesAt(p.doc, x, y)).toEqual(["chest"]);
  });

  it("steps by the clip's size", () => {
    // Clip: grass then wall, 2x1.
    const src = paint(
      paint(blank(2, 1), "grass", 0, 0, index),
      "wall",
      1,
      0,
      index,
    );
    const clip = copyIn(src, box(0, 0, 1, 0));
    const p = pasteTiled(blank(4, 1), clip, box(0, 0, 3, 0), 4, 1, index);
    expect(p.pasted).toBe(4);
    expect(archesAt(p.doc, 0, 0)).toEqual(["grass"]);
    expect(archesAt(p.doc, 1, 0)).toEqual(["wall"]);
    expect(archesAt(p.doc, 2, 0)).toEqual(["grass"]);
    expect(archesAt(p.doc, 3, 0)).toEqual(["wall"]);
  });

  it("only places objects on the selected tiles of an odd shape", () => {
    const src = paint(blank(1, 1), "chest", 0, 0, index);
    const clip = copyIn(src, box(0, 0, 0, 0));
    const r = rectOfTiles(["0,0", "2,0"]) as Rect;
    const p = pasteTiled(blank(3, 1), clip, r, 3, 1, index);
    expect(p.pasted).toBe(2);
    expect(archesAt(p.doc, 1, 0)).toEqual([]);
    expect(archesAt(p.doc, 2, 0)).toEqual(["chest"]);
  });

  it("drops copies that fall outside the selection", () => {
    // A 2x2 clip with its object in the corner: only the copy landing
    // inside a 3x3 selection at (1,1) of a 4x4 map stays.
    const src = paint(blank(2, 2), "chest", 1, 1, index);
    const clip = copyIn(src, box(0, 0, 1, 1));
    const p = pasteTiled(blank(4, 4), clip, box(0, 0, 2, 2), 4, 4, index);
    expect(p.pasted).toBe(1);
    expect(archesAt(p.doc, 1, 1)).toEqual(["chest"]);
  });

  it("replaces a floor that is pasted over", () => {
    const grass = paint(blank(1, 1), "grass", 0, 0, index);
    const clip = copyIn(grass, box(0, 0, 0, 0));
    const doc = paint(blank(2, 1), "chest", 0, 0, index);
    const p = pasteTiled(doc, clip, box(0, 0, 1, 0), 2, 1, index);
    expect(archesAt(p.doc, 0, 0)).toEqual(["grass", "chest"]);
    expect(archesAt(p.doc, 1, 0)).toEqual(["grass"]);
  });

  it("returns the same document for an empty clip", () => {
    const doc = blank(2, 2);
    const clip = { width: 0, height: 0, objects: [] };
    const p = pasteTiled(doc, clip, box(0, 0, 1, 1), 2, 2, index);
    expect(p.doc).toBe(doc);
    expect(p.pasted).toBe(0);
  });

  it("returns the same document when nothing lands", () => {
    const doc = blank(2, 2);
    const clip = { width: 1, height: 1, objects: [] };
    const p = pasteTiled(doc, clip, box(0, 0, 1, 1), 2, 2, index);
    expect(p.doc).toBe(doc);
    expect(p.pasted).toBe(0);
  });
});
