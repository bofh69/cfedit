// Which tiles of a map a player can walk to: from the entry point, the
// edges the map is tiled on and the tiles exits on other maps lead to,
// moving one tile at a time in eight directions, through the exits and
// teleporters on the map that lead to another tile of it, and aboard the
// transports on the map (ships), which go where their movement type is not
// blocked and can be left on any tile they reach. Used by the checks
// (checks.ts) to find areas no one can reach.

import type { ArchIndex, MapView, ObjectView } from "./api";
import { EXIT, TELEPORTER, exitOf, objectType } from "./exits";
import { blocksWalking, connectionRole, isAlive, isPickable } from "./checks";
import { MOVES, parseMoves } from "./typeschema";

/** Transports: ships and the like, which players board and steer. */
const TRANSPORT = 2;
const WALK = 1;
const ALL_MOVES = (1 << MOVES.length) - 1;

/** A `move_*` value of an object (its own, else its arch's), as bits. */
function moveBits(
  o: ObjectView,
  index: ArchIndex | null,
  key: "move_type" | "move_block" | "move_allow",
): number {
  const own = o.attrs.find(([k]) => k === key)?.[1];
  const names = parseMoves(own ?? index?.arches[o.arch]?.[key]);
  return MOVES.reduce(
    (bits, m, i) => (names.has(m) ? bits | (1 << i) : bits),
    0,
  );
}

/** A tile, as the checks give one. */
export interface Tile {
  x: number;
  y: number;
}

/**
 * Types that stop walking but that a player can get past: doors that open
 * with or without a key, gates worked by a lever, earth walls to dig
 * through, inventory checkers that let through whoever carries the right
 * thing, and exits and teleporters, which move whoever steps on them.
 */
const PASSABLE = new Set<number>([20, 23, 26, 45, 64, 91, EXIT, TELEPORTER]);

/**
 * Whether `o` keeps players off its tile for good: it blocks walking,
 * and is not a door, a gate or the like, nor something alive (monsters
 * move, and weak walls are alive so they can be broken), nor a boulder
 * to push away.
 */
export function isWall(o: ObjectView, index: ArchIndex | null): boolean {
  if (!blocksWalking(o, index) || isAlive(o, index)) return false;
  const roll = o.attrs.find(([k]) => k === "can_roll")?.[1]?.trim();
  if (roll !== undefined ? roll === "1" : index?.arches[o.arch]?.rolls)
    return false;
  return !PASSABLE.has(objectType(o, index));
}

/**
 * Whether a player would miss `o` if they could not get to it: a monster,
 * something to pick up, an exit, a chest or treasure.
 */
function matters(o: ObjectView, index: ArchIndex | null): boolean {
  const type = objectType(o, index);
  return (
    isAlive(o, index) ||
    isPickable(o, index) ||
    type === EXIT ||
    type === 4 ||
    type === 122
  );
}

/**
 * Whether `o` is part of a machine: something connected, a creator, a
 * teleporter. Machines are often walled off out of sight on purpose,
 * with the monsters and items they hand out.
 */
function machinery(o: ObjectView, index: ArchIndex | null): boolean {
  const type = objectType(o, index);
  return (
    type === TELEPORTER ||
    connectionRole(type) !== "other" ||
    o.attrs.some(([k, v]) => k === "connected" && v.trim() !== "")
  );
}

/** Where the `tile_path_N` neighbour of a map joins it, as `N`: its edge. */
function edgeTiles(map: MapView, n: number): Tile[] {
  const out: Tile[] = [];
  const { width: w, height: h } = map;
  if (n === 1 || n === 3)
    for (let x = 0; x < w; x++) out.push({ x, y: n === 1 ? 0 : h - 1 });
  else for (let y = 0; y < h; y++) out.push({ x: n === 2 ? w - 1 : 0, y });
  return out;
}

/** The tiles a player can arrive on from outside the map. */
export function entryTiles(map: MapView, entrances: readonly Tile[]): Tile[] {
  const h = (k: string) => map.header.find(([key]) => key === k)?.[1]?.trim();
  const out: Tile[] = [
    { x: Number(h("enter_x") ?? 0) || 0, y: Number(h("enter_y") ?? 0) || 0 },
    ...entrances,
  ];
  for (let n = 1; n <= 4; n++)
    if (h(`tile_path_${n}`)) out.push(...edgeTiles(map, n));
  return out;
}

/** Which tiles of a map are walls, and which a player can reach. */
export interface Reach {
  /** 1 for each tile reached, row by row (`y * width + x`). */
  reached: Uint8Array;
  /** 1 for each tile with a wall on it. */
  wall: Uint8Array;
  /**
   * 1 for each tile with a wall that something lets players walk onto
   * anyway (`move_allow`), such as a ship or a boat on the sea: walked
   * over, but not an area of its own.
   */
  deck: Uint8Array;
}

