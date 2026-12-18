// Content-type fill: the user paints content types on an overlay, and the
// editor fills those tiles with arches whose neighbours agree with labelled
// examples. This module learns the rules from examples, turns an overlay
// into a solver problem (wfc.ts) and puts the result on the map.
//
// A *tile* is what one map cell holds, written as a key:
// - "F:a|b"   the floor arches, for types that fill only the floor layer;
// - "A:a/b|c" the floor arches and the objects on them, for types that fill
//   every layer;
// - "O:b|c"   a cell outside the painted area that has objects on its floor
//   (a wall, say), seen as those objects only, so a wall is the same wall
//   whatever floor is under it. A bare floor there is an "F:" tile, the
//   same as a painted floor tile.
// Arches in a random or shape group are written as the group, so “a wall”
// means any piece of that group.

import { tileKey } from "./tilekey";
import type { ArchIndex, EditorObject } from "./api";
import { inRect, type Rect } from "./editor";
import { isFloor, isMultiPart } from "./faces";
import {
  pickRandom,
  shapeArches,
  type RandomGroup,
  type RandomLookup,
  type ShapeGroup,
} from "./groups";
import { MapDocument, MapObject } from "./mapdoc";
import { DX, DY, opposite, wordsFor, type Problem } from "./wfc";

export type Layers = "floor" | "all";

export interface ContentType {
  /** The type this is a sub-type of, by id. */
  parent: number | null;
  layers: Layers;
  /** The overlay colour, `#rrggbb`. */
  colour: string;
}

export interface ExampleCell {
  floor: string[];
  other: string[];
  /** The content type this cell is an example of, or null for context. */
  label: number | null;
}

/** A labelled snapshot of map tiles, with a border of context around it. */
export interface Example {
  source?: string;
  width: number;
  height: number;
  cells: ExampleCell[];
}

/** The content types painted on a copy, by tile (`"x,y"`). */
export interface Overlay {
  cells: Record<string, number>;
  /** Tiles Generate leaves as they are, even when painted. */
  locked?: Record<string, 1>;
}

export type Types = Map<number, ContentType & { name: string }>;
export type Token = (arch: string) => string;

export const DIRECTIONS = ["north", "east", "south", "west"] as const;

/** Writes arches in random and shape groups as their group. */
export function groupTokens(
  randoms: { id: number; group: RandomGroup }[],
  shapes: { key: string; group: ShapeGroup }[],
  lookup: RandomLookup,
): Token {
  const m = new Map<string, string>();
  for (const r of randoms)
    for (const e of r.group.entries)
      if (!m.has(e.arch)) m.set(e.arch, `random:${r.id}`);
  for (const s of shapes)
    for (const a of shapeArches(s.group, lookup))
      if (!m.has(a)) m.set(a, `shape:${s.key}`);
  return (a) => m.get(a) ?? a;
}

export function cellKey(c: ExampleCell, layers: Layers, tok: Token): string {
  const floor = c.floor.map(tok).join("|");
  return layers === "floor"
    ? `F:${floor}`
    : `A:${floor}/${c.other.map(tok).join("|")}`;
}

export function contextKey(c: ExampleCell, tok: Token): string {
  return c.other.length
    ? `O:${c.other.map(tok).join("|")}`
    : `F:${c.floor.map(tok).join("|")}`;
}

/** A tile key in words, for messages. */
export function describeKey(
  key: string,
  name: (token: string) => string = (t) => t,
): string {
  const parts = key
    .slice(2)
    .split("/")
    .map((p) => p.split("|").filter(Boolean).map(name).join(", "))
    .filter(Boolean);
  return parts.length ? parts.join(" + ") : "an empty tile";
}

/**
 * The tokens for the groups the user has: random groups by id, saved
 * shape groups by id and built-in ones by family.
 */
