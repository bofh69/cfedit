import { describe, expect, it } from "vitest";
import type { ArchIndex, MapView, ObjectView } from "../src/lib/api";
import { exitOf, resolveMapPath } from "../src/lib/exits";

const index: ArchIndex = {
  commit: "c",
  tile_size: 32,
  arches: {
    exit: { type: 66 },
    stairs: { type: 66, dest: [-1, -1] },
    teleporter: { type: 41 },
    chest: {},
  },
  animations: {},
  smooth_faces: {},
};

const map: MapView = {
  name: "town",
  width: 10,
  height: 10,
  header: [
    ["enter_x", "4"],
    ["enter_y", "5"],
  ],
  objects: [],
};

const obj = (arch: string, attrs: [string, string][]): ObjectView => ({
  arch,
  x: 1,
  y: 1,
  attrs,
});

const here = "maps/scorn/town";

describe("resolveMapPath", () => {
  it("resolves absolute and relative paths under the mount", () => {
    expect(resolveMapPath(here, "/world/world_100_100")).toBe(
      "maps/world/world_100_100",
    );
    expect(resolveMapPath(here, "inn")).toBe("maps/scorn/inn");
    expect(resolveMapPath(here, "../brest/./port")).toBe("maps/brest/port");
    expect(resolveMapPath(here, "../../etc")).toBeNull();
  });
});

describe("exitOf", () => {
  it("ignores objects that are not exits", () => {
    expect(exitOf(obj("chest", [["slaying", "x"]]), index, here, map)).toBe(
      null,
    );
  });

  it("finds exits to other maps", () => {
    const o = obj("exit", [
      ["slaying", "inn"],
      ["hp", "2"],
      ["sp", "3"],
    ]);
    expect(exitOf(o, index, here, map)).toEqual({
      kind: "map",
      path: "maps/scorn/inn",
      x: 2,
      y: 3,
    });
    const entry = obj("exit", [
      ["slaying", "/scorn/inn"],
      ["hp", "-1"],
      ["sp", "-1"],
    ]);
    expect(exitOf(entry, index, here, map)).toEqual({
      kind: "map",
      path: "maps/scorn/inn",
    });
  });

  it("finds exits and teleporters on the same map", () => {
    const o = obj("exit", [
      ["slaying", "/scorn/town"],
      ["hp", "7"],
      ["sp", "8"],
    ]);
    expect(exitOf(o, index, here, map)).toEqual({ kind: "here", x: 7, y: 8 });
    const t = obj("teleporter", [
      ["hp", "3"],
      ["sp", "0"],
    ]);
    expect(exitOf(t, index, here, map)).toEqual({ kind: "here", x: 3, y: 0 });
    const entry = obj("exit", [
      ["slaying", "town"],
      ["hp", "-1"],
      ["sp", "-1"],
    ]);
    expect(exitOf(entry, index, here, map)).toEqual({
      kind: "here",
      x: 4,
      y: 5,
    });
  });

  it("takes unset coordinates from the arch", () => {
    const o = obj("stairs", [["slaying", "inn"]]);
    expect(exitOf(o, index, here, map)).toEqual({
      kind: "map",
      path: "maps/scorn/inn",
    });
    const set = obj("stairs", [
      ["slaying", "inn"],
      ["hp", "3"],
      ["sp", "4"],
    ]);
    expect(exitOf(set, index, here, map)).toEqual({
      kind: "map",
      path: "maps/scorn/inn",
      x: 3,
      y: 4,
    });
  });

  it("uses a type set on the object and skips closed exits", () => {
    const o = obj("chest", [
      ["type", "66"],
      ["slaying", "/!random"],
    ]);
    // `/!` is a random map, made from the settings in `msg`.
    expect(exitOf(o, index, here, map)).toEqual({
      kind: "random",
      settings: [],
    });
    expect(
      exitOf(
        { ...o, msg: "layoutstyle maze\nfinal_map /a/end" },
        index,
        here,
        map,
      ),
    ).toEqual({
      kind: "random",
      settings: [
        ["layoutstyle", "maze"],
        ["final_map", "/a/end"],
      ],
      final: "maps/a/end",
    });
    // Per-player maps lead to no map in the repository.
    expect(
      exitOf(
        obj("chest", [
          ["type", "66"],
          ["slaying", "~/home"],
        ]),
        index,
        here,
        map,
      ),
    ).toEqual({ kind: "elsewhere", target: "~/home" });
    expect(exitOf(obj("exit", []), index, here, map)).toBeNull();
    expect(exitOf(obj("teleporter", []), index, here, map)).toBeNull();
  });
});
