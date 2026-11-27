// Checks of a map, as Gridarta's validators do: what would not work in
// the game, or is very likely a mistake. Run after every edit (and on
// save) by the map editor, which lists the problems and marks their tiles.

import type { ArchIndex, FaceIndex, MapView, ObjectView } from "./api";
import { EXIT, TELEPORTER, objectType, resolveMapPath } from "./exits";

/** Object types, as the server numbers them (typeschema.json). */
export const T = {
  TRAP: 155,
  PEDESTAL: 17,
  ALTAR: 18,
  LOCKED_DOOR: 20,
  SPECIAL_KEY: 21,
  TIMED_GATE: 26,
  HANDLE_TRIGGER: 27,
  MAGIC_EAR: 29,
  BUTTON_TRIGGER: 30,
  ALTAR_TRIGGER: 31,
  CREATOR: 42,
  DETECTOR: 51,
  TRIGGER_MARKER: 52,
  MARKER: 55,
  MAGIC_WALL: 62,
  INVENTORY_CHECKER: 64,
  MOOD_FLOOR: 65,
  DUPLICATOR: 83,
  GATE: 91,
  BUTTON: 92,
  HANDLE: 93,
  PIT: 94,
  SIGN: 98,
} as const;

/** Types that set off a connection: buttons, levers, altars, checkers. */
const SOURCES = new Set<number>([
  T.TRAP,
  T.PEDESTAL,
  T.ALTAR,
  T.HANDLE_TRIGGER,
  T.MAGIC_EAR,
  T.BUTTON_TRIGGER,
  T.ALTAR_TRIGGER,
  T.DETECTOR,
  T.TRIGGER_MARKER,
  T.MARKER,
  T.INVENTORY_CHECKER,
  T.BUTTON,
  T.HANDLE,
]);

/** Types that a connection works: gates, creators, pits, magic mouths. */
const SINKS = new Set<number>([
  T.TIMED_GATE,
  TELEPORTER,
  T.CREATOR,
  T.MAGIC_WALL,
  T.MOOD_FLOOR,
  T.DUPLICATOR,
  T.GATE,
  T.PIT,
  T.SIGN,
]);

/** Types whose `slaying` is the key string or item that works them. */
const NEEDS_SLAYING: Record<number, string> = {
  [T.LOCKED_DOOR]: "the key string of the special key that opens it",
  [T.SPECIAL_KEY]: "the key string of the door it opens",
  [T.ALTAR]: "the item to be sacrificed",
  [T.ALTAR_TRIGGER]: "the item to be sacrificed",
};

/** The key string the arches come with, meant to be replaced. */
const DEFAULT_KEY = "set_individual_value";

export interface Problem {
  /** Where: the map tile, and the object (its index in `map.objects`). */
  x: number;
  y: number;
  /** The object on the map (an index into `objects`), if it is about one. */
  object?: number;
  /** The inventory item inside that object, as a path of indexes. */
  item?: number[];
  /** An error does not work in the game; a warning is likely a mistake. */
  level: "error" | "warning";
  message: string;
}

export interface CheckContext {
  index: ArchIndex | null;
  faces: FaceIndex | null;
  /** The map's own path, for resolving exits and tile paths. */
  path: string;
  /**
   * Whether a map exists; `undefined` while not known yet (not checked).
   * `wanted` collects the paths asked about, to look up and check again.
   */
  exists: (path: string) => boolean | undefined;
}

function attr(o: ObjectView, key: string): string | undefined {
  return o.attrs.find(([k]) => k === key)?.[1]?.trim();
}

/**
 * The problems with a map, in order of the objects (map-wide ones first).
 * Also returns the map paths it would like to know exist.
 */