export function libraryTokens(
  objects: EditorObject[],
  builtins: { family: string; group: ShapeGroup }[],
  lookup: RandomLookup,
): Token {
  return groupTokens(
    objects
      .filter((o) => o.kind === "random")
      .map((o) => ({ id: o.id, group: o.data as RandomGroup })),
    [
      ...objects
        .filter((o) => o.kind === "shape")
        .map((o) => ({ key: String(o.id), group: o.data as ShapeGroup })),
      ...builtins.map((b) => ({ key: b.family, group: b.group })),
    ],
    lookup,
  );
}

/** A group token in words: “bwall walls”, or the group's name. */
export function tokenName(objects: EditorObject[]): (t: string) => string {
  return (t) => {
    const m = /^(random|shape):(.*)$/.exec(t);
    if (!m) return t;
    const saved = objects.find((o) => String(o.id) === m[2]);
    if (m[1] === "random") return `${saved?.name ?? "?"} (random group)`;
    return saved ? `${saved.name} (shape group)` : `${m[2]} walls`;
  };
}

/** A type and all its sub-types, at any depth. */
export function descendants(types: Types, id: number): Set<number> {
  const out = new Set<number>();
  for (const t of types.keys()) {
    let at: number | null = t;
    for (let i = 0; at !== null && i <= types.size; i++) {
      if (at === id) {
        out.add(t);
        break;
      }
      at = types.get(at)?.parent ?? null;
    }
  }
  return out;
}

export interface Rules {
  keys: string[];
  /** One cell seen with each key: the arches to place for it. */
  stacks: { floor: string[]; other: string[] }[];
  /** How often each tile was labelled with each type: type → tile → count. */
  counts: Map<number, Map<number, number>>;
  /** Per direction: tile → the tiles seen next to it that way. */
  adj: Map<number, Set<number>>[];
}

/**
 * Learns from examples which tiles each type uses, how often, and which
 * tiles were seen next to each other in each direction. Context cells
 * (unlabelled) count as neighbours, so an example can say that wood floor
 * borders walls.
 */
export function learn(examples: Example[], types: Types, tok: Token): Rules {
  const rules: Rules = {
    keys: [],
    stacks: [],
    counts: new Map(),
    adj: [new Map(), new Map(), new Map(), new Map()],
  };
  const index = new Map<string, number>();
  const tile = (key: string, c: ExampleCell) => {
    let i = index.get(key);
    if (i === undefined) {
      i = rules.keys.length;
      index.set(key, i);
      rules.keys.push(key);
      rules.stacks.push({
        floor: key.startsWith("O:") ? [] : c.floor,
        other: key.startsWith("A:") || key.startsWith("O:") ? c.other : [],
      });
    }
    return i;
  };
  const keyOf = (c: ExampleCell) => {
    const t = c.label !== null ? types.get(c.label) : undefined;
    return t ? cellKey(c, t.layers, tok) : contextKey(c, tok);
  };
  const link = (d: number, a: number, b: number) => {
    let s = rules.adj[d]!.get(a);
    if (!s) rules.adj[d]!.set(a, (s = new Set()));
    s.add(b);
  };
  for (const ex of examples) {
    for (let y = 0; y < ex.height; y++) {
      for (let x = 0; x < ex.width; x++) {
        const c = ex.cells[y * ex.width + x];
        if (!c || c.label === null || !types.has(c.label)) continue;
        const t = tile(keyOf(c), c);
        let m = rules.counts.get(c.label);
        if (!m) rules.counts.set(c.label, (m = new Map()));
        m.set(t, (m.get(t) ?? 0) + 1);
        for (let d = 0; d < 4; d++) {
          const nx = x + DX[d]!;
          const ny = y + DY[d]!;
          if (nx < 0 || ny < 0 || nx >= ex.width || ny >= ex.height) continue;
          const n = ex.cells[ny * ex.width + nx]!;
          const u = tile(keyOf(n), n);
          link(d, t, u);
          link(opposite(d), u, t);
        }
      }
    }
  }
  return rules;
}

export interface Cell {
  x: number;
  y: number;
  type: number;
}

export type Built =
  { problem: Problem } | { error: string; x: number; y: number };

