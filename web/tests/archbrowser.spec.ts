import { describe, expect, it } from "vitest";
import type { ArchIndex } from "../src/lib/api";
import {
  browse,
  crumbs,
  footprint,
  parentFolder,
  toggleFavourite,
} from "../src/lib/archbrowser";

const index = {
  commit: "c",
  tile_size: 32,
  animations: {},
  smooth_faces: {},
  arches: {
    grass: { folder: "floor/grass" },
    lush: { folder: "floor/grass" },
    stone: { folder: "floor" },
    wall: { folder: "wall" },
    loose: {},
  },
} as ArchIndex;

describe("browse", () => {
  it("lists the top folders with their counts, and loose arches", () => {
    expect(browse(index, "")).toEqual({
      folders: [
        { name: "floor", path: "floor", count: 3 },
        { name: "wall", path: "wall", count: 1 },
      ],
      arches: ["loose"],
    });
  });
  it("lists a folder's own arches and its folders", () => {
    expect(browse(index, "floor")).toEqual({
      folders: [{ name: "grass", path: "floor/grass", count: 2 }],
      arches: ["stone"],
    });
    expect(browse(index, "floor/grass")).toEqual({
      folders: [],
      arches: ["grass", "lush"],
    });
  });
  it("does not take a folder for one that starts with its name", () => {
    const i = {
      ...index,
      arches: { a: { folder: "floor" }, b: { folder: "floors" } },
    } as ArchIndex;
    expect(browse(i, "floor").arches).toEqual(["a"]);
    expect(browse(i, "floor").folders).toEqual([]);
  });
});

describe("folders", () => {
  it("makes a trail and goes up", () => {
    expect(crumbs("")).toEqual([]);
    expect(crumbs("floor/grass")).toEqual([
      { name: "floor", path: "floor" },
      { name: "grass", path: "floor/grass" },
    ]);
    expect(parentFolder("floor/grass")).toBe("floor");
    expect(parentFolder("floor")).toBe("");
  });
});

describe("footprint", () => {
  it("is null for one tile", () => {
    expect(footprint({})).toBeNull();
    expect(footprint(undefined)).toBeNull();
  });
  it("fills the bounds when the parts are not listed", () => {
    expect(footprint({ bounds: [0, 0, 1, 1] })).toEqual({
      width: 2,
      height: 2,
      headX: 0,
      headY: 0,
      cells: [
        [true, true],
        [true, true],
      ],
    });
  });
  it("marks only the parts when they are listed", () => {
    const f = footprint({
      bounds: [-1, 0, 0, 1],
      parts: [
        [0, 0, "a"],
        [-1, 0, "b"],
        [0, 1, "c"],
      ],
    })!;
    expect(f.headX).toBe(1);
    expect(f.cells).toEqual([
      [true, true],
      [false, true],
    ]);
  });
});

describe("toggleFavourite", () => {
  it("adds sorted and takes away", () => {
    expect(toggleFavourite(["b"], "a")).toEqual(["a", "b"]);
    expect(toggleFavourite(["a", "b"], "a")).toEqual(["b"]);
  });
});
