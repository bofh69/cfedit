// Map editing operations. Each takes a document and returns a new one
// (or the same one when nothing changes), so callers can keep undo history.

import type { ArchIndex } from "./api";
import { drawLayer, isFloor, layerOf, type Layer } from "./faces";
import { MapDocument, MapObject } from "./mapdoc";

/** Objects on tile (x, y), bottom first (file order). */
export function objectsAt(doc: MapDocument, x: number, y: number): MapObject[] {
  return doc.objects().filter((o) => o.view.x === x && o.view.y === y);
}

/**
 * The objects on tile (x, y), bottom first, in the order they are drawn
 * and the tile list shows them: floors first, then other objects, then
 * multi-part objects (see `drawLayer`); within those, file order. A floor
 * written after an object in the file is still under it.
 */
export function stackAt(
  doc: MapDocument,
  x: number,
  y: number,
  index: ArchIndex | null,
): MapObject[] {
  const here = objectsAt(doc, x, y);
  if (!index) return here;
  return here.sort(
    (a, b) => drawLayer(a.view, index) - drawLayer(b.view, index),
  );
}

/**
 * The objects that cover (x, y), bottom first: those whose head is there,
 * and multi-part objects (a big face) with a part on that tile, in the
 * order they are drawn: floors, other objects, then multi-part objects
 * (see `drawLayer`); otherwise file order. So a big object is listed the
 * same way on every tile it covers.
 */
export function objectsCovering(
  doc: MapDocument,
  x: number,
  y: number,
  index: ArchIndex | null,
): MapObject[] {
  const here = doc.objects().filter((o) => {
    const { x: ox, y: oy } = o.view;
    if (ox === x && oy === y) return true;
    const b = index?.arches[o.arch]?.bounds;
    return (
      b !== undefined &&
      x >= ox + b[0] &&
      x <= ox + b[2] &&
      y >= oy + b[1] &&
      y <= oy + b[3]
    );
  });
  if (!index) return here;
  return here.sort(
    (a, b) => drawLayer(a.view, index) - drawLayer(b.view, index),
  );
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
 * Where a paint puts a non-floor arch on its tile:
 * - `auto`: a wall replaces the tile's topmost wall (in its place in the
 *   file); anything else goes on top.
 * - `top`: on top of everything.
 * - `abovefloor`: just above the tile's floors, under everything else.
 */
export type InsertMode = "auto" | "top" | "abovefloor";

/**
 * Whether Paint's auto mode replaces `o` with a new wall: it is a wall or
 * a door, but not one of the black `blocked` squares round a map.
 */
export function replaceableWall(
  o: MapObject,
  index: ArchIndex | null,
): boolean {
  return o.arch !== "blocked" && layerOf(o.view, index) === "wall";
}

/**
 * Places `arch` on a tile. A floor always replaces the tile's floor; for
 * anything else `mode` says where it goes (see `InsertMode`).
 */
export function paint(
  doc: MapDocument,
  arch: string,
  x: number,
  y: number,
  index: ArchIndex | null,
  mode: InsertMode = "auto",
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
  return putOnTile(doc, MapObject.create(arch, x, y, doc.newline), mode, index);
}

/**
 * Puts `o` (not a floor) on its tile where `mode` says (see `InsertMode`),
 * unless the object it would replace or sit under is the same arch.
 */
export function putOnTile(
  doc: MapDocument,
  o: MapObject,
  mode: InsertMode,
  index: ArchIndex | null,
): MapDocument {
  const { x, y } = o.view;
  const here = objectsAt(doc, x, y);
  if (mode === "auto" && layerOf(o.view, index) === "wall") {
    const top = here.filter((h) => replaceableWall(h, index)).at(-1);
    if (top) {
      if (top.arch === o.arch) return doc;
      // The new wall takes the old one's place in the file, with its id.
      return doc.replace(new MapObject(o.lines, top.id));
    }
  }
  if (mode === "abovefloor") return insertAboveFloor(doc, o, index);
  if (here.at(-1)?.arch === o.arch) return doc;
  return doc.add([o]);
}

