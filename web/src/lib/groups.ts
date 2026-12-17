// Random groups and shape groups: editor objects that choose which arch
// goes on a tile. A random group picks by weight; a shape group picks the
// piece that joins up with its neighbours (walls, fences, roads).

import type { ArchIndex } from "./api";
import { MapDocument, MapObject } from "./mapdoc";
import type { Rect } from "./editor";

export interface RandomEntry {
  arch: string;
  weight: number;
}

export interface RandomGroup {
  entries: RandomEntry[];
}

/** An arch, or a random group (by id) to pick one from. */
export type Piece = string | { random: number };

/**
 * Sixteen slots, one per combination of joined sides: bit 1 is north,
 * 2 east, 4 south and 8 west, so slot 5 is the vertical piece. `joins`
 * lists other arches that count as joined, such as doors in a wall.
 */
export interface ShapeGroup {
  slots: (Piece | null)[];
  joins?: string[];
  /**
   * What goes inside a filled rectangle drawn with the group: an arch, a
   * random group, or a content type to paint for Generate to fill.
   */
  interior?: Piece | { content: number } | null;
}

export const N = 1;
export const E = 2;
export const S = 4;
export const W = 8;

/** The name of each slot, by its mask. */
export const SLOT_NAMES = [
  "single",
  "end N",
  "end E",
  "corner NE",
  "end S",
  "vertical",
  "corner SE",
  "T, no W",
  "end W",
  "corner NW",
  "horizontal",
  "T, no S",
  "corner SW",
  "T, no E",
  "T, no N",
  "crossing",
];

/** Box-drawing glyphs for each slot, by mask. */
export const SLOT_GLYPHS = "■╹╺┗╻┃┏┣╸┛━┻┓┫┳╋";

/** Looks up random groups referenced from shape-group slots. */
export type RandomLookup = (id: number) => RandomGroup | undefined;

// ── Random groups ───────────────────────────────────────────────────

/** Each entry's share of the picks, in percent; they sum to 100. */
export function percentages(entries: RandomEntry[]): number[] {
  const total = entries.reduce((t, e) => t + Math.max(0, e.weight), 0);
  return entries.map((e) =>
    total > 0 ? (Math.max(0, e.weight) * 100) / total : 0,
  );
}

/** A small seeded generator (mulberry32), so a stroke can be redrawn. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Picks an arch by weight, or `undefined` from an empty group. */
export function pickRandom(
  g: RandomGroup,
  random: () => number,
): string | undefined {
  const entries = g.entries.filter((e) => e.weight > 0 && e.arch);
  const total = entries.reduce((t, e) => t + e.weight, 0);
  let r = random() * total;
  for (const e of entries) {
    r -= e.weight;
    if (r < 0) return e.arch;
  }
  return entries.at(-1)?.arch;
}

// ── Shape groups ────────────────────────────────────────────────────

function pieceArches(p: Piece | null | undefined, lookup: RandomLookup) {
  if (!p) return [];
  if (typeof p === "string") return [p];
  return (lookup(p.random)?.entries ?? []).map((e) => e.arch);
}

/** The arches a shape group draws with. */
export function shapeArches(g: ShapeGroup, lookup: RandomLookup): Set<string> {
  return new Set(g.slots.flatMap((p) => pieceArches(p, lookup)));
}

/** The arches that count as joined: the pieces and the extra joins. */
export function joinArches(g: ShapeGroup, lookup: RandomLookup): Set<string> {
  const s = shapeArches(g, lookup);
  for (const a of g.joins ?? []) s.add(a);
  return s;
}

function bits(n: number): number {
  return ((n & 1) + ((n >> 1) & 1) + ((n >> 2) & 1) + ((n >> 3) & 1)) | 0;
}

/**
 * The piece for a combination of joined sides. An empty slot falls back to
 * the filled slot that differs on the fewest sides, preferring one that
 * joins fewer sides rather than more.
 */
export function pieceFor(g: ShapeGroup, mask: number): Piece | null {
  if (g.slots[mask]) return g.slots[mask]!;
  let best: { p: Piece; cost: number } | null = null;
  for (let m = 0; m < 16; m++) {
    const p = g.slots[m];
    if (!p) continue;
    // Extra joined sides look worse than missing ones.
    const cost = bits(m & ~mask) * 2 + bits(mask & ~m);
    if (!best || cost < best.cost) best = { p, cost };
  }
  return best?.p ?? null;
}

