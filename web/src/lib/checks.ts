// Checks of a map, as Gridarta's validators do: what would not work in
// the game, or is very likely a mistake. Run after every edit (and on
// save) by the map editor, which lists the problems and marks their tiles.

import type { ArchIndex, FaceIndex, MapView, ObjectView } from "./api";
import {
  EXIT,
  TELEPORTER,
  exitOf,
  objectType,
  randomSettings,
  resolveMapPath,
} from "./exits";
import { MOVES, type TypeSchema } from "./typeschema";
import {
  entryTiles,
  isWall,
  reachable,
  unreachableAreas,
  type Tile,
} from "./reach";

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

/** What an object of `type` does with its connection. */
export function connectionRole(type: number): "source" | "sink" | "other" {
  return SOURCES.has(type) ? "source" : SINKS.has(type) ? "sink" : "other";
}

/** Types whose `slaying` is the key string or item that works them. */
const NEEDS_SLAYING: Record<number, string> = {
  [T.LOCKED_DOOR]: "the key string of the special key that opens it",
  [T.SPECIAL_KEY]: "the key string of the door it opens",
  [T.ALTAR]: "the item to be sacrificed",
  [T.ALTAR_TRIGGER]: "the item to be sacrificed",
};

/**
 * How the key strings the arches come with start (`set_individual_value`,
 * `set_individual_value_key`, …): meant to be replaced.
 */
const DEFAULT_KEY = "set_individual_value";

/**
 * Arches that map objects often use without a `slaying` of their own, on
 * purpose, taking what the arch sets (counted over crossfire-maps: in 37
 * to 52 maps each). Each has a check of its own, off unless turned on.
 */
export const COMMON_INHERITED = [
  "altar",
  "altar_trigger",
  "goldfloor",
] as const;

/**
 * The kinds of checks, each of which can be turned off: a short label, and
 * a hint saying what each finds (shown as the label's tooltip).
 */
export const CHECKS = [
  {
    id: "arches",
    label: "Arches, faces and animations that do not exist",
    hint: "An object whose arch is not in the arch repository, or whose face or animation is not there.",
  },
  {
    id: "header",
    label: "Map header: difficulty, entry point, tile paths",
    hint: "A difficulty that is not a whole number; an entry point off the map or blocked by a wall; a tile_path that leads out of the maps or to a map that does not exist.",
  },
  {
    id: "exits",
    label: "Exits to maps that do not exist, random map settings",
    hint: "An exit with no destination (no slaying); one that sets no slaying and leads where its arch says; a path that leads out of the maps or to a map that does not exist; for random maps (slaying /!), no settings, unknown or repeated settings, numbers that are not numbers, styles that do not exist, and final_map or final_exit_archetype that do not exist.",
  },
  {
    id: "relative-exits",
    label: "Exit paths that are not absolute",
    hint: "An exit path that does not start with /. The server reads it from the map's own folder, which breaks when the map is moved or copied.",
  },
  {
    id: "blocked-exits",
    label: "Exits no one can step on or that lead onto walls",
    hint: "An exit that blocks walking itself, or shares its tile with a wall (for a big exit, such as a building: every part that can be stepped on); an exit or teleporter that leads to a tile, on this map or another, that is off the map or has a wall on it.",
  },
  {
    id: "unreachable",
    label: "Areas no one can reach",
    hint: "Tiles with a monster, an item, an exit or a chest that no one can walk to from the entry point, an exit into the map from another map, an edge the map is tiled on, an exit on the map, or a ship on the map (which can be left anywhere it sails). Doors, gates, boulders and monsters do not wall anything in; areas with connected machinery are left out.",
  },
  {
    id: "levels",
    label: "Monsters far above the map's difficulty",
    hint: "A monster, or a generator making monsters, of more than twice the map's difficulty and five levels more. Friendly and unaggressive monsters, and those no one can reach, are left out.",
  },
  {
    id: "monsters",
    label: "More than one monster on a tile",
    hint: "A monster on a tile that already has one.",
  },
  {
    id: "keys",
    label: "Keys, locked doors and altars without a key string",
    hint: "A special key, locked door or altar whose slaying is not set, or is still set_individual_value…; one that sets no slaying and takes its arch's, said with what it takes (the common altar arches have checks of their own).",
  },
  {
    id: "connections",
    label: "Connections that set off or work nothing",
    hint: "A connection with nothing that sets it off (no button, lever, altar or checker), or that works nothing (no gate, creator, pit or the like); connected on an item that can be picked up, or on an object inside another one.",
  },
  {
    id: "placement",
    label: "Objects where they do nothing",
    hint: "A spell, event connector or disease on the map, where it only works inside another object; an exit, gate, button, lever, pit, floor, shop floor or the like inside another object, where it does nothing (except in a creator).",
  },
  {
    id: "values",
    label: "Values of the wrong kind",
    hint: "An attribute whose value is not the kind the type schema says: not a whole number, not a number, not 0 or 1, unknown bits, or a movement type that does not exist; carrying set on an object with an inventory.",
  },
  {
    id: "ranges",
    label: "Numbers the server cannot keep",
    hint: "A whole number too big or too small for the field the server keeps it in, such as Str above 127 or dam above 32767: the server loads it as another number (dam 999999 as 16959).",
  },
  {
    id: "inherited-altar",
    label: "altar without a slaying of its own",
    hint: "An altar that sets no slaying takes what its arch sets (food). Many maps rely on that, so this is off unless turned on.",
    off: true,
  },
  {
    id: "inherited-altar_trigger",
    label: "altar_trigger without a slaying of its own",
    hint: "An altar_trigger that sets no slaying takes what its arch sets (food), such as food made by a creator to work a machine. Many maps rely on that, so this is off unless turned on.",
    off: true,
  },
  {
    id: "inherited-goldfloor",
    label: "goldfloor without a slaying of its own",
    hint: "A goldfloor (an altar) that sets no slaying takes what its arch sets (gold coins). Many maps rely on that, so this is off unless turned on.",
    off: true,
  },
  {
    id: "dialogue",
    label: "NPC @match dialogue syntax",
    hint: "In an NPC's or magic ear's message: @match with nothing to match or an empty choice, @reply or @question before any @match or without a word and text, an unknown @ keyword, and text before the first @match, which is never said.",
  },
] as const;

