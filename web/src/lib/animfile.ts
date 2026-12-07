// CFAnim scenes: the `.animation` and `.anim` files under `maps/` that the
// server's Animator plugin (plugins/cfanim) plays. A scene file is
//
//   [Config]
//   name= A test
//   victimtype= object
//   victim= who
//   animation= Walk
//   [Walk]
//   0 say Off I go.
//   1 moveto 3 17
//
// `[Config]` comes first, with `key= value` settings; then blocks, each a
// named scene: lines of a delay, a command and its parameters. The plugin
// waits the delay (seconds or ticks) before each command; `moveto` takes
// one delay per tile walked. Lines starting with `#` are comments.
//
// The model keeps every line as it was, with its line ending, so that an
// edit changes only the lines it touches. It reads the file the way
// cfanim.cpp does: the config parsing in `start_animation`, the blocks in
// `parse_animation_block`.

/** A line of the file, without its line ending. */
export interface AnimLine {
  text: string;
  /** "\n", "\r\n" or "" (the last line, without one). */
  eol: string;
}

/** The kinds of parameter a command takes. */
export type ParamKind =
  "none" | "text" | "object" | "xy" | "teleport" | "bool" | "connection";

export interface CommandInfo {
  name: string;
  params: ParamKind;
  /** The group it is listed under. */
  group: "move" | "speech" | "act" | "state" | "other";
  about: string;
}

const DIRS = [
  "north",
  "north_east",
  "east",
  "south_east",
  "south",
  "south_west",
  "west",
  "north_west",
];

/** Every command the plugin knows (its `animationbox`). */
export const COMMANDS: CommandInfo[] = [
  {
    name: "moveto",
    params: "xy",
    group: "move",
    about:
      "Walk to x, y on the map, a tile per delay; the next command waits until it arrives or is stuck.",
  },
  ...DIRS.map((d): CommandInfo => ({
    name: d,
    params: "none",
    group: "move",
    about: `Step one tile ${d.replace("_", "-")}.`,
  })),
  {
    name: "teleport",
    params: "teleport",
    group: "move",
    about: "Teleport to x, y on a map (an absolute path).",
  },
  {
    name: "say",
    params: "text",
    group: "speech",
    about: "Say something, as the NPC says it.",
  },
  {
    name: "message",
    params: "text",
    group: "speech",
    about: "Show a message to everybody on the map.",
  },
  {
    name: "notice",
    params: "text",
    group: "speech",
    about: "Show a message to the actor only (if it is a player).",
  },
  {
    name: "trigger",
    params: "connection",
    group: "act",
    about: "Set off a connection on the map, as a lever does.",
  },
  {
    name: "apply",
    params: "none",
    group: "act",
    about: "Apply what the actor stands on (only for players).",
  },
  {
    name: "apply_object",
    params: "object",
    group: "act",
    about:
      "Apply an object, by name: under the actor first, else in its inventory.",
  },
  {
    name: "pickup",
    params: "none",
    group: "act",
    about: "Pick up the object under the actor.",
  },
  {
    name: "pickup_object",
    params: "object",
    group: "act",
    about: "Pick up an object under the actor, by name.",
  },
  {
    name: "drop_object",
    params: "object",
    group: "act",
    about: "Drop an object from the actor's inventory, by name.",
  },
  {
    name: "stop",
    params: "none",
    group: "act",
    about: "Do nothing: wait.",
  },
  {
    name: "ghosted",
    params: "bool",
    group: "state",
    about:
      "yes: leave a copy of the actor behind and make the actor an invisible ghost; no: back again.",
  },
  {
    name: "invisible",
    params: "bool",
    group: "state",
    about: "Make the actor invisible, or visible again.",
  },
  {
    name: "wizard",
    params: "bool",
    group: "state",
    about: "Let a player walk through walls and cast anything, or stop that.",
  },
  ...["turn", "fire", "camera"].flatMap((verb) =>
    DIRS.map((d): CommandInfo => ({
      name: `${verb}_${d}`,
      params: "none",
      group: "other",
      about:
        verb === "turn"
          ? `Face ${d.replace("_", "-")} (the picture may not change).`
          : `Does nothing in the server yet (${verb} ${d.replace("_", "-")}).`,
    })),
  ),
];
export const COMMAND = new Map(COMMANDS.map((c) => [c.name, c]));

