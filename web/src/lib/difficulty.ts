// A map's difficulty worked out from its monsters, the way the Crossfire
// server does when a map's `difficulty` is 0 or missing
// (server/common/map.cpp, calculate_difficulty): the experience of the
// monsters and generators on the map, generators counted with what they
// make, raised to the power 1.75 and spread over the map's tiles, looked
// up in the experience table (server/lib/config/exp_table).

import type { ArchIndex } from "./api";
import type { MapDocument, MapObject } from "./mapdoc";

/**
 * The experience needed for levels 1 to 24 (the server's `levels[1..24]`);
 * a map past the last one is difficulty 25.
 */
const LEVEL_EXP = [
  0, 2000, 4000, 8000, 16000, 32000, 64000, 125000, 250000, 500000, 900000,
  1400000, 2000000, 2600000, 3300000, 4100000, 4900000, 5700000, 6600000,
  7500000, 8500000, 9500000, 10600000, 11800000,
];

function value(o: MapObject, key: string): string | undefined {
  return o.view.attrs.find(([k]) => k === key)?.[1]?.trim();
}

function int(v: string | undefined): number | undefined {
  if (v === undefined) return undefined;
  const n = parseInt(v, 10);
  return Number.isNaN(n) ? 0 : n;
}

function flag(o: MapObject, key: string, arch: boolean | undefined): boolean {
  const v = value(o, key);
  return v === undefined ? !!arch : int(v) !== 0;
}

/** The difficulty the server gives map `doc`, from its monsters. */
export function suggestedDifficulty(
  doc: MapDocument,
  index: ArchIndex | null,
): { difficulty: number; exp: number } {
  const view = doc.view();
  let exp = 0;
  // Objects on the map, not in others' inventories; a big monster's
  // other parts do not count.
  for (const o of doc.objects()) {
    const a = index?.arches[o.arch];
    const own = int(value(o, "exp")) ?? a?.exp ?? 0;
    if (flag(o, "monster", a?.monster)) exp += own;
    if (flag(o, "generator", a?.generator)) {
      exp += own;
      const made = value(o, "other_arch") ?? a?.other_arch;
      if (made) {
        const madeExp = index?.arches[made]?.exp ?? 0;
        // On average a generator makes half of its limit.
        const limit = int(value(o, "generator_limit")) ?? 0;
        exp +=
          !limit || limit >= 16 ? madeExp * 8 : madeExp * Math.trunc(limit / 2);
      }
    }
  }
  const perTile = Math.trunc(
    Math.pow(exp, 1.75) / (view.width * view.height + 1),
  );
  const at = LEVEL_EXP.findIndex((need) => perTile <= need);
  return { difficulty: at < 0 ? 25 : at + 1, exp };
}