/**
 * Inserts `o` on its tile just above the floors: right after the last
 * floor in the file, or before the tile's first object when it has none.
 * Does nothing when the object that would sit right above it is the same
 * arch.
 */
function insertAboveFloor(
  doc: MapDocument,
  o: MapObject,
  index: ArchIndex | null,
): MapDocument {
  const { x, y } = o.view;
  const items = doc.items;
  const header = doc.header();
  // The file positions of the objects on this tile (not the header).
  const onTile: { at: number; object: MapObject }[] = [];
  items.forEach((item, at) => {
    if (
      typeof item !== "string" &&
      item !== header &&
      item.view.x === x &&
      item.view.y === y
    )
      onTile.push({ at, object: item });
  });
  const floors = onTile.filter(
    ({ object }) => index !== null && isFloor(object.view, index),
  );
  const last = floors.at(-1);
  // Where the new object goes in the file, as an index into `items`.
  const pos = last ? last.at + 1 : (onTile[0]?.at ?? null);
  if (pos === null) return doc.add([o]);
  const above = onTile.find(({ at }) => at >= pos);
  if (above?.object.arch === o.arch) return doc;
  if (pos >= items.length) return doc.add([o]);
  return new MapDocument(
    [...items.slice(0, pos), o, ...items.slice(pos)],
    doc.newline,
  );
}

/**
 * What the eraser removes from a tile: the top object, the bottom object,
 * everything on it, everything but the floor, everything but floors and
 * walls, or every object in one layer (see `layerOf`).
 */
export type EraseMode =
  "top" | "bottom" | "tile" | "notfloor" | "notfloorwall" | Layer;

/** Removes from a tile what `mode` says: by default the top object. */
export function erase(
  doc: MapDocument,
  x: number,
  y: number,
  mode: EraseMode = "top",
  index: ArchIndex | null = null,
  only?: (o: MapObject) => boolean,
): MapDocument {
  const here = stackAt(doc, x, y, index).filter((o) => !only || only(o));
  const gone =
    mode === "top"
      ? here.slice(-1)
      : mode === "bottom"
        ? here.slice(0, 1)
        : mode === "tile"
          ? here
          : mode === "notfloor"
            ? here.filter((o) => layerOf(o.view, index) !== "floor")
            : mode === "notfloorwall"
              ? here.filter((o) => {
                  const layer = layerOf(o.view, index);
                  return layer !== "floor" && layer !== "wall";
                })
              : here.filter((o) => layerOf(o.view, index) === mode);
  if (gone.length === 0) return doc;
  return doc.remove(new Set(gone.map((o) => o.id)));
}

/**
 * The tiles a brush of `size` covers around (x, y), clipped to the map:
 * a square with (x, y) in its middle (an even size reaches one tile
 * further right and down than left and up).
 */
export function brushTiles(
  x: number,
  y: number,
  size: number,
  width: number,
  height: number,
): { x: number; y: number }[] {
  const x0 = x - Math.floor((size - 1) / 2);
  const y0 = y - Math.floor((size - 1) / 2);
  const out: { x: number; y: number }[] = [];
  for (let ty = Math.max(0, y0); ty < Math.min(height, y0 + size); ty++)
    for (let tx = Math.max(0, x0); tx < Math.min(width, x0 + size); tx++)
      out.push({ x: tx, y: ty });
  return out;
}

/** The arch of the top object on a tile, as it is drawn. */
export function pick(
  doc: MapDocument,
  x: number,
  y: number,
  index: ArchIndex | null = null,
): string | undefined {
  return stackAt(doc, x, y, index).at(-1)?.arch;
}

/** Which objects a fill replaces. */
export type FillLayer = "floor" | "top";

