import { describe, expect, it } from "vitest";
import type { ArchIndex } from "../src/lib/api";
import { find, matcher, replace, setAttribute } from "../src/lib/find";
import { MapDocument } from "../src/lib/mapdoc";

const index: ArchIndex = {
  commit: "c",
  tile_size: 32,
  arches: {
    grass: { is_floor: true, face: "grass.111" },
    chest: { face: "chest.111" },
    orc: { face: "orc.111" },
    door: { type: 20 },
  },
  animations: {},
  smooth_faces: {},
};

const doc = () =>
  MapDocument.parse(
    [
      "arch map",
      "width 4",
      "height 4",
      "end",
      "arch grass",
      "end",
      "arch chest",
      "name old chest",
      "arch orc",
      "name grumpy",
      "end",
      "end",
      "arch grass",
      "x 1",
      "end",
      "arch orc",
      "x 1",
      "msg",
      "Hello there",
      "endmsg",
      "end",
      "arch door",
      "x 2",
      "slaying vault",
      "end",
      "",
    ].join("\n"),
  );

describe("matcher", () => {
  it("finds text anywhere, without wildcards, ignoring case", () => {
    expect(matcher("ORC")("big_orc_2")).toBe(true);
    expect(matcher("orc")("grass")).toBe(false);
  });
  it("matches the whole value with * and ?", () => {
    expect(matcher("orc*")("orc_chief")).toBe(true);
    expect(matcher("orc*")("big_orc")).toBe(false);
    expect(matcher("?rc")("orc")).toBe(true);
    expect(matcher("a.b*")("axb")).toBe(false);
  });
});

describe("find", () => {
  const where = (d: MapDocument, q: Parameters<typeof find>[1]) =>
    find(d.view().objects, q, index).map(
      (f) =>
        `${f.arch} ${f.x},${f.y}${f.item ? ` in ${f.item.join(".")}` : ""}`,
    );

  it("finds by arch, inventories included", () => {
    expect(where(doc(), { field: "arch", pattern: "orc" })).toEqual([
      "orc 0,0 in 0",
      "orc 1,0",
    ]);
  });
  it("finds by name, message, face, key string and attribute", () => {
    const d = doc();
    expect(where(d, { field: "name", pattern: "*chest" })).toEqual([
      "chest 0,0",
    ]);
    expect(where(d, { field: "msg", pattern: "hello" })).toEqual(["orc 1,0"]);
    expect(where(d, { field: "face", pattern: "grass.111" })).toEqual([
      "grass 0,0",
      "grass 1,0",
    ]);
    expect(where(d, { field: "slaying", pattern: "vault" })).toEqual([
      "door 2,0",
    ]);
    expect(where(d, { field: "attribute", key: "name", pattern: "" })).toEqual([
      "chest 0,0",
      "orc 0,0 in 0",
    ]);
    expect(where(d, { field: "any", pattern: "name grumpy" })).toEqual([
      "orc 0,0 in 0",
    ]);
  });
  it("finds nothing for nothing, and keeps to the selection", () => {
    const d = doc();
    expect(where(d, { field: "arch", pattern: " " })).toEqual([]);
    expect(
      find(d.view().objects, { field: "arch", pattern: "grass" }, index, {
        x0: 1,
        y0: 0,
        x1: 3,
        y1: 3,
      }).map((f) => f.x),
    ).toEqual([1]);
  });
});

describe("replace and setAttribute", () => {
  const idsOf = (d: MapDocument, arch: string) =>
    new Set(
      d
        .objects()
        .filter((o) => o.arch === arch)
        .map((o) => o.id),
    );
  const archesAt = (d: MapDocument, x: number) =>
    d
      .objects()
      .filter((o) => o.view.x === x)
      .map((o) => o.arch);

  it("replaces with an arch in the object's place", () => {
    const d = doc();
    const r = replace(
      d,
      idsOf(d, "grass"),
      { kind: "arch", pick: () => "stone" },
      1,
      Math.random,
      4,
      4,
      index,
    );
    expect(r.replaced).toBe(2);
    expect(archesAt(r.doc, 0)).toEqual(["stone", "chest"]);
    expect(archesAt(r.doc, 1)).toEqual(["stone", "orc"]);
  });
  it("replaces with nothing, and with a density", () => {
    const d = doc();
    expect(
      archesAt(
        replace(
          d,
          idsOf(d, "orc"),
          { kind: "nothing" },
          1,
          Math.random,
          4,
          4,
          index,
        ).doc,
        1,
      ),
    ).toEqual(["grass"]);
    // A density of a half with a fixed sequence: every other one.
    let n = 0;
    const r = replace(
      d,
      idsOf(d, "grass"),
      { kind: "nothing" },
      0.5,
      () => (n++ % 2 ? 0.9 : 0.1),
      4,
      4,
      index,
    );
    expect(r.replaced).toBe(1);
    expect(archesAt(r.doc, 0)).toEqual(["chest"]);
    expect(archesAt(r.doc, 1)).toEqual(["grass", "orc"]);
  });
  it("replaces with the clipboard", () => {
    const d = doc();
    const clip = {
      width: 2,
      height: 1,
      objects: [
        { dx: 0, dy: 0, lines: ["arch chest\n", "end\n"] },
        { dx: 1, dy: 0, lines: ["arch chest\n", "end\n"] },
      ],
    };
    const r = replace(
      d,
      idsOf(d, "door"),
      { kind: "clip", clip },
      1,
      Math.random,
      4,
      4,
      index,
    );
    expect(archesAt(r.doc, 2)).toEqual(["chest"]);
    expect(archesAt(r.doc, 3)).toEqual(["chest"]);
  });
  it("sets and removes an attribute", () => {
    const d = doc();
    const r = setAttribute(d, idsOf(d, "grass"), "elevation", "5");
    expect(r.changed).toBe(2);
    expect(
      r.doc
        .objects()
        .filter((o) =>
          o.view.attrs.some(([k, v]) => k === "elevation" && v === "5"),
        ).length,
    ).toBe(2);
    // Setting it again changes nothing; null takes it away.
    expect(
      setAttribute(r.doc, idsOf(d, "grass"), "elevation", "5").changed,
    ).toBe(0);
    expect(
      setAttribute(r.doc, idsOf(d, "grass"), "elevation", null).doc.toText(),
    ).toBe(d.toText());
  });
});
