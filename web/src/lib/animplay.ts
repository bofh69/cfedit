// Playing a CFAnim scene the way the server's Animator plugin does
// (plugins/cfanim/cfanim.cpp), without a server: which command runs when,
// where the actor stands after each, and what is said.
//
// The plugin is ticked with the server, every 120 ms. Each tick adds the
// time passed (in milliseconds, or 1 when the delays are in ticks) to what
// the scene has left, and runs commands while that is more than the next
// command's delay, taking the delay off each time. A `moveto` takes one
// step toward its tile each time it runs and stays the next command until
// it gets there or is stuck, so it costs its delay per tile.

/** How long a server tick is. */
export const TICK_MS = 120;

/** A command of the scene, as `AnimFile.moves` gives them. */
export interface PlayMove {
  line: number;
  delay: number;
  command: string;
  params: string;
}

/** Where the actor is: a map (`null` for the one it starts on) and tile. */
export interface Place {
  map: string | null;
  x: number;
  y: number;
}

/** What the scene looks like after a step. */
export interface PlayState extends Place {
  /** The direction faced, 0 (none) or 1..8 from north clockwise. */
  facing: number;
  invisible: boolean;
  /** Where the copy left by `ghosted yes` stands, while it does. */
  ghost: Place | null;
}

/** A command that ran (one step of a `moveto`, each time). */
export interface PlayStep {
  /** When, in milliseconds from the start. */
  at: number;
  /** The index of the command in the scene's moves. */
  move: number;
  line: number;
  command: string;
  /** What it did, in words. */
  what: string;
  /** Something said or shown: by whom and how. */
  text?: { kind: "say" | "message" | "notice"; text: string };
  /** A connection set off. */
  trigger?: number;
  /** The scene after it. */
  state: PlayState;
}

export interface Played {
  steps: PlayStep[];
  /** How long the scene takes, in milliseconds. */
  length: number;
  /** Why it stopped early, if it did. */
  cut?: string;
}

export interface PlayOptions {
  /** The delays are in ticks (`time_representation tick`), not seconds. */
  ticks: boolean;
  /** Where the actor starts. */
  start: { x: number; y: number };
  /** The size of the map it starts on. */
  width: number;
  height: number;
  /** Whether the actor cannot stand on a tile of that map. */
  blocked: (x: number, y: number) => boolean;
  /** Stop after this many ticks (a scene that never ends). */
  maxTicks?: number;
}

/** The plugin's directions, 1..8 from north clockwise. */
export const DIRECTIONS = [
  "north",
  "north_east",
  "east",
  "south_east",
  "south",
  "south_west",
  "west",
  "north_west",
];
const DX = [0, 0, 1, 1, 1, 0, -1, -1, -1];
const DY = [0, -1, -1, 0, 1, 1, 1, 0, -1];

/**
 * The first step of a shortest path from `from` to `to` over tiles that
 * are not blocked (the goal may be), in the eight directions; 0 when there
 * is none. The server's `monster_compute_path` also finds a shortest path,
 * though it may pick another of the same length.
 */
export function firstStep(
  from: { x: number; y: number },
  to: { x: number; y: number },
  width: number,
  height: number,
  blocked: (x: number, y: number) => boolean,
): number {
  if (from.x === to.x && from.y === to.y) return 0;
  // Searched from the goal back, so each tile knows its way on.
  const way = new Int8Array(width * height).fill(-1);
  const at = (x: number, y: number) => y * width + x;
  way[at(to.x, to.y)] = 0;
  let edge = [to];
  while (edge.length) {
    const next: { x: number; y: number }[] = [];
    for (const t of edge) {
      for (let d = 1; d <= 8; d++) {
        const x = t.x - DX[d]!;
        const y = t.y - DY[d]!;
        if (x < 0 || y < 0 || x >= width || y >= height) continue;
        if (way[at(x, y)] !== -1) continue;
        way[at(x, y)] = d;
        if (x === from.x && y === from.y) return d;
        if (blocked(x, y)) continue;
        next.push({ x, y });
      }
    }
    edge = next;
  }
  return 0;
}