/** The tiles of the 4-way connected area around (x, y) with the same key. */
function connected(
  key: (k: number) => string,
  x: number,
  y: number,
  width: number,
  height: number,
  /** Only tiles (`y * width + x`) this allows are entered. */
  allow?: (k: number) => boolean,
): Set<number> {
  const start = key(y * width + x);
  const seen = new Set<number>([y * width + x]);
  const queue = [[x, y] as const];
  while (queue.length) {
    const [cx, cy] = queue.pop()!;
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
      if (key(k) !== start || (allow && !allow(k))) continue;
      seen.add(k);
      queue.push([nx, ny]);
    }
  }
  return seen;
}

/**
 * The walls on each tile (`y * width + x`): what blocks the view, apart
 * from floors and the black `blocked` squares round a map, which fills and
 * the wand go under. Tiles without walls are left out.
 */
export function wallsOn(
  doc: MapDocument,
  width: number,
  height: number,
  index: ArchIndex | null,
): Map<number, string> {
  const walls = new Map<number, string>();
  for (const o of doc.objects()) {
    const { x, y } = o.view;
    if (x < 0 || y < 0 || x >= width || y >= height) continue;
    if (o.arch === "blocked" || !index?.arches[o.arch]?.blocksview) continue;
    if (isFloor(o.view, index)) continue;
    const k = y * width + x;
    walls.set(k, `${walls.get(k) ?? ""}|${o.arch}`);
  }
  return walls;
}

/**
 * Fills the connected area (4-way) around tile (x, y) with `arch`.
 *
 * - `floor`: the area has the same floor as (x, y), or no floor; its floors
 *   are replaced. Only floor arches can be used.
 * - `top`: the area has the same top object (not counting floors) as
 *   (x, y), or none; that object is replaced, or the arch is added on
 *   empty tiles. Floor arches cannot be used.
 *
 * `arch` can also be a function that picks the arch for each tile (from a
 * random group); the caller then chooses a layer that suits its arches.
 *
 * Returns the new document and the number of tiles changed.
 */
export function floodFill(
  doc: MapDocument,
  arch: string | (() => string | undefined),
  x: number,
  y: number,
  width: number,
  height: number,
  index: ArchIndex | null,
  layer: FillLayer = "floor",
  stopAtWalls = true,
  /**
   * Fill inside this selection only, starting from each of its tiles, so
   * every separate area in it is filled; (x, y) is then not used.
   */
  inside?: Rect,
  /** Fill only some tiles of the area, see `scatterTiles`. */
  scatter?: Scatter,
): { doc: MapDocument; tiles: number } {
  if (typeof arch === "string") {
    const floorArch = archIsFloor(arch, index);
    if (layer === "floor" ? !floorArch : floorArch) return { doc, tiles: 0 };
  }
  // Index the layer once instead of scanning the map per tile: the arch
  // on the layer per tile, and the objects a fill would replace.
  const key = new Map<number, string>();
  const replaced = new Map<number, number[]>();
  // On the floor layer a fill stops where walls start, whatever floor
  // is under them.
  const walls =
    stopAtWalls && layer === "floor"
      ? wallsOn(doc, width, height, index)
      : new Map<number, string>();
  for (const o of doc.objects()) {
    const { x: ox, y: oy } = o.view;
    if (ox < 0 || oy < 0 || ox >= width || oy >= height) continue;
    const k = oy * width + ox;
    const floor = index !== null && isFloor(o.view, index);
    if (layer === "floor" && floor) {
      key.set(k, o.arch);
      replaced.set(k, [...(replaced.get(k) ?? []), o.id]);
    } else if (layer === "top" && !floor) {
      // Later objects are higher up; the last one wins.
      key.set(k, o.arch);
      replaced.set(k, [o.id]);
    }
  }
  const keyOf = (k: number) => (key.get(k) ?? "") + (walls.get(k) ?? "");
  // Tiles already of that floor (or top object) need nothing.
  const done = (k: number) => (key.get(k) ?? "") === arch;
  const area = new Set<number>();
  if (inside) {
    const allow = (k: number) =>
      inRect(inside, k % width, Math.floor(k / width));
    for (const t of tilesOf(inside)) {
      const [sx, sy] = t.split(",").map(Number) as [number, number];
      const k = sy * width + sx;
      if (sx < 0 || sy < 0 || sx >= width || sy >= height) continue;
      if (area.has(k) || done(k)) continue;
      for (const a of connected(keyOf, sx, sy, width, height, allow))
        area.add(a);
    }
  } else if (!done(y * width + x))
    for (const a of connected(keyOf, x, y, width, height)) area.add(a);
  const kept = scatter ? scatterTiles(area, width, height, scatter) : area;
  if (kept.size === 0) return { doc, tiles: 0 };
  const remove = new Set<number>();
  for (const k of kept) for (const id of replaced.get(k) ?? []) remove.add(id);
  const create = (k: number): MapObject[] => {
    const a = typeof arch === "string" ? arch : arch();
    return a
      ? [MapObject.create(a, k % width, Math.floor(k / width), doc.newline)]
      : [];
  };
  if (layer === "top") {
    // The new objects go on top of what is left on each tile.
    return {
      doc: doc.remove(remove).add([...kept].flatMap(create)),
      tiles: kept.size,
    };
  }
  // Floors go first in file order so they stay under existing objects.
  const others = doc
    .objects()
    .filter((o) => !remove.has(o.id) && kept.has(o.view.y * width + o.view.x));
  for (const o of others) remove.add(o.id);
  return {
    doc: doc.remove(remove).add([...[...kept].flatMap(create), ...others]),
    tiles: kept.size,
  };
}

