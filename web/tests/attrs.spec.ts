import { describe, expect, it } from "vitest";
import type { ArchIndex, ObjectView } from "../src/lib/api";
import { archAttr, attrOf, flagOf, intAttrOf, ownAttr } from "../src/lib/attrs";

const index: ArchIndex = {
  commit: "c",
  tile_size: 32,
  arches: {
    lamp: { glow_radius: 3, type: 15, face: "lamp.111", rolls: true },
    exit: { type: 66, dest: [-1, -1], slaying: "/town" },
    orc: { alive: true, monster: true, level: 4 },
  },
  animations: {},
  smooth_faces: {},
};

const o = (arch: string, attrs: [string, string][] = []): ObjectView => ({
  arch,
  x: 0,
  y: 0,
  attrs,
});

describe("attributes with the arch's as default", () => {
  it("takes the object's own value first, trimmed", () => {
    expect(ownAttr(o("lamp", [["glow_radius", " 1 "]]), "glow_radius")).toBe(
      "1",
    );
    expect(
      attrOf(o("lamp", [["glow_radius", "1"]]), "glow_radius", index),
    ).toBe("1");
    expect(
      intAttrOf(o("lamp", [["glow_radius", "0"]]), "glow_radius", index),
    ).toBe(0);
  });

  it("falls back to the arch's value", () => {
    expect(intAttrOf(o("lamp"), "glow_radius", index)).toBe(3);
    expect(intAttrOf(o("lamp"), "type", index)).toBe(15);
    expect(attrOf(o("lamp"), "face", index)).toBe("lamp.111");
    expect(attrOf(o("exit"), "slaying", index)).toBe("/town");
    expect(intAttrOf(o("exit"), "hp", index)).toBe(-1);
    expect(flagOf(o("orc"), "monster", index)).toBe(true);
    expect(flagOf(o("lamp"), "can_roll", index)).toBe(true);
  });

  it("lets an object's own value turn off its arch's flag", () => {
    expect(flagOf(o("orc", [["monster", "0"]]), "monster", index)).toBe(false);
    expect(flagOf(o("lamp", [["monster", "2"]]), "monster", index)).toBe(true);
  });

  it("is undefined when neither sets it, or the index has no such value", () => {
    expect(intAttrOf(o("orc"), "glow_radius", index)).toBeUndefined();
    expect(attrOf(o("orc"), "title", index)).toBeUndefined();
    expect(archAttr("nothing", "type", index)).toBeUndefined();
    expect(attrOf(o("lamp"), "type", null)).toBeUndefined();
    expect(flagOf(o("orc"), "alive", null)).toBe(false);
  });

  it("reads numbers as the server does", () => {
    expect(intAttrOf(o("x", [["level", "3.7"]]), "level", null)).toBe(3);
    expect(intAttrOf(o("x", [["level", "abc"]]), "level", index)).toBe(0);
  });
});