/**
 * The solver problem for painted cells. Each cell may take the tiles its
 * type and sub-types were labelled with, weighted so that every sub-type
 * with examples is equally likely and, within one, tiles are as common as
 * in the examples. Cells around the painted area constrain it through what
 * the examples saw next to each tile; a tile with no observation in a
 * direction, or a neighbour never seen in an example, constrains nothing.
 */
export function buildProblem(
  rules: Rules,
  types: Types,
  cells: Cell[],
  fixedAt: (x: number, y: number) => ExampleCell | null,
  tok: Token,
  nameOf: (token: string) => string = (t) => t,
): Built {
  const n = rules.keys.length;
  const W = wordsFor(n);
  const index = new Map(rules.keys.map((k, i) => [k, i]));
  const at = new Map(cells.map((c, i) => [tileKey(c.x, c.y), i]));

  const compat = [0, 1, 2, 3].map((d) => {
    const rows = new Uint32Array(n * W);
    for (let t = 0; t < n; t++) {
      const seen = rules.adj[d]!.get(t);
      if (!seen) rows.fill(0xffffffff, t * W, t * W + W);
      else for (const u of seen) rows[t * W + (u >> 5)]! |= 1 << (u & 31);
    }
    return rows;
  });

  // One weight class (and starting domain) per painted type.
  const classes = new Map<number, number>();
  const weights: Float64Array[] = [];
  const starts: Uint32Array[] = [];
  for (const c of cells) {
    if (classes.has(c.type)) continue;
    const w = new Float64Array(n);
    const start = new Uint32Array(W);
    const kinds = [...descendants(types, c.type)].filter((s) => {
      const m = rules.counts.get(s);
      return m && m.size > 0;
    });
    for (const s of kinds) {
      const m = rules.counts.get(s)!;
      const total = [...m.values()].reduce((a, b) => a + b, 0);
      for (const [t, k] of m) {
        w[t]! += k / total / kinds.length;
        start[t >> 5]! |= 1 << (t & 31);
      }
    }
    classes.set(c.type, weights.length);
    weights.push(w);
    starts.push(start);
  }

  const domains = new Uint32Array(cells.length * W);
  const nbr = new Int32Array(cells.length * 4).fill(-1);
  const cls = new Int32Array(cells.length);
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i]!;
    const k = classes.get(c.type)!;
    cls[i] = k;
    domains.set(starts[k]!, i * W);
    const name = types.get(c.type)?.name ?? "?";
    if (starts[k]!.every((v) => v === 0))
      return { error: `“${name}” has no examples yet.`, x: c.x, y: c.y };
    for (let d = 0; d < 4; d++) {
      const nx = c.x + DX[d]!;
      const ny = c.y + DY[d]!;
      const j = at.get(tileKey(nx, ny));
      if (j !== undefined) {
        nbr[i * 4 + d] = j;
        continue;
      }
      const f = fixedAt(nx, ny);
      if (!f) continue;
      const key = contextKey(f, tok);
      const u = index.get(key);
      if (u === undefined) continue;
      // Keep the tiles that may have `u` on this side.
      let any = 0;
      for (let w = 0; w < W; w++) {
        let keep = 0;
        let v = domains[i * W + w]!;
        while (v) {
          const low = v & -v;
          const t = w * 32 + (31 - Math.clz32(low));
          if ((compat[d]![t * W + (u >> 5)]! >>> (u & 31)) & 1) keep |= low;
          v ^= low;
        }
        domains[i * W + w] = keep >>> 0;
        any |= keep;
      }
      if (!any)
        return {
          error: `Nothing in the examples of “${name}” may have ${describeKey(key, nameOf)} to the ${DIRECTIONS[d]}.`,
          x: c.x,
          y: c.y,
        };
    }
  }
  return {
    problem: {
      tiles: n,
      cells: cells.length,
      nbr,
      domains,
      compat,
      weights,
      cls,
    },
  };
}