/** How a fill is scattered over its area (see `floodFill`). */
export interface Scatter {
  /** The chance a tile is filled, from 0 (none) to 1 (all). */
  density: number;
  /** Whether no two filled tiles may touch, not even diagonally. */
  apart: boolean;
  /** Gives numbers from 0 up to, not including, 1. */
  random: () => number;
}

/**
 * The tiles of a fill's area that are kept: in increasing order, each tile
 * is kept with the chance `density`, and with `apart` only when none of its
 * eight neighbours was kept already.
 */
function scatterTiles(
  area: ReadonlySet<number>,
  width: number,
  height: number,
  { density, apart, random }: Scatter,
): Set<number> {
  const kept = new Set<number>();
  for (const k of [...area].sort((a, b) => a - b)) {
    const roll = random();
    if (roll >= density) continue;
    const x = k % width;
    const y = Math.floor(k / width);
    let touching = false;
    if (apart)
      for (let dy = -1; dy <= 1 && !touching; dy++)
        for (let dx = -1; dx <= 1 && !touching; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          if (kept.has(ny * width + nx)) touching = true;
        }
    if (!touching) kept.add(k);
  }
  return kept;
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
  const isNewFloor = new Set(newFloors);
  const others = objects.filter((o) => !isNewFloor.has(o));
  return doc
    .remove(new Set(onTiles.map((o) => o.id)))
    .add([...newFloors, ...keep, ...others]);
}

/**
 * A rectangle of tiles, `x0..x1` by `y0..y1` inclusive. With `tiles`, only
 * those tiles (`"x,y"`) inside it count: the shape of a magic-wand
 * selection, with the rectangle as its bounds.
 */
export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  tiles?: ReadonlySet<string>;
  /**
   * With this, only these objects on the tiles are selected (what the
   * magic wand matched), not everything on them.
   */
  objects?: ReadonlySet<number>;
}

const key = (x: number, y: number) => `${x},${y}`;

/** A selection of exactly these tiles, or `null` when there are none. */
export function rectOfTiles(tiles: Iterable<string>): Rect | null {
  const set = new Set(tiles);
  if (set.size === 0) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const t of set) {
    const [x, y] = t.split(",").map(Number) as [number, number];
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return { x0, y0, x1, y1, tiles: set };
}

/** Every tile of a selection, as `"x,y"`. */
export function tilesOf(r: Rect): Set<string> {
  if (r.tiles) return new Set(r.tiles);
  const out = new Set<string>();
  for (let y = r.y0; y <= r.y1; y++)
    for (let x = r.x0; x <= r.x1; x++) out.add(key(x, y));
  return out;
}

