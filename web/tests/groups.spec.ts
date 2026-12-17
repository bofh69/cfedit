import { describe, expect, it } from "vitest";
import type { ArchIndex } from "../src/lib/api";
import { objectsAt, putOnTile, type InsertMode } from "../src/lib/editor";
import {
  builtinShapes,
  drawShape,
  emptySlots,
  percentages,
  pickRandom,
  pieceFor,
  rejoinAround,
  retile,
  rng,
  SUFFIX_SLOTS,
  type ShapeGroup,
} from "../src/lib/groups";
import { MapDocument, MapObject } from "../src/lib/mapdoc";

const blank = (w: number, h: number) =>
  MapDocument.parse(`arch map\nwidth ${w}\nheight ${h}\nend\n`);

// A wall family named like the real ones: w_0, w_1_2, ... w_4.
const wall: ShapeGroup = { slots: Array(16).fill(null) };
for (const [suffix, slot] of Object.entries(SUFFIX_SLOTS))
  wall.slots[slot] = `w_${suffix}`;

const ctx = (w: number, h: number) => ({
  width: w,
  height: h,
  lookup: () => undefined,
  random: rng(1),
});

const top = (doc: MapDocument, x: number, y: number) =>
  objectsAt(doc, x, y).at(-1)?.arch;

describe("random groups", () => {
  it("shows weights as percentages", () => {
    expect(
      percentages([
        { arch: "a", weight: 1 },
        { arch: "b", weight: 3 },
      ]),
    ).toEqual([25, 75]);
  });

  it("picks by weight, reproducibly", () => {
    const g = {
      entries: [
        { arch: "a", weight: 1 },
        { arch: "b", weight: 3 },
        { arch: "never", weight: 0 },
      ],
    };
    const r = rng(42);
    const picks = Array.from({ length: 4000 }, () => pickRandom(g, r));
    const b = picks.filter((p) => p === "b").length / picks.length;
    expect(b).toBeGreaterThan(0.7);
    expect(b).toBeLessThan(0.8);
    expect(picks).not.toContain("never");
    const again = rng(42);
    expect(pickRandom(g, again)).toBe(picks[0]);
    expect(pickRandom({ entries: [] }, r)).toBeUndefined();
  });
});

describe("shape groups", () => {
  it("falls back to the nearest filled slot", () => {
    const g: ShapeGroup = { slots: Array(16).fill(null) };
    g.slots[5] = "vertical";
    g.slots[15] = "cross";
    expect(pieceFor(g, 5)).toBe("vertical");
    // An end piece north: the vertical joins one extra side, the cross three.
    expect(pieceFor(g, 1)).toBe("vertical");
    expect(emptySlots(g)).toHaveLength(14);
  });

  it("joins a drawn rectangle with corners and straight pieces", () => {
    let doc = blank(3, 3);
    const c = ctx(3, 3);
    for (const [x, y] of [
      [0, 0],
      [1, 0],
      [2, 0],
      [2, 1],
      [2, 2],
      [1, 2],
      [0, 2],
      [0, 1],
    ] as const)
      doc = drawShape(doc, wall, x, y, c);
    expect(top(doc, 0, 0)).toBe("w_2_2_2"); // ┏ joins east and south
    expect(top(doc, 1, 0)).toBe("w_2_1_2"); // horizontal
    expect(top(doc, 2, 0)).toBe("w_2_2_3"); // ┓
    expect(top(doc, 2, 1)).toBe("w_2_1_1"); // vertical
    expect(top(doc, 2, 2)).toBe("w_2_2_4"); // ┛
    expect(top(doc, 0, 2)).toBe("w_2_2_1"); // ┗
    expect(top(doc, 1, 1)).toBeUndefined();
    // One object per tile; drawing again changes nothing.
    expect(doc.objects()).toHaveLength(8);
    expect(drawShape(doc, wall, 1, 0, c).toText()).toBe(doc.toText());
  });

  it("puts a new piece where Paint's insert mode says", () => {
    // Another wall family, s_0, s_1_2, ..., and grass to stand on.
    const other: ShapeGroup = { slots: Array(16).fill(null) };
    for (const [suffix, slot] of Object.entries(SUFFIX_SLOTS))
      other.slots[slot] = `s_${suffix}`;
    const index = {
      commit: "c",
      tile_size: 32,
      arches: {
        grass: { is_floor: true },
        chest: {},
        s_0: { blocksview: true },
        w_0: { blocksview: true },
      },
      animations: {},
      smooth_faces: {},
    } as ArchIndex;
    const c = ctx(1, 1);
    const arches = (doc: MapDocument) =>
      objectsAt(doc, 0, 0).map((o) => o.arch);
    const start = () => {
      let doc = blank(1, 1);
      doc = doc.add([MapObject.create("grass", 0, 0, doc.newline)]);
      doc = drawShape(doc, other, 0, 0, c);
      return doc.add([MapObject.create("chest", 0, 0, doc.newline)]);
    };
    const put = (mode: InsertMode) => (d: MapDocument, p: MapObject) =>
      putOnTile(d, p, mode, index);
    // Auto: the new wall takes the old one's place, and back again.
    const base = start();
    const old = objectsAt(base, 0, 0)[1]!;
    let doc = drawShape(base, wall, 0, 0, c, put("auto"));
    expect(arches(doc)).toEqual(["grass", "w_0", "chest"]);
    expect(objectsAt(doc, 0, 0)[1]!.id).toBe(old.id);
    doc = drawShape(doc, other, 0, 0, c, put("auto"));
    expect(arches(doc)).toEqual(["grass", "s_0", "chest"]);
    // Just above the floor: under the old wall.
    doc = drawShape(start(), wall, 0, 0, c, put("abovefloor"));
    expect(arches(doc)).toEqual(["grass", "w_0", "s_0", "chest"]);
    // On top, which is also what happens without `put`.
    expect(arches(drawShape(start(), wall, 0, 0, c, put("top")))).toEqual([
      "grass",
      "s_0",
      "chest",
      "w_0",
    ]);
    expect(arches(drawShape(start(), wall, 0, 0, c))).toEqual([
      "grass",
      "s_0",
      "chest",
      "w_0",
    ]);
  });

  it("re-joins the neighbours after an erase and keeps attributes", () => {
    let doc = blank(3, 1);
    const c = ctx(3, 1);
    for (const x of [0, 1, 2]) doc = drawShape(doc, wall, x, 0, c);
    const mid = objectsAt(doc, 0, 0)[0]!;
    doc = doc.replace(mid.withAttr("name", "west end", doc.newline));
    doc = doc.remove(new Set(objectsAt(doc, 1, 0).map((o) => o.id)));
    doc = rejoinAround(doc, wall, 1, 0, c);
    expect(top(doc, 0, 0)).toBe("w_0");
    expect(objectsAt(doc, 0, 0)[0]!.view.attrs).toContainEqual([
      "name",
      "west end",
    ]);
    expect(top(doc, 2, 0)).toBe("w_0");
  });

  it("re-tiles another wall style in a selection", () => {
    let doc = blank(3, 1);
    const c = ctx(3, 1);
    const other: ShapeGroup = {
      slots: wall.slots.map((a) => (a as string).replace("w_", "o_")),
    };
    for (const x of [0, 1, 2]) doc = drawShape(doc, other, x, 0, c);
    const r = retile(
      doc,
      wall,
      { x0: 0, y0: 0, x1: 2, y1: 0 },
      new Set(other.slots as string[]),
      c,
    );
    expect(r.tiles).toBe(3);
    expect([0, 1, 2].map((x) => top(r.doc, x, 0))).toEqual([
      "w_1_4",
      "w_2_1_2",
      "w_1_3",
    ]);
  });

  it("finds the wall families in the arch index", () => {
    const arches: ArchIndex["arches"] = {};
    for (const [suffix, slot] of Object.entries(SUFFIX_SLOTS)) {
      const hex = slot.toString(16).toUpperCase();
      arches[`bwall_${suffix}`] = { face: `bwall_${hex}.111` };
      // Lakes number their faces the other way round.
      arches[`lake_${suffix}`] = {
        face: `lake_${(15 - slot).toString(16)}.111`,
      };
    }
    arches["lake_0"]!.face = "lake_F.111";
    const index: ArchIndex = {
      commit: "c",
      tile_size: 32,
      arches,
      animations: {},
      smooth_faces: {},
    };
    const found = builtinShapes(index);
    expect(found.map((b) => b.family)).toEqual(["bwall"]);
    expect(found[0]!.group.slots[5]).toBe("bwall_2_1_1");
  });
});