export function checkMap(
  map: MapView,
  ctx: CheckContext,
): { problems: Problem[]; wanted: string[] } {
  const problems: Problem[] = [];
  const wanted = new Set<string>();
  const exists = (p: string) => {
    const ok = ctx.exists(p);
    if (ok === undefined) wanted.add(p);
    return ok;
  };
  const header = (k: string) => map.header.find(([key]) => key === k)?.[1];

  // ── The map's header ──────────────────────────────────────────────
  const at0 = { x: 0, y: 0 };
  const difficulty = header("difficulty");
  if (difficulty !== undefined && !/^\d+$/.test(difficulty.trim()))
    problems.push({
      ...at0,
      level: "error",
      message: `The difficulty is not a whole number of 0 or more: “${difficulty}”.`,
    });
  const ex = header("enter_x");
  const ey = header("enter_y");
  if (ex !== undefined || ey !== undefined) {
    const x = Number(ex ?? 0);
    const y = Number(ey ?? 0);
    if (
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      x < 0 ||
      y < 0 ||
      x >= map.width ||
      y >= map.height
    )
      problems.push({
        ...at0,
        level: "error",
        message: `The entry point (${ex ?? 0}, ${ey ?? 0}) is off the map.`,
      });
  }
  for (let n = 1; n <= 4; n++) {
    const t = header(`tile_path_${n}`)?.trim();
    if (!t) continue;
    const p = resolveMapPath(ctx.path, t);
    if (!p)
      problems.push({
        ...at0,
        level: "error",
        message: `tile_path_${n} “${t}” leads out of the maps.`,
      });
    else if (exists(p) === false)
      problems.push({
        ...at0,
        level: "error",
        message: `tile_path_${n}: there is no map ${p}.`,
      });
  }

  // ── Each object, and what is inside it ────────────────────────────
  /** connected value → sources and sinks, with where they are. */
  const wires = new Map<
    string,
    { sources: Problem[]; sinks: Problem[]; others: Problem[] }
  >();

  const visit = (o: ObjectView, where: Omit<Problem, "level" | "message">) => {
    const say = (level: Problem["level"], message: string) =>
      problems.push({ ...where, level, message });
    const name = o.arch;
    if (ctx.index && !ctx.index.arches[o.arch]) {
      say("error", `There is no arch called “${o.arch}”.`);
      return;
    }
    if (ctx.faces) {
      const face = attr(o, "face");
      if (face && !(face in ctx.faces.faces))
        say("error", `${name}: there is no face called “${face}”.`);
      const anim = attr(o, "animation");
      if (anim && anim !== "NONE" && !(anim in ctx.faces.animations))
        say("error", `${name}: there is no animation called “${anim}”.`);
    }
    const type = objectType(o, ctx.index);
    const slaying = attr(o, "slaying");

    if (type === EXIT || type === TELEPORTER) {
      if (!slaying) {
        if (type === EXIT)
          say("warning", `${name}: the exit leads nowhere (no slaying).`);
      } else if (
        !slaying.startsWith("/!") &&
        !slaying.startsWith("/random/") &&
        !slaying.startsWith("~")
      ) {
        if (!slaying.startsWith("/"))
          say(
            "warning",
            `${name}: the exit path “${slaying}” is not absolute (start it with /).`,
          );
        const p = resolveMapPath(ctx.path, slaying);
        if (!p) say("error", `${name}: “${slaying}” leads out of the maps.`);
        else if (exists(p) === false)
          say(
            "error",
            `${name}: the exit leads to ${p}, which does not exist.`,
          );
      }
    }

    const why = NEEDS_SLAYING[type];
    if (why && !slaying)
      say("warning", `${name}: slaying is not set; it should be ${why}.`);
    else if (why && slaying === DEFAULT_KEY)
      say(
        "warning",
        `${name}: slaying is still “${DEFAULT_KEY}”; set a key string of its own.`,
      );

    if ((o.inventory?.length ?? 0) > 0 && attr(o, "carrying") !== undefined)
      say(
        "warning",
        `${name}: carrying is set, but the server works it out from the inventory.`,
      );

    const c = attr(o, "connected");
    if (c && where.item === undefined) {
      const w = wires.get(c) ?? { sources: [], sinks: [], others: [] };
      const p: Problem = { ...where, level: "warning", message: "" };
      if (SOURCES.has(type)) w.sources.push(p);
      else if (SINKS.has(type)) w.sinks.push(p);
      else w.others.push(p);
      wires.set(c, w);
    } else if (c && where.item !== undefined)
      say(
        "warning",
        `${name}: connected ${c} inside another object does nothing.`,
      );

    o.inventory?.forEach((it, i) =>
      visit(it, { ...where, item: [...(where.item ?? []), i] }),
    );
  };

  map.objects.forEach((o, i) => visit(o, { x: o.x, y: o.y, object: i }));

  // ── Connections ───────────────────────────────────────────────────
  for (const [c, w] of [...wires].sort(([a], [b]) => a.localeCompare(b))) {
    if (w.sources.length === 0 && w.sinks.length + w.others.length > 0)
      for (const p of [...w.sinks, ...w.others])
        problems.push({
          ...p,
          message: `Connection ${c} has nothing that sets it off (no button, lever, altar or checker).`,
        });
    else if (w.sinks.length === 0 && w.others.length === 0)
      for (const p of w.sources)
        problems.push({
          ...p,
          message: `Connection ${c} works nothing (no gate, creator, pit or the like).`,
        });
  }

  return { problems, wanted: [...wanted] };
}
