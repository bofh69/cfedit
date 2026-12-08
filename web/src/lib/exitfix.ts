// Keeping exits pointed at the right tiles when a map's tiles move: a map
// cropped from the left or top moves everything on it, and a map that
// shrinks loses tiles exits may lead to. Exits on the map itself are fixed
// with the crop; exits on other maps that lead into it are found by the
// server (`/exits-into`) and fixed in the user's copies of those maps.

import type { ArchIndex, ExitInto } from "./api";
import { TELEPORTER, objectType, resolveMapPath } from "./exits";
import { isExit } from "./exitlink";
import type { MapDocument, MapObject } from "./mapdoc";

/** How a map's tiles moved: tile (x0, y0) is now 0, 0, of a w × h map. */
export interface TileMove {
  x0: number;
  y0: number;
  width: number;
  height: number;
}

/** Where tile (x, y) is after `move`; `clamped` when it was cut off. */
export function movedTile(
  x: number,
  y: number,
  move: TileMove,
): { x: number; y: number; clamped: boolean } {
  const nx = x - move.x0;
  const ny = y - move.y0;
  const cx = Math.max(0, Math.min(move.width - 1, nx));
  const cy = Math.max(0, Math.min(move.height - 1, ny));
  return { x: cx, y: cy, clamped: cx !== nx || cy !== ny };
}

/** Whether `move` changes where any tile is, or takes any away. */
export function movesTiles(
  move: TileMove,
  old: { width: number; height: number },
) {
  return (
    move.x0 !== 0 ||
    move.y0 !== 0 ||
    move.width < old.width ||
    move.height < old.height
  );
}

/** An exit whose destination changes. */
export interface ExitFix {
  /** Where the exit lies. */
  x: number;
  y: number;
  arch: string;
  from: { x: number; y: number };
  to: { x: number; y: number };
  /** Its tile was cut off: it now leads to the nearest one kept. */
  clamped: boolean;
}

function intAttr(o: MapObject, key: string): number | undefined {
  const v = o.view.attrs.find(([k]) => k === key)?.[1]?.trim();
  return v === undefined || !/^-?\d+$/.test(v) ? undefined : Number(v);
}

/**
 * The exit's destination tile on map `target`, when it leads to one
 * there: not its entry point, nor another map.
 */
function destinationOn(
  o: MapObject,
  file: string,
  target: string,
  index: ArchIndex | null,
): { x: number; y: number } | null {
  if (!isExit(o, index)) return null;
  const slaying = o.view.attrs.find(([k]) => k === "slaying")?.[1]?.trim();
  const dest = index?.arches[o.arch]?.dest;
  const hp = intAttr(o, "hp") ?? dest?.[0] ?? 0;
  const sp = intAttr(o, "sp") ?? dest?.[1] ?? 0;
  if (!slaying) {
    // A teleporter without a path moves things on its own map.
    if (file !== target || objectType(o.view, index) !== TELEPORTER)
      return null;
    if (!hp && !sp) return null;
    return { x: hp, y: sp };
  }
  if (/^(\/!|\/random\/|~)/.test(slaying)) return null;
  if (resolveMapPath(file, slaying) !== target) return null;
  if (hp === -1 && sp === -1) return null;
  return { x: hp, y: sp };
}

/**
 * Points the exits on map `file` (its document `doc`) that lead to tiles
 * of map `target` at where those tiles are after `move`. On the map
 * itself (`file === target`), the exits should already have moved with
 * the crop. Returns the map and the exits changed.
 */
export function fixExitsInto(
  doc: MapDocument,
  file: string,
  target: string,
  move: TileMove,
  index: ArchIndex | null,
): { doc: MapDocument; fixed: ExitFix[] } {
  const nl = doc.newline;
  const fixed: ExitFix[] = [];
  const changed: MapObject[] = [];
  for (const o of doc.objects()) {
    const from = destinationOn(o, file, target, index);
    if (!from) continue;
    const to = movedTile(from.x, from.y, move);
    if (to.x === from.x && to.y === from.y) continue;
    changed.push(
      o.withAttr("hp", String(to.x), nl).withAttr("sp", String(to.y), nl),
    );
    fixed.push({
      x: o.view.x,
      y: o.view.y,
      arch: o.arch,
      from,
      to: { x: to.x, y: to.y },
      clamped: to.clamped,
    });
  }
  return { doc: changed.length ? doc.replaceMany(changed) : doc, fixed };
}

/** The exits into a map, from `/exits-into`, whose destination `move` changes, by map. */
export function fixesByFile(
  exits: readonly ExitInto[],
  move: TileMove,
): Map<string, ExitFix[]> {
  const out = new Map<string, ExitFix[]>();
  for (const e of exits) {
    const to = movedTile(e.hp, e.sp, move);
    if (to.x === e.hp && to.y === e.sp) continue;
    const list = out.get(e.file) ?? [];
    list.push({
      x: e.x,
      y: e.y,
      arch: e.name ? `${e.arch} (${e.name})` : e.arch,
      from: { x: e.hp, y: e.sp },
      to: { x: to.x, y: to.y },
      clamped: to.clamped,
    });
    out.set(e.file, list);
  }
  return out;
}
