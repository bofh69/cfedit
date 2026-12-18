// Mirroring and rotating copied areas (selections and prefabs).

import { parseTileKey } from "./tilekey";
import type { ArchIndex } from "./api";
import type { Clip } from "./editor";
import { E, N, S, W, type ShapeGroup } from "./groups";
import { MapObject } from "./mapdoc";
import { intAttrOf } from "./attrs";

/** Mirror left-right, mirror top-bottom, or rotate 90° clockwise. */
export type Turn = "flipX" | "flipY" | "rotate";

/** How a side mask changes: sides swap places as the area turns. */
export function turnMask(mask: number, turn: Turn): number {
  const has = (b: number) => (mask & b) !== 0;
  if (turn === "flipX")
    return (mask & (N | S)) | (has(E) ? W : 0) | (has(W) ? E : 0);
  if (turn === "flipY")
    return (mask & (E | W)) | (has(N) ? S : 0) | (has(S) ? N : 0);
  return ((mask << 1) | (mask >> 3)) & 15;
}

/**
 * How a Crossfire direction (1 north, then clockwise to 8 north-west)
 * changes; 0 (none) stays.
 */
export function turnDirection(d: number, turn: Turn): number {
  if (d < 1 || d > 8) return d;
  if (turn === "flipX") return (10 - d) % 8 || 8;
  if (turn === "flipY") return (14 - d) % 8 || 8;
  return ((d + 1) % 8) + 1;
}

/** Finds the wall piece for the turned shape; `undefined` to keep the arch. */
export type PieceRemap = (arch: string, turn: Turn) => string | undefined;

/**
 * Remaps the pieces of shape groups: each piece's slot is turned and the
 * group's piece for the new slot used. Only slots holding a plain arch
 * take part.
 */
export function shapeRemap(groups: ShapeGroup[]): PieceRemap {
  const slotOf = new Map<string, { g: ShapeGroup; mask: number }>();
  for (const g of groups)
    g.slots.forEach((p, mask) => {
      if (typeof p === "string" && !slotOf.has(p)) slotOf.set(p, { g, mask });
    });
  return (arch, turn) => {
    const hit = slotOf.get(arch);
    if (!hit) return undefined;
    const p = hit.g.slots[turnMask(hit.mask, turn)];
    return typeof p === "string" ? p : undefined;
  };
}

/** Where tile (x, y) of a `width` × `height` area goes. */
function turnPoint(
  x: number,
  y: number,
  width: number,
  height: number,
  turn: Turn,
): [number, number] {
  if (turn === "flipX") return [width - 1 - x, y];
  if (turn === "flipY") return [x, height - 1 - y];
  return [height - 1 - y, x];
}

/** Turns a set of `"x,y"` tiles inside a `width` × `height` area. */
export function turnTiles(
  tiles: Iterable<string>,
  width: number,
  height: number,
  turn: Turn,
): Set<string> {
  const out = new Set<string>();
  for (const t of tiles) {
    const [x, y] = parseTileKey(t);
    out.add(turnPoint(x, y, width, height, turn).join(","));
  }
  return out;
}

/**
 * Mirrors or rotates a clip. Each object moves to its turned tile; a
 * multi-part object keeps its image (arches cannot turn) and is placed so
 * its footprint starts where the turned footprint does. Wall pieces are
 * swapped for the turned piece, and an object's `direction` (its own or
 * its arch's) turns.
 */
export function turnClip(
  clip: Clip,
  turn: Turn,
  index: ArchIndex | null,
  remap: PieceRemap = () => undefined,
): Clip {
  const width = turn === "rotate" ? clip.height : clip.width;
  const height = turn === "rotate" ? clip.width : clip.height;
  const objects = clip.objects.map((c) => {
    let o = new MapObject(c.lines);
    const [minX, minY, maxX, maxY] = index?.arches[o.arch]?.bounds ?? [
      0, 0, 0, 0,
    ];
    // The footprint's corners, turned; the new head sits so the footprint
    // begins at the smaller corner.
    const [ax, ay] = turnPoint(
      c.dx + minX,
      c.dy + minY,
      clip.width,
      clip.height,
      turn,
    );
    const [bx, by] = turnPoint(
      c.dx + maxX,
      c.dy + maxY,
      clip.width,
      clip.height,
      turn,
    );
    const dx = Math.min(ax, bx) - minX;
    const dy = Math.min(ay, by) - minY;
    const nl = (c.lines[0] ?? "\n").endsWith("\r\n") ? "\r\n" : "\n";
    const piece = remap(o.arch, turn);
    if (piece) o = o.withArch(piece, nl);
    // Its own direction, else its arch's, which it then sets itself.
    const dir = intAttrOf(o.view, "direction", index);
    if (dir !== undefined && dir >= 1 && dir <= 8)
      o = o.withAttr("direction", String(turnDirection(dir, turn)), nl);
    return { dx, dy, lines: o.lines };
  });
  return { width, height, objects };
}

/** A turn or a run of turns, as a 2×2 matrix on (x, y): [a, b, c, d]. */
export type TurnMatrix = [number, number, number, number];

const MATRIX: Record<Turn, TurnMatrix> = {
  // A quarter turn clockwise on screen (y down): right goes down.
  rotate: [0, -1, 1, 0],
  flipX: [-1, 0, 0, 1],
  flipY: [1, 0, 0, -1],
};

export const NO_TURN: TurnMatrix = [1, 0, 0, 1];

/** `m` followed by `turn`. */
export function thenTurn(m: TurnMatrix, turn: Turn): TurnMatrix {
  const [a, b, c, d] = MATRIX[turn];
  const [e, f, g, h] = m;
  // `+ 0` keeps -0 out, so matrices compare equal.
  return [
    a * e + b * g + 0,
    a * f + b * h + 0,
    c * e + d * g + 0,
    c * f + d * h + 0,
  ];
}

/**
 * The shortest run of turns that does what `m` does, with at most one
 * quarter turn, and that first: mirrors are exact for anything, while a
 * quarter turn only approximates where a big object (which cannot turn)
 * goes, so turning from the start this way does not add up errors.
 */
export function turnsFor(m: TurnMatrix): Turn[] {
  for (const rot of [[], ["rotate"]] as Turn[][])
    for (const fx of [[], ["flipX"]] as Turn[][])
      for (const fy of [[], ["flipY"]] as Turn[][]) {
        const run = [...rot, ...fx, ...fy];
        const r = run.reduce(thenTurn, NO_TURN);
        if (r.every((v, i) => v === m[i])) return run;
      }
  throw new Error("not a turn");
}
