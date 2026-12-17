// Talking to an NPC without a server: what it answers to what the player
// says, played as the game plays it, against a pretend player.
//
// Dialogues in `.msg` files (and JSON in an NPC's message) follow
// `python/CFDialog.py` and `python/dialog/npc_dialog.py`: the first rule
// whose words are in what is said, and whose conditions hold, answers
// with one of its messages; its effects then run and its replies are
// offered. The standard `pre` conditions and `post` effects are rewritten
// here; any other is "unknown", and the person testing picks whether it
// holds.
//
// Old-style messages (`@match` lines in the NPC's message) follow
// `common/dialog.cpp` and `server/monster.cpp`.

import type { ObjectView } from "./api";
import {
  answers,
  asRule,
  DialogueFile,
  includePath,
  ruleShapeProblem,
  type Rule,
  type Step,
} from "./dialogue";

/** The player the NPC talks to: what conditions read and effects change. */
export interface PretendPlayer {
  name: string;
  level: number;
  /** Money, in silver. */
  money: number;
  /** The player's tokens, by name. */
  tokens: Record<string, string>;
  /** The NPC's tokens for this player, by name. */
  npcTokens: Record<string, string>;
  /** The step each quest is at. */
  quests: Record<string, number>;
  /** Quests finished at least once. */
  done: string[];
  /** Items carried, by name, and how many. */
  items: Record<string, number>;
  /** Arches of items carried (skills and spells too). */
  arches: string[];
  knowledge: string[];
  /** Markers set by `marktime`. */
  marks: string[];
  /** The checks the tester cannot work out, as picked by hand, by `stepKey`. */
  picked: Record<string, boolean>;
}

export function newPlayer(): PretendPlayer {
  return {
    name: "Tester",
    level: 1,
    money: 0,
    tokens: {},
    npcTokens: {},
    quests: {},
    done: [],
    items: {},
    arches: [],
    knowledge: [],
    marks: [],
    picked: {},
  };
}

/** What happened in a turn, in order. */
export type TalkEvent =
  | { kind: "player"; text: string; type: number }
  | {
      kind: "npc";
      text: string;
      /** Where the rule that answered is: its file (`null`: this one) and number. */
      rule?: { file: string | null; index: number };
      /** Which of the rule's messages, when it has several. */
      choice?: { index: number; of: number };
    }
  | { kind: "effect"; text: string; problem?: boolean }
  | {
      kind: "note";
      text: string;
      /** The rule the note is about, as for `npc`. */
      rule?: { file: string | null; index: number };
    };

export interface Offer {
  word: string;
  text: string;
  /** 0 says, 1 replies, 2 asks. */
  type: number;
}

/** What the NPC remembers between turns. */
export interface TalkState {
  /** The replies offered last; the player's line is shown as the one picked. */
  offered: Offer[];
}

/** A check the tester could not work out, for the person to pick. */
export interface Unknown {
  key: string;
  step: string[];
  why: string;
}

export interface Turn {
  events: TalkEvent[];
  offered: Offer[];
  /** The checks met on the way that were picked by hand. */
  unknowns: Unknown[];
}

/** The key a hand-picked check is kept under. */
export const stepKey = (step: string[]) => JSON.stringify(step);

// ── The conditions (python/dialog/pre) ──────────────────────────────

type Verdict = boolean | { unknown: string };

function condition(p: PretendPlayer, step: string[]): Verdict {
  const [name, ...args] = step;
  switch (name) {
    case "token":
    case "npctoken": {
      const tokens = name === "token" ? p.tokens : p.npcTokens;
      const status = tokens[args[0] ?? ""] ?? "0";
      return args.slice(1).some((v) => v === status || v === "*");
    }
    case "quest": {
      const stage = args[1] ?? "";
      let start: number;
      let end = -1;
      if (stage.includes("-")) {
        [start, end] = stage.split("-").map((s) => parseInt(s, 10)) as [
          number,
          number,
        ];
      } else if (stage.startsWith("="))
        start = end = parseInt(stage.slice(1), 10);
      else start = parseInt(stage, 10);
      if (Number.isNaN(start) || Number.isNaN(end)) return false;
      const at = p.quests[args[0] ?? ""] ?? 0;
      return at >= start && (end < 0 || at <= end);
    }
    case "questdone":
      return p.done.includes(args[0] ?? "");
    case "item": {
      const want = args.length === 2 ? parseInt(args[1]!, 10) : 1;
      if (Number.isNaN(want)) return false;
      if (args[0] === "money") return p.money >= want;
      const have = p.items[args[0] ?? ""] ?? 0;
      return have > 0 && have >= want;
    }
    case "archininventory":
      return p.arches.includes(args[0] ?? "");
    case "knowledgeknown":
      return p.knowledge.includes(args[0] ?? "");
    case "level":
      return args.length === 1 && p.level >= parseInt(args[0]!, 10);
    case "age":
      // Without a mark nothing has passed; with one, game time decides.
      if (!p.marks.includes(args[0] ?? "")) return false;
      return { unknown: "how much game time has passed" };
    default:
      return { unknown: "a check the tester does not know" };
  }
}

