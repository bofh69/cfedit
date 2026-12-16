// How the monsters on a map will move while no player is near, worked out
// from their settings as the server reads them (`monster_move_no_enemy`
// in the server's monster.cpp), without running the server's AI:
//
// - `stand_still 1`: never moves.
// - The upper four bits of `attack_movement`: a fixed pattern. Pacing
//   (64, 80 across; 128, 144 up and down) and circles (32, 48) are
//   walked here step by step, as the server does, against what blocks
//   the way. Random movement (96, 112, or `random_movement 1` without a
//   pattern) may take a monster anywhere it can walk to from where it
//   stands.
// - Generators put what they make on a free tile within
//   `generator_radius` (default 1) of themselves.
//
// - Any other monster stays where it is.
//
// Monsters that see an enemy hunt it instead, which this does not show.

import type { ArchIndex, MapView, ObjectView } from "./api";
import { blocksWalking, isAlive } from "./checks";

/** `attack_movement`'s patterns, in its upper four bits. */
export const PETMOVE = 16;
export const CIRCLE1 = 32;
export const CIRCLE2 = 48;
export const PACEH = 64;
export const PACEH2 = 80;
export const RANDO = 96;
export const RANDO2 = 112;
export const PACEV = 128;
export const PACEV2 = 144;

/** Steps for directions 1 (north) to 8 (north-west), clockwise. */
const DX = [0, 0, 1, 1, 1, 0, -1, -1, -1];
const DY = [0, -1, -1, 0, 1, 1, 1, 0, -1];

/** The opposite direction. */
const back = (dir: number) => ((dir + 3) % 8) + 1;

const CIRCLE_1 = [3, 3, 4, 5, 5, 6, 7, 7, 8, 1, 1, 2];
const CIRCLE_2 = [3, 3, 3, 4, 4, 5, 5, 5, 6, 6, 7, 7, 7, 8, 8, 1, 1, 1, 2, 2];

/**
 * One step of a pattern, as the server takes it: the new `move_status`
 * and the direction to move in (0 to wait).
 */
export function patternStep(
  pattern: number,
  status: number,
): [status: number, dir: number] {
  const pace = (limit: number) => (status > limit ? 0 : status + 1);
  switch (pattern) {
    case CIRCLE1: {
      const s = status + 1 > 11 ? 0 : status + 1;
      return [s, CIRCLE_1[s]!];
    }
    case CIRCLE2: {
      const s = status + 1 > 19 ? 0 : status + 1;
      return [s, CIRCLE_2[s]!];
    }
    case PACEH:
    case PACEV: {
      const s = pace(6);
      const there = pattern === PACEH ? 3 : 5;
      return [s, s < 4 ? there : back(there)];
    }
    case PACEH2:
    case PACEV2: {
      const s = pace(16);
      const there = pattern === PACEH2 ? 3 : 5;
      if (s < 6) return [s, there];
      if (s < 8 || s >= 13) return [s, 0];
      return [s, back(there)];
    }
    default:
      return [status, 0];
  }
}

/** How a monster moves with no enemy. */
export type MoveKind = "still" | "pattern" | "random" | "waits";

/** The value of `key` on the object itself, else undefined. */
function own(o: ObjectView, key: string): string | undefined {
  return o.attrs.find(([k]) => k === key)?.[1]?.trim();
}

function ownFlag(o: ObjectView, key: string, arch: boolean | undefined) {
  const v = own(o, key);
  return v !== undefined ? v === "1" : !!arch;
}

/** The pattern (`attack_movement`'s upper bits) and the kind of moving. */
export function movementOf(
  o: ObjectView,
  index: ArchIndex | null,
): { kind: MoveKind; pattern: number } {
  const arch = index?.arches[o.arch];
  if (ownFlag(o, "stand_still", arch?.stand_still))
    return { kind: "still", pattern: 0 };
  const v = own(o, "attack_movement");
  const am =
    v !== undefined && /^-?\d+$/.test(v)
      ? Number(v)
      : (arch?.attack_movement ?? 0);
  const pattern = am & 0xf0;
  if (pattern === RANDO || pattern === RANDO2)
    return { kind: "random", pattern };
  if (pattern === PETMOVE) return { kind: "waits", pattern };
  if (pattern !== 0) {
    const known = [CIRCLE1, CIRCLE2, PACEH, PACEH2, PACEV, PACEV2];
    return { kind: known.includes(pattern) ? "pattern" : "waits", pattern };
  }
  if (ownFlag(o, "random_movement", arch?.random_movement))
    return { kind: "random", pattern: 0 };
  return { kind: "waits", pattern: 0 };
}

/** Whether `o` is a monster: `monster 1`, its own or its arch's. */
export function isMonster(o: ObjectView, index: ArchIndex | null): boolean {
  return ownFlag(o, "monster", index?.arches[o.arch]?.monster);
}

/** Whether `o` makes monsters (`generator 1`). */
export function isGenerator(o: ObjectView, index: ArchIndex | null): boolean {
  return ownFlag(o, "generator", index?.arches[o.arch]?.generator);
}

/** The tiles a big object covers, as offsets from its head. */
function footprint(o: ObjectView, index: ArchIndex | null): [number, number][] {
  const b = index?.arches[o.arch]?.bounds;
  if (!b) return [[0, 0]];
  const out: [number, number][] = [];
  for (let y = b[1]; y <= b[3]; y++)
    for (let x = b[0]; x <= b[2]; x++) out.push([x, y]);
  return out;
}

