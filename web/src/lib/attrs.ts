// Reading an object's attributes: its own value, else its arch's, as the
// server does when it loads a map (an object starts as a copy of its arch
// and the map's lines override what they name).

import type { ArchIndex, ArchInfo, ObjectView } from "./api";

/** An object's own value for `key` (trimmed), or `undefined` if not set. */
export function ownAttr(o: ObjectView, key: string): string | undefined {
  return o.attrs.find(([k]) => k === key)?.[1]?.trim();
}

/** The number a C `atoi` reads at the start of `v` (`1.0` is 1, `x` is 0). */
export function atoi(v: string | undefined): number | undefined {
  if (v === undefined) return undefined;
  const m = /^\s*([-+]?\d+)/.exec(v);
  return m ? Number(m[1]) : 0;
}

const flagText = (b: boolean | undefined) => (b ? "1" : undefined);
const numText = (n: number | undefined) =>
  n === undefined ? undefined : String(n);

/**
 * The attributes the arch index knows, by their name in an arch file. Its
 * flags are `true` only when set, and its numbers are left out when 0, so
 * an arch without a value here has the server's default.
 */
const FROM_ARCH: Record<string, (a: ArchInfo) => string | undefined> = {
  face: (a) => a.face,
  animation: (a) => a.animation,
  is_floor: (a) => flagText(a.is_floor),
  blocksview: (a) => flagText(a.blocksview),
  smoothlevel: (a) => numText(a.smoothlevel),
  type: (a) => numText(a.type),
  alive: (a) => flagText(a.alive),
  no_pick: (a) => flagText(a.no_pick),
  weight: (a) => numText(a.weight),
  randomitems: (a) => a.randomitems,
  monster: (a) => flagText(a.monster),
  generator: (a) => flagText(a.generator),
  exp: (a) => numText(a.exp),
  glow_radius: (a) => numText(a.glow_radius),
  other_arch: (a) => a.other_arch,
  attack_movement: (a) => numText(a.attack_movement),
  stand_still: (a) => flagText(a.stand_still),
  random_movement: (a) => flagText(a.random_movement),
  level: (a) => numText(a.level),
  can_roll: (a) => flagText(a.rolls),
  invisible: (a) => flagText(a.invisible),
  slaying: (a) => a.slaying,
  move_type: (a) => a.move_type,
  move_block: (a) => a.move_block,
  move_allow: (a) => a.move_allow,
  // Kept only for exits and teleporters (their destination).
  hp: (a) => numText(a.dest?.[0]),
  sp: (a) => numText(a.dest?.[1]),
  speed: (a) => a.anim?.speed,
  anim_speed: (a) => numText(a.anim?.anim_speed),
  is_animated: (a) => flagText(a.anim?.animated),
  client_anim_sync: (a) => flagText(a.anim?.client_sync),
  client_anim_random: (a) => flagText(a.anim?.client_random),
  direction: (a) => numText(a.anim?.direction),
};

/**
 * The arch's value for `key`, when the arch index has it. Attributes it
 * does not carry are `undefined`, as are those the arch does not set.
 */
export function archAttr(
  arch: string,
  key: string,
  index: ArchIndex | null,
): string | undefined {
  const info = index?.arches[arch];
  return info ? FROM_ARCH[key]?.(info) : undefined;
}

/** An object's value for `key`: its own, else its arch's. */
export function attrOf(
  o: ObjectView,
  key: string,
  index: ArchIndex | null,
): string | undefined {
  return ownAttr(o, key) ?? archAttr(o.arch, key, index);
}

/**
 * An object's whole-number value for `key`, its own else its arch's, read
 * as the server reads it (`atoi`); `undefined` when neither sets it.
 */
export function intAttrOf(
  o: ObjectView,
  key: string,
  index: ArchIndex | null,
): number | undefined {
  return atoi(attrOf(o, key, index));
}

/** Whether an object has flag `key` set (not 0), its own else its arch's. */
export function flagOf(
  o: ObjectView,
  key: string,
  index: ArchIndex | null,
): boolean {
  return (intAttrOf(o, key, index) ?? 0) !== 0;
}
