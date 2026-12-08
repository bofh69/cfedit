import { describe, expect, it } from "vitest";
import type { ArchIndex } from "../src/lib/api";
import {
  counterpart,
  exitAt,
  linkBoth,
  pointExit,
  slayingFor,
} from "../src/lib/exitlink";
import { MapDocument } from "../src/lib/mapdoc";

const index: ArchIndex = {
  commit: "c",
  tile_size: 32,
  arches: {
    exit: { type: 66, dest: [-1, -1] },
    stair_up_1: { type: 66 },
    stair_down_1: { type: 66 },
    stair3_gstone_up: { type: 66 },
    stair3_gstone_do: { type: 66 },
    upper_floor: {},
    grass: { is_floor: true },
  },
  animations: {},
  smooth_faces: {},
};

const MAP = `arch map
name Test
width 10
height 10
end
arch grass
x 1
y 2
end
arch stair_down_1
x 1
y 2
slaying /old
hp 5
sp 5
end
arch grass
x 7
y 7
end
`;

const attrs = (doc: MapDocument, id: number) =>
  Object.fromEntries(doc.object(id)!.view.attrs);

describe("slayingFor", () => {
  it("is absolute from the maps root", () => {
    expect(slayingFor("maps/scorn/inn")).toBe("/scorn/inn");
  });
});

describe("counterpart", () => {
  it("turns stairs and ladders the other way", () => {
    expect(counterpart("stair_down_1", index)).toBe("stair_up_1");
    expect(counterpart("stair_up_1", index)).toBe("stair_down_1");
    expect(counterpart("stair3_gstone_do", index)).toBe("stair3_gstone_up");
    expect(counterpart("stair3_gstone_up", index)).toBe("stair3_gstone_do");
  });

  it("keeps an arch with no other way", () => {
    expect(counterpart("exit", index)).toBe("exit");
  });
});

describe("pointExit", () => {
  it("sets the exit on the tile", () => {
    const doc = MapDocument.parse(MAP);
    const r = pointExit(
      doc,
      { x: 1, y: 2 },
      { path: "maps/a/b", x: 3, y: 4 },
      index,
      "exit",
    );
    expect(r.created).toBe(false);
    expect(r.doc.object(r.id)!.arch).toBe("stair_down_1");
    expect(attrs(r.doc, r.id)).toMatchObject({
      slaying: "/a/b",
      hp: "3",
      sp: "4",
    });
    expect(r.doc.objects()).toHaveLength(3);
  });

  it("makes an exit on a tile without one, on top", () => {
    const doc = MapDocument.parse(MAP);
    const r = pointExit(
      doc,
      { x: 7, y: 7 },
      { path: "maps/a/b", x: 0, y: 0 },
      index,
      "exit",
    );
    expect(r.created).toBe(true);
    const o = r.doc.objects().at(-1)!;
    expect(o.id).toBe(r.id);
    expect(o.view).toMatchObject({ arch: "exit", x: 7, y: 7 });
    expect(attrs(r.doc, r.id)).toMatchObject({ hp: "0", sp: "0" });
  });

  it("does not take a non-exit for one", () => {
    const doc = MapDocument.parse(MAP);
    expect(exitAt(doc, 7, 7, index)).toBeUndefined();
  });
});

describe("linkBoth", () => {
  it("links two tiles of one map both ways", () => {
    const doc = MapDocument.parse(MAP);
    const r = linkBoth(
      doc,
      "maps/t/m",
      { x: 7, y: 7 },
      {
        path: "maps/t/m",
        x: 1,
        y: 2,
        arch: "stair_down_1",
      },
      index,
    );
    // Stairs down lead to stairs up, which lead back down.
    expect(r.created).toBe(true);
    expect(r.doc.object(r.id)!.arch).toBe("stair_up_1");
    expect(attrs(r.doc, r.id)).toMatchObject({
      slaying: "/t/m",
      hp: "1",
      sp: "2",
    });
    expect(r.there?.created).toBe(false);
    expect(attrs(r.doc, r.there!.id)).toMatchObject({
      slaying: "/t/m",
      hp: "7",
      sp: "7",
    });
    expect(r.back).toBeUndefined();
  });

  it("gives the way back for another map", () => {
    const doc = MapDocument.parse(MAP);
    const r = linkBoth(
      doc,
      "maps/t/m",
      { x: 1, y: 2 },
      {
        path: "maps/t/n",
        x: 4,
        y: 4,
      },
      index,
    );
    expect(attrs(r.doc, r.id)).toMatchObject({
      slaying: "/t/n",
      hp: "4",
      sp: "4",
    });
    expect(r.back).toEqual({
      path: "maps/t/m",
      x: 1,
      y: 2,
      arch: "stair_down_1",
      back: { path: "maps/t/n", x: 4, y: 4 },
    });
  });

  it("only sets this end with a way back", () => {
    const doc = MapDocument.parse(MAP);
    const r = linkBoth(
      doc,
      "maps/t/n",
      { x: 4, y: 4 },
      {
        path: "maps/t/m",
        x: 1,
        y: 2,
        arch: "stair_down_1",
        back: { path: "maps/t/n", x: 4, y: 4 },
      },
      index,
    );
    expect(r.doc.object(r.id)!.arch).toBe("stair_up_1");
    expect(r.back).toBeUndefined();
    expect(r.there).toBeUndefined();
  });
});
