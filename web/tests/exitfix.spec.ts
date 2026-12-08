import { describe, expect, it } from "vitest";
import type { ArchIndex } from "../src/lib/api";
import {
  fixesByFile,
  fixExitsInto,
  movedTile,
  movesTiles,
} from "../src/lib/exitfix";
import { MapDocument } from "../src/lib/mapdoc";

const index: ArchIndex = {
  commit: "c",
  tile_size: 32,
  arches: {
    exit: { type: 66, dest: [-1, -1] },
    stairs: { type: 66 },
    teleporter: { type: 41 },
  },
  animations: {},
  smooth_faces: {},
};

const move = { x0: 2, y0: 1, width: 5, height: 5 };

describe("exits into a map whose tiles move", () => {
  it("moves tiles, and keeps those cut off on the map", () => {
    expect(movedTile(4, 3, move)).toEqual({ x: 2, y: 2, clamped: false });
    expect(movedTile(0, 9, move)).toEqual({ x: 0, y: 4, clamped: true });
    expect(
      movesTiles(
        { x0: 0, y0: 0, width: 5, height: 5 },
        { width: 5, height: 5 },
      ),
    ).toBe(false);
    expect(
      movesTiles(
        { x0: 0, y0: 0, width: 4, height: 5 },
        { width: 5, height: 5 },
      ),
    ).toBe(true);
  });

  it("points exits on another map at the moved tiles", () => {
    const doc = MapDocument.parse(`arch map
width 3
end
arch exit
x 1
slaying ../t/b
hp 4
sp 3
end
arch exit
slaying /t/b
end
arch stairs
x 2
slaying /t/b
end
arch exit
slaying /t/c
hp 4
sp 3
end
arch exit
y 1
slaying b
hp 2
sp 1
end
`);
    const { doc: out, fixed } = fixExitsInto(
      doc,
      "maps/t/a",
      "maps/t/b",
      move,
      index,
    );
    // The entry-point exit, the one elsewhere and the one whose tile
    // stays are left alone. Stairs without coordinates lead to 0, 0,
    // which is cut off, and the nearest tile kept is 0, 0 again.
    expect(fixed.map((f) => [f.x, f.y, f.to.x, f.to.y, f.clamped])).toEqual([
      [1, 0, 2, 2, false],
      [0, 1, 0, 0, false],
    ]);
    const text = out.toText();
    expect(text).toContain("slaying ../t/b\nhp 2\nsp 2\n");
    expect(text).toContain("arch stairs\nx 2\nslaying /t/b\nend\n");
    expect(text).toContain("slaying /t/c\nhp 4\nsp 3\n");
  });

  it("fixes exits and teleporters within the map itself", () => {
    const doc = MapDocument.parse(`arch map
width 5
end
arch teleporter
x 1
hp 3
sp 2
end
arch exit
slaying /t/b
hp 4
sp 4
end
`);
    const { fixed } = fixExitsInto(doc, "maps/t/b", "maps/t/b", move, index);
    expect(fixed.map((f) => [f.arch, f.to.x, f.to.y])).toEqual([
      ["teleporter", 1, 1],
      ["exit", 2, 3],
    ]);
    // On another map a teleporter without a path stays.
    expect(
      fixExitsInto(doc, "maps/t/a", "maps/t/b", move, index).fixed,
    ).toHaveLength(1);
  });

  it("groups the exits the server found by map, leaving out those that stay", () => {
    const fixes = fixesByFile(
      [
        { file: "maps/a", x: 1, y: 1, arch: "exit", hp: 3, sp: 2 },
        { file: "maps/a", x: 2, y: 1, arch: "exit", hp: 2, sp: 1 },
        {
          file: "maps/c",
          x: 0,
          y: 0,
          arch: "stairs",
          name: "up",
          hp: 9,
          sp: 9,
        },
      ],
      { x0: 0, y0: 0, width: 5, height: 5 },
    );
    expect([...fixes.keys()]).toEqual(["maps/c"]);
    expect(fixes.get("maps/c")![0]).toMatchObject({
      arch: "stairs (up)",
      to: { x: 4, y: 4 },
      clamped: true,
    });
  });
});
