import { describe, expect, it } from "vitest";
import type { MapView } from "../src/lib/api";
import { resolveMapPath } from "../src/lib/exits";
import {
  attachPaths,
  neighbourText,
  OPPOSITE,
  relativeMapPath,
} from "../src/lib/tiling";

const dir = "maps/world";
const at = (x: number, y: number) => `${dir}/a_${x}_${y}`;

/** A map at (x, y) of the square; `sides` names the tile paths it has. */
function square(
  x: number,
  y: number,
  sides: Partial<Record<"n" | "e" | "s" | "w", [number, number]>>,
): MapView {
  const at_ = at(x, y);
  const header: [string, string][] = [];
  const nums = { n: 1, e: 2, s: 3, w: 4 } as const;
  for (const side of ["n", "e", "s", "w"] as const) {
    const to = sides[side];
    if (to) {
      header.push([
        `tile_path_${nums[side]}`,
        relativeMapPath(at_, at(to[0], to[1])),
      ]);
    }
  }
  return { name: `a_${x}_${y}`, width: 20, height: 20, header, objects: [] };
}

/** The 3 × 3 square around (1, 1), every map tiled to the others, but (1, 1) has no west. */
const maps = new Map<string, MapView>();
for (let x = 0; x < 3; x++) {
  for (let y = 0; y < 3; y++) {
    const sides: Partial<Record<"n" | "e" | "s" | "w", [number, number]>> = {};
    if (y > 0) sides.n = [x, y - 1];
    if (x < 2) sides.e = [x + 1, y];
    if (y < 2) sides.s = [x, y + 1];
    if (x > 0) sides.w = [x - 1, y];
    if (x === 1 && y === 1) delete sides.w;
    maps.set(at(x, y), square(x, y, sides));
  }
}
const load = async (p: string) => maps.get(p) ?? null;

describe("relativeMapPath", () => {
  it("writes the name for a map in the same folder", () => {
    expect(relativeMapPath(at(1, 1), at(1, 0))).toBe("a_1_0");
  });

  it("goes up and across for a nearby folder", () => {
    expect(relativeMapPath("maps/world/x/a", "maps/world/y/b")).toBe("../y/b");
  });

  it("uses an absolute path when that is shorter or the folders share nothing", () => {
    expect(relativeMapPath("maps/world/a", "maps/test/b")).toBe("/test/b");
    expect(relativeMapPath("maps/x/a", "maps/y/z/b")).toBe("/y/z/b");
    expect(relativeMapPath("maps/world/a", "maps/b")).toBe("/b");
    expect(relativeMapPath("maps/a", "maps/b")).toBe("b");
  });

  it("resolves back to the same map for many pairs", () => {
    const paths = [
      "maps/a",
      "maps/b",
      "maps/world/a_1_1",
      "maps/world/a_1_2",
      "maps/world/sub/x",
      "maps/test/east",
      "maps/test/deep/er/m",
      "maps/other/world_106_115",
      "maps/world/sub/deeper/z",
    ];
    for (const from of paths) {
      for (const to of paths) {
        expect(resolveMapPath(from, relativeMapPath(from, to))).toBe(to);
      }
    }
  });
});

describe("OPPOSITE", () => {
  it("pairs each side with the one across from it", () => {
    expect(OPPOSITE).toEqual({ n: "s", e: "w", s: "n", w: "e" });
  });
});

describe("attachPaths", () => {
  it("fills in the missing west side from the corner walk", async () => {
    const found = await attachPaths(at(1, 1), maps.get(at(1, 1))!, load);
    expect(found).toEqual([{ side: "w", value: "a_0_1" }]);
  });

  it("leaves out sides no walk reaches", async () => {
    const lonely = square(1, 1, {});
    expect(await attachPaths(at(1, 1), lonely, async () => null)).toEqual([]);
  });

  it("does not attach a side when its corner map is missing", async () => {
    const north = at(1, 0);
    const onlyNorth = async (p: string) => (p === north ? maps.get(p)! : null);
    const here = square(1, 1, { n: [1, 0] });
    expect(await attachPaths(at(1, 1), here, onlyNorth)).toEqual([]);
  });

  it("ignores sides that already have a tile path", async () => {
    const full = maps.get(at(1, 1))!;
    const withWest = {
      ...full,
      header: [...full.header, ["tile_path_4", "a_0_1"] as [string, string]],
    };
    expect(await attachPaths(at(1, 1), withWest, load)).toEqual([]);
  });
});

describe("neighbourText", () => {
  it("writes a map on the north side, tiled back south", () => {
    const text = neighbourText("a_1_0", 20, 20, "n", "a_1_1", [
      ["name", "a_1_1"],
      ["region", "scorn"],
      ["darkness", "2"],
      ["outdoor", "1"],
      ["difficulty", "3"],
      ["tile_path_1", "a_1_0"],
      ["reset_timeout", "7200"],
    ]);
    expect(text).toBe(
      [
        "arch map",
        "name a_1_0",
        "width 20",
        "height 20",
        "region scorn",
        "darkness 2",
        "outdoor 1",
        "difficulty 3",
        "tile_path_3 a_1_1",
        "end",
        "",
      ].join("\n"),
    );
  });

  it("tiles the new map's west side back to the current one", () => {
    const text = neighbourText("b", 5, 6, "w", "maps/a", []);
    expect(text).toBe(
      "arch map\nname b\nwidth 5\nheight 6\ntile_path_2 maps/a\nend\n",
    );
  });
});