/** Whether every condition holds, noting the ones picked by hand. */
function holds(
  p: PretendPlayer,
  pre: string[][],
  unknowns: Unknown[],
): boolean {
  for (const step of pre) {
    let v = condition(p, step);
    if (typeof v === "object") {
      const key = stepKey(step);
      if (!unknowns.some((u) => u.key === key))
        unknowns.push({ key, step, why: v.unknown });
      v = p.picked[key] ?? false;
    }
    if (!v) return false;
  }
  return true;
}

// ── The effects (python/dialog/post) ────────────────────────────────

const count = (v: string | undefined, fallback = 1) => {
  if (v === undefined) return fallback;
  const n = parseInt(v, 10);
  return Number.isNaN(n) ? fallback : n;
};

/** Runs an effect on the player; what it did, to show. */
function effect(
  p: PretendPlayer,
  step: string[],
  npc: string,
  finishing: (quest: string, step: number) => boolean,
): TalkEvent {
  const [name, ...args] = step;
  const say = (text: string, problem = false): TalkEvent => ({
    kind: "effect",
    text,
    problem,
  });
  switch (name) {
    case "settoken":
    case "setnpctoken": {
      const [k = "", v = ""] = args;
      const whose = name === "settoken" ? "player's" : "NPC's";
      if (v === "*") return say(`The ${whose} token ${k} is left as it is.`);
      (name === "settoken" ? p.tokens : p.npcTokens)[k] = v;
      return say(`The ${whose} token ${k} is now "${v}".`);
    }
    case "quest": {
      const [q = "", s] = args;
      const stage = parseInt(s ?? "", 10);
      const at = p.quests[q] ?? 0;
      if (Number.isNaN(stage)) return say(`Quest ${q}: no step given.`, true);
      if (at !== 0 && stage <= at)
        return say(
          `Quest ${q} is at step ${at}; it is not moved back to ${stage}.`,
          true,
        );
      p.quests[q] = stage;
      const fin = finishing(q, stage);
      if (fin && !p.done.includes(q)) p.done.push(q);
      return say(
        `${at === 0 ? "Starts" : "Moves"} quest ${q} at step ${stage}${fin ? ", which finishes it" : ""}.`,
      );
    }
    case "giveitem": {
      const [item = ""] = args;
      const n = Math.max(1, count(args[1]));
      if (item === "money") {
        p.money += n;
        return say(`${npc} gives you ${n} silver.`);
      }
      p.items[item] = (p.items[item] ?? 0) + n;
      return say(`${npc} gives you ${n} ${item} (if it has one).`);
    }
    case "givecontents":
      return say(
        `${npc} gives you a copy of what is in its ${args[0] ?? ""} (not known here).`,
      );
    case "takeitem": {
      const [item = ""] = args;
      const n = count(args[1]);
      if (item === "money") {
        if (p.money < n)
          return say(`You have less than ${n} silver to give.`, true);
        p.money -= n;
        return say(`You give ${n} silver to ${npc}.`);
      }
      const have = p.items[item] ?? 0;
      if (have === 0) return say(`You have no ${item} to give.`, true);
      if (n === 0 || n >= have) {
        delete p.items[item];
        return n > have
          ? say(`You have only ${have} ${item}, not ${n}; all are taken.`, true)
          : say(`You give ${have} ${item} to ${npc}.`);
      }
      p.items[item] = have - n;
      return say(`You give ${n} ${item} to ${npc}.`);
    }
    case "connection":
      return say(`Triggers connection ${args[0] ?? ""} on the map.`);
    case "marktime": {
      const [m = ""] = args;
      if (!p.marks.includes(m)) p.marks.push(m);
      return say(`Remembers the time as ${m}.`);
    }
    case "giveknowledge": {
      const [k = ""] = args;
      if (!p.knowledge.includes(k)) p.knowledge.push(k);
      return say(`You learn ${k}.`);
    }
    case "animate":
      return say(
        `${npc} plays ${args[1] ? `the animation ${args[1]} of ` : ""}${args[0] ?? ""}, and says nothing meanwhile.`,
      );
    default:
      return say(
        `Runs ${name ?? "?"} (${args.join(", ")}), which the tester does not know.`,
        true,
      );
  }
}

