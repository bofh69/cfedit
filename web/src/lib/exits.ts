// Where exits and teleporters lead, worked out the way the Crossfire
// server does it (server/server.cpp enter_exit, types/teleporter).

import type { ArchIndex, MapView, ObjectView } from "./api";

/** Object types that move whoever uses them. */
export const EXIT = 66;
export const TELEPORTER = 41;

export type Exit =
  /** A tile on the same map. */
  | { kind: "here"; x: number; y: number }
  /** Another map; `x` and `y` are missing when it uses its entry point. */
  | { kind: "map"; path: string; x?: number; y?: number }
  /**
   * A random map (`slaying /!`), made from the settings in the exit's
   * `msg`; `final` is the map its last level leads to, if it names one.
   */
  | { kind: "random"; settings: [string, string][]; final?: string }
  /** A per-player map, or a path outside the repository. */
  | { kind: "elsewhere"; target: string };

/** A random map's settings: the `key value` lines of the exit's `msg`. */
export function randomSettings(msg: string | undefined): [string, string][] {
  return (msg ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const i = l.search(/\s/);
      return i < 0 ? [l, ""] : [l.slice(0, i), l.slice(i + 1).trim()];
    });
}

function attr(o: ObjectView, key: string): string | undefined {
  return o.attrs.find(([k]) => k === key)?.[1]?.trim();
}

function intAttr(o: ObjectView, key: string): number | undefined {
  const v = attr(o, key);
  return v === undefined || !/^-?\d+$/.test(v) ? undefined : Number(v);
}

/** The object's type: its own `type` attribute, else its arch's. */
export function objectType(o: ObjectView, index: ArchIndex | null): number {
  return intAttr(o, "type") ?? index?.arches[o.arch]?.type ?? 0;
}

/**
 * Resolves an exit path the way the server does: `/a/b` from the maps
 * root, anything else from the current map's directory. The first segment
 * of `current` is the repository's mount, which is the maps root. Returns
 * `null` for paths that leave the root.
 */
export function resolveMapPath(current: string, target: string): string | null {
  const parts = current.split("/");
  const mount = parts[0]!;
  const base = target.startsWith("/") ? [] : parts.slice(1, -1);
  for (const seg of target.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (base.length === 0) return null;
      base.pop();
    } else base.push(seg);
  }
  return base.length ? [mount, ...base].join("/") : null;
}

/**
 * Where an object leads, or `null` when it is not an exit or teleporter
 * or leads nowhere. `path` is the map's own path, `map` its contents (for
 * the entry point of exits back into it).
 */
export function exitOf(
  o: ObjectView,
  index: ArchIndex | null,
  path: string | undefined,
  map: MapView,
): Exit | null {
  const type = objectType(o, index);
  if (type !== EXIT && type !== TELEPORTER) return null;
  // An object that sets no slaying has its arch's.
  const slaying = attr(o, "slaying") ?? index?.arches[o.arch]?.slaying;
  // Unset coordinates come from the arch; most exit arches say -1 -1.
  const dest = index?.arches[o.arch]?.dest;
  const hp = intAttr(o, "hp") ?? dest?.[0];
  const sp = intAttr(o, "sp") ?? dest?.[1];
  if (!slaying) {
    // A teleporter without a path moves things on its own map; an exit
    // without one is closed.
    if (type !== TELEPORTER || (!hp && !sp)) return null;
    return { kind: "here", x: hp ?? 0, y: sp ?? 0 };
  }
  // `/!` makes a random map from the settings in `msg`.
  if (slaying.startsWith("/!")) {
    const settings = randomSettings(o.msg);
    const f = settings.find(([k]) => k === "final_map")?.[1];
    const final = f && path ? resolveMapPath(path, f) : null;
    return final
      ? { kind: "random", settings, final }
      : { kind: "random", settings };
  }
  // Old `/random/` paths, and `~` ones (per player), lead nowhere here.
  if (slaying.startsWith("/random/") || slaying.startsWith("~") || !path)
    return { kind: "elsewhere", target: slaying };
  const target = resolveMapPath(path, slaying);
  if (!target) return { kind: "elsewhere", target: slaying };
  const entry = (hp ?? 0) === -1 && (sp ?? 0) === -1;
  if (target === path) {
    if (!entry) return { kind: "here", x: hp ?? 0, y: sp ?? 0 };
    const h = (k: string) =>
      Number(map.header.find(([key]) => key === k)?.[1] ?? 0) || 0;
    return { kind: "here", x: h("enter_x"), y: h("enter_y") };
  }
  return entry
    ? { kind: "map", path: target }
    : { kind: "map", path: target, x: hp ?? 0, y: sp ?? 0 };
}

/** A same-map link from an exit's tile to its destination. */
export interface Link {
  from: { x: number; y: number };
  to: { x: number; y: number };
}

/** The exits on one tile, with where each leads. */
export function exitsOn(
  stack: ObjectView[],
  index: ArchIndex | null,
  path: string | undefined,
  map: MapView,
): { object: ObjectView; exit: Exit }[] {
  const out: { object: ObjectView; exit: Exit }[] = [];
  for (const o of stack) {
    const exit = exitOf(o, index, path, map);
    if (exit) out.push({ object: o, exit });
  }
  return out;
}
