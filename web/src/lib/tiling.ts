// Tiled maps: helpers for writing `tile_path_N` headers. Paths are written
// relative to the map that holds them, as the maps do, and resolved with
// `resolveMapPath` from exits.ts.

import type { MapView } from "./api";
import { resolveMapPath } from "./exits";

export type Side = "n" | "e" | "s" | "w";

/** The side a map on `side` of another map is tiled to, from the other map. */
export const OPPOSITE: Record<Side, Side> = { n: "s", e: "w", s: "n", w: "e" };

/** The `tile_path_N` number for each side. */
const SIDE_NUMBER: Record<Side, number> = { n: 1, e: 2, s: 3, w: 4 };

const SIDES: Side[] = ["n", "e", "s", "w"];

/** The sides at right angles to `side`. */
const PERPENDICULAR: Record<Side, Side[]> = {
  n: ["e", "w"],
  e: ["n", "s"],
  s: ["e", "w"],
  w: ["n", "s"],
};

/** The raw `tile_path_N` value for a side, trimmed; empty when unset. */
function rawTilePath(map: MapView, side: Side): string {
  const key = `tile_path_${SIDE_NUMBER[side]}`;
  return map.header.find(([k]) => k === key)?.[1]?.trim() ?? "";
}

/** The map a side's tile path names, resolved against `path`. */
function sidePath(path: string, map: MapView, side: Side): string | undefined {
  const v = rawTilePath(map, side);
  return v ? (resolveMapPath(path, v) ?? undefined) : undefined;
}

/**
 * The path to write in map `from` for map `to`, both like
 * `maps/world/world_105_115`. A map in the same folder is just its name,
 * a nearby folder is `../x/y`, and `/x/y` (from `maps/`) is used when it is
 * shorter or the two folders share nothing.
 */
export function relativeMapPath(from: string, to: string): string {
  const fromDirs = from.split("/").slice(1, -1);
  const toParts = to.split("/");
  const toDirs = toParts.slice(1, -1);
  const name = toParts[toParts.length - 1];
  let common = 0;
  while (
    common < fromDirs.length &&
    common < toDirs.length &&
    fromDirs[common] === toDirs[common]
  ) {
    common++;
  }
  const up = fromDirs.length - common;
  const relative = [
    ...Array<string>(up).fill(".."),
    ...toDirs.slice(common),
    name,
  ].join("/");
  const absolute = "/" + toParts.slice(1).join("/");
  if (
    (common === 0 && fromDirs.length > 0) ||
    absolute.length < relative.length
  ) {
    return absolute;
  }
  return relative;
}

/**
 * The tile paths to fill in on the empty sides of a map, worked out from
 * its neighbours the way Gridarta's "Attach map" does: for an empty side S,
 * walk round a corner through a neighbour A at right angles to S. The map
 * on S of A is the corner C; C's OPPOSITE[A] neighbour is the map on S of
 * this one. The first walk that reaches an existing map wins. `load` gives
 * a map by path, or `null` when it does not exist.
 */
export async function attachPaths(
  path: string,
  map: MapView,
  load: (p: string) => Promise<MapView | null>,
): Promise<{ side: Side; value: string }[]> {
  const loads = new Map<string, Promise<MapView | null>>();
  const loadOnce = (p: string): Promise<MapView | null> => {
    let r = loads.get(p);
    if (!r) {
      r = load(p).catch(() => null);
      loads.set(p, r);
    }
    return r;
  };

  const out: { side: Side; value: string }[] = [];
  for (const side of SIDES) {
    if (rawTilePath(map, side)) continue;
    for (const a of PERPENDICULAR[side]) {
      const aPath = sidePath(path, map, a);
      if (!aPath) continue;
      const m = await loadOnce(aPath);
      if (!m) continue;
      const cPath = sidePath(aPath, m, side);
      if (!cPath) continue;
      const c = await loadOnce(cPath);
      if (!c) continue;
      const found = sidePath(cPath, c, OPPOSITE[a]);
      if (!found || found === path) continue;
      if (!(await loadOnce(found))) continue;
      out.push({ side, value: relativeMapPath(path, found) });
      break;
    }
  }
  return out;
}

/** Header keys a new neighbouring map keeps from the map it is made beside. */
const KEPT_KEYS = ["region", "outdoor", "darkness", "difficulty"];

/**
 * The text of a new, empty map to put on `side` of the current map. `back`
 * is the path that the new map's tile path on the opposite side gives for
 * the current map. `header` is the current map's header.
 */
export function neighbourText(
  name: string,
  width: number,
  height: number,
  side: Side,
  back: string,
  header: [string, string][],
): string {
  const lines = [
    "arch map",
    `name ${name}`,
    `width ${width}`,
    `height ${height}`,
  ];
  for (const [k, v] of header) {
    if (KEPT_KEYS.includes(k) && v.trim()) lines.push(`${k} ${v.trim()}`);
  }
  lines.push(`tile_path_${SIDE_NUMBER[OPPOSITE[side]]} ${back}`);
  lines.push("end");
  return lines.join("\n") + "\n";
}