// ── JSON dialogues ──────────────────────────────────────────────────

export interface Source {
  /** The dialogue's text. */
  text: string;
  /** Its path (`maps/…`), for its includes; none for an NPC's own message. */
  path?: string;
}

/** Reads a file a dialogue includes. */
export type Loader = (path: string) => Promise<string>;

type Placed = { file: string | null; index: number } & (
  | { rule: Rule }
  /** A rule the tester cannot read, with its words and conditions
   * (`null`: they cannot be read either), and why. */
  | { broken: string; match: string[]; pre: Step[] | null }
);

const isWords = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");

/** A rule the tester cannot read, when its words can be: the game may
 * still pick it, so it keeps its place. */
function brokenRule(
  value: unknown,
): { broken: string; match: string[]; pre: Step[] | null } | null {
  const broken = ruleShapeProblem(value);
  if (broken === null || !value || typeof value !== "object") return null;
  const o = value as Record<string, unknown>;
  if (o.include !== undefined || !isWords(o.match)) return null;
  const pre =
    o.pre === undefined
      ? []
      : Array.isArray(o.pre) && o.pre.every(isWords)
        ? o.pre
        : null;
  return { broken, match: o.match, pre };
}

/** The rules, with included files' rules in their place when their
 * conditions hold, as `npc_dialog.py` reads them on each line said. */
async function rulesOf(
  src: Source,
  p: PretendPlayer,
  load: Loader,
  unknowns: Unknown[],
  events: TalkEvent[],
  file: string | null = null,
  depth = 0,
): Promise<Placed[]> {
  const out: Placed[] = [];
  const d = new DialogueFile(src.text);
  for (const [index, { value }] of d.rules().entries()) {
    const rule = asRule(value);
    if (!rule) {
      const b = brokenRule(value);
      if (b) out.push({ ...b, file, index });
      continue;
    }
    if (!rule.include) {
      out.push({ rule, file, index });
      continue;
    }
    if (!holds(p, rule.pre, unknowns)) continue;
    // Only the first file is read, as npc_dialog.py does.
    const inc = rule.include[0];
    if (inc === undefined) continue;
    if (!src.path) {
      events.push({
        kind: "note",
        text: `Cannot read ${inc}: the dialogue has no file.`,
      });
      continue;
    }
    const path = includePath(src.path, inc);
    if (depth > 8) {
      events.push({ kind: "note", text: `${path} includes too deeply.` });
      continue;
    }
    try {
      const text = await load(path);
      out.push(
        ...(await rulesOf(
          { text, path },
          p,
          load,
          unknowns,
          events,
          path,
          depth + 1,
        )),
      );
    } catch (e) {
      events.push({
        kind: "note",
        text: `Cannot read ${path}: ${(e as Error).message}`,
      });
    }
  }
  return out;
}

export interface TalkOptions {
  npc: string;
  /** Whether a quest's step finishes it. */
  finishing?: (quest: string, step: number) => boolean;
  /** Picks which of a rule's messages is said; random by default. */
  pick?: (count: number) => number;
}

/** The player's line, as shown: the text of the reply picked, if any. */
function playerLine(said: string, state: TalkState): TalkEvent {
  const r = state.offered.find((o) => o.word === said);
  return r
    ? { kind: "player", text: r.text, type: r.type }
    : { kind: "player", text: said, type: 0 };
}

const random = (n: number) => Math.floor(Math.random() * n);

