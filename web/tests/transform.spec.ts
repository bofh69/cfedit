import { describe, expect, it } from "vitest";
import type { ArchIndex } from "../src/lib/api";
import { SUFFIX_SLOTS, type ShapeGroup } from "../src/lib/groups";
import { MapObject } from "../src/lib/mapdoc";
import {
  shapeRemap,
  turnClip,
  turnDirection,
  turnMask,
  turnTiles,
  NO_TURN,
  thenTurn,
  turnsFor,
  type Turn,
} from "../src/lib/transform";

const obj = (text: string) => text.split(/(?<=\n)/);

describe("turning", () => {
  it("turns side masks and directions", () => {
    // Corner joining east and south (┏).
    expect(turnMask(6, "flipX")).toBe(12); // ┓
    expect(turnMask(6, "flipY")).toBe(3); // ┗
    expect(turnMask(6, "rotate")).toBe(12); // ┓
    expect(turnMask(15, "rotate")).toBe(15);
    expect(turnDirection(3, "flipX")).toBe(7); // east to west
    expect(turnDirection(2, "flipY")).toBe(4); // north-east to south-east
    expect(turnDirection(1, "rotate")).toBe(3); // north to east
    expect(turnDirection(8, "rotate")).toBe(2);
    expect(turnDirection(0, "rotate")).toBe(0);
  });

  it("mirrors and rotates tiles", () => {
    expect([...turnTiles(["0,0", "1,0"], 3, 2, "flipX")]).toEqual([
      "2,0",
      "1,0",
    ]);
    // A 3×2 area becomes 2×3; the top-left tile goes to the top right.
    expect([...turnTiles(["0,0"], 3, 2, "rotate")]).toEqual(["1,0"]);
  });

  it("turns a clip, its wall pieces and directions", () => {
    const wall: ShapeGroup = { slots: Array(16).fill(null) };
    for (const [suffix, slot] of Object.entries(SUFFIX_SLOTS))
      wall.slots[slot] = `w_${suffix}`;
    const clip = {
      width: 3,
      height: 2,
      objects: [
        { dx: 0, dy: 0, lines: obj("arch w_2_2_2\nend\n") }, // ┏
        { dx: 2, dy: 1, lines: obj("arch arrow\ndirection 3\nend\n") },
      ],
    };
    const t = turnClip(clip, "flipX", null, shapeRemap([wall]));
    expect(t.width).toBe(3);
    const view = t.objects.map((c) => ({
      dx: c.dx,
      dy: c.dy,
      ...new MapObject(c.lines).view,
    }));
    expect(view[0]).toMatchObject({ dx: 2, dy: 0, arch: "w_2_2_3" }); // ┓
    expect(view[1]).toMatchObject({ dx: 0, dy: 1, arch: "arrow" });
    expect(view[1]!.attrs).toContainEqual(["direction", "7"]);
    const r = turnClip(clip, "rotate", null);
    expect([r.width, r.height]).toEqual([2, 3]);
    expect(r.objects.map((c) => [c.dx, c.dy])).toEqual([
      [1, 0],
      [0, 2],
    ]);
  });

  it("turns a direction the object takes from its arch", () => {
    const index: ArchIndex = {
      commit: "c",
      tile_size: 32,
      arches: { arrow: { anim: { direction: 3 } } },
      animations: {},
      smooth_faces: {},
    };
    const clip = {
      width: 1,
      height: 1,
      objects: [{ dx: 0, dy: 0, lines: obj("arch arrow\nend\n") }],
    };
    const t = turnClip(clip, "flipX", index);
    expect(new MapObject(t.objects[0]!.lines).view.attrs).toContainEqual([
      "direction",
      "7",
    ]);
  });

  it("keeps multi-part footprints inside the area", () => {
    // A 2×1 object whose head is its left part.
    const index: ArchIndex = {
      commit: "c",
      tile_size: 32,
      arches: { bench: { bounds: [0, 0, 1, 0] } },
      animations: {},
      smooth_faces: {},
    };
    const clip = {
      width: 3,
      height: 1,
      objects: [{ dx: 0, dy: 0, lines: obj("arch bench\nend\n") }],
    };
    const t = turnClip(clip, "flipX", index);
    expect([t.objects[0]!.dx, t.objects[0]!.dy]).toEqual([1, 0]);
  });
});

const runTurns = (turns: Turn[]) => turns.reduce(thenTurn, NO_TURN);

describe("turnsFor", () => {
  it("is nothing for no turn, and the turn itself for one", () => {
    expect(turnsFor(NO_TURN)).toEqual([]);
    for (const t of ["rotate", "flipX", "flipY"] as Turn[])
      expect(turnsFor(runTurns([t]))).toEqual([t]);
  });
  it("makes two quarter turns two mirrors", () => {
    expect(turnsFor(runTurns(["rotate", "rotate"]))).toEqual([
      "flipX",
      "flipY",
    ]);
  });
  it("comes back to nothing after four quarter turns or two mirrors", () => {
    expect(
      turnsFor(runTurns(["rotate", "rotate", "rotate", "rotate"])),
    ).toEqual([]);
    expect(turnsFor(runTurns(["flipX", "flipX"]))).toEqual([]);
  });
  it("has at most one quarter turn, first, for every run", () => {
    const all: Turn[] = ["rotate", "flipX", "flipY"];
    for (const a of all)
      for (const b of all)
        for (const c of all) {
          const m = runTurns([a, b, c]);
          const r = turnsFor(m);
          expect(r.filter((t) => t === "rotate").length).toBeLessThanOrEqual(1);
          expect(r.indexOf("rotate")).toBeLessThanOrEqual(0);
          expect(runTurns(r)).toEqual(m);
        }
  });
});
