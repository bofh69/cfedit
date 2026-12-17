import { describe, expect, it } from "vitest";
import type { ArchIndex, EditorObject, ObjectView } from "../src/lib/api";
import {
  allWallPieces,
  groupArches,
  inWall,
  manyTiles,
  randomOf,
  rolls,
  shapeOf,
  shapeTiles,
  wallLine,
  type Groups,
} from "../src/lib/brushgroups";
import type { RandomGroup, ShapeGroup } from "../src/lib/groups";

const slots = (...arches: string[]): (string | null)[] =>
  Array.from({ length: 16 }, (_, k) => arches[k] ?? null);

const obj = <D>(
  id: number,
  kind: EditorObject["kind"],
  name: string,
  data: D,
) => ({ id, kind, name, data }) as unknown as EditorObject;

const flowers: RandomGroup = {
  entries: [
    { arch: "rose", weight: 1 },
    { arch: "tulip", weight: 1 },
  ],
} as RandomGroup;
const hedge: ShapeGroup = {
  slots: [{ random: 1 }, ...slots("unused", "hedge_1").slice(1)],
};
const groups: Groups = {
  builtins: [
    { family: "bwall", group: { slots: slots("bwall_0", "bwall_1") } },
    { family: "bench", group: { slots: slots("bench_0") } },
  ],
  objects: [
    obj(1, "random", "Flowers", flowers),
    obj(2, "shape", "Hedge", hedge),
    obj(3, "shape", "Stone wall", { slots: slots("swall_0") }),
  ],
  randomGroup: (id) => (id === 1 ? flowers : undefined),
};

describe("brush groups", () => {
  it("finds a brush's group and whether it picks at random", () => {
    expect(shapeOf({ kind: "shape", family: "bwall" }, groups)?.slots[1]).toBe(
      "bwall_1",
    );
    expect(shapeOf({ kind: "shape", id: 2 }, groups)).toBe(hedge);
    expect(randomOf({ kind: "random", id: 1 }, groups)).toBe(flowers);
    expect(rolls({ kind: "random", id: 1 }, groups)).toBe(true);
    expect(rolls({ kind: "shape", id: 2 }, groups)).toBe(true);
    expect(rolls({ kind: "shape", family: "bwall" }, groups)).toBe(false);
    expect(rolls(null, groups)).toBe(false);
  });

  it("finds walls and groups for the wand", () => {
    // A wall continues with any wall style, but not with benches.
    const line = wallLine("bwall_1", groups)!;
    expect([...line].sort()).toEqual(["bwall_0", "bwall_1", "swall_0"]);
    expect(wallLine("grass", groups)).toBeNull();
    expect([...groupArches("tulip", groups)!].sort()).toEqual([
      "rose",
      "tulip",
    ]);
    expect(groupArches("bench_0", groups)).toEqual(new Set(["bench_0"]));
    expect(groupArches("grass", groups)).toBeNull();
    expect(allWallPieces(groups).has("hedge_1")).toBe(true);
    expect(allWallPieces(groups).has("rose")).toBe(true);
  });

  it("knows what sits in a wall", () => {
    const index = { arches: { door_1: { type: 23 } } } as unknown as ArchIndex;
    const o = (arch: string) => ({
      arch,
      view: { arch, attrs: [] } as unknown as ObjectView,
    });
    expect(inWall(o("door_1"), index)).toBe(true);
    expect(inWall(o("window_2"), index)).toBe(true);
    expect(inWall(o("grass"), index)).toBe(false);
  });

  it("draws lines and rectangles", () => {
    const line = shapeTiles("line", { x: 0, y: 0 }, { x: 2, y: 0 }, false);
    expect([...line.tiles!].sort()).toEqual(["0,0", "1,0", "2,0"]);
    const edge = shapeTiles("rect", { x: 2, y: 2 }, { x: 0, y: 0 }, false);
    expect(edge.tiles!.size).toBe(8);
    expect(edge.tiles!.has("1,1")).toBe(false);
    expect(
      shapeTiles("rect", { x: 0, y: 0 }, { x: 2, y: 2 }, true).tiles!.size,
    ).toBe(9);
    expect(manyTiles({ x0: 1, y0: 1, x1: 1, y1: 1 })).toBe(false);
    expect(manyTiles(edge)).toBe(true);
  });
});
