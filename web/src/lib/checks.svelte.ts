// Runs the map checks (checks.ts) for a view or the editor: a moment after
// the map changes, looking up the maps that exits and tile paths lead to
// as they come up, and running again when the answers are in.

import { tileKey } from "./tilekey";
import {
  exitsInto,
  faceIndex,
  listFiles,
  mapView,
  type ArchIndex,
  type FaceIndex,
  type MapView,
} from "./api";
import { checkMap, type Problem } from "./checks";
import type { Tile } from "./reach";
import { checksOff } from "./usersettings.svelte";
import { fileExists } from "./neighbours";
import { loadSchema, type TypeSchema } from "./typeschema";
import type { Tone } from "./IconButton.svelte";

let faces = $state.raw<FaceIndex | null>(null);
let schema = $state.raw<TypeSchema | null>(null);
/** The random map styles under maps/styles, files and folders. */
let styles = $state.raw<ReadonlySet<string> | null>(null);

/** The random map styles the checks use, or null until they are read. */
export function randomStyles(): ReadonlySet<string> | null {
  return styles;
}

const STYLES = "maps/styles/";

/** Every file under maps/styles and the folders they are in. */
async function loadStyles(): Promise<ReadonlySet<string>> {
  const { files, truncated } = await listFiles(STYLES, 20000);
  if (truncated) throw new Error("too many styles");
  const out = new Set<string>();
  for (const f of files) {
    if (!f.path.startsWith(STYLES)) continue;
    const parts = f.path.slice(STYLES.length).split("/");
    for (let i = 1; i <= parts.length; i++)
      out.add(parts.slice(0, i).join("/"));
  }
  return out;
}
let asked = false;
let known = $state.raw<Record<string, boolean>>({});
/** Map path → the tiles exits on other maps lead to, once fetched. */
let entrances = $state.raw<Record<string, readonly Tile[]>>({});
const entrancesAsked = new Set<string>();

/** Other maps exits lead to, as in git, once read (`null`: unreadable). */
let others = $state.raw<Record<string, MapView | null>>({});
const othersAsked = new Set<string>();

/** Reads map `path` for the tiles exits lead to there, once. */
function askMap(path: string) {
  if (othersAsked.has(path)) return;
  othersAsked.add(path);
  mapView(path)
    .catch(() => null)
    .then((m) => (others = { ...others, [path]: m }));
}

/** Fetches the exits into map `path`, once; none when that fails. */
function askEntrances(path: string) {
  if (entrancesAsked.has(path)) return;
  entrancesAsked.add(path);
  exitsInto(path)
    .then((list) => list.map((e) => ({ x: e.hp, y: e.sp })))
    .catch(() => [])
    .then((tiles) => (entrances = { ...entrances, [path]: tiles }));
}

/** A tile's problems: a corner mark, and the messages as its tooltip. */
export interface ProblemMark {
  x: number;
  y: number;
  error: boolean;
  text: string;
}

/** The problems by tile, for MapCanvas's `problems`. */
export function marksOf(problems: Problem[]): ProblemMark[] {
  const byTile = new Map<string, ProblemMark>();
  for (const p of problems) {
    const k = tileKey(p.x, p.y);
    const t = byTile.get(k);
    if (t) {
      t.error ||= p.level === "error";
      t.text += `\n${p.message}`;
    } else
      byTile.set(k, {
        x: p.x,
        y: p.y,
        error: p.level === "error",
        text: p.message,
      });
  }
  return [...byTile.values()];
}

/** "2 errors, 1 warning", or "none found". */
/** The colour that says what checks found. */
export function toneOf(problems: { level: string }[]): Tone {
  return problems.some((p) => p.level === "error")
    ? "error"
    : problems.length
      ? "warning"
      : "ok";
}

export function summaryOf(problems: Problem[]): string {
  if (problems.length === 0) return "none found";
  const n = (k: number, what: string) => `${k} ${what}${k === 1 ? "" : "s"}`;
  const errors = problems.filter((p) => p.level === "error").length;
  return `${n(errors, "error")}, ${n(problems.length - errors, "warning")}`;
}

/**
 * Checks the map `get` returns while the calling component is shown;
 * `problems` follows it, and `checked` says they have run. `delay` is how
 * long the map must stay unchanged.
 */
export function useChecks(
  get: () => { map: MapView; path: string; index: ArchIndex | null } | null,
  delay = 250,
): { readonly problems: Problem[]; readonly checked: boolean } {
  if (!asked) {
    asked = true;
    void faceIndex().then((f) => (faces = f));
    loadStyles()
      .then((s) => (styles = s))
      .catch(() => {
        // Styles are not checked.
      });
    loadSchema()
      .then((s) => (schema = s))
      .catch(() => {
        // Checked without the value kinds.
      });
  }
  let problems = $state.raw<Problem[]>([]);
  /** The checks have run on the map (and so `problems` is no guess). */
  let checked = $state(false);
  $effect(() => {
    const it = get();
    const f = faces;
    const s = schema;
    const st = styles;
    const k = known;
    const om = others;
    if (!it) {
      problems = [];
      checked = false;
      return;
    }
    // Areas no one can reach are looked for once these are in.
    askEntrances(it.path);
    const e = entrances[it.path] ?? null;
    const off = checksOff();
    const timer = setTimeout(() => {
      const r = checkMap(it.map, {
        index: it.index,
        faces: f,
        schema: s,
        styles: st,
        path: it.path,
        exists: (p) => k[p],
        otherMap: (p) => om[p],
        entrances: e,
        off,
      });
      problems = r.problems;
      checked = true;
      for (const p of r.wantedMaps) askMap(p);
      for (const p of r.wanted)
        void fileExists(p).then((ok) => {
          if (known[p] !== ok) known = { ...known, [p]: ok };
        });
    }, delay);
    return () => clearTimeout(timer);
  });
  return {
    get problems() {
      return problems;
    },
    get checked() {
      return checked;
    },
  };
}