/** What is on a map cell, as an example cell; multi-part objects are left out. */
export function cellOf(
  objects: MapObject[],
  index: ArchIndex | null,
  label: number | null = null,
): ExampleCell {
  const floor: string[] = [];
  const other: string[] = [];
  for (const o of objects) {
    if (index && isMultiPart(o.view, index)) continue;
    (index && isFloor(o.view, index) ? floor : other).push(o.arch);
  }
  return { floor, other, label };
}

/** The objects of a map by tile (`"x,y"`). */
export function byTile(doc: MapDocument): Map<string, MapObject[]> {
  const m = new Map<string, MapObject[]>();
  for (const o of doc.objects()) {
    const k = tileKey(o.view.x, o.view.y);
    const list = m.get(k);
    if (list) list.push(o);
    else m.set(k, [o]);
  }
  return m;
}

/**
 * Cuts an example from a map: the tiles of the selection, labelled from
 * the overlay, and a border of one tile of context around them.
 */
export function snapshot(
  doc: MapDocument,
  sel: Rect,
  overlay: Overlay,
  width: number,
  height: number,
  index: ArchIndex | null,
): Example {
  const x0 = Math.max(0, sel.x0 - 1);
  const y0 = Math.max(0, sel.y0 - 1);
  const x1 = Math.min(width - 1, sel.x1 + 1);
  const y1 = Math.min(height - 1, sel.y1 + 1);
  const tiles = byTile(doc);
  const cells: ExampleCell[] = [];
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const label = inRect(sel, x, y)
        ? (overlay.cells[tileKey(x, y)] ?? null)
        : null;
      cells.push(cellOf(tiles.get(tileKey(x, y)) ?? [], index, label));
    }
  return { width: x1 - x0 + 1, height: y1 - y0 + 1, cells };
}

/**
 * Puts the solved tiles on the map. A floor-layer tile replaces the floor
 * and keeps what stands on it; an all-layer tile replaces everything.
 * Multi-part objects are never touched. Arches from random groups are
 * picked again from their group.
 */
export function placeTiles(
  doc: MapDocument,
  cells: Cell[],
  tiles: Int32Array,
  rules: Rules,
  tok: Token,
  lookup: RandomLookup,
  random: () => number,
  index: ArchIndex | null,
): MapDocument {
  const at = byTile(doc);
  const remove = new Set<number>();
  const add: MapObject[] = [];
  const resolve = (arch: string) => {
    const t = tok(arch);
    if (t.startsWith("random:")) {
      const g = lookup(Number(t.slice(7)));
      return (g && pickRandom(g, random)) ?? arch;
    }
    return arch;
  };
  for (let i = 0; i < cells.length; i++) {
    const t = tiles[i]!;
    if (t < 0) continue;
    const { x, y } = cells[i]!;
    const key = rules.keys[t]!;
    const stack = rules.stacks[t]!;
    const here = (at.get(tileKey(x, y)) ?? []).filter(
      (o) => !(index && isMultiPart(o.view, index)),
    );
    for (const o of here) remove.add(o.id);
    const make = (a: string) => MapObject.create(resolve(a), x, y, doc.newline);
    add.push(...stack.floor.map(make));
    if (key.startsWith("A:")) add.push(...stack.other.map(make));
    else add.push(...here.filter((o) => !(index && isFloor(o.view, index))));
  }
  return doc.remove(remove).add(add);
}

/** The tiles 4-way connected to (x, y) that have the same key, for fills. */
export function region(
  width: number,
  height: number,
  x: number,
  y: number,
  key: (x: number, y: number) => string,
): { x: number; y: number }[] {
  const want = key(x, y);
  const seen = new Uint8Array(width * height);
  const out: { x: number; y: number }[] = [];
  const stack = [[x, y] as const];
  seen[y * width + x] = 1;
  while (stack.length) {
    const [cx, cy] = stack.pop()!;
    out.push({ x: cx, y: cy });
    for (let d = 0; d < 4; d++) {
      const nx = cx + DX[d]!;
      const ny = cy + DY[d]!;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      if (seen[ny * width + nx] || key(nx, ny) !== want) continue;
      seen[ny * width + nx] = 1;
      stack.push([nx, ny]);
    }
  }
  return out;
}