/** The tiles a player can reach from `starts`, where players arrive. */
export function reachable(
  map: MapView,
  index: ArchIndex | null,
  path: string,
  starts: readonly Tile[],
): Reach {
  const { width: w, height: h } = map;
  const wall = new Uint8Array(w * h);
  /** The movement each tile stops, and lets through whatever else stops it. */
  const block = new Uint8Array(w * h);
  const allow = new Uint8Array(w * h);
  /** Tile → the tiles on this map its exits and teleporters lead to. */
  const jumps = new Map<number, number[]>();
  /** Tile → how the transports on it move. */
  const transports = new Map<number, number[]>();
  for (const o of map.objects) {
    if (o.x < 0 || o.y < 0 || o.x >= w || o.y >= h) continue;
    const at = o.y * w + o.x;
    if (isWall(o, index)) wall[at] = 1;
    allow[at] = allow[at]! | moveBits(o, index, "move_allow");
    if (objectType(o, index) === TRANSPORT) {
      // A transport moves on, so it does not block where it goes.
      const moves = moveBits(o, index, "move_type");
      if (moves & ~WALK)
        transports.set(at, [...(transports.get(at) ?? []), moves]);
    } else {
      // `no_pass` stops everything.
      const own = moveBits(o, index, "move_block");
      block[at] =
        block[at]! |
        (blocksWalking(o, index) && !(own & WALK) ? ALL_MOVES : own);
    }
    const e = exitOf(o, index, path, map);
    if (e?.kind === "here" && e.x >= 0 && e.y >= 0 && e.x < w && e.y < h)
      jumps.set(at, [...(jumps.get(at) ?? []), e.y * w + e.x]);
  }
  // What lets walking onto a tile, such as a ship on the sea, beats a wall.
  const deck = new Uint8Array(w * h);
  for (let at = 0; at < w * h; at++)
    if (wall[at] && allow[at]! & WALK) {
      wall[at] = 0;
      deck[at] = 1;
    }
  const reached = new Uint8Array(w * h);
  const queue: number[] = [];
  const visit = (at: number) => {
    if (reached[at]) return;
    reached[at] = 1;
    queue.push(at);
  };
  /** For each way of moving, the tiles a transport moving so has been on. */
  const sailed = new Map<number, Uint8Array>();
  /**
   * Takes a transport that moves by `moves` from tile `start` everywhere
   * it can go. A player can leave it on each of those tiles and walk on
   * from there.
   */
  const sail = (start: number, moves: number) => {
    let seen = sailed.get(moves);
    if (!seen) sailed.set(moves, (seen = new Uint8Array(w * h)));
    if (seen[start]) return;
    seen[start] = 1;
    const todo = [start];
    while (todo.length) {
      const at = todo.pop()!;
      visit(at);
      const x = at % w;
      const y = (at - x) / w;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (!(dx || dy) || nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const n = ny * w + nx;
          // Blocked when every way it moves is stopped there.
          if (!seen[n] && moves & ~(block[n]! & ~allow[n]!)) {
            seen[n] = 1;
            todo.push(n);
          }
        }
    }
  };
  // A player arriving on a wall is put on a free tile next to it; the
  // walk from there is the same as from the wall's own tile.
  for (const s of starts)
    if (s.x >= 0 && s.y >= 0 && s.x < w && s.y < h) visit(s.y * w + s.x);
  while (queue.length) {
    const at = queue.pop()!;
    const x = at % w;
    const y = (at - x) / w;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if ((dx || dy) && nx >= 0 && ny >= 0 && nx < w && ny < h) {
          const n = ny * w + nx;
          if (!wall[n]) visit(n);
        }
      }
    for (const to of jumps.get(at) ?? []) visit(to);
    for (const moves of transports.get(at) ?? []) sail(at, moves);
  }
  return { reached, wall, deck };
}

/**
 * The areas of a map no player can reach that hold something they would
 * miss (a monster, an item, an exit, a chest): groups of tiles next to
 * each other, not walls, that cannot be walked to. Empty nooks, kept
 * apart only for their looks, and machines are left out. Each area's
 * tiles, row by row.
 */
export function unreachableAreas(
  map: MapView,
  index: ArchIndex | null,
  { reached, wall, deck }: Reach,
): Tile[][] {
  const { width: w, height: h } = map;
  /** 1: something a player would miss; 2: a machine. */
  const what = new Uint8Array(w * h);
  for (const o of map.objects) {
    if (o.x < 0 || o.y < 0 || o.x >= w || o.y >= h) continue;
    const at = o.y * w + o.x;
    if (machinery(o, index)) what[at] = 2;
    else if (!what[at] && matters(o, index)) what[at] = 1;
  }
  const seen = new Uint8Array(w * h);
  const areas: Tile[][] = [];
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || reached[start] || wall[start] || deck[start]) continue;
    const area: number[] = [];
    const queue = [start];
    seen[start] = 1;
    while (queue.length) {
      const at = queue.pop()!;
      area.push(at);
      const x = at % w;
      const y = (at - x) / w;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if ((dx || dy) && nx >= 0 && ny >= 0 && nx < w && ny < h) {
            const n = ny * w + nx;
            if (!seen[n] && !wall[n] && !deck[n] && !reached[n]) {
              seen[n] = 1;
              queue.push(n);
            }
          }
        }
    }
    if (area.some((at) => what[at] === 1) && !area.some((at) => what[at] === 2))
      areas.push(
        area
          .sort((a, b) => a - b)
          .map((at) => ({ x: at % w, y: (at / w) | 0 })),
      );
  }
  return areas;
}
