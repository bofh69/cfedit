import { describe, expect, it } from "vitest";
import type { ArchIndex, MapView, ObjectView } from "../src/lib/api";
import { headerField } from "../src/lib/mapheader";
import {
  formatTile,
  locateTile,
  parseTile,
  pickMap,
} from "../src/lib/tilecoord";

const index: ArchIndex = {
  commit: "c",
  tile_size: 32,
  arches: {
    door: { type: 66 },
    lever: {},
  },
} as unknown as ArchIndex;

const map: MapView = {
  name: "m",
  width: 5,
  height: 5,
  header: [
    ["enter_x", "1"],
    ["enter_y", "2"],
  ],
  objects: [],
};

const obj = (arch: string, attrs: [string, string][]): ObjectView =>
  ({ arch, attrs }) as unknown as ObjectView;

describe("tile coordinates", () => {
  it("reads a tile typed as x, y", () => {
    expect(parseTile("3, 7", "Spot")).toEqual({ x: 3, y: 7 });
    expect(parseTile(" 3 7 ", "Spot")).toEqual({ x: 3, y: 7 });
    expect(parseTile("", "Spot")).toBeNull();
    expect(parseTile("3", "Spot")).toBe(
      "Spot must be two whole numbers, x and y, such as 3, 7.",
    );
    expect(parseTile("3, 40000", "Spot")).toMatch(/from -32768 to 32767/);
    expect(formatTile({ x: 3, y: 7 })).toBe("3, 7");
    expect(formatTile(null)).toBe("");
  });

  it("knows the entry point is one field", () => {
    expect(headerField("enter_y")).toBe(headerField("enter_x"));
  });

  it("finds where a tile field points", () => {
    const here: unknown[] = [];
    const opened: unknown[] = [];
    const ctx = {
      index,
      path: "maps/a/b",
      map,
      here: (t: unknown) => here.push(t),
      open: (p: string, t?: unknown) => opened.push([p, t]),
    };
    const keys: [string, string] = ["hp", "sp"];
    // Not an exit: a tile on this map, or off it.
    const on = locateTile(obj("lever", []), keys, { x: 2, y: 2 }, ctx);
    expect(typeof on).toBe("function");
    (on as () => void)();
    expect(here).toEqual([{ x: 2, y: 2 }]);
    expect(locateTile(obj("lever", []), keys, { x: 9, y: 2 }, ctx)).toBe(
      "It is off the map.",
    );
    // An exit to another map opens it there.
    const away = locateTile(
      obj("door", [["slaying", "c"]]),
      keys,
      { x: 4, y: 3 },
      ctx,
    );
    (away as () => void)();
    expect(opened).toEqual([["maps/a/c", { x: 4, y: 3 }]]);
    // An exit to its own map with -1, -1 leads to the entry point.
    const entry = locateTile(
      obj("door", [["slaying", "b"]]),
      keys,
      { x: -1, y: -1 },
      ctx,
    );
    (entry as () => void)();
    expect(here).toEqual([
      { x: 2, y: 2 },
      { x: 1, y: 2 },
    ]);
  });

  it("finds the map a tile field is picked on", () => {
    const ctx = { index, path: "maps/a/b", map };
    const keys: [string, string] = ["hp", "sp"];
    expect(pickMap(obj("lever", []), keys, ctx)).toEqual({ path: null });
    expect(pickMap(obj("door", [["slaying", "c"]]), keys, ctx)).toEqual({
      path: "maps/a/c",
    });
    expect(pickMap(obj("door", [["slaying", "b"]]), keys, ctx)).toEqual({
      path: null,
    });
    expect(pickMap(obj("door", []), keys, ctx)).toEqual({ path: null });
    expect(pickMap(obj("door", [["slaying", "/!"]]), keys, ctx)).toBe(
      "It leads to a random map, made when a player goes there.",
    );
  });
});