/** Plays the scene's `moves`. */
export function play(moves: readonly PlayMove[], o: PlayOptions): Played {
  const steps: PlayStep[] = [];
  let state: PlayState = {
    map: null,
    x: o.start.x,
    y: o.start.y,
    facing: 0,
    invisible: false,
    ghost: null,
  };
  const onStart = () => state.map === null;
  const free = (x: number, y: number) =>
    !onStart() ||
    (x >= 0 && y >= 0 && x < o.width && y < o.height && !o.blocked(x, y));

  /** Runs move `k`; true when it is to run again (a `moveto` on its way). */
  function run(k: number, at: number): boolean {
    const m = moves[k]!;
    const c = m.command;
    const p = m.params.trim();
    let what = "";
    let again = false;
    const step: Partial<PlayStep> = {};
    const dir = DIRECTIONS.indexOf(c) + 1;
    if (dir > 0) {
      const x = state.x + DX[dir]!;
      const y = state.y + DY[dir]!;
      state = { ...state, facing: dir };
      if (free(x, y)) {
        state = { ...state, x, y };
        what = `steps ${c.replace("_", "-")} to ${x}, ${y}`;
      } else what = `cannot step ${c.replace("_", "-")}: the way is blocked`;
    } else if (c === "moveto") {
      const [tx, ty] = p.split(/\s+/).map(Number);
      if (!Number.isInteger(tx) || !Number.isInteger(ty)) {
        what = "has nowhere to walk (no x and y)";
      } else if (state.x === tx && state.y === ty) {
        what = `is at ${tx}, ${ty}`;
      } else if (!onStart()) {
        what = `walks toward ${tx}, ${ty} on another map`;
      } else if (tx! < 0 || ty! < 0 || tx! >= o.width || ty! >= o.height) {
        what = `cannot walk to ${tx}, ${ty}: it is off the map`;
      } else {
        const d = firstStep(
          state,
          { x: tx!, y: ty! },
          o.width,
          o.height,
          (x, y) => o.blocked(x, y),
        );
        const x = state.x + DX[d]!;
        const y = state.y + DY[d]!;
        if (d === 0 || !free(x, y)) {
          what = `is stuck on the way to ${tx}, ${ty}`;
        } else {
          state = { ...state, x, y, facing: d };
          again = x !== tx || y !== ty;
          what = again
            ? `walks to ${x}, ${y}, on the way to ${tx}, ${ty}`
            : `arrives at ${tx}, ${ty}`;
        }
      }
    } else if (c === "teleport") {
      const m2 = /^(-?\d+)\s+(-?\d+)\s+(\S.*)$/.exec(p);
      if (!m2) what = "teleports nowhere (it needs x, y and a map)";
      else {
        const map = m2[3]!.trim();
        state = { ...state, map, x: Number(m2[1]), y: Number(m2[2]) };
        what = `teleports to ${m2[1]}, ${m2[2]} on ${map}`;
      }
    } else if (c === "say" || c === "message" || c === "notice") {
      step.text = { kind: c, text: p };
      what =
        c === "say"
          ? "says it"
          : c === "message"
            ? "shows a message to the map"
            : "shows a message to the actor";
    } else if (c === "trigger") {
      const n = Number.parseInt(p, 10);
      step.trigger = n;
      what = n > 0 ? `sets off connection ${n}` : "sets off nothing";
    } else if (c === "invisible" || c === "ghosted" || c === "wizard") {
      const on = /^[yY1]/.test(p);
      if (c === "invisible") state = { ...state, invisible: on };
      if (c === "ghosted") {
        state = {
          ...state,
          invisible: on,
          ghost: on ? { map: state.map, x: state.x, y: state.y } : null,
        };
      }
      what =
        c === "ghosted"
          ? on
            ? "leaves a copy behind and goes on as an invisible ghost"
            : "is back where it is, and its copy is gone"
          : `${on ? "becomes" : "stops being"} ${c}`;
    } else if (c.startsWith("turn_")) {
      const d = DIRECTIONS.indexOf(c.slice(5)) + 1;
      if (d > 0) state = { ...state, facing: d };
      what = `turns ${c.slice(5).replace("_", "-")}`;
    } else if (c === "apply" || c === "pickup") {
      what =
        c === "apply"
          ? "applies what it stands on"
          : "picks up what it stands on";
    } else if (
      c === "apply_object" ||
      c === "pickup_object" ||
      c === "drop_object"
    ) {
      const verb = {
        apply_object: "applies",
        pickup_object: "picks up",
        drop_object: "drops",
      }[c];
      what = `${verb} ${p || "(nothing named)"}`;
    } else if (c === "stop") {
      what = "waits";
    } else {
      what = "does nothing here";
    }
    steps.push({
      at,
      move: k,
      line: m.line,
      command: c,
      what,
      ...step,
      state,
    });
    return again;
  }

  const unit = o.ticks ? 1 : 1000;
  const maxTicks = o.maxTicks ?? 20_000;
  let left = 0;
  let k = 0;
  let tick = 0;
  let cut: string | undefined;
  while (k < moves.length) {
    if (tick >= maxTicks) {
      cut = `It is still playing after ${Math.round((maxTicks * TICK_MS) / 1000)} seconds; it is stopped there.`;
      break;
    }
    tick++;
    left += o.ticks ? 1 : TICK_MS;
    const at = tick * TICK_MS;
    let ran = 0;
    while (k < moves.length && left > moves[k]!.delay * unit) {
      left -= moves[k]!.delay * unit;
      if (!run(k, at)) k++;
      if (++ran > 10_000) {
        cut = "A walk with no delay goes on forever; it is stopped there.";
        k = moves.length;
      }
    }
  }
  return {
    steps,
    length: steps.length ? steps.at(-1)!.at : 0,
    ...(cut ? { cut } : {}),
  };
}

/** The scene at `time`: the state after the last step at or before it. */
export function stateAt(p: Played, start: PlayState, time: number): PlayState {
  let s = start;
  for (const step of p.steps) {
    if (step.at > time) break;
    s = step.state;
  }
  return s;
}
