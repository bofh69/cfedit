import { describe, expect, it, vi } from "vitest";
import type { MapView } from "../src/lib/api";

// World maps named by grid position, each tiled with its four neighbours;
// world_1_0 does not exist.
const world = (x: number, y: number): MapView => ({
  name: `world_${x}_${y}`,
  width: 50,
  height: 50,
  header: [
    ["tile_path_1", `world_${x}_${y - 1}`],
    ["tile_path_2", `world_${x + 1}_${y}`],
    ["tile_path_3", `world_${x}_${y + 1}`],
    ["tile_path_4", `world_${x - 1}_${y}`],
  ],
  objects: [],
});

vi.mock("../src/lib/api", () => ({
  mapView: vi.fn(async (path: string) => {
    const m = /world_(-?\d+)_(-?\d+)$/.exec(path);
    if (!m || path.endsWith("world_1_0")) throw new Error("404");
    return world(Number(m[1]), Number(m[2]));
  }),
}));

const { isTiled, loadNeighbours, margins, place, tilePath } =
  await import("../src/lib/neighbours");

const here = "maps/world/world_1_1";

describe("neighbours", () => {
  it("resolves tile paths and spots tiled maps", () => {
    const m = world(1, 1);
    expect(tilePath(here, m, "e")).toBe("maps/world/world_2_1");
    expect(isTiled(m)).toBe(true);
    expect(isTiled({ ...m, header: [] })).toBe(false);
  });

  it("loads sides and corners, marking missing maps", async () => {
    const n = await loadNeighbours(here, world(1, 1));
    const byDir = Object.fromEntries(n.map((x) => [x.dir, x]));
    expect(Object.keys(byDir).sort()).toEqual(
      ["e", "n", "ne", "nw", "s", "se", "sw", "w"].sort(),
    );
    expect(byDir.n!.map).toBeNull(); // world_1_0 is missing
    // The north map is missing, so the north-east corner comes via east.
    expect(byDir.ne!.path).toBe("maps/world/world_2_0");
    expect(byDir.se!.path).toBe("maps/world/world_2_2");
  });

  it("places neighbours around the map", async () => {
    const main = world(1, 1);
    const p = place(main, await loadNeighbours(here, main));
    const at = (d: string) => p.find((x) => x.dir === d)!;
    expect([at("n").ox, at("n").oy]).toEqual([0, -50]);
    expect([at("e").ox, at("e").oy]).toEqual([50, 0]);
    expect([at("sw").ox, at("sw").oy]).toEqual([-50, 50]);
    expect(margins(p, 8)).toEqual({ top: 8, right: 8, bottom: 8, left: 8 });
    expect(margins([], 8)).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  });
});