export type CheckId = (typeof CHECKS)[number]["id"];

/** The checks that are off unless turned on. */
export const DEFAULT_OFF: ReadonlySet<string> = new Set(
  CHECKS.filter((c) => "off" in c).map((c) => c.id),
);

export interface Problem {
  /** Which check found it. */
  check: CheckId;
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
  /** The object type schema, for the kinds of values; optional. */
  schema?: TypeSchema | null;
  /**
   * The random map styles: every file and folder under `maps/styles`,
   * relative to it ("floorstyles/lightdirt"). Unknown when missing.
   */
  styles?: ReadonlySet<string> | null;
  /**
   * The tiles exits on other maps lead to (not to the entry point), for
   * finding areas no one can reach; that check is left out without them.
   */
  entrances?: readonly Tile[] | null;
  /**
   * Another map, for the tiles exits lead to there: `undefined` while not
   * known yet (`wantedMaps` collects those, to read and check again),
   * `null` when it cannot be read. Without it, only exits to tiles on this
   * map are followed.
   */
  otherMap?: (path: string) => MapView | null | undefined;
  /**
   * Checks turned off: their problems are left out. Without it, those off
   * unless turned on (DEFAULT_OFF).
   */
  off?: ReadonlySet<string>;
}

/**
 * Whether a monster of `level` is far too strong for a map of
 * `difficulty`: more than twice the difficulty and five levels more.
 */
export function farAboveDifficulty(level: number, difficulty: number) {
  return difficulty > 0 && level > 2 * difficulty + 5;
}

/** The random map settings the server reads, and what kind each is. */
export const RANDOM_SETTINGS: Record<
  string,
  "int" | "float" | "text" | "map" | "style"