/** Slots with nothing in them, by name. */
export function emptySlots(g: ShapeGroup): string[] {
  return SLOT_NAMES.filter((_, m) => !g.slots[m]);
}

/** Objects per tile, bottom first, for looking up many tiles at once. */
function tileIndex(doc: MapDocument, width: number): Map<number, MapObject[]> {
  const m = new Map<number, MapObject[]>();
  for (const o of doc.objects()) {
    const k = o.view.y * width + o.view.x;
    const list = m.get(k);
    if (list) list.push(o);
    else m.set(k, [o]);
  }
  return m;
}

interface ShapeContext {
  width: number;
  height: number;
  lookup: RandomLookup;
  random: () => number;
}

function choose(p: Piece | null, ctx: ShapeContext): string | undefined {
  if (!p) return undefined;
  if (typeof p === "string") return p;
  const g = ctx.lookup(p.random);
  return g ? pickRandom(g, ctx.random) : undefined;
}

/**
 * Gives each tile in `tiles` that holds a piece (the topmost object whose
 * arch is in `pieces`) the piece matching which of its four neighbours are
 * joined. A tile keeps its object, with its attributes, and only changes
 * arch, and only when its current arch is not already right.
 */
function rejoin(
  doc: MapDocument,
  g: ShapeGroup,
  tiles: Iterable<number>,
  pieces: Set<string>,
  joined: (k: number, at: Map<number, MapObject[]>) => boolean,
  ctx: ShapeContext,
): MapDocument {
  const at = tileIndex(doc, ctx.width);
  const changes: MapObject[] = [];
  for (const k of new Set(tiles)) {
    const x = k % ctx.width;
    const y = Math.floor(k / ctx.width);
    const obj = at.get(k)?.findLast((o) => pieces.has(o.arch));
    if (!obj) continue;
    let mask = 0;
    const side = (dx: number, dy: number, bit: number) => {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= ctx.width || ny >= ctx.height) return;
      if (joined(ny * ctx.width + nx, at)) mask |= bit;
    };
    side(0, -1, N);
    side(1, 0, E);
    side(0, 1, S);
    side(-1, 0, W);
    const want = pieceFor(g, mask);
    if (pieceArches(want, ctx.lookup).includes(obj.arch)) continue;
    const arch = choose(want, ctx);
    if (arch) changes.push(obj.withArch(arch, doc.newline));
  }
  return doc.replaceMany(changes);
}

const around = (k: number, width: number, height: number): number[] => {
  const x = k % width;
  const y = Math.floor(k / width);
  const out = [k];
  if (y > 0) out.push(k - width);
  if (x < width - 1) out.push(k + 1);
  if (y < height - 1) out.push(k + width);
  if (x > 0) out.push(k - 1);
  return out;
};

/**
 * Draws a shape-group piece on tile (x, y), unless one is there, and
 * re-joins it and its four neighbours. With `replaces`, the topmost
 * object on the tile it matches (another wall) is replaced by the piece,
 * in its place in the file; otherwise the piece goes on top.
 */
export function drawShape(
  doc: MapDocument,
  g: ShapeGroup,
  x: number,
  y: number,
  ctx: ShapeContext,
  replaces?: (o: MapObject) => boolean,
): MapDocument {
  const pieces = shapeArches(g, ctx.lookup);
  const joins = joinArches(g, ctx.lookup);
  if (pieces.size === 0) return doc;
  const k = y * ctx.width + x;
  const onTile = doc.objects().filter((o) => o.view.x === x && o.view.y === y);
  if (!onTile.some((o) => pieces.has(o.arch))) {
    const arch = choose(pieceFor(g, 0), ctx);
    if (!arch) return doc;
    const old = replaces ? onTile.filter(replaces).at(-1) : undefined;
    const piece = MapObject.create(arch, x, y, doc.newline);
    doc = old
      ? doc.replace(new MapObject(piece.lines, old.id))
      : doc.add([piece]);
  }
  return rejoin(
    doc,
    g,
    around(k, ctx.width, ctx.height),
    pieces,
    (n, at) => (at.get(n) ?? []).some((o) => joins.has(o.arch)),
    ctx,
  );
}

/** Re-joins the pieces around tile (x, y), after something there changed. */
export function rejoinAround(
  doc: MapDocument,
  g: ShapeGroup,
  x: number,
  y: number,
  ctx: ShapeContext,
): MapDocument {
  const joins = joinArches(g, ctx.lookup);
  return rejoin(
    doc,
    g,
    around(y * ctx.width + x, ctx.width, ctx.height),
    shapeArches(g, ctx.lookup),
    (n, at) => (at.get(n) ?? []).some((o) => joins.has(o.arch)),
    ctx,
  );
}

