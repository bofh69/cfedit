// Map editing operations. Each takes a document and returns a new one
// (or the same one when nothing changes), so callers can keep undo history.

import type { ArchIndex } from "./api";
import { isFloor } from "./faces";
import { MapDocument, MapObject } from "./mapdoc";

/** Objects on tile (x, y), bottom first (file order). */
export function objectsAt(doc: MapDocument, x: number, y: number): MapObject[] {
  return doc.objects().filter((o) => o.view.x === x && o.view.y === y);
}

function archIsFloor(arch: string, index: ArchIndex | null): boolean {
  return index?.arches[arch]?.is_floor === true;
}

function floorsAt(
  doc: MapDocument,
  x: number,
  y: number,
  index: ArchIndex | null,
) {
  return index
    ? objectsAt(doc, x, y).filter((o) => isFloor(o.view, index))
    : [];
}

/**
 * Places `arch` on a tile. A floor replaces the tile's floor; anything else
 * goes on top, unless the same arch is already the top object.
 */
export function paint(
  doc: MapDocument,
  arch: string,
  x: number,
  y: number,
  index: ArchIndex | null,
): MapDocument {
  const here = objectsAt(doc, x, y);
  if (archIsFloor(arch, index)) {
    const floors = floorsAt(doc, x, y, index);
    if (floors.length === 1 && floors[0]!.arch === arch) return doc;
    // Keep the floor at the bottom: rebuild the tile with the new floor first.
    const others = here.filter((o) => !floors.includes(o));
    const removed = doc.remove(new Set(here.map((o) => o.id)));
    return removed.add([MapObject.create(arch, x, y, doc.newline), ...others]);
  }
  if (here.at(-1)?.arch === arch) return doc;
  return doc.add([MapObject.create(arch, x, y, doc.newline)]);
}

/** Removes the top object on a tile, or everything on it with `all`. */
export function erase(
  doc: MapDocument,
  x: number,
  y: number,
  all = false,
): MapDocument {
  const here = objectsAt(doc, x, y);
  if (here.length === 0) return doc;
  return doc.remove(new Set((all ? here : here.slice(-1)).map((o) => o.id)));
}

/** The arch of the top object on a tile. */
export function pick(
  doc: MapDocument,
  x: number,
  y: number,
): string | undefined {
  return objectsAt(doc, x, y).at(-1)?.arch;
}

/**
 * Replaces the floor of the connected area (4-way) that has the same floor
 * as tile (x, y) — or no floor — with `arch`. Only floor arches can be
 * used. Returns the new document and the number of tiles changed.
 */
export function floodFill(
  doc: MapDocument,
  arch: string,
  x: number,
  y: number,
  width: number,
  height: number,
  index: ArchIndex | null,
): { doc: MapDocument; tiles: number } {
  if (!archIsFloor(arch, index)) return { doc, tiles: 0 };
  // Index the floors once instead of scanning the map per tile.
  const key = new Map<number, string>();
  const floorIds = new Map<number, number[]>();
  for (const o of doc.objects()) {
    const { x: ox, y: oy } = o.view;
    if (index && isFloor(o.view, index)) {
      const k = oy * width + ox;
      key.set(k, o.arch);
      floorIds.set(k, [...(floorIds.get(k) ?? []), o.id]);
    }
  }
  const start = key.get(y * width + x) ?? "";
  if (start === arch) return { doc, tiles: 0 };
  const seen = new Set<number>([y * width + x]);
  const queue = [[x, y] as const];
  const tiles: (readonly [number, number])[] = [];
  while (queue.length) {
    const [cx, cy] = queue.pop()!;
    tiles.push([cx, cy]);
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nx = cx + dx;
      const ny = cy + dy;
      const k = ny * width + nx;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height || seen.has(k))
        continue;
      if ((key.get(k) ?? "") !== start) continue;
      seen.add(k);
      queue.push([nx, ny]);
    }
  }
  // Floors go first in file order so they stay under existing objects.
  const remove = new Set<number>();
  for (const [tx, ty] of tiles)
    for (const id of floorIds.get(ty * width + tx) ?? []) remove.add(id);
  const others = doc
    .objects()
    .filter((o) => !remove.has(o.id) && seen.has(o.view.y * width + o.view.x));
  for (const o of others) remove.add(o.id);
  const added = [
    ...tiles.map(([tx, ty]) => MapObject.create(arch, tx, ty, doc.newline)),
    ...others,
  ];
  return { doc: doc.remove(remove).add(added), tiles: tiles.length };
}