/** A setting of `[Config]`. */
export interface ConfigField {
  key: string;
  label: string;
  about: string;
  kind: "text" | "bool" | "choice" | "victim" | "scene";
  choices?: string[];
  /** What the plugin does without the setting. */
  fallback?: string;
}

export const CONFIG_FIELDS: ConfigField[] = [
  {
    key: "name",
    label: "Name",
    about: "A name for the scene, used in the server's log.",
    kind: "text",
  },
  {
    key: "animation",
    label: "Scene to play",
    about:
      "The block played when the caller names none (a dialogue's animate effect or an event's message can name another).",
    kind: "scene",
  },
  {
    key: "victimtype",
    label: "Actor kind",
    about:
      "player: only a player may act it; object: only a non-player; any: either; byname: the actor is the object of that name on the map.",
    kind: "choice",
    choices: ["player", "object", "any", "byname"],
    fallback: "player",
  },
  {
    key: "victim",
    label: "Actor",
    about:
      "who: the object with the event (the NPC); activator: who set it off; who_owner and activator_owner: what holds them; with Actor kind byname, an object's name.",
    kind: "victim",
    choices: ["who", "activator", "who_owner", "activator_owner"],
  },
  {
    key: "time_representation",
    label: "Delays in",
    about: "Whether the delays are in seconds or in server ticks.",
    kind: "choice",
    choices: ["second", "tick"],
    fallback: "second",
  },
  {
    key: "paralyzed",
    label: "Actor cannot act",
    about:
      "The actor does nothing else (and a player cannot move) while the scene plays.",
    kind: "bool",
    fallback: "yes",
  },
  {
    key: "invisible",
    label: "Invisible",
    about: "The actor is invisible while the scene plays.",
    kind: "bool",
    fallback: "no",
  },
  {
    key: "wizard",
    label: "Wizard",
    about:
      "A player actor walks through walls and casts anything while it plays.",
    kind: "bool",
    fallback: "no",
  },
  {
    key: "unique",
    label: "Only once",
    about: "Remove the event after it starts the scene, so it plays only once.",
    kind: "bool",
    fallback: "no",
  },
  {
    key: "always_delete",
    label: "Remove the event anyway",
    about: "Remove the event even when the scene could not start.",
    kind: "bool",
    fallback: "no",
  },
  {
    key: "delete_event_end",
    label: "Remove the event at the end",
    about: "Remove the event when the scene ends.",
    kind: "bool",
    fallback: "no",
  },
  {
    key: "parallel",
    label: "Parallel",
    about: "Read but not used by the server.",
    kind: "bool",
    fallback: "no",
  },
  {
    key: "errors_allowed",
    label: "Allow errors",
    about:
      "Play the scene even with mistakes in the file; unknown commands are skipped instead of ending the scene there.",
    kind: "bool",
    fallback: "no",
  },
  {
    key: "verbose",
    label: "Verbose",
    about: "Log what the scene does to the server's log.",
    kind: "bool",
    fallback: "no",
  },
];
const CONFIG_KEYS = new Map(CONFIG_FIELDS.map((f) => [f.key, f]));

/** A `[Name]` line and the lines up to the next one. */
export interface AnimBlock {
  name: string;
  /** The index of the `[Name]` line. */
  head: number;
  /** The index after its last line. */
  end: number;
}

/** A command line in a block, as the plugin reads it. */
export interface AnimMove {
  /** Its line. */
  line: number;
  /** The delay as written. */
  time: string;
  /** The delay as the plugin reads it (`atoi`). */
  delay: number;
  command: string;
  /** Its parameters, or "". */
  params: string;
}

/** A `key= value` line of `[Config]`. */
export interface ConfigLine {
  line: number;
  key: string;
  value: string;
}

/** The plugin's `get_boolean`: y/Y/1 or n/N/0, by the first letter. */
export function readBool(v: string): boolean | null {
  const c = v[0];
  if (c === "y" || c === "Y" || c === "1") return true;
  if (c === "n" || c === "N" || c === "0") return false;
  return null;
}

/** The plugin's `equality_split`. */
function splitSetting(text: string): { key: string; value: string } | null {
  const eq = text.indexOf("=");
  if (eq < 0) return null;
  const key = text.slice(0, eq).replace(/ +$/, "");
  const value = text
    .slice(eq + 1)
    .replace(/ +$/, "")
    .replace(/^ +/, "");
  if (!key || !value) return null;
  return { key, value };
}

