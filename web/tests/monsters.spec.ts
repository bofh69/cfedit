import { parseTileKey } from "../src/lib/tilekey";
import { describe, expect, it } from "vitest";
import type { ArchIndex, MapView, ObjectView } from "../src/lib/api";
import {
  monsterMovement,
  movementOf,
  patternStep,
  PACEH,
  PACEV2,
} from "../src/lib/monsters";

const index = {
  commit: "c",
  tile_size: 32,
  animations: {},
  smooth_faces: {},
  arches: {
    orc: { monster: true, alive: true },
    guard: { monster: true, alive: true, stand_still: true },
    mouse: { monster: true, alive: true, random_movement: true },
    wall: { blocks: true },
    gen: { generator: true, other_arch: "orc" },
    floor: { is_floor: true },
  },
} as unknown as ArchIndex;

const o = (
  arch: string,
  x: number,
  y: number,
  ...attrs: [string, string][]
): ObjectView => ({ arch, x, y, attrs });

const map = (width: number, height: number, ...objects: ObjectView[]) =>
  ({ name: "t", width, height, header: [], objects }) as MapView;

const xs = (tiles: Set<string>, y: number) =>
  [...tiles]
    .map((k) => parseTileKey(k))
    .filter(([, ty]) => ty === y)
    .map(([x]) => x)
    .sort((a, b) => a - b);

describe("patternStep", () => {
  it("paces four steps one way and four back, as the server does", () => {
    let s = 0;
    const dirs: number[] = [];
    for (let i = 0; i < 16; i++) {
      const [n, d] = patternStep(PACEH, s);
      s = n;
      dirs.push(d);
    }
    // The first round starts at status 1: three steps east.
    expect(dirs).toEqual([3, 3, 3, 7, 7, 7, 7, 3, 3, 3, 3, 7, 7, 7, 7, 3]);
  });

  it("waits at each end of a long pace", () => {
    let s = 0;
    const dirs: number[] = [];
    for (let i = 0; i < 18; i++) {
      const [n, d] = patternStep(PACEV2, s);
      s = n;
      dirs.push(d);
    }
    expect(dirs).toEqual([
      5, 5, 5, 5, 5, 0, 0, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 5,
    ]);
  });
});

describe("movementOf", () => {
  it("reads the object's own values before its arch's", () => {
    expect(movementOf(o("guard", 0, 0), index).kind).toBe("still");
    expect(movementOf(o("guard", 0, 0, ["stand_still", "0"]), index).kind).toBe(
      "waits",
    );
    expect(movementOf(o("mouse", 0, 0), index).kind).toBe("random");
    // A pattern goes before random_movement.
    expect(
      movementOf(o("mouse", 0, 0, ["attack_movement", "69"]), index),
    ).toEqual({ kind: "pattern", pattern: PACEH });
    expect(
      movementOf(o("orc", 0, 0, ["attack_movement", "112"]), index).kind,
    ).toBe("random");
    expect(movementOf(o("orc", 0, 0, ["attack_movement", "7"]), index)).toEqual(
      {
        kind: "waits",
        pattern: 0,
      },
    );
  });
});

describe("monsterMovement", () => {
  it("walks a pace, and drifts away from a wall in the way", () => {
    const open = monsterMovement(
      map(20, 3, o("orc", 5, 1, ["attack_movement", "64"])),
      index,
    );
    expect(xs(open.paced, 1)).toEqual([4, 5, 6, 7, 8]);
    expect(open.steps).toHaveLength(4);

    const walled = monsterMovement(
      map(20, 3, o("wall", 6, 1), o("orc", 5, 1, ["attack_movement", "64"])),
      index,
    );
    // The first steps east are blocked, so it paces one tile further west.
    expect(xs(walled.paced, 1)).toEqual([1, 2, 3, 4, 5]);
  });

  it("wanders over what can be reached, not past walls", () => {
    const m = map(
      6,
      3,
      o("wall", 3, 0),
      o("wall", 3, 1),
      o("wall", 3, 2),
      o("mouse", 1, 1),
      // Moves away, so it blocks nothing.
      o("orc", 2, 1),
    );
    const mv = monsterMovement(m, index);
    expect(mv.wander.size).toBe(9);
    // The orc has no movement of its own: it waits.
    expect(mv.waiting).toEqual([{ x: 2, y: 1 }]);
    expect(mv.wander.has("4,1")).toBe(false);
  });

  it("marks monsters that never move, which block the way", () => {
    const mv = monsterMovement(
      map(5, 1, o("guard", 2, 0), o("mouse", 0, 0)),
      index,
    );
    expect(mv.still).toEqual([{ x: 2, y: 0 }]);
    expect(mv.waiting).toEqual([]);
    expect(xs(mv.wander, 0)).toEqual([0, 1]);
  });

  it("shows only the monsters picked, while all of them block", () => {
    const mv = monsterMovement(
      map(5, 1, o("guard", 2, 0), o("mouse", 0, 0), o("gen", 4, 0)),
      index,
      (m) => m.arch === "mouse",
    );
    expect(mv.still).toEqual([]);
    expect(mv.spawns).toEqual([]);
    // The guard still stands in the mouse's way.
    expect(xs(mv.wander, 0)).toEqual([0, 1]);
  });

  it("puts what a generator makes within its radius", () => {
    const mv = monsterMovement(
      map(10, 10, o("gen", 0, 4), o("gen", 5, 5, ["generator_radius", "3"])),
      index,
    );
    expect(mv.spawns).toEqual([
      { x0: 0, y0: 3, x1: 1, y1: 5 },
      { x0: 2, y0: 2, x1: 8, y1: 8 },
    ]);
  });
});