/** Moves a selection by (dx, dy). */
/** Whether two selections cover the same tiles and objects. */
export function sameRect(a: Rect, b: Rect): boolean {
  const same = (p?: ReadonlySet<unknown>, q?: ReadonlySet<unknown>) =>
    p === q ||
    (p !== undefined &&
      q !== undefined &&
      p.size === q.size &&
      [...p].every((v) => q.has(v)));
  return (
    a.x0 === b.x0 &&
    a.y0 === b.y0 &&
    a.x1 === b.x1 &&
    a.y1 === b.y1 &&
    same(a.tiles, b.tiles) &&
    same(a.objects, b.objects)
  );
}

export function shiftRect(r: Rect, dx: number, dy: number): Rect {
  const moved: Rect = {
    x0: r.x0 + dx,
    y0: r.y0 + dy,
    x1: r.x1 + dx,
    y1: r.y1 + dy,
  };
  if (r.tiles)
    moved.tiles = new Set(
      [...r.tiles].map((t) => {
        const [x, y] = t.split(",").map(Number) as [number, number];
        return key(x + dx, y + dy);
      }),
    );
  // The objects keep their ids when they move.
  if (r.objects) moved.objects = r.objects;
  return moved;
}

/**
 * Combines a new selection with the current one: `add` joins them,
 * `subtract` takes the new one away, `replace` keeps only the new one.
 */
export function combine(
  current: Rect | null,
  next: Rect | null,
  op: "replace" | "add" | "subtract",
): Rect | null {
  if (op === "replace" || !current) return op === "subtract" ? current : next;
  if (!next) return current;
  const a = tilesOf(current);
  const b = tilesOf(next);
  if (op === "add") for (const t of b) a.add(t);
  else for (const t of b) a.delete(t);
  const out = rectOfTiles(a);
  if (!out) return out;
  // Chosen objects stay chosen: added wand picks join, and a subtraction
  // keeps the rest; adding whole tiles to a pick selects whole tiles.
  if (op === "subtract" && current.objects) out.objects = current.objects;
  else if (op === "add" && current.objects && next.objects)
    out.objects = new Set([...current.objects, ...next.objects]);
  return out;
}

/** What the magic wand compares: an object on a tile matches or not. */
export type WandMatch = (o: MapObject) => boolean;

/**
 * Selects the tiles holding an object that matches: the connected area
 * (4-way) around (x, y), or the whole map without `contiguous`. Returns
 * `null` when the start tile has no match.
 */
export function wandSelect(
  doc: MapDocument,
  x: number,
  y: number,
  width: number,
  height: number,
  match: WandMatch,
  contiguous: boolean,
  /**
   * What bounds the area, per tile (`y * width + x`): the wand does not
   * cross into tiles whose value differs from the start tile's (walls).
   */
  bound?: ReadonlyMap<number, string>,
): Rect | null {
  const hit = new Set<string>();
  const ids = new Map<string, number[]>();
  for (const o of doc.objects()) {
    const { x: ox, y: oy } = o.view;
    if (ox < 0 || oy < 0 || ox >= width || oy >= height) continue;
    if (match(o)) {
      const k = key(ox, oy);
      hit.add(k);
      ids.set(k, [...(ids.get(k) ?? []), o.id]);
    }
  }
  if (!hit.has(key(x, y))) return null;
  /** The tiles, with just the matching objects on them selected. */
  const picked = (tiles: Set<string>): Rect | null => {
    const r = rectOfTiles(tiles);
    if (r) r.objects = new Set([...tiles].flatMap((t) => ids.get(t) ?? []));
    return r;
  };
  if (!contiguous) return picked(hit);
  const start = bound?.get(y * width + x) ?? "";
  const within = (nx: number, ny: number) =>
    (bound?.get(ny * width + nx) ?? "") === start;
  const seen = new Set([key(x, y)]);
  const queue: [number, number][] = [[x, y]];
  while (queue.length) {
    const [cx, cy] = queue.pop()!;
    for (const [nx, ny] of [
      [cx + 1, cy],
      [cx - 1, cy],
      [cx, cy + 1],
      [cx, cy - 1],
    ] as const) {
      const k = key(nx, ny);
      if (hit.has(k) && !seen.has(k) && within(nx, ny)) {
        seen.add(k);
        queue.push([nx, ny]);
      }
    }
  }
  return picked(seen);
}