> = {
  layoutstyle: "text",
  layoutoptions1: "int",
  layoutoptions2: "int",
  layoutoptions3: "int",
  xsize: "int",
  ysize: "int",
  expand2x: "int",
  symmetry: "int",
  orientation: "int",
  floorstyle: "style",
  wallstyle: "text",
  wall_name: "text",
  doorstyle: "style",
  decorstyle: "style",
  decoroptions: "int",
  exitstyle: "style",
  exitoptions: "int",
  monsterstyle: "style",
  treasurestyle: "style",
  treasureoptions: "int",
  cheststyle: "style",
  trapstyle: "style",
  dungeon_level: "int",
  dungeon_depth: "int",
  dungeon_name: "text",
  difficulty: "int",
  difficulty_given: "int",
  difficulty_increase: "float",
  darkness: "int",
  outdoor: "int",
  random_seed: "int",
  origin_map: "map",
  origin_x: "int",
  origin_y: "int",
  final_map: "map",
  final_exit_archetype: "text",
  exit_on_final_map: "text",
  multiple_floors: "int",
};

/** Where each style setting's styles are, under `maps/styles`. */
export const STYLE_DIRS: Record<string, string[]> = {
  floorstyle: ["floorstyles"],
  doorstyle: ["doorstyles", "doorstyles/hdoors", "doorstyles/vdoors"],
  decorstyle: ["decorstyles"],
  exitstyle: ["exitstyles/up", "exitstyles/down"],
  monsterstyle: ["monsterstyles"],
  treasurestyle: ["treasurestyles"],
  cheststyle: ["cheststyles"],
  trapstyle: ["trapstyles"],
};

/**
 * Problems with a random map's settings (the `msg` of a `/!` exit), and
 * the maps whose existence is not known yet.
 */
export function randomMapProblems(
  msg: string | undefined,
  ctx: Pick<CheckContext, "path" | "exists" | "styles" | "index">,
): { problems: [Problem["level"], string][]; wanted: string[] } {
  const out: [Problem["level"], string][] = [];
  const wanted: string[] = [];
  const settings = randomSettings(msg);
  if (settings.length === 0) {
    out.push([
      "error",
      "the random map has no settings: put them in its message",
    ]);
    return { problems: out, wanted };
  }
  const seen = new Set<string>();
  for (const [k, v] of settings) {
    const kind = RANDOM_SETTINGS[k];
    if (!kind) {
      out.push(["warning", `“${k}” is not a random map setting`]);
      continue;
    }
    if (seen.has(k)) out.push(["warning", `${k} is set twice`]);
    seen.add(k);
    if (kind === "int" && !/^-?\d+$/.test(v))
      out.push(["warning", `${k} “${v}” is not a whole number`]);
    else if (kind === "float" && (v === "" || !Number.isFinite(Number(v))))
      out.push(["warning", `${k} “${v}” is not a number`]);
    else if (kind === "map") {
      const p = resolveMapPath(ctx.path, v);
      if (!p) out.push(["error", `${k} “${v}” is not a map path`]);
      else {
        const ok = ctx.exists(p);
        if (ok === false) out.push(["error", `${k}: there is no map ${p}`]);
        if (ok === undefined) wanted.push(p);
      }
    } else if (kind === "style" && v && v !== "none" && ctx.styles) {
      const dirs = STYLE_DIRS[k] ?? [];
      if (!dirs.some((d) => ctx.styles!.has(`${d}/${v}`)))
        // The server then picks one of them at random.
        out.push([
          "warning",
          `${k} “${v}” is not a style in maps/styles/${dirs[0]}, so one is picked at random`,
        ]);
    }
  }
  const final = settings.find(([k]) => k === "final_exit_archetype")?.[1];
  if (final && ctx.index && !ctx.index.arches[final])
    out.push([
      "error",
      `final_exit_archetype: there is no arch called “${final}”`,
    ]);
  return { problems: out, wanted };
}

/** Types that only work inside another object (a monster, an item). */
const INSIDE_ONLY: Record<number, string> = {
  101: "a spell",
  116: "an event connector",
  158: "a disease",
};

/** Types that do nothing inside another object. */
const ON_MAP_ONLY: Record<number, string> = {
  [EXIT]: "an exit",
  [TELEPORTER]: "a teleporter",
  [T.GATE]: "a gate",
  [T.TIMED_GATE]: "a gate",
  [T.BUTTON]: "a button",
  [T.HANDLE]: "a lever",
  [T.PIT]: "a pit",
  95: "a trapdoor",
  68: "a shop floor",
  69: "a shop mat",
};