describe("pickmap palettes", () => {
  it("lists objects in reading order, plain ones as arches", async () => {
    const { paletteFromMap } = await import("../src/lib/brush");
    const items = paletteFromMap(
      [
        "arch map\nwidth 3\nheight 2\nend",
        "arch exit\nx 1\nslaying /a\nhp 2\nend",
        "arch oakdoor\nend",
        "arch oakdoor\nx 2\nend",
        "arch key2\ny 1\nend",
        "",
      ].join("\n"),
    );
    expect(items).toEqual([
      { kind: "arch", arch: "oakdoor" },
      {
        kind: "object",
        lines: ["arch exit\n", "slaying /a\n", "hp 2\n", "end\n"],
      },
      { kind: "arch", arch: "key2" },
    ]);
  });
});

describe("type schema", () => {
  it("chooses the page for an object's type and flags", async () => {
    const { typeFor } = await import("../src/lib/typeschema");
    const page = (p: number, type: number, when?: [string, boolean][]) => ({
      page: p,
      name: `page ${p}`,
      type,
      when,
      desc: "",
      attrs: [],
    });
    const schema = {
      source: "",
      fields: {},
      texts: [],
      types: [
        page(0, 0),
        page(214, 0, [["is_floor", true]]),
        page(215, 0, [["alive", true]]),
        page(66, 66),
      ],
    };
    const flags = (set: string[]) => (k: string) => set.includes(k);
    expect(typeFor(schema, 66, flags([]))?.page).toBe(66);
    expect(typeFor(schema, 0, flags(["alive"]))?.page).toBe(215);
    expect(typeFor(schema, 0, flags([]))?.page).toBe(0);
    expect(typeFor(schema, 999, flags([]))?.page).toBe(0);
  });

  it("reads and writes movement types", async () => {
    const { formatMoves, parseMoves } = await import("../src/lib/typeschema");
    expect([...parseMoves("walk fly_low")]).toEqual(["walk", "fly_low"]);
    expect(parseMoves("all -swim").has("swim")).toBe(false);
    expect([...parseMoves("3")]).toEqual(["walk", "fly_low"]);
    expect(formatMoves(parseMoves("all"))).toBe("all");
    expect(formatMoves(new Set())).toBe("0");
  });

  it("loads the generated schema", async () => {
    const { loadSchema } = await import("../src/lib/typeschema");
    const s = await loadSchema();
    const exit = s.types.find((t) => t.type === 66)!;
    expect(exit.attrs.map((a) => a[0])).toContain("slaying");
    expect(s.fields.move_on?.kind).toBe("move");
    expect(s.fields.attacktype?.bits?.[0]).toEqual([1, "physical"]);
  });
});
