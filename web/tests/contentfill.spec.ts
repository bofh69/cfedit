import { describe, expect, it } from "vitest";
import type { ArchIndex } from "../src/lib/api";
import {
  buildProblem,
  byTile,
  cellOf,
  describeKey,
  descendants,
  groupTokens,
  learn,
  libraryTokens,
  placeTiles,
  tokenName,
  snapshot,
  type Cell,
  type Example,
  type Types,
} from "../src/lib/contentfill";
import { rng } from "../src/lib/groups";
import { MapDocument } from "../src/lib/mapdoc";
import { solve } from "../src/lib/wfc";

const index: ArchIndex = {
  commit: "c",
  tile_size: 32,
  arches: {
    wood: { is_floor: true },
    stone: { is_floor: true },
    grass: { is_floor: true },
    wood2: { is_floor: true },
    wall: {},
    chair: {},
  },
  animations: {},
  smooth_faces: {},
} as unknown as ArchIndex;

/** A map from rows of letters: W wall, w wood, s stone, g grass, . empty. */
function mapOf(rows: string[]): MapDocument {
  const arch: Record<string, string> = {
    W: "wall",
    w: "wood",
    s: "stone",
    g: "grass",
  };
  let text = `arch map\nwidth ${rows[0]!.length}\nheight ${rows.length}\nend\n`;
  rows.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      if (arch[ch]) text += `arch ${arch[ch]}\nx ${x}\ny ${y}\nend\n`;
    }),
  );
  return MapDocument.parse(text);
}

const FLOOR = 1;
const WOOD = 2;
const STONE = 3;
const types: Types = new Map([
  [FLOOR, { name: "floor", parent: null, layers: "floor", colour: "#888888" }],
  [
    WOOD,
    { name: "wood floor", parent: FLOOR, layers: "floor", colour: "#aa7744" },
  ],
  [
    STONE,
    { name: "stone floor", parent: FLOOR, layers: "floor", colour: "#999999" },
  ],
]);
const tok = (a: string) => a;

/** A room of `floor` inside walls, its inside labelled `label`. */
function roomExample(floor: string, label: number): Example {
  const doc = mapOf(["WWWW", `W${floor}${floor}W`, "WWWW"]);
  const overlay = { cells: { "1,1": label, "2,1": label } };
  return snapshot(doc, { x0: 1, y0: 1, x1: 2, y1: 1 }, overlay, 4, 3, index);
}

function generate(doc: MapDocument, cells: Cell[], seed: number) {
  const rules = learn(
    [roomExample("w", WOOD), roomExample("s", STONE)],
    types,
    tok,
  );
  const tiles = byTile(doc);
  const built = buildProblem(
    rules,
    types,
    cells,
    (x, y) =>
      x < 0 || y < 0 || x >= 7 || y >= 3
        ? null
        : cellOf(tiles.get(`${x},${y}`) ?? [], index),
    tok,
  );
  if (!("problem" in built)) throw new Error(built.error);
  const out = solve(built.problem, seed);
  if (!out.ok) throw new Error("no solution");
  return placeTiles(
    doc,
    cells,
    out.tiles,
    rules,
    tok,
    () => undefined,
    rng(seed),
    index,
  );
}