/** `atoi`: leading blanks, a sign and digits; 0 if none. */
function atoi(s: string): number {
  const m = /^[ \t]*([+-]?\d+)/.exec(s);
  return m ? Number(m[1]) : 0;
}

/**
 * A command line the way `parse_animation_block` reads it, or null when
 * it skips the line: a comment, an empty line, or one without a space.
 */
export function readMove(text: string): Omit<AnimMove, "line"> | null {
  if (text.startsWith("#")) return null;
  const t = text.replace(/ +$/, "");
  if (!t) return null;
  const sp = t.indexOf(" ");
  if (sp < 0) return null;
  const time = t.slice(0, sp);
  const rest = t.slice(sp + 1).replace(/^ +/, "");
  const sp2 = rest.indexOf(" ");
  const command = sp2 < 0 ? rest : rest.slice(0, sp2);
  const params = sp2 < 0 ? "" : rest.slice(sp2 + 1).replace(/^ +/, "");
  return { time, delay: atoi(time), command, params };
}

/** The text of a command line. */
export function moveText(m: {
  time: string | number;
  command: string;
  params: string;
}): string {
  const p = m.params.trim();
  return `${String(m.time).trim() || "0"} ${m.command}${p ? ` ${p}` : ""}`;
}

/** A scene file, line by line. */
export class AnimFile {
  readonly lines: readonly AnimLine[];
  readonly newline: string;

  private constructor(lines: AnimLine[], newline: string) {
    this.lines = lines;
    this.newline = newline;
  }