export interface Movement {
  /** Tiles a monster may wander onto at random, by `"x,y"`. */
  wander: Set<string>;
  /** Tiles monsters walk over in their patterns. */
  paced: Set<string>;
  /** The steps of the patterns, from tile to tile, each once. */
  steps: [number, number, number, number][];
  /** Monsters that never move. */
  still: { x: number; y: number }[];
  /** Monsters with no movement of their own: they stay where they are
   * until they see an enemy, and then hunt it. */
  waiting: { x: number; y: number }[];
  /** Where each generator puts what it makes, as a rectangle of tiles. */
  spawns: { x0: number; y0: number; x1: number; y1: number }[];
}

/** How many steps of a pattern to walk: enough for a pace that drifts
 * against a wall to reach the other side of a big map. */
const PATTERN_STEPS = 600;

/** How the monsters and generators of `map` will move and spawn. */
export function monsterMovement(
  map: MapView,
  index: ArchIndex | null,
  /** Show only the monsters and generators this picks (all of them
   * still block the way). */
  only?: (o: ObjectView, parts: [number, number][]) => boolean,
): Movement {
  const { width, height } = map;
  const out: Movement = {
    wander: new Set(),
    paced: new Set(),
    steps: [],
    still: [],
    waiting: [],
    spawns: [],
  };
  // What stops walking: walls and the like, all their parts, and
  // monsters that never move. Other monsters move out of the way.
  const blocked = new Uint8Array(width * height);
  const monsters: { o: ObjectView; m: ReturnType<typeof movementOf> }[] = [];
  for (const o of map.objects) {
    const monster = isMonster(o, index);
    const m = monster ? movementOf(o, index) : null;
    const shown = !only || only(o, footprint(o, index));
    if (m && shown) monsters.push({ o, m });
    if (shown && isGenerator(o, index)) {
      const r0 = Number(own(o, "generator_radius") ?? 1);
      const r = Number.isFinite(r0) && r0 >= 1 ? Math.floor(r0) : 1;
      const b = index?.arches[o.arch]?.bounds ?? [0, 0, 0, 0];
      out.spawns.push({
        x0: Math.max(0, o.x + b[0] - r),
        y0: Math.max(0, o.y + b[1] - r),
        x1: Math.min(width - 1, o.x + b[2] + r),
        y1: Math.min(height - 1, o.y + b[3] + r),
      });
    }
    if (m ? m.kind !== "still" : isAlive(o, index)) continue;
    if (!m && !blocksWalking(o, index)) continue;
    const open = new Set(
      (index?.arches[o.arch]?.open_parts ?? []).map(([x, y]) => `${x},${y}`),
    );
    for (const [dx, dy] of footprint(o, index)) {
      if (open.has(`${dx},${dy}`)) continue;
      const x = o.x + dx;
      const y = o.y + dy;
      if (x >= 0 && y >= 0 && x < width && y < height)
        blocked[y * width + x] = 1;
    }
  }

  /** Whether a monster of this footprint fits with its head at x, y. */
  const fits = (parts: [number, number][], x: number, y: number) =>
    parts.every(([dx, dy]) => {
      const px = x + dx;
      const py = y + dy;
      return (
        px >= 0 &&
        py >= 0 &&
        px < width &&
        py < height &&
        !blocked[py * width + px]
      );
    });

  const stepSeen = new Set<string>();
  // Random wandering: every tile reached from where it stands. Monsters
  // of the same size share what they reach.
  const reached = new Map<string, Set<string>>();
  for (const { o, m } of monsters) {
    if (m.kind === "still") {
      out.still.push({ x: o.x, y: o.y });
      continue;
    }
    if (m.kind === "waits") {
      out.waiting.push({ x: o.x, y: o.y });
      continue;
    }
    const parts = footprint(o, index);
    if (m.kind === "random") {
      const size = parts.map((p) => p.join(",")).join(";");
      let area = reached.get(size);
      if (!area?.has(`${o.x},${o.y}`)) {
        area = area ?? new Set();
        reached.set(size, area);
        const todo: [number, number][] = [[o.x, o.y]];
        area.add(`${o.x},${o.y}`);
        while (todo.length > 0) {
          const [x, y] = todo.pop()!;
          for (let d = 1; d <= 8; d++) {
            const nx = x + DX[d]!;
            const ny = y + DY[d]!;
            const k = `${nx},${ny}`;
            if (area.has(k) || !fits(parts, nx, ny)) continue;
            area.add(k);
            todo.push([nx, ny]);
          }
        }
      }
      for (const k of area) {
        const [x, y] = k.split(",").map(Number) as [number, number];
        for (const [dx, dy] of parts) out.wander.add(`${x + dx},${y + dy}`);
      }
      continue;
    }
    // A pattern, walked step by step; a blocked step is not taken.
    let x = o.x;
    let y = o.y;
    let status = 0;
    for (const [dx, dy] of parts) out.paced.add(`${x + dx},${y + dy}`);
    for (let i = 0; i < PATTERN_STEPS; i++) {
      const [s, dir] = patternStep(m.pattern, status);
      status = s;
      if (dir === 0) continue;
      const nx = x + DX[dir]!;
      const ny = y + DY[dir]!;
      if (!fits(parts, nx, ny)) continue;
      const k =
        x < nx || (x === nx && y < ny)
          ? `${x},${y},${nx},${ny}`
          : `${nx},${ny},${x},${y}`;
      if (!stepSeen.has(k)) {
        stepSeen.add(k);
        out.steps.push([x, y, nx, ny]);
      }
      x = nx;
      y = ny;
      for (const [dx, dy] of parts) out.paced.add(`${x + dx},${y + dy}`);
    }
  }
  return out;
}
