import { describe, expect, it } from "vitest";
import type { ArchIndex } from "../src/lib/api";
import {
  copyIn,
  deleteIn,
  brushTiles,
  erase,
  floodFill,
  moveIn,
  emptyTiles,
  wallsOn,
  objectsAt,
  objectsCovering,
  cropMap,
  cropLosses,
  trimStart,
  usedLines,
  objectsIn,
  paint,
  pasteAt,
  pick,
  rectFrom,
  combine,
  inRect,
  shiftRect,
  tilesOf,
  wandSelect,
  addInto,
  moveInto,
  moveOut,
  reorderItem,
} from "../src/lib/editor";
import { MapDocument, MapObject } from "../src/lib/mapdoc";

const index: ArchIndex = {
  commit: "c",
  tile_size: 32,
  arches: {
    grass: { is_floor: true },
    stone: { is_floor: true },
    chest: {},
    wall: {},
    tower: { bounds: [-1, -1, 0, 0] },
    blocked: { blocksview: true },
    bwall: { blocksview: true },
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
    expect(archesAt(erase(doc, 0, 0, "tile"), 0, 0)).toEqual([]);
    expect(erase(blank(1, 1), 0, 0).toText()).toBe(blank(1, 1).toText());
  });

  it("removes one layer only", () => {
    let doc = blank(1, 1);
    for (const a of ["grass", "bwall", "chest", "bwall"])
      doc = doc.add([MapObject.create(a, 0, 0, doc.newline)]);
    expect(archesAt(erase(doc, 0, 0, "wall", index), 0, 0)).toEqual([
      "grass",
      "chest",
    ]);
    expect(archesAt(erase(doc, 0, 0, "floor", index), 0, 0)).toEqual([
      "bwall",
      "chest",
      "bwall",
    ]);
    expect(archesAt(erase(doc, 0, 0, "item", index), 0, 0)).toEqual([
      "grass",
      "bwall",
      "bwall",
    ]);
    // Nothing in that layer: the same document.
    expect(erase(doc, 0, 0, "monster", index)).toBe(doc);
  });
});