/** A creator makes copies of what is inside it: anything may be there. */
const CREATOR = 42;

const MOVE_WORDS = new Set<string>([...MOVES, "all"]);

/**
 * Why `value` is not right for a field of `kind`, or null when it is.
 * `bits` are the known bits of a `bits` field.
 */
export function badValue(
  kind: string,
  value: string,
  bits?: [number, string][],
): string | null {
  const v = value.trim();
  switch (kind) {
    case "int":
      return /^-?\d+$/.test(v) ? null : "is not a whole number";
    case "float":
      return v !== "" && Number.isFinite(Number(v)) ? null : "is not a number";
    case "bool":
      return /^-?\d+$/.test(v) ? null : "is not 0 or 1";
    case "bits": {
      if (!/^\d+$/.test(v)) return "is not a whole number of 0 or more";
      const known = (bits ?? []).reduce((a, [b]) => a + b, 0);
      // Beyond 2^31 the bit operators would wrap.
      const n = Number(v);
      return n > 0x7fffffff || (n & ~known) === 0 ? null : "has unknown bits";
    }
    case "move":
      return v
        .split(/\s+/)
        .every((w) => /^\d+$/.test(w) || MOVE_WORDS.has(w.replace(/^-/, "")))
        ? null
        : "has a movement type that does not exist";
  }
  return null;
}

/**
 * Why a whole number does not fit `range`, the values its field in the
 * server holds, or null when it does (or is not a whole number).
 */
export function outOfRange(
  value: string,
  range?: [number, number],
): string | null {
  const v = value.trim();
  if (!range || !/^-?\d+$/.test(v)) return null;
  const [lo, hi] = range;
  const n = Number(v);
  return n < lo || n > hi
    ? `is outside ${lo} to ${hi}, what the server can keep in it`
    : null;
}

/**
 * Problems with an NPC's or magic ear's dialogue in `msg`: once a line
 * starts with `@match`, the lines that start with @ must be `@match
 * <words>`, `@reply <word> <text>` or `@question <word> <text>`.
 */
export function dialogueProblems(msg: string): string[] {
  const lines = msg.split(/\r?\n/);
  if (!lines.some((l) => /^@match\b/.test(l))) return [];
  const out: string[] = [];
  let matched = false;
  let early = false;
  lines.forEach((line, i) => {
    const n = i + 1;
    const m = /^@(\w*)\s*(.*)$/.exec(line);
    if (!m) {
      if (!matched && line.trim()) early = true;
      return;
    }
    const [, word, rest] = m as unknown as [string, string, string];
    if (word === "match") {
      matched = true;
      if (!rest.trim()) out.push(`line ${n}: @match has nothing to match`);
      else if (/^\||\|$|\|\|/.test(rest.trim()))
        out.push(`line ${n}: @match has an empty choice between the |`);
    } else if (word === "reply" || word === "question") {
      if (!matched) out.push(`line ${n}: @${word} before any @match`);
      else if (!/^\S+\s+\S/.test(rest))
        out.push(`line ${n}: @${word} needs a word and then the text`);
    } else out.push(`line ${n}: @${word} is not a dialogue keyword`);
  });
  if (early) out.unshift("the text before the first @match is never said");
  return out;
}

function attr(o: ObjectView, key: string): string | undefined {
  return o.attrs.find(([k]) => k === key)?.[1]?.trim();
}

function intAttr(o: ObjectView, key: string): number | undefined {
  const v = attr(o, key);
  return v !== undefined && /^-?\d+$/.test(v) ? Number(v) : undefined;
}

/** A flag: the object's own value, else its arch's. */
function flag(o: ObjectView, key: string, fromArch: boolean | undefined) {
  const v = attr(o, key);
  return v !== undefined ? v === "1" : !!fromArch;
}

/** The walls on a map by their `"x,y"` tile, kept while the map and the
 * arch index stay the same (other maps are checked against again and
 * again). */