/**
 * The tiles with nothing on them (no object, and no part of a big one):
 * those connected (4-way) to (x, y), or all of them without `contiguous`.
 */
export function emptyTiles(
  doc: MapDocument,
  x: number,
  y: number,
  width: number,
  height: number,
  contiguous: boolean,
  index: ArchIndex | null,
): Rect | null {
  const used = new Set<number>();
  for (const o of doc.objects()) {
    const b = index?.arches[o.arch]?.bounds ?? [0, 0, 0, 0];
    for (let ty = o.view.y + b[1]; ty <= o.view.y + b[3]; ty++)
      for (let tx = o.view.x + b[0]; tx <= o.view.x + b[2]; tx++)
        // Parts off the map must not wrap onto another row.
        if (tx >= 0 && ty >= 0 && tx < width && ty < height)
          used.add(ty * width + tx);
  }
  if (used.has(y * width + x)) return null;
  const free = (k: number) => (used.has(k) ? "used" : "");
  const area = contiguous
    ? connected(free, x, y, width, height)
    : new Set(
        Array.from({ length: width * height }, (_, k) => k).filter(
          (k) => !used.has(k),
        ),
      );
  return rectOfTiles(
    [...area].map((k) => key(k % width, Math.floor(k / width))),
  );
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
  return (
    x >= r.x0 &&
    x <= r.x1 &&
    y >= r.y0 &&
    y <= r.y1 &&
    (!r.tiles || r.tiles.has(key(x, y)))
  );
}

/** Objects whose (head) tile is inside the rectangle, in file order. */
export function objectsIn(doc: MapDocument, r: Rect): MapObject[] {
  return doc
    .objects()
    .filter(
      (o) =>
        inRect(r, o.view.x, o.view.y) && (!r.objects || r.objects.has(o.id)),
    );
}

/** Removes every object in the rectangle. */
export function deleteIn(doc: MapDocument, r: Rect): MapDocument {
  return doc.remove(new Set(objectsIn(doc, r).map((o) => o.id)));
}

/**
 * Moves the objects in the rectangle by (dx, dy), or only those in `only`.
 * Returns the same document if any would leave the map.
 */
