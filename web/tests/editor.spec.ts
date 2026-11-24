import { describe, expect, it } from "vitest";
import type { ArchIndex } from "../src/lib/api";
import { erase, floodFill, objectsAt, paint, pick } from "../src/lib/editor";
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

describe("paint", () => {
  it("stacks objects and skips repeating the top one", () => {
    let doc = paint(blank(2, 2), "chest", 1, 0, index);
    doc = paint(doc, "chest", 1, 0, index);
    doc = paint(doc, "wall", 1, 0, index);
    expect(archesAt(doc, 1, 0)).toEqual(["chest", "wall"]);
  });

  it("replaces the floor and keeps it at the bottom", () => {
    let doc = paint(blank(2, 2), "grass", 0, 0, index);
    doc = paint(doc, "chest", 0, 0, index);
    doc = paint(doc, "stone", 0, 0, index);
    expect(archesAt(doc, 0, 0)).toEqual(["stone", "chest"]);
    expect(paint(doc, "stone", 0, 0, index)).toBe(doc);
  });
});

describe("erase and pick", () => {
  it("removes the top object or all", () => {
    let doc = paint(
      paint(paint(blank(1, 1), "grass", 0, 0, index), "chest", 0, 0, index),
      "wall",
      0,
      0,
      index,
    );
    expect(pick(doc, 0, 0)).toBe("wall");
    doc = erase(doc, 0, 0);
    expect(archesAt(doc, 0, 0)).toEqual(["grass", "chest"]);
    expect(archesAt(erase(doc, 0, 0, true), 0, 0)).toEqual([]);
    expect(erase(blank(1, 1), 0, 0).toText()).toBe(blank(1, 1).toText());
  });
});

describe("floodFill", () => {
  it("fills the connected area with the same floor only", () => {
    // 3×1: grass grass stone, chest on (1,0).
    let doc = blank(3, 1);
    for (const [a, x] of [
      ["grass", 0],
      ["grass", 1],
      ["stone", 2],
    ] as const)
      doc = paint(doc, a, x, 0, index);
    doc = paint(doc, "chest", 1, 0, index);
    const r = floodFill(doc, "stone", 0, 0, 3, 1, index);
    expect(r.tiles).toBe(2);
    expect(archesAt(r.doc, 0, 0)).toEqual(["stone"]);
    expect(archesAt(r.doc, 1, 0)).toEqual(["stone", "chest"]);
    expect(archesAt(r.doc, 2, 0)).toEqual(["stone"]);
  });

  it("fills empty areas and refuses non-floor arches", () => {
    const r = floodFill(blank(2, 2), "grass", 0, 0, 2, 2, index);
    expect(r.tiles).toBe(4);
    expect(floodFill(blank(2, 2), "chest", 0, 0, 2, 2, index).tiles).toBe(0);
  });
});
