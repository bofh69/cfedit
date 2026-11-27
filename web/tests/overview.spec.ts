import { describe, expect, it } from "vitest";
import type { ArchIndex, MapView, ObjectView } from "../src/lib/api";
import { connections, exits, locks, monsters } from "../src/lib/overview";

const index: ArchIndex = {
  commit: "c",
  tile_size: 32,
  arches: {
    grass: { is_floor: true },
    door: { type: 66, dest: [-1, -1] },
    button: { type: 92 },
    gate: { type: 91 },
    orc: { alive: true },
    locked_door: { type: 20 },
    key: { type: 21 },
    chest: { type: 122 },
  },
  animations: {},
  smooth_faces: {},
};

const o = (
  arch: string,
  x: number,
  y: number,
  attrs: [string, string][] = [],
  inventory?: ObjectView[],
): ObjectView => ({ arch, x, y, attrs, inventory });
const map = (objects: ObjectView[]): MapView => ({
  name: "m",
  width: 8,
  height: 8,
  header: [],
  objects,
});

describe("connections", () => {
  it("groups objects by connected value, sources first, in number order", () => {
    const c = connections(
      map([
        o("gate", 1, 1, [["connected", "10"]]),
        o("button", 0, 0, [
          ["connected", "10"],
          ["name", "red button"],
        ]),
        o("gate", 2, 2, [["connected", "2"]]),
        o("grass", 3, 3),
      ]),
      index,
    );
    expect(c.map((x) => x.value)).toEqual(["2", "10"]);
    expect(c[1]!.entries.map((e) => `${e.label}: ${e.detail}`)).toEqual([
      "button “red button”: sets it off",
      "gate: is worked by it",
    ]);
    expect(c[1]!.broken).toBe(false);
    expect(c[0]!.broken).toBe(true);
    expect(c[1]!.entries[0]!.object).toBe(1);
  });
});

describe("exits", () => {
  it("lists exits with where they lead", () => {
    const e = exits(
      map([
        o("grass", 0, 0),
        o("door", 2, 2, [
          ["slaying", "/b/dest"],
          ["hp", "1"],
          ["sp", "3"],
        ]),
        o("door", 3, 2, [["slaying", "/b/dest"]]),
        o("door", 4, 2),
      ]),
      index,
      "maps/a/here",
    );
    expect(e.map((x) => `${x.x},${x.y} ${x.detail}`)).toEqual([
      "2,2 → maps/b/dest (1, 3)",
      "3,2 → maps/b/dest (its entry point)",
    ]);
  });
});

describe("monsters and locks", () => {
  it("lists the living, with their level", () => {
    const m = monsters(
      map([
        o("orc", 1, 1, [["level", "4"]], [o("key", 0, 0)]),
        o("gate", 0, 0),
      ]),
      index,
    );
    expect(m.map((x) => `${x.label}: ${x.detail}`)).toEqual([
      "orc: level 4, carries 1",
    ]);
  });

  it("lists locks and keys by key string, keys inside others too", () => {
    const l = locks(
      map([
        o("locked_door", 1, 1, [["slaying", "vault"]]),
        o("chest", 2, 2),
        o("chest", 3, 3, [["slaying", "crypt"]]),
        o("orc", 4, 4, [], [o("key", 0, 0, [["slaying", "vault"]])]),
      ]),
      index,
    );
    expect(l.map((x) => `${x.x},${x.y} ${x.label}: ${x.detail}`)).toEqual([
      "3,3 chest: container, key string “crypt”",
      "1,1 locked_door: locked door, key string “vault”",
      "4,4 key: key, key string “vault”, inside orc",
    ]);
  });
});

describe("random map exits", () => {
  it("say what the map is like and where it ends", () => {
    const e = exits(
      map([
        {
          ...o("door", 1, 1, [["slaying", "/!"]]),
          msg: "layoutstyle onion\nxsize 28\nysize 20\ndungeon_depth 3\nfinal_map /b/end",
        },
        { ...o("door", 2, 1, [["slaying", "/!"]]), msg: "" },
      ]),
      index,
      "maps/a/here",
    );
    expect(e.map((x) => x.detail)).toEqual([
      "→ a random map (onion, 28 × 20, 3 levels), ending at maps/b/end",
      "→ a random map",
    ]);
  });
});
