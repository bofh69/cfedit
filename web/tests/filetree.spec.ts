import { describe, expect, it } from "vitest";
import { ancestors, buildTree, visibleRows } from "../src/lib/filetree";

const tree = buildTree([
  "maps/scorn/town",
  "maps/scorn/port/ship",
  "maps/README",
  "arch/floor/grass.arc",
  "arch/floor/grass.base.111.png",
]);

const show = (rows: ReturnType<typeof visibleRows>) =>
  rows.map(
    (r) => `${"  ".repeat(r.depth)}${r.node.name}${r.node.isDir ? "/" : ""}`,
  );

describe("file tree", () => {
  it("starts with every folder collapsed", () => {
    expect(show(visibleRows(tree, new Set()))).toEqual(["arch/", "maps/"]);
  });

  it("opens the folders in the expanded set, folders first", () => {
    expect(show(visibleRows(tree, new Set(["maps", "maps/scorn"])))).toEqual([
      "arch/",
      "maps/",
      "  scorn/",
      "    port/",
      "    town",
      "  README",
    ]);
  });

  it("shows only matches, with their folders open, when filtering", () => {
    expect(show(visibleRows(tree, new Set(), "GRASS.arc"))).toEqual([
      "arch/",
      "  floor/",
      "    grass.arc",
    ]);
    expect(visibleRows(tree, new Set(), "nothing")).toEqual([]);
  });

  it("lists a file's folders", () => {
    expect(ancestors("maps/scorn/port/ship")).toEqual([
      "maps",
      "maps/scorn",
      "maps/scorn/port",
    ]);
    expect(ancestors("README")).toEqual([]);
  });
});
