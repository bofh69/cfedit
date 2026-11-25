import { describe, expect, it } from "vitest";
import type { ArchIndex } from "../src/lib/api";
import { region } from "../src/lib/contentfill";
import { emptyTiles, objectsAt, place, rectOfTiles } from "../src/lib/editor";
import { joinArches } from "../src/lib/groups";
import { MapDocument, MapObject } from "../src/lib/mapdoc";
import { formatMoves, parseMoves } from "../src/lib/typeschema";

const index = {
  commit: "c",
  tile_size: 32,
  arches: {
    grass: { is_floor: true },
    stone: { is_floor: true },
    chest: {},
    big: { bounds: [0, 0, 1, 0] },
  },
  animations: {},
  smooth_faces: {},
} as unknown as ArchIndex;

const map = (body = "") =>
  MapDocument.parse(`arch map\nwidth 3\nheight 2\nend\n${body}`);
const arches = (d: MapDocument, x: number, y: number) =>
  objectsAt(d, x, y).map((o) => o.arch);

describe("helpers", () => {
  it("places a floor under what is on the tile, replacing the old floor", () => {
    const doc = map("arch grass\nend\narch chest\nend\n");
    const out = place(doc, [MapObject.create("stone", 0, 0, "\n")], index);
    expect(arches(out, 0, 0)).toEqual(["stone", "chest"]);
    const top = place(doc, [MapObject.create("chest", 0, 0, "\n")], index);
    expect(arches(top, 0, 0)).toEqual(["grass", "chest", "chest"]);
  });

  it("spans selected tiles with a rectangle", () => {
    expect(rectOfTiles([])).toBeNull();
    const r = rectOfTiles(["2,1", "0,0"])!;
    expect([r.x0, r.y0, r.x1, r.y1, r.tiles?.size]).toEqual([0, 0, 2, 1, 2]);
  });

  it("does not let a big object off the edge wrap onto the next row", () => {
    // The big object at x 2 sticks out past the right edge (width 3).
    const doc = map("arch big\nx 2\nend\n");
    const free = emptyTiles(doc, 0, 1, 3, 2, false, index)!;
    expect(free.tiles?.has("0,1")).toBe(true);
    expect(free.tiles?.has("2,0")).toBe(false);
  });

  it("finds the connected tiles with the same key", () => {
    const key = (x: number, y: number) => (x === 1 && y === 0 ? "b" : "a");
    const got = region(3, 2, 0, 0, key).map((t) => `${t.x},${t.y}`);
    expect(got.sort()).toEqual(["0,0", "0,1", "1,1", "2,0", "2,1"]);
  });

  it("swaps an object's arch, keeping its attributes and id", () => {
    const doc = map("arch grass\nname lawn\nend\n");
    const o = doc.objects()[0]!;
    const w = o.withArch("stone", "\n");
    expect(w.id).toBe(o.id);
    expect(w.lines.join("")).toBe("arch stone\nname lawn\nend\n");
  });

  it("replaces many objects in one pass", () => {
    const doc = map("arch grass\nend\narch chest\nend\n");
    const [a, b] = doc.objects();
    const out = doc.replaceMany([
      a!.withArch("stone", "\n"),
      b!.withArch("big", "\n"),
    ]);
    expect(out.objects().map((o) => o.arch)).toEqual(["stone", "big"]);
    expect(doc.replaceMany([])).toBe(doc);
  });

  it("counts extra joins as part of a shape group", () => {
    const g = { slots: ["wall", ...Array(15).fill(null)], joins: ["door"] };
    expect([...joinArches(g, () => undefined)].sort()).toEqual([
      "door",
      "wall",
    ]);
  });

  it("reads and writes movement types", () => {
    expect([...parseMoves("walk fly_low")]).toEqual(["walk", "fly_low"]);
    expect(formatMoves(parseMoves("all"))).toBe("all");
    expect(formatMoves(new Set())).toBe("0");
    expect(formatMoves(new Set(["boat", "walk"]))).toBe("walk boat");
  });
});