const wallCache = new WeakMap<
  MapView,
  { index: ArchIndex | null; walls: Map<string, ObjectView[]> }
>();

function wallsOf(
  map: MapView,
  index: ArchIndex | null,
): Map<string, ObjectView[]> {
  const had = wallCache.get(map);
  if (had && had.index === index) return had.walls;
  const walls = new Map<string, ObjectView[]>();
  for (const o of map.objects)
    if (isWall(o, index)) {
      const k = `${o.x},${o.y}`;
      const list = walls.get(k);
      if (list) list.push(o);
      else walls.set(k, [o]);
    }
  wallCache.set(map, { index, walls });
  return walls;
}

/** A wall on tile (x, y), other than `not`. */
function wallOn(
  walls: Map<string, ObjectView[]>,
  x: number,
  y: number,
  not?: ObjectView,
): ObjectView | undefined {
  return walls.get(`${x},${y}`)?.find((w) => w !== not);
}

/** Whether an object stops walking: `no_pass`, or `move_block` walk. */
export function blocksWalking(o: ObjectView, index: ArchIndex | null): boolean {
  const own = attr(o, "move_block");
  if (own !== undefined) {
    let walk = false;
    for (const t of own.split(/\s+/)) {
      if (t === "all" || t === "walk") walk = true;
      else if (t === "-all" || t === "-walk") walk = false;
    }
    if (walk) return true;
  }
  return flag(o, "no_pass", own === undefined && index?.arches[o.arch]?.blocks);
}

/** Whether something is alive: a monster, an NPC, a pet. */
export function isAlive(o: ObjectView, index: ArchIndex | null): boolean {
  return flag(o, "alive", index?.arches[o.arch]?.alive);
}

/** Whether a player could pick it up: not `no_pick`, not weightless. */
export function isPickable(o: ObjectView, index: ArchIndex | null): boolean {
  const arch = index?.arches[o.arch];
  if (flag(o, "no_pick", arch?.no_pick) || isAlive(o, index)) return false;
  const w = Number(attr(o, "weight") ?? arch?.weight ?? 0);
  return Number.isFinite(w) && w > 0;
}

/**
 * The problems with a map, in order of the objects (map-wide ones first).
 * Also returns the map paths it would like to know exist.
 */
