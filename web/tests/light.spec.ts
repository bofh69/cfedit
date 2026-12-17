import { describe, expect, it } from "vitest";
import type { ArchIndex, MapView, ObjectView } from "../src/lib/api";
import { hasLight, ihypot, lightLevels } from "../src/lib/light";

function map(
  width: number,
  height: number,
  darkness: string | null,
  objects: ObjectView[] = [],
): MapView {
  return {
    name: null,
    width,
    height,
    header: darkness === null ? [] : [["darkness", darkness]],
    objects,
  };
}

const lamp = (x: number, y: number, glow?: string): ObjectView => ({
  arch: "lamp",
  x,
  y,
  attrs: glow === undefined ? [] : [["glow_radius", glow]],
});

const index: ArchIndex = {
  commit: "abc1234",
  tile_size: 32,
  arches: { lamp: { glow_radius: 2 } },
  animations: {},
  smooth_faces: {},
};

describe("light levels", () => {
  it("uses the server's integer hypotenuse", () => {
    expect(ihypot(0, 0)).toBe(0);
    expect(ihypot(1, 1)).toBe(1);
    expect(ihypot(0, 5)).toBe(5);
    expect(ihypot(-2, 0)).toBe(2);
    expect(ihypot(3, 4)).toBe(5);
  });

  it("lights the tiles round a light in a dark map", () => {
    // 7x7, a light of radius 2 in the middle: darkness 5 minus the light.
    const levels = lightLevels(map(7, 7, "5", [lamp(3, 3, "2")]), null);
    const at = (x: number, y: number) => levels[y * 7 + x];
    expect(at(3, 3)).toBeCloseTo(3 / 5);
    expect(at(4, 3)).toBeCloseTo(4 / 5);
    expect(at(4, 4)).toBeCloseTo(4 / 5);
    expect(at(5, 3)).toBe(1);
    expect(at(6, 3)).toBe(1);
    expect(at(5, 4)).toBe(1);
  });

  it("is all bright when a map has no darkness and no lights", () => {
    const levels = lightLevels(map(3, 2, "0"), null);
    expect(Array.from(levels)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(hasLight(map(3, 2, "0"))).toBe(false);
    expect(hasLight(map(3, 2, null))).toBe(false);
  });

  it("is all dark when a map is dark with no lights", () => {
    const levels = lightLevels(map(2, 2, "5"), null);
    expect(Array.from(levels)).toEqual([1, 1, 1, 1]);
    expect(hasLight(map(2, 2, "5"))).toBe(true);
  });

  it("takes an arch's light unless the object sets its own", () => {
    const lit = lightLevels(map(5, 5, "5", [lamp(2, 2)]), index);
    expect(lit[2 * 5 + 2]).toBeCloseTo(3 / 5);
    // An object's own `glow_radius 0` turns off its arch's light.
    const off = lightLevels(map(5, 5, "5", [lamp(2, 2, "0")]), index);
    expect(Array.from(off).every((v) => v === 1)).toBe(true);
    // On a bright map a light changes nothing.
    expect(hasLight(map(5, 5, "0", [lamp(2, 2)]))).toBe(false);
  });

  it("lets a light on a tile count once, the strongest", () => {
    const levels = lightLevels(
      map(3, 1, "5", [lamp(1, 0, "1"), lamp(1, 0, "2")]),
      null,
    );
    expect(levels[1]).toBeCloseTo(3 / 5);
  });

  it("ignores a negative light, as the server does", () => {
    const levels = lightLevels(map(3, 3, "2", [lamp(1, 1, "-1")]), null);
    expect(Array.from(levels).every((v) => Math.abs(v - 2 / 5) < 1e-6)).toBe(
      true,
    );
  });
});
