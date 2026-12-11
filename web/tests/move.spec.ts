import { describe, expect, it } from "vitest";
import type { ArchIndex } from "../src/lib/api";
import { MapDocument } from "../src/lib/mapdoc";
import {
  keepLinksAfterMove,
  linkFixesByFile,
  movePathProblem,
  relativePath,
  retargetLinks,
  writePath,
} from "../src/lib/move";

const index: ArchIndex = {
  commit: "c",
  tile_size: 32,
  arches: {
    exit: { type: 66, dest: [-1, -1] },
    teleporter: { type: 41 },
    chest: { type: 122 },
  },
  animations: {},
  smooth_faces: {},
};

describe("paths between maps", () => {
  it("are written relative to a map's folder", () => {
    expect(relativePath("maps/a/b", "maps/a/c")).toBe("c");
    expect(relativePath("maps/a/b", "maps/x/y")).toBe("../x/y");
    expect(relativePath("maps/a/b/c", "maps/a/d")).toBe("../d");
    expect(relativePath("maps/top", "maps/a/b")).toBe("a/b");
    expect(relativePath("maps/a/b", "maps/top")).toBe("../top");
    expect(relativePath("maps/a/b", "maps/a/b")).toBe("b");
  });

  it("stay absolute when they were", () => {
    expect(writePath("/old/place", "maps/a/b", "maps/x/y")).toBe("/x/y");
    expect(writePath("place", "maps/a/b", "maps/x/y")).toBe("../x/y");
  });

  it("must stay in the repository the file is in", () => {
    expect(movePathProblem("maps/a/b", "maps/a/c")).toBeNull();
    expect(movePathProblem("maps/a/b", "maps/a/b")).toMatch(/where it is/);
    expect(movePathProblem("maps/a/b", "arch/a/b")).toMatch(/within maps/);
    expect(movePathProblem("maps/a/b", "maps/a/")).toMatch(/name/);
    expect(movePathProblem("maps/a/b", "maps/a/../b")).toMatch(/\.\./);
  });
});

describe("a moved map", () => {
  const text = [
    "arch map",
    "name M",
    "tile_path_1 east",
    "tile_path_3 /world/w",
    "end",
    "arch exit",
    "x 1",
    "slaying ../inn/hall",
    "end",
    "arch exit",
    "x 2",
    "slaying /town/shop",
    "end",
    "arch teleporter",
    "x 3",
    "slaying m",
    "end",
    "arch exit",
    "x 4",
    "slaying /!",
    "end",
    "arch chest",
    "slaying key",
    "end",
    "",
  ].join("\n");

  it("keeps its paths leading where they did", () => {
    const doc = MapDocument.parse(text);
    const { doc: moved, fixed } = keepLinksAfterMove(
      doc,
      "maps/town/m",
      "maps/city/old/m2",
      index,
    );
    expect(fixed.map((f) => [f.attr, f.from, f.to])).toEqual([
      ["tile_path_1", "east", "../../town/east"],
      ["slaying", "../inn/hall", "../../inn/hall"],
      ["slaying", "m", "m2"],
    ]);
    const out = moved.toText();
    expect(out).toContain("tile_path_3 /world/w\n");
    expect(out).toContain("slaying /town/shop\n");
    expect(out).toContain("slaying /!\n");
    expect(out).toContain("slaying key\n");
  });

  it("changes nothing when it stays in its folder, but paths to itself", () => {
    const doc = MapDocument.parse(text);
    const { doc: moved, fixed } = keepLinksAfterMove(
      doc,
      "maps/town/m",
      "maps/town/n",
      index,
    );
    expect(fixed.map((f) => [f.from, f.to])).toEqual([["m", "n"]]);
    expect(moved.toText()).toBe(text.replace("slaying m\n", "slaying n\n"));
  });
});

describe("paths on other maps into a moved map", () => {
  it("point at its new path", () => {
    const doc = MapDocument.parse(
      [
        "arch map",
        "tile_path_2 m",
        "end",
        "arch exit",
        "x 1",
        "y 2",
        "slaying m",
        "end",
        "arch exit",
        "slaying /town/m",
        "end",
        "arch exit",
        "slaying /town/other",
        "end",
        "",
      ].join("\n"),
    );
    const { doc: next, fixed } = retargetLinks(
      doc,
      "maps/town/east",
      "maps/town/m",
      "maps/city/m",
      index,
    );
    expect(fixed.map((f) => [f.x, f.y, f.attr, f.to])).toEqual([
      [0, 0, "tile_path_2", "../city/m"],
      [1, 2, "slaying", "../city/m"],
      [0, 0, "slaying", "/city/m"],
    ]);
    expect(next.toText()).toContain("slaying /town/other\n");
  });

  it("are listed by map from the server's links", () => {
    const fixes = linkFixesByFile(
      [
        {
          file: "maps/town/east",
          x: 1,
          y: 2,
          arch: "exit",
          name: "door",
          attr: "slaying",
          value: "m",
        },
        {
          file: "maps/world/w",
          x: 0,
          y: 0,
          arch: "map",
          attr: "tile_path_2",
          value: "/town/m",
        },
      ],
      "maps/city/m",
    );
    expect([...fixes.keys()]).toEqual(["maps/town/east", "maps/world/w"]);
    expect(fixes.get("maps/town/east")![0]).toMatchObject({
      arch: "exit (door)",
      to: "../city/m",
    });
    expect(fixes.get("maps/world/w")![0]!.to).toBe("/city/m");
  });
});
