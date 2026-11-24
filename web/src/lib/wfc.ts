// A wave function collapse solver over cells with bitset domains. It knows
// nothing about maps: contentfill.ts turns a painted overlay and learned
// rules into a Problem, and the result back into objects. It runs in a Web
// Worker (wfc.worker.ts) so the editor stays responsive.

import { rng } from "./groups";

/** Directions: north, east, south, west. */
export const DX = [0, 1, 0, -1] as const;
export const DY = [-1, 0, 1, 0] as const;
export const opposite = (d: number) => (d + 2) % 4;

export interface Problem {
  /** Number of tiles; domains are bitsets of this many bits. */
  tiles: number;
  /** Number of cells to fill. */
  cells: number;
  /** For each cell and direction, the neighbouring cell, or -1. */
  nbr: Int32Array;
  /** The tiles each cell may still take, `words` words per cell. */
  domains: Uint32Array;
  /**
   * Per direction: for each tile, the tiles allowed in the neighbouring
   * cell that way, `words` words per tile.
   */
  compat: Uint32Array[];
  /** Weights of the tiles, one array per weight class. */
  weights: Float64Array[];
  /** Each cell's weight class. */
  cls: Int32Array;
}

export type Outcome =
  | { ok: true; tiles: Int32Array; seed: number }
  /**
   * `cell` was left without tiles while propagating from cell `from` (or
   * -1 when no choice had been made yet) in direction `dir`.
   */
  | { ok: false; cell: number; from: number; dir: number; initial: boolean };

export const wordsFor = (tiles: number) => Math.max(1, Math.ceil(tiles / 32));

export function popcount(x: number): number {
  x -= (x >>> 1) & 0x55555555;
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/** The tile numbers set in `words` words of `bits` from `at`. */
function* tilesOf(bits: Uint32Array, at: number, words: number) {
  for (let w = 0; w < words; w++) {
    let v = bits[at + w]!;
    while (v) {
      const low = v & -v;
      yield w * 32 + (31 - Math.clz32(low));
      v ^= low;
    }
  }
}

interface Fail {
  cell: number;
  from: number;
  dir: number;
}

/**
 * Makes the domains arc consistent, starting from the cells in `queue`.
 * Returns the first cell left without tiles, or null.
 */
function propagate(p: Problem, dom: Uint32Array, queue: number[]): Fail | null {
  const W = wordsFor(p.tiles);
  const queued = new Uint8Array(p.cells);
  for (const c of queue) queued[c] = 1;
  const support = new Uint32Array(W);
  while (queue.length) {
    const c = queue.pop()!;
    queued[c] = 0;
    for (let d = 0; d < 4; d++) {
      const n = p.nbr[c * 4 + d]!;
      if (n < 0) continue;
      support.fill(0);
      const rows = p.compat[d]!;
      for (const t of tilesOf(dom, c * W, W))
        for (let w = 0; w < W; w++) support[w]! |= rows[t * W + w]!;
      let changed = false;
      let any = 0;
      for (let w = 0; w < W; w++) {
        const before = dom[n * W + w]!;
        const after = (before & support[w]!) >>> 0;
        if (after !== before) {
          dom[n * W + w] = after;
          changed = true;
        }
        any |= after;
      }
      if (!any) return { cell: n, from: c, dir: d };
      if (changed && !queued[n]) {
        queued[n] = 1;
        queue.push(n);
      }
    }
  }
  return null;
}

function count(dom: Uint32Array, c: number, W: number): number {
  let n = 0;
  for (let w = 0; w < W; w++) n += popcount(dom[c * W + w]!);
  return n;
}

/**
 * One attempt: collapse the cell with the fewest tiles left (ties broken
 * at random), picking a tile by weight, and propagate. On a contradiction
 * it goes back up to `depth` choices, ruling out the tile that failed,
 * at most `backtracks` times.
 */
export function solveOnce(
  p: Problem,
  seed: number,
  depth = 64,
  backtracks = 2000,
): Outcome {
  const W = wordsFor(p.tiles);
  const dom = p.domains.slice();
  for (let c = 0; c < p.cells; c++)
    if (count(dom, c, W) === 0)
      return { ok: false, cell: c, from: -1, dir: 0, initial: true };
  const all = Array.from({ length: p.cells }, (_, i) => i);
  let fail = propagate(p, dom, all);
  // Before any choice, a cell left empty is due to the rules alone.
  if (fail) return { ok: false, ...fail, initial: true };
  const random = rng(seed);
  const stack: { saved: Uint32Array; cell: number; tile: number }[] = [];
  let left = backtracks;
  for (;;) {
    // The undecided cell with the fewest options.
    let best = -1;
    let bestScore = Infinity;
    for (let c = 0; c < p.cells; c++) {
      const n = count(dom, c, W);
      if (n <= 1) continue;
      const score = n + random() * 0.5;
      if (score < bestScore) {
        bestScore = score;
        best = c;
      }
    }
    if (best < 0) break;
    const tile = pickTile(p, dom, best, W, random);
    stack.push({ saved: dom.slice(), cell: best, tile });
    if (stack.length > depth) stack.shift();
    dom.fill(0, best * W, best * W + W);
    dom[best * W + (tile >> 5)] = (1 << (tile & 31)) >>> 0;
    fail = propagate(p, dom, [best]);
    while (fail) {
      const frame = stack.pop();
      if (!frame || left-- <= 0) return { ok: false, ...fail, initial: false };
      dom.set(frame.saved);
      const i = frame.cell * W + (frame.tile >> 5);
      dom[i] = (dom[i]! & ~(1 << (frame.tile & 31))) >>> 0;
      if (count(dom, frame.cell, W) === 0) {
        fail = { cell: frame.cell, from: -1, dir: 0 };
        continue;
      }
      fail = propagate(p, dom, [frame.cell]);
    }
  }
  const tiles = new Int32Array(p.cells);
  for (let c = 0; c < p.cells; c++)
    tiles[c] = tilesOf(dom, c * W, W).next().value ?? -1;
  return { ok: true, tiles, seed };
}

function pickTile(
  p: Problem,
  dom: Uint32Array,
  c: number,
  W: number,
  random: () => number,
): number {
  const w = p.weights[p.cls[c]!]!;
  const options = [...tilesOf(dom, c * W, W)];
  const total = options.reduce((s, t) => s + (w[t] ?? 0), 0);
  if (total <= 0) return options[Math.floor(random() * options.length)]!;
  let r = random() * total;
  for (const t of options) {
    r -= w[t] ?? 0;
    if (r < 0) return t;
  }
  return options.at(-1)!;
}

/** Tries `attempts` seeds in turn, starting at `seed`. */
export function solve(p: Problem, seed: number, attempts = 5): Outcome {
  let last: Outcome | null = null;
  for (let i = 0; i < attempts; i++) {
    last = solveOnce(p, (seed + i * 0x9e3779b9) >>> 0);
    if (last.ok) return last;
    // A contradiction before any choice will not go away with a new seed.
    if (last.initial) break;
  }
  return last!;
}
