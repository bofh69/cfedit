import { describe, expect, it } from "vitest";
import type { ArchIndex } from "../src/lib/api";
import { deleteIn, objectsIn, paint, wandSelect } from "../src/lib/editor";
import { isInvisible } from "../src/lib/faces";
import { MapDocument, type MapObject } from "../src/lib/mapdoc";
import { shownFilter, shownOnly } from "../src/lib/shown";

const index: ArchIndex = {
  commit: "c",
  tile_size: 32,
  arches: {
    grass: { is_floor: true },
    wall: { blocksview: true },
    mon: { alive: true },
    chest: {},
    dungeon_magic: { invisible: true },
  },
  animations: {},
  smooth_faces: {},
};

const blank = (w: number, h: number) =>
  MapDocument.parse(`arch map\nwidth ${w}\nheight ${h}\nend\n`);

const archesAt = (doc: MapDocument, x: number, y: number) =>
  doc
    .objects()
    .filter((o) => o.view.x === x && o.view.y === y)
    .map((o) => o.arch);

describe("shownFilter", () => {
  it("is null when nothing is hidden and invisible objects are shown", () => {
    expect(shownFilter([], true, index)).toBeNull();
  });

  it("drops objects on hidden layers", () => {
    const doc = paint(
      paint(blank(2, 1), "mon", 0, 0, index),
      "chest",
      1,
      0,
      index,
    );
    const shown = shownFilter(["monster"], true, index)!;
    expect(doc.objects().map((o) => shown(o))).toEqual([false, true]);
  });

  it("drops invisible objects unless they are shown", () => {
    const doc = paint(blank(1, 1), "dungeon_magic", 0, 0, index);
    const o = doc.objects()[0]!;
    expect(shownFilter([], false, index)!(o)).toBe(false);
    expect(shownFilter(["floor"], true, index)!(o)).toBe(true);
  });

  it("lets an object's own invisible value win over its arch's", () => {
    const doc = MapDocument.parse(
      "arch map\nwidth 1\nheight 1\nend\narch dungeon_magic\nx 0\ny 0\ninvisible 0\nend\n",
    );
    const o = doc.objects()[0]!;
    expect(isInvisible(o.view, index)).toBe(false);
    expect(shownFilter([], false, index)!(o)).toBe(true);
  });

  it("works without an arch index", () => {
    const doc = paint(blank(1, 1), "mon", 0, 0, index);
    const shown = shownFilter(["item"], false, null)!;
    expect(shown(doc.objects()[0]!)).toBe(true);
  });
});

describe("shownOnly", () => {
  const setup = () => {
    let doc = paint(blank(3, 1), "grass", 0, 0, index);
    doc = paint(doc, "chest", 0, 0, index);
    doc = paint(doc, "mon", 0, 0, index);
    doc = paint(doc, "mon", 1, 0, index);
    return doc;
  };
  const rect = { x0: 0, y0: 0, x1: 1, y1: 0 };

  it("returns the selection as it is when every object is shown", () => {
    const doc = setup();
    const all = () => true;
    expect(shownOnly(doc, rect, all)).toBe(rect);
  });

  it("keeps only the shown objects on the selected tiles", () => {
    const doc = setup();
    const shown = shownFilter(["monster"], true, index)!;
    const r = shownOnly(doc, rect, shown);
    expect(r.x0).toBe(0);
    expect(r.x1).toBe(1);
    expect(r.objects).toEqual(
      new Set(
        objectsIn(doc, rect)
          .filter((o) => o.arch !== "mon")
          .map((o) => o.id),
      ),
    );
    // Deleting the shown part leaves the monsters on both tiles.
    const after = deleteIn(doc, r);
    expect(archesAt(after, 0, 0)).toEqual(["mon"]);
    expect(archesAt(after, 1, 0)).toEqual(["mon"]);
  });

  it("intersects with a wand selection", () => {
    const doc = setup();
    const isChest = (o: MapObject) => o.arch === "chest" || o.arch === "mon";
    // The wand takes the chest and the monsters; the hidden layer is monsters.
    const wand = wandSelect(doc, 0, 0, 3, 1, isChest, false)!;
    const shown = shownFilter(["monster"], true, index)!;
    const r = shownOnly(doc, wand, shown);
    expect(r.tiles).toBe(wand.tiles);
    expect(r.objects).toEqual(
      new Set(
        objectsIn(doc, wand)
          .filter((o) => o.arch === "chest")
          .map((o) => o.id),
      ),
    );
    expect(objectsIn(doc, r).map((o) => o.arch)).toEqual(["chest"]);
  });

  it("keeps a wand pick's objects that are shown, and no others", () => {
    const doc = setup();
    const onlyMon = (o: MapObject) => o.arch === "mon";
    const pick = wandSelect(doc, 0, 0, 3, 1, (o) => o.arch === "chest", false)!;
    expect(shownOnly(doc, pick, onlyMon).objects).toEqual(new Set());
  });
});
