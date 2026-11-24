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

/**
 * Adds objects that already have their positions. On tiles where one of
 * them is a floor, that floor replaces the tile's floor and goes first, so
 * it stays under the objects already there; the new objects go on top.
 */
export function place(
  doc: MapDocument,
  objects: MapObject[],
  index: ArchIndex | null,
): MapDocument {
  const floor = (o: MapObject) => index !== null && isFloor(o.view, index);
  const tiles = new Set(
    objects.filter(floor).map((o) => `${o.view.x},${o.view.y}`),
  );
  const onTiles = doc
    .objects()
    .filter((o) => tiles.has(`${o.view.x},${o.view.y}`));
  const keep = onTiles.filter((o) => !floor(o));
  const newFloors = objects.filter(
    (o) => floor(o) && tiles.has(`${o.view.x},${o.view.y}`),
  );
  const others = objects.filter((o) => !newFloors.includes(o));
  return doc
    .remove(new Set(onTiles.map((o) => o.id)))
    .add([...newFloors, ...keep, ...others]);
}

/** A rectangle of tiles, corners included. */
export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The rectangle spanned by two tiles, in any order. */
export function rectFrom(
  a: { x: number; y: number },
  b: { x: number; y: number },
): Rect {
  return {
    x0: Math.min(a.x, b.x),
    y0: Math.min(a.y, b.y),
    x1: Math.max(a.x, b.x),
    y1: Math.max(a.y, b.y),
  };
}

export function inRect(r: Rect, x: number, y: number): boolean {
  return x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1;
}

/** Objects whose (head) tile is inside the rectangle, in file order. */
export function objectsIn(doc: MapDocument, r: Rect): MapObject[] {
  return doc.objects().filter((o) => inRect(r, o.view.x, o.view.y));
}

/** Removes every object in the rectangle. */
export function deleteIn(doc: MapDocument, r: Rect): MapDocument {
  return doc.remove(new Set(objectsIn(doc, r).map((o) => o.id)));
}

/**
 * Moves the objects in the rectangle by (dx, dy). Returns the same
 * document if any would leave the map.
 */
export function moveIn(
  doc: MapDocument,
  r: Rect,
  dx: number,
  dy: number,
  width: number,
  height: number,
  index: ArchIndex | null = null,
): MapDocument {
  if (dx === 0 && dy === 0) return doc;
  if (
    r.x0 + dx < 0 ||
    r.y0 + dy < 0 ||
    r.x1 + dx >= width ||
    r.y1 + dy >= height
  )
    return doc;
  const moving = objectsIn(doc, r);
  const moved = moving.map((o) =>
    o.movedTo(o.view.x + dx, o.view.y + dy, doc.newline),
  );
  return place(doc.remove(new Set(moving.map((o) => o.id))), moved, index);
}

/** Copied objects, with positions relative to the rectangle's corner. */
export interface Clip {
  width: number;
  height: number;
  objects: { dx: number; dy: number; lines: readonly string[] }[];
}

export function copyIn(doc: MapDocument, r: Rect): Clip {
  return {
    width: r.x1 - r.x0 + 1,
    height: r.y1 - r.y0 + 1,
    objects: objectsIn(doc, r).map((o) => ({
      dx: o.view.x - r.x0,
      dy: o.view.y - r.y0,
      lines: o.lines,
    })),
  };
}

/**
 * Pastes a clip with its corner at (x, y). Objects that would fall outside
 * the map are left out. Returns the document and the pasted rectangle.
 */
export function pasteAt(
  doc: MapDocument,
  clip: Clip,
  x: number,
  y: number,
  width: number,
  height: number,
  index: ArchIndex | null = null,
): { doc: MapDocument; rect: Rect; skipped: number } {
  const added: MapObject[] = [];
  let skipped = 0;
  for (const c of clip.objects) {
    const nx = x + c.dx;
    const ny = y + c.dy;
    if (nx < 0 || ny < 0 || nx >= width || ny >= height) {
      skipped++;
      continue;
    }
    // Copies get new ids; the line terminator follows this file.
    const lines = c.lines.map((l) => l.replace(/\r?\n$/, doc.newline));
    added.push(new MapObject(lines).movedTo(nx, ny, doc.newline));
  }
  const rect = {
    x0: x,
    y0: y,
    x1: Math.min(width - 1, x + clip.width - 1),
    y1: Math.min(height - 1, y + clip.height - 1),
  };
  return { doc: place(doc, added, index), rect, skipped };
}