/**
 * The player says `said` to an NPC with a JSON dialogue: what happens.
 * Changes `p` as the effects do.
 */
export async function sayToDialogue(
  src: Source,
  said: string,
  p: PretendPlayer,
  state: TalkState,
  load: Loader,
  opts: TalkOptions,
): Promise<Turn> {
  const unknowns: Unknown[] = [];
  const events: TalkEvent[] = [];
  const rules = await rulesOf(src, p, load, unknowns, events);
  events.unshift(playerLine(said, state));
  for (const placed of rules) {
    const { file, index } = placed;
    if ("broken" in placed) {
      if (!answers(said, placed.match)) continue;
      if (placed.pre && !holds(p, placed.pre, unknowns)) continue;
      // The game would pick this rule: what it does with it is not the
      // tester's to guess, so the turn stops here.
      events.push({
        kind: "note",
        text: `The tester cannot read the rule that answers this: ${placed.broken}`,
        rule: { file, index },
      });
      return { events, offered: [], unknowns };
    }
    const { rule } = placed;
    if (!answers(said, rule.match) || !holds(p, rule.pre, unknowns)) continue;
    const n = rule.msg.length;
    const i = n > 1 ? (opts.pick ?? random)(n) : 0;
    const text = (rule.msg[i] ?? "")
      .replaceAll("$me", opts.npc)
      .replaceAll("$you", p.name);
    events.push({
      kind: "npc",
      text,
      rule: { file, index },
      choice: n > 1 ? { index: i, of: n } : undefined,
    });
    const offered = (rule.replies ?? []).map((r) => ({
      word: r[0] ?? "",
      text: r[1] ?? "",
      type: count(r[2], 0),
    }));
    for (const step of rule.post)
      events.push(effect(p, step, opts.npc, opts.finishing ?? (() => false)));
    return { events, offered, unknowns };
  }
  events.push({ kind: "note", text: `${opts.npc} does not answer.` });
  // The replies stay offered only for the line after them.
  return { events, offered: [], unknowns };
}

// ── Old-style @match messages ───────────────────────────────────────

export interface MatchBlock {
  /** What it matches, as written: alternatives split by `|`. */
  match: string;
  message: string;
  /** In the order the server offers them (the last written first). */
  replies: Offer[];
  identifies: boolean;
}

/** Whether a message is an old-style dialogue. */
export const isMatchDialogue = (msg: string) => /^@match /m.test(msg);

/** The blocks of an `@match` message, as `parse_dialog_information` reads them. */
export function matchBlocks(msg: string): MatchBlock[] {
  const out: MatchBlock[] = [];
  let cur: MatchBlock | null = null;
  // strtok drops empty lines.
  for (const line of msg.split("\n").filter((l) => l !== "")) {
    if (line.startsWith("@match ")) {
      cur = {
        match: line.slice(7),
        message: "",
        replies: [],
        identifies: false,
      };
      out.push(cur);
    } else if (line.startsWith("@reply ") || line.startsWith("@question ")) {
      if (!cur) continue;
      const q = line.startsWith("@question ");
      const rest = line.slice(q ? 10 : 7);
      const sp = rest.indexOf(" ");
      cur.replies.unshift({
        word: sp >= 0 ? rest.slice(0, sp) : rest,
        text: sp >= 0 ? rest.slice(sp + 1) : rest,
        type: q ? 2 : 1,
      });
    } else if (line.startsWith("@identify")) {
      if (cur) cur.identifies = true;
    } else if (cur) cur.message += `${line}\n`;
  }
  return out;
}

/** The server's small pattern language (`common/re-cmp.cpp`) as a RegExp:
 * `.`, `[…]`, `$`, a leading `^`, `*` `+` `?` after a character, `\` to
 * quote; letters match either case. */