/**
 * Re-tiles the walls in a selection with a shape group: every tile in
 * `r` that holds a piece of this group or one of `walls` (the pieces of
 * any shape group) gets this group's piece for which of its neighbours
 * are such tiles too. This joins up a roughly drawn wall, or swaps one
 * wall style for another. Returns the number of tiles re-tiled.
 */
export function retile(
  doc: MapDocument,
  g: ShapeGroup,
  r: Rect,
  walls: Set<string>,
  ctx: ShapeContext,
): { doc: MapDocument; tiles: number } {
  const pieces = shapeArches(g, ctx.lookup);
  const joins = joinArches(g, ctx.lookup);
  if (pieces.size === 0) return { doc, tiles: 0 };
  const any = new Set([...pieces, ...walls]);
  const at = tileIndex(doc, ctx.width);
  const targets = new Set<number>();
  for (let y = r.y0; y <= r.y1; y++)
    for (let x = r.x0; x <= r.x1; x++) {
      if (r.tiles && !r.tiles.has(`${x},${y}`)) continue;
      const k = y * ctx.width + x;
      if ((at.get(k) ?? []).some((o) => any.has(o.arch))) targets.add(k);
    }
  // Turn every wall into a piece of this group first, so all of them
  // count as joined; then give each the right piece.
  const placeholder = choose(pieceFor(g, 0), ctx);
  if (!placeholder) return { doc, tiles: 0 };
  const swapped: MapObject[] = [];
  for (const k of targets) {
    const obj = at.get(k)!.findLast((o) => any.has(o.arch))!;
    if (!pieces.has(obj.arch))
      swapped.push(obj.withArch(placeholder, doc.newline));
  }
  let next = doc.replaceMany(swapped);
  next = rejoin(
    next,
    g,
    targets,
    pieces,
    (n, idx) => (idx.get(n) ?? []).some((o) => joins.has(o.arch)),
    ctx,
  );
  return { doc: next, tiles: targets.size };
}

// ── Built-in shape groups from the arch families ────────────────────

/**
 * Wall families name their pieces by how many sides join, e.g. `bwall_0`
 * (single), `bwall_1_2` (end, joined to the north), `bwall_2_1_1`
 * (vertical) and `bwall_4` (crossing). The suffix gives the slot.
 */
export const SUFFIX_SLOTS: Record<string, number> = {
  "0": 0,
  "1_2": 1,
  "1_4": 2,
  "2_2_1": 3,
  "1_1": 4,
  "2_1_1": 5,
  "2_2_2": 6,
  "3_2": 7,
  "1_3": 8,
  "2_2_4": 9,
  "2_1_2": 10,
  "3_1": 11,
  "2_2_3": 12,
  "3_4": 13,
  "3_3": 14,
  "4": 15,
};

export interface BuiltinShape {
  family: string;
  group: ShapeGroup;
}

/**
 * Shape groups for the arch families that follow the naming: at least 15
 * of the 16 pieces, and faces that agree with it where the face names are
 * numbered by join mask (`bwall_5.111` for the vertical piece). Families
 * whose faces say otherwise (lakes, which are inverted) are left out.
 */
export function builtinShapes(index: ArchIndex): BuiltinShape[] {
  const families = new Map<string, (string | null)[]>();
  for (const name of Object.keys(index.arches)) {
    const m = /^(.+?)_((?:\d_)*\d)$/.exec(name);
    if (!m) continue;
    const slot = SUFFIX_SLOTS[m[2]!];
    if (slot === undefined) continue;
    const slots = families.get(m[1]!) ?? Array<string | null>(16).fill(null);
    slots[slot] = name;
    families.set(m[1]!, slots);
  }
  const out: BuiltinShape[] = [];
  for (const [family, slots] of families) {
    if (slots.filter(Boolean).length < 15) continue;
    const agrees = slots.every((name, slot) => {
      if (!name) return true;
      const hex = /_([0-9A-F])\.\d+$/.exec(index.arches[name]?.face ?? "");
      return !hex || Number.parseInt(hex[1]!, 16) === slot;
    });
    if (agrees) out.push({ family, group: { slots } });
  }
  return out.sort((a, b) => a.family.localeCompare(b.family));
}