  static parse(text: string): AnimFile {
    const lines: AnimLine[] = [];
    const re = /([^\r\n]*)(\r\n|\n|\r)?/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) && m[0] !== "") {
      lines.push({ text: m[1]!, eol: m[2] ?? "" });
    }
    const newline = lines.find((l) => l.eol)?.eol ?? "\n";
    return new AnimFile(lines, newline);
  }

  toText(): string {
    return this.lines.map((l) => l.text + l.eol).join("");
  }

  /** The `[…]` sections in order, `[Config]` included. */
  sections(): AnimBlock[] {
    const out: AnimBlock[] = [];
    this.lines.forEach((l, i) => {
      if (!l.text.startsWith("[")) return;
      if (out.length) out.at(-1)!.end = i;
      const close = l.text.indexOf("]");
      out.push({
        name: close < 0 ? l.text.slice(1) : l.text.slice(1, close),
        head: i,
        end: this.lines.length,
      });
    });
    return out;
  }

  /** The `[Config]` section, if it is the first one. */
  config(): AnimBlock | null {
    const first = this.sections()[0];
    return first && this.lines[first.head]!.text.startsWith("[Config]")
      ? first
      : null;
  }

  /** The scenes: every section after the first (the plugin's config). */
  blocks(): AnimBlock[] {
    return this.sections().slice(1);
  }

  /** The settings in `[Config]`, in order. */
  settings(): ConfigLine[] {
    const c = this.config();
    if (!c) return [];
    const out: ConfigLine[] = [];
    for (let i = c.head + 1; i < c.end; i++) {
      const t = this.lines[i]!.text;
      if (t.startsWith("#") || t === "") continue;
      const s = splitSetting(t);
      if (s) out.push({ line: i, ...s });
    }
    return out;
  }

  /** A setting's value as the plugin reads it (the last one wins). */
  setting(key: string): string | undefined {
    return this.settings()
      .filter((s) => s.key === key)
      .at(-1)?.value;
  }

  /** The command lines of a block. */
  moves(b: AnimBlock): AnimMove[] {
    const out: AnimMove[] = [];
    for (let i = b.head + 1; i < b.end; i++) {
      const m = readMove(this.lines[i]!.text);
      if (m) out.push({ line: i, ...m });
    }
    return out;
  }

  /**
   * The block the plugin plays for a scene name: the first after
   * `[Config]` whose name starts with it and that has a command it reads.
   */
  find(name: string): AnimBlock | null {
    for (const b of this.blocks()) {
      // The plugin compares the start of the header line after "[".
      if (!this.lines[b.head]!.text.slice(1).startsWith(name)) continue;
      if (this.moves(b).some((m) => m.delay >= 0 && COMMAND.has(m.command)))
        return b;
    }
    return null;
  }

  // ── Edits: each returns a new file ────────────────────────────────

  private with(lines: AnimLine[]): AnimFile {
    return new AnimFile(lines, this.newline);
  }

  /** Lines put in before line `at` (or at the end). */
  insertLines(at: number, texts: string[]): AnimFile {
    if (texts.some((t) => /[\r\n]/.test(t)))
      throw new Error("A line cannot hold a newline.");
    const lines = [...this.lines];
    if (at > 0 && lines[at - 1]!.eol === "")
      lines[at - 1] = { ...lines[at - 1]!, eol: this.newline };
    const last = at === lines.length && this.lines.at(-1)?.eol === "";
    const added = texts.map((text, k) => ({
      text,
      eol: last && k === texts.length - 1 ? "" : this.newline,
    }));
    lines.splice(at, 0, ...added);
    return this.with(lines);
  }

  /** The line at `i` set to `text`. */
  setLine(i: number, text: string): AnimFile {
    if (/[\r\n]/.test(text)) throw new Error("A line cannot hold a newline.");
    const lines = [...this.lines];
    lines[i] = { ...lines[i]!, text };
    return this.with(lines);
  }

  /** The lines from `from` to `to` taken out. */
  removeLines(from: number, to: number): AnimFile {
    const lines = [...this.lines];
    const lastEol = lines.at(-1)?.eol;
    lines.splice(from, to - from);
    if (to === this.lines.length && lines.length && lastEol === "")
      lines[lines.length - 1] = { ...lines.at(-1)!, eol: "" };
    return this.with(lines);
  }

  /** Lines `a` and `b` swapped, each keeping the line ending of its place. */
  swapLines(a: number, b: number): AnimFile {
    const lines = [...this.lines];
    const la = lines[a]!;
    const lb = lines[b]!;
    lines[a] = { text: lb.text, eol: la.eol };
    lines[b] = { text: la.text, eol: lb.eol };
    return this.with(lines);
  }

  /**
   * A setting changed in place (every line of it, if there are several),
   * added at the end of `[Config]`, or taken out with null.
   */
  setSetting(key: string, value: string | null): AnimFile {
    if (value !== null && /[\r\n]/.test(value))
      throw new Error("A setting cannot hold a newline.");
    const v = value?.trim() ?? null;
    const c = this.config();
    if (!c) throw new Error("The file has no [Config] section to change.");
    const found = this.settings().filter((s) => s.key === key);
    if (v === null || v === "") {
      let f: AnimFile = this;
      for (const s of [...found].reverse())
        f = f.removeLines(s.line, s.line + 1);
      return f;
    }
    if (found.length) {
      let f: AnimFile = this;
      for (const s of found) {
        const old = this.lines[s.line]!.text;
        // Keep the spacing around `=` as the line has it.
        const m = /^([^=]*=[ ]*)/.exec(old)!;
        f = f.setLine(s.line, `${m[1]}${v}`);
      }
      return f;
    }
    // After the last setting (or the header), before trailing blank lines.
    let at = c.head + 1;
    for (let i = c.head + 1; i < c.end; i++)
      if (this.lines[i]!.text.trim() !== "") at = i + 1;
    return this.insertLines(at, [`${key}= ${v}`]);
  }

  /** A command line put in a block before its `k`th command. */
  insertMove(b: AnimBlock, k: number, text: string): AnimFile {
    const moves = this.moves(b);
    let at: number;
    if (k < moves.length) at = moves[k]!.line;
    else {
      at = b.head + 1;
      for (let i = b.head + 1; i < b.end; i++)
        if (this.lines[i]!.text.trim() !== "") at = i + 1;
    }
    return this.insertLines(at, [text]);
  }

  /** A new block at the end, with one command. */
  addBlock(name: string, first: string): AnimFile {
    checkBlockName(name);
    let at = this.lines.length;
    while (at > 0 && this.lines[at - 1]!.text.trim() === "") at--;
    return this.insertLines(at, [`[${name}]`, first]);
  }

  renameBlock(b: AnimBlock, name: string): AnimFile {
    checkBlockName(name);
    const old = this.lines[b.head]!.text;
    const close = old.indexOf("]");
    return this.setLine(
      b.head,
      `[${name}]${close < 0 ? "" : old.slice(close + 1)}`,
    );
  }

  removeBlock(b: AnimBlock): AnimFile {
    return this.removeLines(b.head, b.end);
  }

  /** A block moved before or after its neighbour. */
  moveBlock(b: AnimBlock, by: -1 | 1): AnimFile {
    const blocks = this.blocks();
    const k = blocks.findIndex((x) => x.head === b.head);
    const other = blocks[k + by];
    if (!other) return this;
    const [first, second] = by < 0 ? [other, b] : [b, other];
    const take = (x: AnimBlock) => this.lines.slice(x.head, x.end);
    const a = take(first);
    const c = take(second);
    // The last line keeps having no line ending if it had none.
    const lines = [
      ...this.lines.slice(0, first.head),
      ...c,
      ...a,
      ...this.lines.slice(second.end),
    ].map((l, i, all) =>
      i === all.length - 1
        ? { ...l, eol: this.lines.at(-1)!.eol }
        : { ...l, eol: l.eol || this.newline },
    );
    return this.with(lines);
  }

  /** Each command a block plays, with when it starts (in its delays). */
  timeline(b: AnimBlock): { move: AnimMove; start: number }[] {
    let t = 0;
    return this.moves(b)
      .filter((m) => m.delay >= 0)
      .map((move) => {
        t += move.delay;
        return { move, start: t };
      });
  }
}

