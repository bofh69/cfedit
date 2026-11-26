// Tiled maps: a map's `tile_path_1` .. `tile_path_4` headers name the maps
// to its north, east, south and west, and the game lets players walk
// between them as if they were one map (the world maps work this way).
// This works out which maps surround a map and where they sit.

import { apiFetch } from "./session.svelte";
import { mapView, type MapView } from "./api";
import { resolveMapPath } from "./exits";

export type Dir = "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw";

/** The `tile_path_N` number for each side. */
const SIDE = { n: 1, e: 2, s: 3, w: 4 } as const;

export interface Neighbour {
  dir: Dir;
  path: string;
  /** `null` when the map named by the tile path does not exist. */
  map: MapView | null;
}

/** A neighbour with its top-left corner in the focused map's tiles. */
export interface Placed extends Neighbour {
  ox: number;
  oy: number;
  width: number;
  height: number;
}

/** The map a side's tile path names, resolved, or `undefined`. */
export function tilePath(
  path: string,
  map: MapView,
  side: keyof typeof SIDE,
): string | undefined {
  const v = map.header
    .find(([k]) => k === `tile_path_${SIDE[side]}`)?.[1]
    ?.trim();
  return v ? (resolveMapPath(path, v) ?? undefined) : undefined;
}

/** Whether a map is tiled with any other map. */
export function isTiled(map: MapView): boolean {
  return map.header.some(([k, v]) => /^tile_path_[1-4]$/.test(k) && v.trim());
}

/**
 * Where each neighbour sits: north and south line up with the focused
 * map's left edge, east and west with its top edge, and the corners touch
 * its corners. A missing map is given the focused map's size.
 */
export function place(main: MapView, neighbours: Neighbour[]): Placed[] {
  return neighbours.map((n) => {
    const width = n.map?.width ?? main.width;
    const height = n.map?.height ?? main.height;
    const ox = n.dir.includes("w")
      ? -width
      : n.dir.includes("e")
        ? main.width
        : 0;
    const oy = n.dir.includes("n")
      ? -height
      : n.dir.includes("s")
        ? main.height
        : 0;
    return { ...n, ox, oy, width, height };
  });
}

/** How far the drawing reaches past each edge of the focused map. */
export function margins(
  placed: Placed[],
  depth: number,
): { top: number; right: number; bottom: number; left: number } {
  const has = (c: string) => placed.some((p) => p.dir.includes(c));
  return {
    top: has("n") ? depth : 0,
    right: has("e") ? depth : 0,
    bottom: has("s") ? depth : 0,
    left: has("w") ? depth : 0,
  };
}

// Maps fetched for neighbours, shared by every view for a while, so
// walking from map to map does not fetch the same maps again.
const CACHE_MS = 120_000;
const cache = new Map<string, { at: number; map: Promise<MapView | null> }>();

function fetchMap(path: string, commit?: string): Promise<MapView | null> {
  const key = `${path}@${commit ?? ""}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.map;
  const map = mapView(path, commit).catch(() => null);
  cache.set(key, { at: Date.now(), map });
  return map;
}

/**
 * Loads the maps around `path`: the four sides from its own tile paths,
 * and the corners from the side maps' tile paths (the north map's east
 * neighbour is the north-east one, and so on).
 */
export async function loadNeighbours(
  path: string,
  map: MapView,
  commit?: string,
): Promise<Neighbour[]> {
  const sides = (["n", "e", "s", "w"] as const).flatMap((dir) => {
    const p = tilePath(path, map, dir);
    return p && p !== path ? [{ dir, path: p }] : [];
  });
  const loaded = await Promise.all(
    sides.map(async (s) => ({ ...s, map: await fetchMap(s.path, commit) })),
  );
  const byDir = new Map<Dir, Neighbour>(loaded.map((n) => [n.dir, n]));
  const corners: { dir: Dir; via: [Dir, "e" | "w" | "n" | "s"][] }[] = [
    {
      dir: "ne",
      via: [
        ["n", "e"],
        ["e", "n"],
      ],
    },
    {
      dir: "se",
      via: [
        ["s", "e"],
        ["e", "s"],
      ],
    },
    {
      dir: "sw",
      via: [
        ["s", "w"],
        ["w", "s"],
      ],
    },
    {
      dir: "nw",
      via: [
        ["n", "w"],
        ["w", "n"],
      ],
    },
  ];
  const cornerPaths = corners.flatMap(({ dir, via }) => {
    for (const [side, next] of via) {
      const n = byDir.get(side);
      const p = n?.map ? tilePath(n.path, n.map, next) : undefined;
      if (p && p !== path) return [{ dir, path: p }];
    }
    return [];
  });
  const loadedCorners = await Promise.all(
    cornerPaths.map(async (c) => ({
      ...c,
      map: await fetchMap(c.path, commit),
    })),
  );
  return [...loaded, ...loadedCorners];
}

// Whether files exist, for marking exits that lead to missing maps.
const known = new Map<string, Promise<boolean>>();

export function fileExists(path: string): Promise<boolean> {
  let p = known.get(path);
  if (!p) {
    p = apiFetch(
      `/api/v1/content/${path.split("/").map(encodeURIComponent).join("/")}`,
      {
        method: "HEAD",
      },
    )
      .then((r) => r.ok)
      .catch(() => true);
    known.set(path, p);
  }
  return p;
}