export function checkMap(
  map: MapView,
  ctx: CheckContext,
): { problems: Problem[]; wanted: string[]; wantedMaps: string[] } {
  const problems: Problem[] = [];
  const wanted = new Set<string>();
  const wantedMaps = new Set<string>();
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
      check: "header",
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
        check: "header",
        level: "error",
        message: `The entry point (${ex ?? 0}, ${ey ?? 0}) is off the map.`,
      });
    else {
      const wall = map.objects.find(
        (o) => o.x === x && o.y === y && blocksWalking(o, ctx.index),
      );
      if (wall)
        problems.push({
          x,
          y,
          object: map.objects.indexOf(wall),
          check: "header",
          level: "warning",
          message: `The entry point (${x}, ${y}) is blocked by ${wall.arch}.`,
        });
    }
  }
  for (let n = 1; n <= 4; n++) {
    const t = header(`tile_path_${n}`)?.trim();
    if (!t) continue;
    const p = resolveMapPath(ctx.path, t);
    if (!p)
      problems.push({
        ...at0,
        check: "header",
        level: "error",
        message: `tile_path_${n} “${t}” leads out of the maps.`,
      });
    else if (exists(p) === false)
      problems.push({
        ...at0,
        check: "header",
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

  const visit = (
    o: ObjectView,
    where: Omit<Problem, "check" | "level" | "message">,
    parentType?: number,
  ) => {
    const say = (check: CheckId, level: Problem["level"], message: string) =>
      problems.push({ ...where, check, level, message });
    const name = o.arch;
    if (ctx.index && !ctx.index.arches[o.arch]) {
      say("arches", "error", `There is no arch called “${o.arch}”.`);
      return;
    }
    if (ctx.faces) {
      const face = attr(o, "face");
      if (face && !(face in ctx.faces.faces))
        say("arches", "error", `${name}: there is no face called “${face}”.`);
      const anim = attr(o, "animation");
      if (anim && anim !== "NONE" && !(anim in ctx.faces.animations))
        say(
          "arches",
          "error",
          `${name}: there is no animation called “${anim}”.`,
        );
    }
    const type = objectType(o, ctx.index);
    // Its own slaying, or else its arch's.
    const own = attr(o, "slaying");
    const inherited =
      own === undefined ? ctx.index?.arches[o.arch]?.slaying : undefined;
    const slaying = own ?? inherited;

    // Where it is: on the map, or inside another object.
    if (where.item === undefined && INSIDE_ONLY[type])
      say(
        "placement",
        "error",
        `${name} is ${INSIDE_ONLY[type]}, which only works inside another object.`,
      );
    else if (where.item !== undefined && parentType !== CREATOR) {
      const what =
        ON_MAP_ONLY[type] ??
        (ctx.index?.arches[o.arch]?.is_floor ? "a floor" : undefined);
      if (what)
        say(
          "placement",
          "warning",
          `${name} is ${what}, which does nothing inside another object.`,
        );
    }

    // The kinds of its values.
    const fields = ctx.schema?.fields;
    if (fields)
      for (const [k, v] of o.attrs) {
        const f = fields[k] ?? fields[k.toLowerCase()];
        const why = f && badValue(f.kind, v, f.bits);
        if (why) say("values", "warning", `${name}: ${k} “${v}” ${why}.`);
        const range = f && outOfRange(v, f.range);
        if (range) say("ranges", "warning", `${name}: ${k} “${v}” ${range}.`);
      }

    if (o.msg !== undefined && !slaying?.startsWith("/!"))
      for (const d of dialogueProblems(o.msg))
        say("dialogue", "warning", `${name}: in its dialogue, ${d}.`);

    if (type === EXIT && inherited !== undefined)
      say(
        "exits",
        "warning",
        `${name}: slaying is not set, so it leads to “${inherited}”, from its arch.`,
      );
    if (type === EXIT || type === TELEPORTER) {
      if (!slaying) {
        if (type === EXIT)
          say(
            "exits",
            "warning",
            `${name}: the exit leads nowhere (no slaying).`,
          );
      } else if (slaying.startsWith("/!")) {
        // A random map, made from the settings in its message.
        const r = randomMapProblems(o.msg, ctx);
        for (const [level, m] of r.problems)
          say("exits", level, `${name}: ${m}.`);
        for (const p of r.wanted) wanted.add(p);
      } else if (!slaying.startsWith("/random/") && !slaying.startsWith("~")) {
        if (!slaying.startsWith("/"))
          say(
            "relative-exits",
            "warning",
            `${name}: the exit path “${slaying}” is not absolute (start it with /).`,
          );
        const p = resolveMapPath(ctx.path, slaying);
        if (!p)
          say("exits", "error", `${name}: “${slaying}” leads out of the maps.`);
        else if (exists(p) === false)
          say(
            "exits",
            "error",
            `${name}: the exit leads to ${p}, which does not exist.`,
          );
      }
    }

    const why = NEEDS_SLAYING[type];
    if (why && !slaying)
      say(
        "keys",
        "warning",
        `${name}: slaying is not set; it should be ${why}.`,
      );
    else if (why && slaying?.startsWith(DEFAULT_KEY))
      say(
        "keys",
        "warning",
        inherited !== undefined
          ? `${name}: slaying is not set, so it is its arch's “${slaying}”; set a key string of its own.`
          : `${name}: slaying is still “${slaying}”; set a key string of its own.`,
      );
    else if (why && inherited !== undefined) {
      const common = (COMMON_INHERITED as readonly string[]).includes(o.arch);
      const altar = type === T.ALTAR || type === T.ALTAR_TRIGGER;
      say(
        common ? (`inherited-${o.arch}` as CheckId) : "keys",
        "warning",
        altar
          ? `${name}: slaying is not set, so it takes “${inherited}”, from its arch.`
          : `${name}: slaying is not set, so its key string is “${inherited}”, from its arch.`,
      );
    }

    if ((o.inventory?.length ?? 0) > 0 && attr(o, "carrying") !== undefined)
      say(
        "values",
        "warning",
        `${name}: carrying is set, but the server works it out from the inventory.`,
      );

    const c = attr(o, "connected");
    if (c && where.item === undefined) {
      const w = wires.get(c) ?? { sources: [], sinks: [], others: [] };
      const p: Problem = {
        ...where,
        check: "connections",
        level: "warning",
        message: "",
      };
      if (isPickable(o, ctx.index))
        say(
          "connections",
          "warning",
          `${name}: connected ${c} on an item that can be picked up; it stops working once taken.`,
        );
      if (SOURCES.has(type)) w.sources.push(p);
      else if (SINKS.has(type)) w.sinks.push(p);
      else w.others.push(p);
      wires.set(c, w);
    } else if (c && where.item !== undefined)
      say(
        "connections",
        "warning",
        `${name}: connected ${c} inside another object does nothing.`,
      );

    o.inventory?.forEach((it, i) =>
      visit(it, { ...where, item: [...(where.item ?? []), i] }, type),
    );
  };

  map.objects.forEach((o, i) => visit(o, { x: o.x, y: o.y, object: i }));

  // ── More than one monster on a tile ───────────────────────────────
  const living = new Map<string, number[]>();
  map.objects.forEach((o, i) => {
    if (!isAlive(o, ctx.index)) return;
    const k = `${o.x},${o.y}`;
    living.set(k, [...(living.get(k) ?? []), i]);
  });
  for (const ids of living.values())
    for (const i of ids.slice(1)) {
      const o = map.objects[i]!;
      problems.push({
        x: o.x,
        y: o.y,
        object: i,
        check: "monsters",
        level: "warning",
        message: `${o.arch}: another monster (${map.objects[ids[0]!]!.arch}) is on this tile already.`,
      });
    }

  // ── Exits that cannot be used ─────────────────────────────────────
  const walls = wallsOf(map, ctx.index);
  map.objects.forEach((o, i) => {
    const type = objectType(o, ctx.index);
    if (type !== EXIT && type !== TELEPORTER) return;
    const say = (level: Problem["level"], message: string) =>
      problems.push({
        x: o.x,
        y: o.y,
        object: i,
        check: "blocked-exits",
        level,
        message,
      });
    // Teleporters often move things other than players, out of sight.
    if (type === EXIT) {
      const info = ctx.index?.arches[o.arch];
      if (info?.open_parts) {
        // A big exit, such as a building, is entered by any part that
        // does not block: applying a part applies the whole exit. The
        // map's own fields change the head only.
        const parts = info.open_parts.filter(([dx, dy]) => dx || dy);
        if (!blocksWalking(o, ctx.index)) parts.unshift([0, 0]);
        const free = parts.filter(([dx, dy]) => {
          const [x, y] = [o.x + dx, o.y + dy];
          return (
            x >= 0 &&
            y >= 0 &&
            x < map.width &&
            y < map.height &&
            !wallOn(walls, x, y, o)
          );
        });
        if (parts.length === 0)
          say(
            "warning",
            `${o.arch}: every part of the exit blocks walking, so no one can step on it.`,
          );
        else if (free.length === 0)
          say(
            "warning",
            `${o.arch}: walls or the map's edge cover every part of the exit that can be stepped on.`,
          );
      } else if (!info?.bounds) {
        const wall = wallOn(walls, o.x, o.y, o);
        if (blocksWalking(o, ctx.index))
          say(
            "warning",
            `${o.arch}: the exit blocks walking, so no one can step on it.`,
          );
        else if (wall)
          say(
            "warning",
            `${o.arch}: ${wall.arch} on the same tile keeps players off the exit.`,
          );
      }
    }
    const e = exitOf(o, ctx.index, ctx.path, map);
    if (e?.kind === "here") {
      if (e.x < 0 || e.y < 0 || e.x >= map.width || e.y >= map.height)
        say(
          "error",
          `${o.arch}: it leads to (${e.x}, ${e.y}), which is off the map.`,
        );
      else {
        const wall = wallOn(walls, e.x, e.y);
        if (wall)
          say(
            "warning",
            `${o.arch}: it leads to (${e.x}, ${e.y}), which ${wall.arch} blocks.`,
          );
      }
      return;
    }
    // A tile on another map, once that map is read.
    if (e?.kind !== "map" || e.x === undefined || !ctx.otherMap) return;
    const [x, y] = [e.x, e.y ?? 0];
    if (exists(e.path) !== true) return;
    const there = ctx.otherMap(e.path);
    if (there === undefined) wantedMaps.add(e.path);
    if (!there) return;
    if (x < 0 || y < 0 || x >= there.width || y >= there.height)
      say(
        "error",
        `${o.arch}: it leads to (${x}, ${y}) on ${e.path}, which is off that map (${there.width}×${there.height}).`,
      );
    else {
      const wall = wallOn(wallsOf(there, ctx.index), x, y);
      if (wall)
        say(
          "warning",
          `${o.arch}: it leads to (${x}, ${y}) on ${e.path}, which ${wall.arch} blocks there.`,
        );
    }
  });

  // Where players can walk, when the exits into the map are known.
  const off = ctx.off ?? DEFAULT_OFF;
  const reach =
    ctx.entrances && !(off.has("unreachable") && off.has("levels"))
      ? reachable(map, ctx.index, ctx.path, entryTiles(map, ctx.entrances))
      : null;

  // ── Monsters far above the map's difficulty ───────────────────────
  // Those no one can get to, such as in a zoo's cages, are left out. The
  // same monster at the same level is named once, with how many there are.
  const level = Number(difficulty?.trim());
  if (Number.isInteger(level) && level > 0 && !off.has("levels")) {
    const strong = new Map<string, { at: Problem; count: number }>();
    const note = (o: ObjectView, i: number, key: string, message: string) => {
      const s = strong.get(key);
      if (s) s.count++;
      else
        strong.set(key, {
          at: {
            x: o.x,
            y: o.y,
            object: i,
            check: "levels",
            level: "warning",
            message,
          },
          count: 1,
        });
    };
    map.objects.forEach((o, i) => {
      const off = o.x < 0 || o.y < 0 || o.x >= map.width || o.y >= map.height;
      if (reach && !off && !reach.reached[o.y * map.width + o.x]) return;
      const arch = ctx.index?.arches[o.arch];
      const peaceful =
        flag(o, "friendly", arch?.peaceful) ||
        flag(o, "unaggressive", arch?.peaceful);
      const own = intAttr(o, "level") ?? arch?.level ?? 0;
      if (isAlive(o, ctx.index) && !peaceful && farAboveDifficulty(own, level))
        note(
          o,
          i,
          `${o.arch} ${own}`,
          `${o.arch}: level ${own} is far above the map's difficulty of ${level}`,
        );
      const made = attr(o, "other_arch") ?? arch?.other_arch;
      const madeLevel = made ? (ctx.index?.arches[made]?.level ?? 0) : 0;
      if (
        flag(o, "generator", arch?.generator) &&
        made &&
        !ctx.index?.arches[made]?.peaceful &&
        farAboveDifficulty(madeLevel, level)
      )
        note(
          o,
          i,
          `${o.arch} > ${made}`,
          `${o.arch}: makes ${made} of level ${madeLevel}, far above the map's difficulty of ${level}`,
        );
    });
    for (const { at, count } of strong.values())
      problems.push({
        ...at,
        message:
          count === 1
            ? `${at.message}.`
            : `${at.message} (and ${count - 1} more like it).`,
      });
  }

  // ── Areas no one can reach ────────────────────────────────────────
  if (reach && !off.has("unreachable"))
    for (const area of unreachableAreas(map, ctx.index, reach)) {
      const first = area[0]!;
      problems.push({
        ...first,
        check: "unreachable",
        level: "warning",
        message:
          area.length === 1
            ? `No one can reach (${first.x}, ${first.y}): not from the entry point, an exit into the map or an edge it is tiled on.`
            : `No one can reach these ${area.length} tiles from (${first.x}, ${first.y}): not from the entry point, an exit into the map or an edge it is tiled on.`,
      });
    }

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

  return {
    problems: off.size ? problems.filter((p) => !off.has(p.check)) : problems,
    wanted: [...wanted],
    wantedMaps: [...wantedMaps],
  };
}