function checkBlockName(name: string) {
  if (!name || /[\]\r\n]/.test(name))
    throw new Error("A scene name cannot be empty or hold “]”.");
  if (name === "Config")
    throw new Error("Config is the settings, not a scene.");
}

/** Files that are never scenes, whatever they hold. */
const OTHER = /\.(py|msg|quests|trs|arc|face|png|txt|lua|js|json|xml|html?)$/;

/**
 * Whether a file under `maps/` is a scene: by its name, or (as for
 * maps/test/cfanim.button) by `[Config]` as its first section.
 */
export function isAnimFile(path: string, text: string): boolean {
  if (!path.startsWith("maps/")) return false;
  if (/\.(animation|anim)$/.test(path)) return true;
  if (OTHER.test(path)) return false;
  const first = text.split(/\r?\n|\r/).find((l) => l && !l.startsWith("#"));
  return first?.startsWith("[Config]") === true;
}

export interface AnimProblem {
  level: "error" | "warning";
  message: string;
  /** The line it is about. */
  line: number | null;
}

/**
 * What is wrong with a scene file, as the plugin would find it. Mistakes
 * the plugin counts as errors stop the scene unless `errors_allowed` is
 * set, so they are errors then and warnings otherwise.
 */
export function animProblems(f: AnimFile): AnimProblem[] {
  const out: AnimProblem[] = [];
  const allowed = readBool(f.setting("errors_allowed") ?? "n") === true;
  const strict = (message: string, line: number | null) =>
    out.push({
      level: allowed ? "warning" : "error",
      message: allowed
        ? `${message.replace(/\.$/, "")} (allowed by Allow errors).`
        : message,
      line,
    });
  const err = (message: string, line: number | null) =>
    out.push({ level: "error", message, line });
  const warn = (message: string, line: number | null) =>
    out.push({ level: "warning", message, line });

  const sections = f.sections();
  if (!sections.length) {
    err("There is no [Config] section: the server plays nothing.", null);
    return out;
  }
  for (let i = 0; i < sections[0]!.head; i++) {
    const t = f.lines[i]!.text;
    if (t && !t.startsWith("#"))
      strict(`The server does not know the line “${t}” before [Config].`, i);
  }
  const config = f.config();
  if (!config) {
    err(
      "[Config] must be the first section: the server plays nothing.",
      sections[0]!.head,
    );
    return out;
  }

  // Settings.
  const seen = new Map<string, number>();
  for (let i = config.head + 1; i < config.end; i++) {
    const t = f.lines[i]!.text;
    if (t.startsWith("#") || t === "") continue;
    const s = splitSetting(t);
    if (!s) {
      strict(`The server cannot read the setting “${t}” (key= value).`, i);
      continue;
    }
    const field = CONFIG_KEYS.get(s.key);
    if (!field) {
      const near = s.key === "delete_end" ? " (delete_event_end?)" : "";
      strict(`The server does not know the setting ${s.key}${near}.`, i);
      continue;
    }
    if (seen.has(s.key))
      warn(`${field.label} (${s.key}) is set twice; the last one counts.`, i);
    seen.set(s.key, i);
    if (field.kind === "bool" && readBool(s.value) === null)
      strict(`${field.label} (${s.key}) must be yes or no.`, i);
    if (field.kind === "choice" && !field.choices!.includes(s.value))
      strict(
        `${field.label} (${s.key}) must be one of ${field.choices!.join(", ")}.`,
        i,
      );
  }
  const victimtype = f.setting("victimtype") ?? "player";
  const victim = f.setting("victim");
  if (victim === undefined)
    err("There is no Actor (victim): the server plays nothing.", null);
  else if (
    victimtype !== "byname" &&
    !["who", "activator", "who_owner", "activator_owner"].includes(victim)
  )
    strict(
      `The Actor must be who, activator, who_owner or activator_owner unless Actor kind is byname.`,
      seen.get("victim") ?? null,
    );
  const animation = f.setting("animation");
  if (animation === undefined)
    warn(
      "No Scene to play is set: every caller must name a scene, or nothing plays.",
      null,
    );
  else if (!f.find(animation))
    warn(
      `There is no scene ${animation} with commands: only callers that name a scene play anything.`,
      seen.get("animation") ?? null,
    );
  else if (f.find(animation)!.name !== animation)
    warn(
      `The scene ${animation} is played as [${f.find(animation)!.name}], whose name starts with it.`,
      seen.get("animation") ?? null,
    );

  // Blocks.
  const names = new Map<string, number>();
  for (const b of f.blocks()) {
    const head = f.lines[b.head]!.text;
    if (!head.includes("]"))
      warn(`The scene header ${head} has no “]”.`, b.head);
    if (names.has(b.name))
      warn(`There are two scenes ${b.name}; the first one is played.`, b.head);
    names.set(b.name, b.head);
    let stopped = false;
    let commands = 0;
    for (let i = b.head + 1; i < b.end; i++) {
      const t = f.lines[i]!.text;
      if (t.startsWith("#") || t.trim() === "") continue;
      const m = readMove(t);
      if (!m) {
        warn(`The server skips “${t}”: a line is a delay, then a command.`, i);
        continue;
      }
      if (stopped) continue;
      const numeric = /^[+-]?\d+$/.test(m.time);
      if (!numeric && !COMMAND.has(m.command)) {
        (allowed ? warn : err)(
          `The server cannot read “${t.length > 40 ? `${t.slice(0, 40)}…` : t}” (text run on from the line before?): a line is a delay, then a command.${allowed ? " It skips it (allowed by Allow errors)." : " The scene ends here."}`,
          i,
        );
        stopped = !allowed;
        continue;
      }
      if (!numeric)
        warn(
          `The delay “${m.time}” is not a number; it is read as ${m.delay}.`,
          i,
        );
      if (m.delay < 0) {
        warn("A negative delay: the server skips the line.", i);
        continue;
      }
      const c = COMMAND.get(m.command);
      if (!c) {
        if (allowed)
          warn(
            `The server does not know the command “${m.command}” and skips the line (allowed by Allow errors).`,
            i,
          );
        else {
          err(
            `The server does not know the command “${m.command}”: the scene ends here.`,
            i,
          );
          stopped = true;
        }
        continue;
      }
      commands++;
      const p = m.params;
      switch (c.params) {
        case "none":
          if (p) warn(`${c.name} takes nothing; “${p}” is not used.`, i);
          break;
        case "text":
        case "object":
          if (!p)
            err(
              c.params === "text"
                ? `${c.name} needs something to say.`
                : `${c.name} needs an object's name.`,
              i,
            );
          break;
        case "xy":
          if (!/^-?\d+\s+-?\d+(\s|$)/.test(p))
            err(`${c.name} needs x and y (two whole numbers).`, i);
          break;
        case "teleport":
          if (!/^-?\d+ -?\d+ \S/.test(p))
            err(`${c.name} needs x, y and a map path (“5 5 /city/city”).`, i);
          break;
        case "bool":
          if (readBool(p) === null) err(`${c.name} needs yes or no.`, i);
          break;
        case "connection":
          if (!(atoi(p) > 0) || !/^\s*\d/.test(p))
            err(`${c.name} needs a connection number above 0.`, i);
          break;
      }
    }
    if (!commands)
      warn(`The scene ${b.name} has no commands; it cannot be played.`, b.head);
  }
  if (!f.blocks().length) err("There are no scenes after [Config].", null);
  return out;
}
