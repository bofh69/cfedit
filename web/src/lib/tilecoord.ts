// Tile coordinates typed as one field, `x, y`, and where such a field's
// tile is: on this map, on another one, or nowhere to show.

import type { ArchIndex, MapView, ObjectView } from "./api";
import { EXIT, exitOf, objectType, TELEPORTER, type Exit } from "./exits";

export interface Tile {
  x: number;
  y: number;
}

/** What a server field of 16 bits keeps. */
export const INT16: [number, number] = [-32768, 32767];

/** A tile typed as `x, y` (or `x y`); null for an empty text; a message for
 * anything else. */
export function parseTile(
  text: string,
  label: string,
  range: [number, number] = INT16,
): Tile | null | string {
  const t = text.trim();
  if (t === "") return null;
  const m = /^(-?\d+)\s*[,\s]\s*(-?\d+)$/.exec(t);
  if (!m) return `${label} must be two whole numbers, x and y, such as 3, 7.`;
  const [lo, hi] = range;
  const x = Number(m[1]);
  const y = Number(m[2]);
  if (x < lo || x > hi || y < lo || y > hi)
    return `${label} must be from ${lo} to ${hi}: the server cannot keep more in it.`;
  return { x, y };
}

export const formatTile = (t: Tile | null) => (t ? `${t.x}, ${t.y}` : "");

export const onMap = (t: Tile, map: { width: number; height: number }) =>
  t.x >= 0 && t.y >= 0 && t.x < map.width && t.y < map.height;

/** What a tile field's button does: an action, or why it can do nothing. */
export type Locate = (() => void) | string;

/**
 * Where object `o`'s coordinate field (keys `xKey`, `yKey`) set to `t`
 * points. Exits and teleporters lead where their path says (another map,
 * or this map's entry point for -1, -1); other objects' coordinates are on
 * this map.
 */
export function locateTile(
  o: ObjectView,
  keys: [string, string],
  t: Tile,
  ctx: {
    index: ArchIndex | null;
    path: string | undefined;
    map: MapView;
    /** Selects or inspects a tile on this map. */
    here: (t: Tile) => void;
    /** Opens another map, at a tile or its entry point. */
    open?: (path: string, t?: Tile) => void;
  },
): Locate {
  const hereOr = (t: Tile): Locate =>
    onMap(t, ctx.map) ? () => ctx.here(t) : "It is off the map.";
  const type = objectType(o, ctx.index);
  if (type !== EXIT && type !== TELEPORTER) return hereOr(t);
  const [xk, yk] = keys;
  const attrs = o.attrs.filter(([k]) => k !== xk && k !== yk);
  const exit = exitOf(
    {
      ...o,
      attrs: [...attrs, [xk, String(t.x)], [yk, String(t.y)]],
    },
    ctx.index,
    ctx.path,
    ctx.map,
  );
  if (!exit) return hereOr(t);
  return followExit(exit, ctx);
}

/**
 * The map on which object `o`'s coordinate field (keys `xKey`, `yKey`) is
 * picked: this one (`path` null), the map an exit or teleporter leads to,
 * or why there is none to pick on.
 */
export function pickMap(
  o: ObjectView,
  keys: [string, string],
  ctx: { index: ArchIndex | null; path: string | undefined; map: MapView },
): { path: string | null } | string {
  const type = objectType(o, ctx.index);
  if (type !== EXIT && type !== TELEPORTER) return { path: null };
  const [xk, yk] = keys;
  const attrs = o.attrs.filter(([k]) => k !== xk && k !== yk);
  const exit = exitOf(
    { ...o, attrs: [...attrs, [xk, "0"], [yk, "0"]] },
    ctx.index,
    ctx.path,
    ctx.map,
  );
  if (!exit || exit.kind === "here") return { path: null };
  if (exit.kind === "map") return { path: exit.path };
  if (exit.kind === "random")
    return "It leads to a random map, made when a player goes there.";
  return `It leads to ${exit.target}, which is not one of the maps here.`;
}

/**
 * What following an exit does: selects its tile on this map, opens the map
 * it leads to there (or a random map's last map), or why it cannot.
 */
export function followExit(
  exit: Exit,
  ctx: {
    map: MapView;
    here: (t: Tile) => void;
    open?: (path: string, t?: Tile) => void;
  },
): Locate {
  if (exit.kind === "here") {
    const t = { x: exit.x, y: exit.y };
    return onMap(t, ctx.map) ? () => ctx.here(t) : "It is off the map.";
  }
  if (exit.kind === "elsewhere")
    return `It leads to ${exit.target}, which is not one of the maps here.`;
  if (exit.kind === "random" && !exit.final)
    return "It leads to a random map, made when a player goes there.";
  const open = ctx.open;
  if (!open) return "Maps cannot be opened from here.";
  if (exit.kind === "random") return () => open(exit.final!);
  const at = exit.x !== undefined ? { x: exit.x, y: exit.y ?? 0 } : undefined;
  return () => open(exit.path, at);
}