describe("content-type fill", () => {
  it("cuts examples with a border of context", () => {
    const ex = roomExample("w", WOOD);
    expect(ex.width).toBe(4);
    expect(ex.height).toBe(3);
    expect(ex.cells[5]).toEqual({ floor: ["wood"], other: [], label: WOOD });
    expect(ex.cells[0]).toEqual({ floor: [], other: ["wall"], label: null });
  });

  it("learns which tiles sit next to which", () => {
    const rules = learn([roomExample("w", WOOD)], types, tok);
    expect(rules.keys).toEqual(["F:wood", "O:wall"]);
    expect([...rules.counts.get(WOOD)!]).toEqual([[0, 2]]);
    // East of wood: wood or wall.
    expect([...rules.adj[1]!.get(0)!].sort()).toEqual([0, 1]);
  });

  it("finds sub-types at any depth", () => {
    expect([...descendants(types, FLOOR)].sort()).toEqual([1, 2, 3]);
    expect([...descendants(types, WOOD)]).toEqual([2]);
  });

  it("keeps one kind of floor per room, and rooms can differ", () => {
    const doc = mapOf(["WWWWWWW", "Wgg.ggW", "WWWWWWW"]);
    // Rooms at x 1-2 and 4-5, split by a wall at x 3 (added below).
    const walled = MapDocument.parse(
      doc.toText() + "arch wall\nx 3\ny 1\nend\n",
    );
    const cells: Cell[] = [1, 2, 4, 5].map((x) => ({ x, y: 1, type: FLOOR }));
    const kinds = new Set<string>();
    for (let seed = 1; seed <= 20; seed++) {
      const out = generate(walled, cells, seed);
      const floorAt = (x: number) =>
        byTile(out)
          .get(`${x},1`)!
          .map((o) => o.arch)
          .join();
      expect(floorAt(1)).toBe(floorAt(2));
      expect(floorAt(4)).toBe(floorAt(5));
      expect(["wood", "stone"]).toContain(floorAt(1));
      kinds.add(floorAt(1) + floorAt(4));
      // The walls are untouched.
      expect(floorAt(3)).toBe("wall");
    }
    expect(kinds.size).toBeGreaterThan(1);
  });

  it("is reproducible with the same seed", () => {
    const doc = mapOf(["WWWWWWW", "Wgg.ggW", "WWWWWWW"]);
    const cells: Cell[] = [1, 2, 4, 5].map((x) => ({ x, y: 1, type: FLOOR }));
    expect(generate(doc, cells, 7).toText()).toBe(
      generate(doc, cells, 7).toText(),
    );
  });

  it("keeps what stands on a floor it replaces", () => {
    const doc = MapDocument.parse(
      mapOf(["WWWW", "WggW", "WWWW"]).toText() + "arch chair\nx 1\ny 1\nend\n",
    );
    const cells: Cell[] = [1, 2].map((x) => ({ x, y: 1, type: WOOD }));
    const out = generate(doc, cells, 1);
    expect(
      byTile(out)
        .get("1,1")!
        .map((o) => o.arch),
    ).toEqual(["wood", "chair"]);
  });

  it("says why it cannot fill a cell", () => {
    const rules = learn(
      [roomExample("w", WOOD), roomExample("s", STONE)],
      types,
      tok,
    );
    // Wood painted next to stone, which the examples never put side by side.
    const doc = mapOf(["WWWW", "Ws.W", "WWWW"]);
    const tiles = byTile(doc);
    const built = buildProblem(
      rules,
      types,
      [{ x: 2, y: 1, type: WOOD }],
      (x, y) => cellOf(tiles.get(`${x},${y}`) ?? [], index),
      tok,
    );
    expect(built).toMatchObject({
      x: 2,
      y: 1,
      error:
        "Nothing in the examples of “wood floor” may have stone to the west.",
    });
    const none = buildProblem(
      learn([], types, tok),
      types,
      [{ x: 1, y: 1, type: WOOD }],
      () => null,
      tok,
    );
    expect(none).toMatchObject({ error: "“wood floor” has no examples yet." });
  });

  it("treats arches of a group as one tile", () => {
    const t = groupTokens(
      [
        {
          id: 5,
          group: {
            entries: [
              { arch: "wood", weight: 1 },
              { arch: "wood2", weight: 1 },
            ],
          },
        },
      ],
      [],
      () => undefined,
    );
    expect(t("wood2")).toBe("random:5");
    expect(t("stone")).toBe("stone");
    expect(describeKey("O:wall|chair")).toBe("wall, chair");
    expect(describeKey("F:")).toBe("an empty tile");
  });

  it("names groups in messages", () => {
    const objects = [
      {
        id: 12,
        kind: "random",
        name: "Wood planks",
        data: { entries: [{ arch: "wood", weight: 1 }] },
      },
      {
        id: 13,
        kind: "shape",
        name: "Hedge",
        data: { slots: ["hedge", ...Array(15).fill(null)] },
      },
    ] as unknown as Parameters<typeof libraryTokens>[0];
    const tok = libraryTokens(
      objects,
      [
        {
          family: "stwall",
          group: { slots: ["stwall_0", ...Array(15).fill(null)] },
        },
      ],
      () => undefined,
    );
    expect(tok("wood")).toBe("random:12");
    expect(tok("hedge")).toBe("shape:13");
    expect(tok("stwall_0")).toBe("shape:stwall");
    const name = tokenName(objects);
    expect(describeKey("A:random:12/shape:stwall|chair", name)).toBe(
      "Wood planks (random group) + stwall walls, chair",
    );
    expect(describeKey("O:shape:13", name)).toBe("Hedge (shape group)");
    expect(describeKey("A:/", name)).toBe("an empty tile");
  });
});
