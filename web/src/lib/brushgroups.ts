// What the map editor's brushes and the wand know of the groups: the
// shape groups (walls) built from the arch names and the user's library,
// and the random groups. The library and the built-in shapes are passed
// in, so these work the same in the editor and in tests.

import { tileKey } from "./tilekey";
import type { ArchIndex, EditorObject, ObjectView } from "./api";
import { presetObject, type Brush } from "./brush";
import { rectFrom, type Clip, type Rect } from "./editor";
import type { Replacement } from "./find";
import { objectType } from "./exits";
import {
  pickRandom,
  rng,
  shapeArches,
  type BuiltinShape,
  type RandomGroup,
  type ShapeGroup,
} from "./groups";
import { lineTiles } from "./tiles";

/** The groups there are: built in, and in the library. */
export interface Groups {
  builtins: BuiltinShape[];
  objects: EditorObject[];
  randomGroup: (id: number) => RandomGroup | undefined;
}

/** A shape brush's group. */
export function shapeOf(b: Brush | null, g: Groups): ShapeGroup | undefined {
  if (b?.kind !== "shape") return undefined;
  if ("family" in b)
    return g.builtins.find((f) => f.family === b.family)?.group;
  return g.objects.find((o) => o.id === b.id && o.kind === "shape")?.data as
    ShapeGroup | undefined;
}

/** A random brush's group. */
export const randomOf = (
  b: Brush | null,
  g: Groups,
): RandomGroup | undefined =>
  b?.kind === "random" ? g.randomGroup(b.id) : undefined;

/** Whether a brush picks at random, so that re-rolling makes sense. */
export function rolls(b: Brush | null, g: Groups): boolean {
  if (b?.kind === "random") return true;
  const s = shapeOf(b, g);
  return (
    !!s?.slots.some((p) => p && typeof p === "object") ||
    (!!s?.interior && typeof s.interior === "object" && "random" in s.interior)
  );
}

/** The pieces of every shape group, to find walls to re-tile. */
export function allWallPieces(g: Groups): Set<string> {
  return new Set([
    ...g.builtins.flatMap((b) =>
      b.group.slots.filter((p): p is string => typeof p === "string"),
    ),
    ...g.objects
      .filter((o) => o.kind === "shape")
      .flatMap((o) => [...shapeArches(o.data as ShapeGroup, g.randomGroup)]),
  ]);
}

/** The pieces of the shape group (a wall) an arch is part of. */
export function wallArches(arch: string, g: Groups): Set<string> | null {
  for (const b of g.builtins) {
    const s = shapeArches(b.group, g.randomGroup);
    if (s.has(arch)) return s;
  }
  for (const o of g.objects) {
    if (o.kind !== "shape") continue;
    const s = shapeArches(o.data as ShapeGroup, g.randomGroup);
    if (s.has(arch)) return s;
  }
  return null;
}

/**
 * For a wall piece, the pieces a wall may continue with: its own group's
 * and every other wall style's (not benches or tables, which are shape
 * groups too). `null` when the arch is no wall piece.
 */
export function wallLine(arch: string, g: Groups): Set<string> | null {
  const own = wallArches(arch, g);
  if (!own) return null;
  const out = new Set<string>(own);
  for (const b of g.builtins)
    if (/wall/i.test(b.family))
      for (const p of b.group.slots) if (typeof p === "string") out.add(p);
  for (const o of g.objects)
    if (o.kind === "shape" && /wall/i.test(o.name))
      for (const a of shapeArches(o.data as ShapeGroup, g.randomGroup))
        out.add(a);
  return out;
}

/** The arches of the group (shape or random) an arch belongs to. */
export function groupArches(arch: string, g: Groups): Set<string> | null {
  for (const b of g.builtins) {
    const s = shapeArches(b.group, g.randomGroup);
    if (s.has(arch)) return s;
  }
  for (const o of g.objects) {
    const s =
      o.kind === "shape"
        ? shapeArches(o.data as ShapeGroup, g.randomGroup)
        : o.kind === "random"
          ? new Set((o.data as RandomGroup).entries.map((e) => e.arch))
          : null;
    if (s?.has(arch)) return s;
  }
  return null;
}

/** Doors, gates and windows: what sits in a wall's line. */
export function inWall(
  o: { arch: string; view: ObjectView },
  index: ArchIndex | null,
): boolean {
  const t = objectType(o.view, index);
  return (
    t === 20 || // locked door
    t === 23 || // door
    t === 26 || // timed gate
    t === 91 || // gate
    /window|door|gate|portcullis/i.test(o.arch)
  );
}

/** The tiles of a line or rectangle (its edge, or `filled`), as a shaped
 * selection. */
export function shapeTiles(
  kind: "line" | "rect",
  a: { x: number; y: number },
  b: { x: number; y: number },
  filled: boolean,
): Rect {
  const tiles = new Set<string>();
  if (kind === "line") {
    tiles.add(tileKey(a.x, a.y));
    for (const t of lineTiles(a, b)) tiles.add(tileKey(t.x, t.y));
  } else {
    const r = rectFrom(a, b);
    for (let y = r.y0; y <= r.y1; y++)
      for (let x = r.x0; x <= r.x1; x++)
        if (filled || x === r.x0 || x === r.x1 || y === r.y0 || y === r.y1)
          tiles.add(tileKey(x, y));
  }
  return { ...rectFrom(a, b), tiles };
}

/** Whether a selection has more than one tile. */
export function manyTiles(r: Rect): boolean {
  return r.tiles ? r.tiles.size > 1 : r.x0 !== r.x1 || r.y0 !== r.y1;
}

/** What a brush replaces found objects with, or why it cannot. */
export function brushReplacement(
  b: Brush | null,
  g: Groups,
  prefabOf: (b: Brush) => Clip | undefined,
): Replacement | string {
  if (!b) return "Choose a brush first.";
  if (b.kind === "arch") return { kind: "arch", pick: () => b.arch };
  if (b.kind === "random") {
    const group = randomOf(b, g);
    const r = rng(Date.now());
    return group
      ? { kind: "arch", pick: () => pickRandom(group, r) }
      : "The random group is empty.";
  }
  if (b.kind === "object")
    return { kind: "object", lines: presetObject(b).lines };
  if (b.kind === "prefab") {
    const clip = prefabOf(b);
    return clip ? { kind: "clip", clip } : "The prefab is gone.";
  }
  return "A shape group or a content type cannot replace objects.";
}
