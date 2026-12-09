// The map overviews beside the tile list: its connections, its exits, its
// monsters and its locks and keys, each a list of objects to go to.

import type { ArchIndex, MapView, ObjectView } from "./api";
import { T, connectionRole, isAlive } from "./checks";
import { exitOf, type Exit } from "./exits";

/** One object in an overview: where it is and what to say about it. */
export interface Entry {
  /** The object's index in `map.objects`. */
  object: number;
  x: number;
  y: number;
  /** Its arch, with its name when it has one of its own. */
  label: string;
  /** What else to say: "sets it off", "→ maps/a (1, 2)", "level 4". */
  detail: string;
}

export interface Connection {
  value: string;
  entries: Entry[];
  /** Nothing sets it off, or it works nothing. */
  broken: boolean;
}

function attr(o: ObjectView, key: string): string | undefined {
  return o.attrs.find(([k]) => k === key)?.[1]?.trim();
}

function labelOf(o: ObjectView): string {
  const name = attr(o, "name");
  return name && name !== o.arch ? `${o.arch} “${name}”` : o.arch;
}

const ROLE = {
  source: "sets it off",
  sink: "is worked by it",
  other: "shares it",
} as const;

/** The map's `connected` values, in number order, with what shares each. */
export function connections(
  map: MapView,
  index: ArchIndex | null,
): Connection[] {
  const by = new Map<string, { e: Entry; role: string }[]>();
  map.objects.forEach((o, i) => {
    const c = attr(o, "connected");
    if (!c) return;
    const role = connectionRole(
      Number(attr(o, "type") ?? index?.arches[o.arch]?.type ?? 0),
    );
    const list = by.get(c) ?? [];
    list.push({
      e: { object: i, x: o.x, y: o.y, label: labelOf(o), detail: ROLE[role] },
      role,
    });
    by.set(c, list);
  });
  const num = (v: string) => (/^-?\d+$/.test(v) ? Number(v) : Infinity);
  return [...by]
    .sort(([a], [b]) => num(a) - num(b) || a.localeCompare(b))
    .map(([value, list]) => ({
      value,
      // Those that set it off first.
      entries: [
        ...list.filter((l) => l.role === "source"),
        ...list.filter((l) => l.role !== "source"),
      ].map((l) => l.e),
      broken:
        !list.some((l) => l.role === "source") ||
        list.every((l) => l.role === "source"),
    }));
}

/** Where an exit leads, in words. */
export function exitText(exit: Exit): string {
  switch (exit.kind) {
    case "here":
      return `→ ${exit.x}, ${exit.y} on this map`;
    case "map":
      return exit.x === undefined
        ? `→ ${exit.path} (its entry point)`
        : `→ ${exit.path} (${exit.x}, ${exit.y})`;
    case "random":
      return (
        `→ ${randomText(exit)}` +
        (exit.final ? `, ending at ${exit.final}` : "")
      );
    case "elsewhere":
      return `→ ${exit.target}`;
  }
}

/** A random map in words: "a random map (onion, 28 × 28, 13 levels)". */
export function randomText(exit: Extract<Exit, { kind: "random" }>): string {
  const get = (k: string) => exit.settings.find(([key]) => key === k)?.[1];
  const size =
    get("xsize") && get("ysize") ? `${get("xsize")} × ${get("ysize")}` : "";
  const depth = get("dungeon_depth");
  const bits = [
    get("layoutstyle"),
    size,
    depth ? `${depth} levels` : "",
  ].filter(Boolean);
  return `a random map${bits.length ? ` (${bits.join(", ")})` : ""}`;
}

/** The map's exits and teleporters, in map order, with where they lead. */
export function exits(
  map: MapView,
  index: ArchIndex | null,
  path: string | undefined,
): (Entry & { exit: Exit })[] {
  const out: (Entry & { exit: Exit })[] = [];
  map.objects.forEach((o, i) => {
    const exit = exitOf(o, index, path, map);
    if (exit)
      out.push({
        object: i,
        x: o.x,
        y: o.y,
        label: labelOf(o),
        detail: exitText(exit),
        exit,
      });
  });
  return out;
}

/** The map's monsters and other living things, with their level. */
export function monsters(map: MapView, index: ArchIndex | null): Entry[] {
  const out: Entry[] = [];
  map.objects.forEach((o, i) => {
    if (!isAlive(o, index)) return;
    const level = attr(o, "level");
    const items = o.inventory?.length ?? 0;
    out.push({
      object: i,
      x: o.x,
      y: o.y,
      label: labelOf(o),
      detail: [level ? `level ${level}` : "", items ? `carries ${items}` : ""]
        .filter(Boolean)
        .join(", "),
    });
  });
  return out;
}

/** The types of locks and keys, and what to call them. */
const LOCKS: Record<number, string> = {
  [T.LOCKED_DOOR]: "locked door",
  [T.SPECIAL_KEY]: "key",
  [T.ALTAR]: "altar",
  [T.ALTAR_TRIGGER]: "altar",
  [T.MARKER]: "marker",
  [T.TRIGGER_MARKER]: "marker",
  [T.INVENTORY_CHECKER]: "inventory checker",
  122: "container",
};

/**
 * Locked doors, keys, altars, markers, inventory checkers and containers
 * (those with a key string), and keys inside other objects; sorted by key
 * string, so a door and its key come together.
 */
export function locks(map: MapView, index: ArchIndex | null): Entry[] {
  const out: (Entry & { key: string })[] = [];
  const typeOf = (o: ObjectView) =>
    Number(attr(o, "type") ?? index?.arches[o.arch]?.type ?? 0);
  const visit = (
    o: ObjectView,
    i: number,
    x: number,
    y: number,
    inside?: string,
  ) => {
    const kind = LOCKS[typeOf(o)];
    // An object that sets no slaying has its arch's.
    const key = attr(o, "slaying") ?? index?.arches[o.arch]?.slaying ?? "";
    if (kind && (kind !== "container" || key))
      out.push({
        object: i,
        x,
        y,
        key,
        label: labelOf(o),
        detail:
          `${kind}, ${key ? `key string “${key}”` : "no key string"}` +
          (inside ? `, inside ${inside}` : ""),
      });
    for (const it of o.inventory ?? [])
      visit(it, i, x, y, inside ?? labelOf(o));
  };
  map.objects.forEach((o, i) => visit(o, i, o.x, o.y));
  return out
    .map((e, n) => ({ e, n }))
    .sort((a, b) => a.e.key.localeCompare(b.e.key) || a.n - b.n)
    .map(({ e }) => {
      const { key: _key, ...rest } = e;
      return rest;
    });
}