describe("brushTiles", () => {
  const key = (ts: { x: number; y: number }[]) =>
    ts.map((t) => `${t.x},${t.y}`).join(" ");
  it("is the tile itself at size 1", () => {
    expect(key(brushTiles(2, 3, 1, 10, 10))).toBe("2,3");
  });
  it("centres odd sizes and leans right and down for even ones", () => {
    expect(key(brushTiles(5, 5, 3, 10, 10))).toBe(
      "4,4 5,4 6,4 4,5 5,5 6,5 4,6 5,6 6,6",
    );
    expect(key(brushTiles(5, 5, 2, 10, 10))).toBe("5,5 6,5 5,6 6,6");
  });
  it("is clipped to the map", () => {
    expect(key(brushTiles(0, 0, 3, 10, 10))).toBe("0,0 1,0 0,1 1,1");
    expect(key(brushTiles(9, 9, 4, 10, 10))).toBe("8,8 9,8 8,9 9,9");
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

  it("replaces the top objects of the connected area on the top layer", () => {
    // 3×1 grass: chest, chest, wall on top.
    let doc = blank(3, 1);
    for (const x of [0, 1, 2]) doc = paint(doc, "grass", x, 0, index);
    doc = paint(doc, "wall", 0, 0, index);
    doc = paint(doc, "chest", 0, 0, index);
    doc = paint(doc, "chest", 1, 0, index);
    doc = paint(doc, "wall", 2, 0, index);
    const r = floodFill(doc, "wall", 1, 0, 3, 1, index, "top");
    expect(r.tiles).toBe(2);
    expect(archesAt(r.doc, 0, 0)).toEqual(["grass", "wall", "wall"]);
    expect(archesAt(r.doc, 1, 0)).toEqual(["grass", "wall"]);
    expect(archesAt(r.doc, 2, 0)).toEqual(["grass", "wall"]);
  });

  it("adds to empty tiles on the top layer and refuses floors there", () => {
    let doc = blank(2, 1);
    doc = paint(doc, "grass", 0, 0, index);
    const r = floodFill(doc, "chest", 0, 0, 2, 1, index, "top");
    expect(r.tiles).toBe(2);
    expect(archesAt(r.doc, 0, 0)).toEqual(["grass", "chest"]);
    expect(archesAt(r.doc, 1, 0)).toEqual(["chest"]);
    expect(floodFill(doc, "stone", 0, 0, 2, 1, index, "top").tiles).toBe(0);
  });
});

describe("selections", () => {
  const setup = () => {
    let doc = blank(4, 4);
    doc = paint(doc, "grass", 0, 0, index);
    doc = paint(doc, "chest", 1, 1, index);
    doc = paint(doc, "wall", 3, 3, index);
    return doc;
  };
  const r = rectFrom({ x: 1, y: 1 }, { x: 0, y: 0 });

  it("normalises rectangles and finds objects in them", () => {
    expect(r).toEqual({ x0: 0, y0: 0, x1: 1, y1: 1 });
    expect(objectsIn(setup(), r).map((o) => o.arch)).toEqual([
      "grass",
      "chest",
    ]);
  });

  it("deletes and moves, staying inside the map", () => {
    const doc = setup();
    expect(archesAt(deleteIn(doc, r), 1, 1)).toEqual([]);
    const moved = moveIn(doc, r, 2, 1, 4, 4);
    expect(archesAt(moved, 2, 1)).toEqual(["grass"]);
    expect(archesAt(moved, 3, 2)).toEqual(["chest"]);
    expect(archesAt(moved, 3, 3)).toEqual(["wall"]);
    expect(moveIn(doc, r, 3, 0, 4, 4)).toBe(doc);
  });

  it("goes under blocked squares but stops at walls", () => {
    // blocked, empty, wall, empty; then grass under a wall at the end.
    let doc = paint(blank(6, 1), "blocked", 0, 0, index);
    doc = paint(doc, "bwall", 2, 0, index);
    doc = paint(doc, "grass", 4, 0, index);
    doc = paint(doc, "grass", 5, 0, index);
    doc = paint(doc, "bwall", 5, 0, index);
    const r = floodFill(doc, "stone", 1, 0, 6, 1, index, "floor");
    expect(r.tiles).toBe(2); // tiles 0 and 1
    expect(archesAt(r.doc, 0, 0)).toEqual(["stone", "blocked"]);
    // The grass under the wall is a different area from the open grass.
    const g = floodFill(doc, "stone", 4, 0, 6, 1, index, "floor");
    expect(g.tiles).toBe(1);
    // Without stopping at walls, only the floor counts.
    const all = floodFill(doc, "stone", 1, 0, 6, 1, index, "floor", false);
    expect(all.tiles).toBe(4); // tiles 0 to 3
  });

  it("picks only the matching objects, up to the walls", () => {
    // grass+blocked, grass+blocked, wall+blocked, grass+blocked
    let doc = blank(4, 1);
    for (let x = 0; x < 4; x++) {
      doc = paint(doc, x === 2 ? "stone" : "grass", x, 0, index);
      doc = paint(doc, "blocked", x, 0, index);
    }
    doc = paint(doc, "bwall", 2, 0, index);
    const isBlocked = (o: { arch: string }) => o.arch === "blocked";
    const walls = wallsOn(doc, 4, 1, index);
    const r = wandSelect(doc, 0, 0, 4, 1, isBlocked, true, walls)!;
    expect([r.x0, r.x1]).toEqual([0, 1]);
    // Deleting the pick takes the blocked squares, not the grass.
    const left = deleteIn(doc, r);
    expect(archesAt(left, 0, 0)).toEqual(["grass"]);
    expect(archesAt(left, 3, 0)).toEqual(["grass", "blocked"]);
    // Without the walls as a bound, the wand goes on past them.
    const all = wandSelect(doc, 0, 0, 4, 1, isBlocked, true)!;
    expect([all.x0, all.x1]).toEqual([0, 3]);
  });

  it("fills every area of a selection, staying inside it", () => {
    // empty, empty, grass, empty, empty: two empty areas.
    const doc = paint(blank(5, 1), "grass", 2, 0, index);
    const two = {
      x0: 0,
      y0: 0,
      x1: 3,
      y1: 0,
      tiles: new Set(["0,0", "1,0", "3,0"]),
    };
    const r = floodFill(doc, "stone", 0, 0, 5, 1, index, "floor", true, two);
    expect(r.tiles).toBe(3);
    expect(archesAt(r.doc, 3, 0)).toEqual(["stone"]);
    // Tile 4 is outside the selection, so it stays empty.
    expect(archesAt(r.doc, 4, 0)).toEqual([]);
  });

  it("selects the empty tiles around an empty one", () => {
    // empty, empty, grass, empty
    const doc = paint(blank(4, 1), "grass", 2, 0, index);
    const r = emptyTiles(doc, 0, 0, 4, 1, true, index)!;
    expect([r.x0, r.x1, r.tiles?.size]).toEqual([0, 1, 2]);
    const all = emptyTiles(doc, 0, 0, 4, 1, false, index)!;
    expect(all.tiles?.size).toBe(3);
    expect(emptyTiles(doc, 2, 0, 4, 1, true, index)).toBeNull();
  });

  it("trims empty edges first when a map shrinks", () => {
    // Columns 0 and 4 empty: losing one takes the right; two take both.
    expect(trimStart([false, true, true, true, false], 1)).toBe(0);
    expect(trimStart([false, true, true, true, false], 2)).toBe(1);
    expect(trimStart([false, true, true, true, false], 3)).toBeNull();
    let doc = paint(blank(4, 2), "tower", 2, 1, index);
    expect(usedLines(doc, "x", 4, index)).toEqual([false, true, true, false]);
    expect(usedLines(doc, "y", 2, index)).toEqual([true, true]);
  });

  it("counts what each shrink start would remove, like cropMap", () => {
    let doc = blank(5, 2);
    doc = paint(doc, "grass", 0, 0, index);
    doc = paint(doc, "chest", 4, 1, index);
    doc = paint(doc, "tower", 2, 1, index); // covers 1..2 x 0..1
    const losses = cropLosses(doc, "x", 5, 3, 2, index);
    const crop = (s: number) => cropMap(doc, s, 0, 3, 2, index).removed;
    expect(losses).toEqual([0, 1, 2].map(crop));
  });

  it("crops the map, moving what stays", () => {
    let doc = paint(blank(4, 1), "grass", 0, 0, index);
    doc = paint(doc, "chest", 3, 0, index);
    doc = doc.withHeaderAttr("enter_x", "3");
    const { doc: out, removed } = cropMap(doc, 1, 0, 3, 1, index);
    expect(removed).toBe(1);
    expect(out.view().width).toBe(3);
    expect(archesAt(out, 2, 0)).toEqual(["chest"]);
    expect(out.header()!.view.attrs).toContainEqual(["enter_x", "2"]);
  });

  it("grows the map at the left, and shifts what is on it", () => {
    let doc = paint(blank(3, 1), "grass", 0, 0, index);
    doc = paint(doc, "chest", 2, 0, index);
    doc = doc.withHeaderAttr("enter_x", "1");
    // Two columns more at the left: everything moves right by two.
    const grown = cropMap(doc, -2, 0, 5, 1, index);
    expect(grown.removed).toBe(0);
    expect(grown.doc.view().width).toBe(5);
    expect(archesAt(grown.doc, 2, 0)).toEqual(["grass"]);
    expect(archesAt(grown.doc, 4, 0)).toEqual(["chest"]);
    expect(grown.doc.header()!.view.attrs).toContainEqual(["enter_x", "3"]);
    // One tile right, the size kept: the chest goes past the edge.
    const shifted = cropMap(doc, -1, 0, 3, 1, index);
    expect(shifted.removed).toBe(1);
    expect(archesAt(shifted.doc, 1, 0)).toEqual(["grass"]);
    expect(shifted.doc.header()!.view.attrs).toContainEqual(["enter_x", "2"]);
  });

  it("finds big objects on every tile they cover", () => {
    let doc = paint(blank(3, 3), "grass", 0, 0, index);
    doc = paint(doc, "tower", 1, 1, index);
    const on = (x: number, y: number) =>
      objectsCovering(doc, x, y, index).map((o) => o.arch);
    expect(on(0, 0)).toEqual(["grass", "tower"]);
    expect(on(1, 1)).toEqual(["tower"]);
    expect(on(2, 2)).toEqual([]);
  });

  it("lists big objects on top on every tile they cover, as drawn", () => {
    let doc = paint(blank(3, 3), "grass", 0, 0, index);
    doc = paint(doc, "tower", 1, 1, index);
    // Saved after the tower, but drawn under it.
    doc = paint(doc, "chest", 1, 1, index);
    doc = paint(doc, "chest", 0, 0, index);
    const on = (x: number, y: number) =>
      objectsCovering(doc, x, y, index).map((o) => o.arch);
    expect(on(1, 1)).toEqual(["chest", "tower"]);
    expect(on(0, 0)).toEqual(["grass", "chest", "tower"]);
  });

  it("copies only the chosen objects when asked", () => {
    let doc = paint(blank(2, 1), "grass", 0, 0, index);
    doc = paint(doc, "chest", 0, 0, index);
    const chest = objectsAt(doc, 0, 0).find((o) => o.arch === "chest")!;
    const one = rectFrom({ x: 0, y: 0 }, { x: 0, y: 0 });
    expect(copyIn(doc, one).objects.length).toBe(2);
    const clip = copyIn(doc, one, new Set([chest.id]));
    expect(clip.objects.map((o) => o.lines[0])).toEqual(["arch chest\n"]);
  });

  it("moves only the chosen objects when asked", () => {
    let doc = paint(blank(2, 1), "grass", 0, 0, index);
    doc = paint(doc, "chest", 0, 0, index);
    const chest = objectsAt(doc, 0, 0).find((o) => o.arch === "chest")!;
    const one = rectFrom({ x: 0, y: 0 }, { x: 0, y: 0 });
    const moved = moveIn(doc, one, 1, 0, 2, 1, index, new Set([chest.id]));
    expect(archesAt(moved, 0, 0)).toEqual(["grass"]);
    expect(archesAt(moved, 1, 0)).toEqual(["chest"]);
    expect(moved.object(chest.id)?.view.x).toBe(1);
  });

  it("moves floors onto floors by replacing them", () => {
    let doc = paint(blank(2, 1), "grass", 0, 0, index);
    doc = paint(doc, "stone", 1, 0, index);
    doc = paint(doc, "chest", 1, 0, index);
    const moved = moveIn(
      doc,
      rectFrom({ x: 0, y: 0 }, { x: 0, y: 0 }),
      1,
      0,
      2,
      1,
      index,
    );
    expect(archesAt(moved, 0, 0)).toEqual([]);
    expect(archesAt(moved, 1, 0)).toEqual(["grass", "chest"]);
  });

  it("copies and pastes with relative positions", () => {
    const doc = setup();
    const clip = copyIn(doc, r);
    const p = pasteAt(doc, clip, 2, 2, 4, 4);
    expect(p.rect).toEqual({ x0: 2, y0: 2, x1: 3, y1: 3 });
    expect(archesAt(p.doc, 2, 2)).toEqual(["grass"]);
    expect(archesAt(p.doc, 3, 3)).toEqual(["wall", "chest"]);
    // The originals stay.
    expect(archesAt(p.doc, 1, 1)).toEqual(["chest"]);
    const edge = pasteAt(doc, clip, 3, 3, 4, 4);
    expect(edge.skipped).toBe(1);
  });

  it("replaces the floor where a floor is pasted", () => {
    let doc = paint(blank(2, 1), "grass", 0, 0, index);
    doc = paint(doc, "stone", 1, 0, index);
    doc = paint(doc, "chest", 1, 0, index);
    const clip = copyIn(doc, rectFrom({ x: 0, y: 0 }, { x: 0, y: 0 }));
    const p = pasteAt(doc, clip, 1, 0, 2, 1, index);
    expect(archesAt(p.doc, 1, 0)).toEqual(["grass", "chest"]);
  });
});

describe("magic wand", () => {
  // 4×1: wall wall grass wall.
  const setup = () => {
    let doc = blank(4, 1);
    for (const [a, x] of [
      ["wall", 0],
      ["wall", 1],
      ["grass", 2],
      ["wall", 3],
    ] as const)
      doc = paint(doc, a, x, 0, index);
    return doc;
  };
  const isWall = (o: { arch: string }) => o.arch === "wall";

  it("selects the connected tiles, or all of them", () => {
    const doc = setup();
    const near = wandSelect(doc, 0, 0, 4, 1, isWall, true)!;
    expect([...tilesOf(near)].sort()).toEqual(["0,0", "1,0"]);
    expect(inRect(near, 2, 0)).toBe(false);
    const all = wandSelect(doc, 0, 0, 4, 1, isWall, false)!;
    expect([...tilesOf(all)].sort()).toEqual(["0,0", "1,0", "3,0"]);
    // Tile 2 is inside the bounds but not selected.
    expect(inRect(all, 2, 0)).toBe(false);
    expect(wandSelect(doc, 2, 0, 4, 1, isWall, true)).toBeNull();
  });

  it("copies, moves and combines only the selected tiles", () => {
    const doc = setup();
    const all = wandSelect(doc, 0, 0, 4, 1, isWall, false)!;
    expect(copyIn(doc, all).objects).toHaveLength(3);
    expect([...tilesOf(shiftRect(all, 0, 1))].sort()).toEqual([
      "0,1",
      "1,1",
      "3,1",
    ]);
    const plus = combine(all, rectFrom({ x: 2, y: 0 }, { x: 2, y: 0 }), "add")!;
    expect(tilesOf(plus).size).toBe(4);
    const minus = combine(
      plus,
      rectFrom({ x: 0, y: 0 }, { x: 1, y: 0 }),
      "subtract",
    )!;
    expect([...tilesOf(minus)].sort()).toEqual(["2,0", "3,0"]);
    expect(minus.x0).toBe(2);
    expect(combine(plus, plus, "subtract")).toBeNull();
  });
});

describe("inventory moves", () => {
  const setup = () =>
    MapDocument.parse(
      "arch map\nwidth 3\nheight 1\nend\narch chest\nx 1\narch sword\nend\narch bag\narch coin\nend\nend\nend\narch potion\nx 2\nend\n",
    );
  const items = (doc: MapDocument, i: number, path: number[] = []) =>
    doc
      .objects()
      [i]!.at(path)!
      .items()
      .map((o) => o.arch);

  it("moves a map object into a chest, dropping its position", () => {
    const doc = setup();
    const [chest, potion] = doc.objects();
    const next = moveInto(
      doc,
      { id: potion!.id, path: [] },
      { id: chest!.id, path: [1] },
    )!;
    expect(next.objects()).toHaveLength(1);
    expect(items(next, 0, [1])).toEqual(["coin", "potion"]);
    expect(next.objects()[0]!.at([1, 1])!.lines.join("")).toBe(
      "arch potion\nend\n",
    );
  });

  it("moves items within one object, fixing paths", () => {
    const doc = setup();
    const chest = doc.objects()[0]!;
    // The sword goes into the bag, which moves up to place 0.
    const next = moveInto(
      doc,
      { id: chest.id, path: [0] },
      { id: chest.id, path: [1] },
    )!;
    expect(items(next, 0)).toEqual(["bag"]);
    expect(items(next, 0, [0])).toEqual(["coin", "sword"]);
    // Not into itself or something it holds.
    expect(
      moveInto(
        doc,
        { id: chest.id, path: [1] },
        { id: chest.id, path: [1, 0] },
      ),
    ).toBeNull();
    expect(
      moveInto(doc, { id: chest.id, path: [] }, { id: chest.id, path: [0] }),
    ).toBeNull();
  });

  it("takes items out onto the map, adds and reorders them", () => {
    const doc = setup();
    const chest = doc.objects()[0]!;
    const out = moveOut(doc, { id: chest.id, path: [1, 0] }, 0, 0);
    expect(out.objects().map((o) => [o.arch, o.view.x])).toEqual([
      ["chest", 1],
      ["potion", 2],
      ["coin", 0],
    ]);
    expect(items(out, 0, [1])).toEqual([]);
    const added = addInto(
      doc,
      { id: chest.id, path: [] },
      MapObject.create("key", 2, 0, "\n"),
    );
    expect(items(added, 0)).toEqual(["sword", "bag", "key"]);
    expect(added.objects()[0]!.at([2])!.lines.join("")).toBe("arch key\nend\n");
    const swapped = reorderItem(doc, { id: chest.id, path: [0] }, 1);
    expect(items(swapped, 0)).toEqual(["bag", "sword"]);
    expect(reorderItem(doc, { id: chest.id, path: [0] }, -1)).toBe(doc);
  });
});