export function moveIn(
  doc: MapDocument,
  r: Rect,
  dx: number,
  dy: number,
  width: number,
  height: number,
  index: ArchIndex | null = null,
  only?: ReadonlySet<number>,
): MapDocument {
  if (dx === 0 && dy === 0) return doc;
  if (
    r.x0 + dx < 0 ||
    r.y0 + dy < 0 ||
    r.x1 + dx >= width ||
    r.y1 + dy >= height
  )
    return doc;
  const moving = chosenIn(doc, r, only);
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

/** The objects in the rectangle, or the objects in `only` (wherever they are). */
function chosenIn(
  doc: MapDocument,
  r: Rect,
  only?: ReadonlySet<number>,
): MapObject[] {
  return only ? doc.objects().filter((o) => only.has(o.id)) : objectsIn(doc, r);
}

/** Copies the objects in the rectangle, or only those in `only`. */
export function copyIn(
  doc: MapDocument,
  r: Rect,
  only?: ReadonlySet<number>,
): Clip {
  return {
    width: r.x1 - r.x0 + 1,
    height: r.y1 - r.y0 + 1,
    objects: chosenIn(doc, r, only).map((o) => ({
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

// ── Inventories ─────────────────────────────────────────────────────

/** A map object (`path` empty) or an item in its inventory. */
export interface Slot {
  id: number;
  path: number[];
}

const startsWith = (a: readonly number[], b: readonly number[]) =>
  b.length <= a.length && b.every((v, i) => a[i] === v);

/**
 * Where `target` is after the item at `removed` (in the same object) is
 * taken out: later siblings of the removed item move up one.
 */
function afterRemoval(target: number[], removed: number[]): number[] {
  const k = removed.length - 1;
  if (
    k < 0 ||
    target.length <= k ||
    !startsWith(target, removed.slice(0, k)) ||
    removed[k]! >= target[k]!
  )
    return target;
  const out = [...target];
  out[k] = out[k]! - 1;
  return out;
}

/** An item as it goes into an inventory: without a map position. */
function asItem(o: MapObject, newline: string): MapObject {
  return o.withAttr("x", null, newline).withAttr("y", null, newline);
}

/** Adds `item` to the inventory of the object or item at `into`. */
export function addInto(
  doc: MapDocument,
  into: Slot,
  item: MapObject,
): MapDocument {
  const target = doc.object(into.id);
  if (!target) return doc;
  return doc.replace(
    target.withAdded(into.path, asItem(item, doc.newline), doc.newline),
  );
}

/**
 * Moves a map object or an inventory item into the inventory of another
 * (or of an item), last. Returns `null` for a move into itself or into
 * something it holds.
 */
export function moveInto(
  doc: MapDocument,
  from: Slot,
  into: Slot,
): MapDocument | null {
  if (from.id === into.id && startsWith(into.path, from.path)) return null;
  const top = doc.object(from.id);
  const item = top?.at(from.path);
  if (!top || !item) return null;
  const without = from.path.length
    ? doc.replace(top.withItem(from.path, null))
    : doc.remove(new Set([from.id]));
  const target = without.object(into.id);
  if (!target) return null;
  const path =
    from.id === into.id ? afterRemoval(into.path, from.path) : into.path;
  if (!target.at(path)) return null;
  return without.replace(
    target.withAdded(path, asItem(item, doc.newline), doc.newline),
  );
}

/** Takes an inventory item out onto the map at (x, y), on top. */
export function moveOut(
  doc: MapDocument,
  from: Slot,
  x: number,
  y: number,
  index: ArchIndex | null = null,
): MapDocument {
  const top = doc.object(from.id);
  const item = top?.at(from.path);
  if (!top || !item || from.path.length === 0) return doc;
  const without = doc.replace(top.withItem(from.path, null));
  const placed = new MapObject(item.lines).movedTo(x, y, doc.newline);
  return place(without, [placed], index);
}

/** Moves an inventory item one place earlier (-1) or later (+1). */
export function reorderItem(
  doc: MapDocument,
  slot: Slot,
  delta: -1 | 1,
): MapDocument {
  const top = doc.object(slot.id);
  if (!top || slot.path.length === 0) return doc;
  const parent = slot.path.slice(0, -1);
  const i = slot.path.at(-1)!;
  const siblings = top.at(parent)?.items() ?? [];
  const to = i + delta;
  if (to < 0 || to >= siblings.length) return doc;
  const item = top.at(slot.path)!;
  const without = top.withItem(slot.path, null);
  return doc.replace(without.withAdded(parent, item, doc.newline, to));
}

// ── Resizing the map ────────────────────────────────────────────────

/**
 * Which columns (`axis` "x") or rows ("y") any object covers, counting
 * every tile of a multi-part object.
 */
export function usedLines(
  doc: MapDocument,
  axis: "x" | "y",
  size: number,
  index: ArchIndex | null,
): boolean[] {
  const used = Array<boolean>(size).fill(false);
  for (const o of doc.objects()) {
    const b = index?.arches[o.arch]?.bounds;
    const at = axis === "x" ? o.view.x : o.view.y;
    const lo = at + (b ? (axis === "x" ? b[0] : b[1]) : 0);
    const hi = at + (b ? (axis === "x" ? b[2] : b[3]) : 0);
    for (let i = Math.max(0, lo); i <= Math.min(size - 1, hi); i++)
      used[i] = true;
  }
  return used;
}

/**
 * Where a map that loses `cut` columns (or rows) can start so that only
 * empty ones go: the empty ones at the right (bottom) first, then at the
 * left (top). `null` when the empty edges are not enough.
 */
export function trimStart(used: boolean[], cut: number): number | null {
  let end = 0;
  while (end < used.length && !used[used.length - 1 - end]) end++;
  if (end >= cut) return 0;
  let start = 0;
  while (start < used.length && !used[start]) start++;
  return end + start >= cut ? cut - end : null;
}

/**
 * Crops the map to `width` × `height` tiles starting at (x0, y0): objects
 * move by (-x0, -y0), those not wholly inside are removed, and the entry
 * point moves with the map. Returns the map and how many objects went.
 */
export function cropMap(
  doc: MapDocument,
  x0: number,
  y0: number,
  width: number,
  height: number,
  index: ArchIndex | null,
): { doc: MapDocument; removed: number } {
  const nl = doc.newline;
  const inside = (o: MapObject) => {
    const b = index?.arches[o.arch]?.bounds ?? [0, 0, 0, 0];
    const x = o.view.x - x0;
    const y = o.view.y - y0;
    return (
      x + b[0] >= 0 && y + b[1] >= 0 && x + b[2] < width && y + b[3] < height
    );
  };
  const header = doc.header();
  let removed = 0;
  // One pass over the file, so big maps stay quick.
  const items = doc.items.flatMap((item) => {
    if (typeof item === "string" || item === header) return [item];
    if (!inside(item)) {
      removed++;
      return [];
    }
    return x0 || y0
      ? [item.movedTo(item.view.x - x0, item.view.y - y0, nl)]
      : [item];
  });
  let next = new MapDocument(items, nl)
    .withHeaderAttr("width", String(width))
    .withHeaderAttr("height", String(height));
  const attrs = next.header()?.view.attrs ?? [];
  for (const [key, shift, size] of [
    ["enter_x", x0, width],
    ["enter_y", y0, height],
  ] as const) {
    const v = attrs.find(([k]) => k === key)?.[1];
    if (v === undefined || !/^-?\d+$/.test(v.trim()) || shift === 0) continue;
    const moved = Math.max(0, Math.min(size - 1, Number(v) - shift));
    next = next.withHeaderAttr(key, String(moved));
  }
  return { doc: next, removed };
}

/**
 * How many objects shrinking the map along `axis` from `old` to `size`
 * columns (rows) would remove, for each first column (row) kept, 0 to
 * `old - size`: what [`cropMap`] would remove, counted in one pass.
 */
export function cropLosses(
  doc: MapDocument,
  axis: "x" | "y",
  old: number,
  size: number,
  other: number,
  index: ArchIndex | null,
): number[] {
  const cut = old - size;
  const kept = Array<number>(cut + 2).fill(0);
  let total = 0;
  for (const o of doc.objects()) {
    total++;
    const b = index?.arches[o.arch]?.bounds ?? [0, 0, 0, 0];
    const [at, lo0, hi0, across, alo, ahi] =
      axis === "x"
        ? [o.view.x, b[0], b[2], o.view.y, b[1], b[3]]
        : [o.view.y, b[1], b[3], o.view.x, b[0], b[2]];
    // Off the map the other way: removed whatever the start.
    if (across + alo < 0 || across + ahi >= other) continue;
    // Kept for starts s with s <= lo and hi - s < size.
    const from = Math.max(0, at + hi0 - size + 1);
    const to = Math.min(cut, at + lo0);
    if (from > to) continue;
    kept[from]!++;
    kept[to + 1]!--;
  }
  const out: number[] = [];
  let running = 0;
  for (let s = 0; s <= cut; s++) {
    running += kept[s]!;
    out.push(total - running);
  }
  return out;
}