export function matchPattern(pattern: string): RegExp | null {
  let s = "";
  let i = 0;
  if (pattern[0] === "^") {
    s = "^";
    i = 1;
  }
  const esc = (c: string) => c.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&");
  while (i < pattern.length) {
    let c = pattern[i++]!;
    let token: string;
    if (c === "\\" && i < pattern.length) token = esc(pattern[i++]!);
    else if (c === ".") token = "[^]";
    else if (c === "$") token = "$";
    else if (c === "[") {
      let neg = false;
      if (pattern[i] === "^") {
        neg = true;
        i++;
      }
      let body = "";
      let first = true;
      for (;;) {
        if (i >= pattern.length) return null;
        c = pattern[i++]!;
        if (c === "]" && !first) break;
        first = false;
        body += c === "-" ? "-" : esc(c);
      }
      // A leading or trailing `-` is itself.
      body = body.replace(/^-|-$/g, "\\-");
      token = `[${neg ? "^" : ""}${body}]`;
    } else token = esc(c);
    const rep = pattern[i];
    if (rep === "*" || rep === "+" || rep === "?") {
      token += rep;
      i++;
    }
    s += token;
  }
  try {
    return new RegExp(s, "i");
  } catch {
    return null;
  }
}

/** Whether what is said matches a block's `@match`, as `matches` decides. */
export function matchesBlock(match: string, said: string): boolean {
  if (match.startsWith("*")) return true;
  return match
    .split("|")
    .filter((alt) => alt !== "")
    .some((alt) => matchPattern(alt)?.test(said) ?? false);
}

/** The player says `said` to an NPC with an `@match` message. */
export function sayToMatch(msg: string, said: string, npc: string): Turn {
  const blocks = matchBlocks(msg);
  const events: TalkEvent[] = [];
  // Every reply of the message counts, not only those offered; the last
  // written is found first.
  const all = [...blocks].reverse().flatMap((b) => b.replies);
  const index = blocks.findIndex((b) => matchesBlock(b.match, said));
  const reply = index >= 0 ? all.find((r) => r.word === said) : undefined;
  events.push(
    reply
      ? { kind: "player", text: reply.text, type: reply.type }
      : { kind: "player", text: said, type: 0 },
  );
  const b = blocks[index];
  if (!b) {
    events.push({ kind: "note", text: `${npc} does not answer.` });
    return { events, offered: [], unknowns: [] };
  }
  events.push({
    kind: "npc",
    text: b.message.replace(/\n$/, ""),
    rule: { file: null, index },
  });
  if (b.identifies)
    events.push({ kind: "effect", text: `${npc} is identified.` });
  return { events, offered: b.replies, unknowns: [] };
}

// ── Where an NPC's dialogue is ──────────────────────────────────────

/** A dialogue to talk to. */
export type TalkSource =
  | {
      kind: "json";
      text: string;
      /** The `.msg` file (`maps/…`), for its includes. */
      path?: string;
    }
  | { kind: "match"; text: string };

/** Where an object's dialogue is: a `.msg` file its `event_say` names,
 * JSON or `@match` lines in its message, or none. */
export type DialogueOf =
  | { kind: "file"; path: string }
  | { kind: "json"; text: string }
  | { kind: "match"; text: string };

// Own values only: an npc_dialog that sets no slaying runs its arch's script.
const attrOf = (o: ObjectView, key: string) =>
  o.attrs.find(([k]) => k === key)?.[1];

/**
 * The dialogue of an object on the map at `mapPath` (`maps/…`), found as
 * the server finds it: an `event_say` running `npc_dialog.py` with a file
 * as its name, else its message (JSON, or `@match` lines).
 */
export function dialogueOf(o: ObjectView, mapPath = "maps"): DialogueOf | null {
  // The npc_dialog arch is an event_say that runs it.
  const say = o.inventory?.find(
    (i) =>
      (i.arch === "npc_dialog" && attrOf(i, "slaying") === undefined) ||
      ((i.arch === "event_say" || i.arch === "npc_dialog") &&
        /npc_dialog\.py$/.test(attrOf(i, "slaying") ?? "")),
  );
  const name = say ? attrOf(say, "name")?.trim() : undefined;
  if (name && name !== "npc_dialog")
    return {
      kind: "file",
      // Names are from the top of the maps, with or without a `/`.
      path: includePath(mapPath, name.startsWith("/") ? name : `/${name}`),
    };
  const msg = o.msg ?? "";
  if (msg.startsWith("{")) return { kind: "json", text: msg };
  if (isMatchDialogue(msg)) return { kind: "match", text: msg };
  return null;
}

/** The NPC's name: its own, or its arch's. */
export const speakerName = (o: ObjectView) => attrOf(o, "name") ?? o.arch;
