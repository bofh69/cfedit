// NPC dialogues: the `.msg` files under `maps/`, JSON read by the maps
// repository's `python/dialog/npc_dialog.py`:
//
//   { "location": "scorn_gate",
//     "rules": [
//       { "match": ["hello", "hi"],
//         "pre": [["token", "met", "0"]],
//         "post": [["settoken", "met", "1"]],
//         "msg": ["Welcome!", "Hello there."],
//         "replies": [["quest", "Any work?", "2"]] },
//       { "include": ["common.msg"], "pre": [["quest", "x", "10"]] } ] }
//
// The first rule whose words match what the player says (a word is found
// anywhere in it; `*` matches everything) and whose conditions (`pre`) all
// hold is used: the NPC says one of its messages at random, its effects
// (`post`) happen, and its replies are offered to the player. `location`
// names where the player's tokens are kept.
//
// The files are written by hand, each in its own layout. Edits change only
// the values they touch, in place, so a change is a small diff: the JSON is
// parsed with the position of every value.

export class DialogueParseError extends Error {
  readonly line: number;

  constructor(line: number, message: string) {
    super(`line ${line}: ${message}`);
    this.line = line;
  }
}

// ── JSON with positions ─────────────────────────────────────────────

export type JNode = { start: number; end: number } & (
  | { kind: "object"; members: JMember[] }
  | { kind: "array"; items: JNode[] }
  | { kind: "value"; value: string | number | boolean | null }
);

export interface JMember {
  key: string;
  /** Where the key's opening quote is. */
  keyStart: number;
  keyEnd: number;
  value: JNode;
}

function lineAt(text: string, at: number): number {
  let n = 1;
  for (let i = 0; i < at && i < text.length; i++) if (text[i] === "\n") n++;
  return n;
}

/** Parses JSON, keeping where every value starts and ends. */
export function parseJson(text: string): JNode {
  let i = 0;
  const fail = (msg: string): never => {
    throw new DialogueParseError(lineAt(text, i), msg);
  };
  const ws = () => {
    while (i < text.length && " \t\r\n﻿".includes(text[i]!)) i++;
  };
  const str = (): string => {
    const start = i;
    i++;
    while (i < text.length && text[i] !== '"') {
      if (text[i] === "\\") i++;
      else if (text[i] === "\n") fail("a line break inside a string");
      i++;
    }
    if (i >= text.length) fail("a string without its closing quote");
    i++;
    try {
      return JSON.parse(text.slice(start, i)) as string;
    } catch {
      return fail("a bad escape in a string");
    }
  };
  const value = (): JNode => {
    ws();
    const start = i;
    const c = text[i];
    if (c === "{") {
      i++;
      const members: JMember[] = [];
      ws();
      if (text[i] === "}") {
        i++;
        return { kind: "object", members, start, end: i };
      }
      for (;;) {
        ws();
        if (text[i] !== '"') fail("expected a key in quotes");
        const keyStart = i;
        const key = str();
        const keyEnd = i;
        ws();
        if (text[i] !== ":") fail(`expected : after "${key}"`);
        i++;
        members.push({ key, keyStart, keyEnd, value: value() });
        ws();
        if (text[i] === ",") {
          i++;
          continue;
        }
        if (text[i] === "}") {
          i++;
          return { kind: "object", members, start, end: i };
        }
        fail("expected , or } (is a comma missing?)");
      }
    }
    if (c === "[") {
      i++;
      const items: JNode[] = [];
      ws();
      if (text[i] === "]") {
        i++;
        return { kind: "array", items, start, end: i };
      }
      for (;;) {
        items.push(value());
        ws();
        if (text[i] === ",") {
          i++;
          continue;
        }
        if (text[i] === "]") {
          i++;
          return { kind: "array", items, start, end: i };
        }
        fail("expected , or ] (is a comma missing?)");
      }
    }
    if (c === '"') return { kind: "value", value: str(), start, end: i };
    const m = /^(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(
      text.slice(i, i + 40),
    );
    if (!m)
      return fail(i >= text.length ? "the text ends early" : "unexpected text");
    i += m[0].length;
    return {
      kind: "value",
      value: JSON.parse(m[0]) as string | number | boolean | null,
      start,
      end: i,
    };
  };
  const root = value();
  ws();
  if (i < text.length) fail("text after the end");
  return root;
}

/** The plain value of a node. */
export function plain(n: JNode): unknown {
  if (n.kind === "value") return n.value;
  if (n.kind === "array") return n.items.map(plain);
  const o: Record<string, unknown> = {};
  for (const m of n.members) o[m.key] = plain(m.value);
  return o;
}

/** JSON on one line, with a space after commas, as the dialogues have it. */
export function compact(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(compact).join(", ")}]`;
  if (v && typeof v === "object")
    return `{${Object.entries(v)
      .map(([k, x]) => `${JSON.stringify(k)}: ${compact(x)}`)
      .join(", ")}}`;
  return JSON.stringify(v ?? null);
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

interface Splice {
  start: number;
  end: number;
  text: string;
}

function apply(text: string, splices: Splice[]): string {
  let out = text;
  for (const s of [...splices].sort((a, b) => b.start - a.start))
    out = out.slice(0, s.start) + s.text + out.slice(s.end);
  return out;
}

/** How an object's members are laid out, to add more like them. */
function layout(text: string, o: JNode & { kind: "object" }) {
  const ms = o.members;
  const first = ms[0];
  const between =
    ms.length > 1
      ? text.slice(ms[0]!.value.end, ms[1]!.keyStart)
      : first
        ? "," + text.slice(o.start + 1, first.keyStart)
        : ", ";
  const colon = first ? text.slice(first.keyEnd, first.value.start) : " : ";
  return { between, colon };
}

/**
 * The splice that turns object `o` into `next`: members it keeps stay as
 * they were (a changed value is replaced in place), with the separators
 * that followed them; missing ones go; new ones are added at the end,
 * laid out like the others.
 */
function objectSplices(
  text: string,
  o: JNode & { kind: "object" },
  next: Record<string, unknown>,
): Splice[] {
  const { between, colon } = layout(text, o);
  const ms = o.members;
  const kept = ms.filter((m) => m.key in next);
  const parts: string[] = [];
  kept.forEach((m, k) => {
    const value = same(plain(m.value), next[m.key])
      ? text.slice(m.value.start, m.value.end)
      : compact(next[m.key]);
    parts.push(text.slice(m.keyStart, m.value.start) + value);
    if (k < kept.length - 1) {
      // The separator that followed it in the file.
      const after = ms[ms.indexOf(m) + 1];
      parts.push(after ? text.slice(m.value.end, after.keyStart) : between);
    }
  });
  const added = Object.keys(next).filter((k) => !ms.some((m) => m.key === k));
  for (const k of added) {
    if (parts.length) parts.push(between);
    parts.push(`${JSON.stringify(k)}${colon}${compact(next[k])}`);
  }
  const body = parts.join("");
  if (!ms.length)
    return [
      { start: o.start + 1, end: o.end - 1, text: body ? ` ${body} ` : "" },
    ];
  return [{ start: ms[0]!.keyStart, end: ms.at(-1)!.value.end, text: body }];
}

// ── Rules ───────────────────────────────────────────────────────────

/** A condition or effect: its name, then its arguments. */
export type Step = string[];

export interface Rule {
  comment?: string;
  match: string[];
  pre: Step[];
  post: Step[];
  msg: string[];
  /** `[word, text, type]`: what the player is offered to say. */
  replies?: string[][];
  /** Other dialogue files to read rules from, when `pre` holds. */
  include?: string[];
}

/** The keys a rule may have, in the order new ones are written. */
export const RULE_KEYS = [
  "comment",
  "match",
  "pre",
  "post",
  "msg",
  "replies",
  "include",
] as const;

const isStrings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");

/**
 * What is wrong with a rule's `replies`, naming the first bad reply, or
 * `null` when each is `[word, text]` or `[word, text, type]`.
 */
export function repliesProblem(replies: unknown): string | null {
  if (!Array.isArray(replies))
    return '"replies" must be a list of replies: [["word", "text"], …].';
  for (const r of replies) {
    const shown = JSON.stringify(r);
    if (
      !Array.isArray(r) ||
      !r.every((x) => typeof x === "string" || typeof x === "number")
    )
      return `The reply ${shown} must be [word, text] or [word, text, type].`;
    if (r.length < 2)
      // CFDialog.py adds each reply as reply[0], reply[1] after the NPC
      // has spoken, and stops there.
      return `The reply ${shown} has no text: write [word, text], the text being what the player is shown saying. In the game the NPC says its message, then the script stops at this reply, so the rule's effects do not happen.`;
    if (r.length > 3)
      return `The reply ${shown} has more than [word, text, type].`;
  }
  return null;
}

/**
 * Why a rule's shape is not one the form shows (and the tester cannot
 * read), or `null` when it is.
 */
export function ruleShapeProblem(v: unknown): string | null {
  if (!v || typeof v !== "object" || Array.isArray(v))
    return "A rule must be a JSON object.";
  const o = v as Record<string, unknown>;
  const steps = (x: unknown) =>
    x === undefined || (Array.isArray(x) && x.every(isStrings));
  if (o.comment !== undefined && typeof o.comment !== "string")
    return "The comment must be a string.";
  for (const key of ["pre", "post"] as const)
    if (!steps(o[key]))
      return `"${key}" must be a list of ${key === "pre" ? "conditions" : "effects"}, each a list of words.`;
  if (o.include !== undefined) {
    if (!isStrings(o.include))
      return '"include" must be a list of dialogue files.';
  } else {
    if (!isStrings(o.match))
      return 'A rule needs "match": the words it answers.';
    if (!isStrings(o.msg)) return 'A rule needs "msg": what the NPC says.';
  }
  if (o.match !== undefined && !isStrings(o.match))
    return '"match" must be a list of words.';
  if (o.msg !== undefined && !isStrings(o.msg))
    return '"msg" must be a list of messages.';
  if (o.replies !== undefined) return repliesProblem(o.replies);
  return null;
}

/** A rule's fields, or `null` when its shape is not one the form shows. */
export function asRule(v: unknown): Rule | null {
  if (ruleShapeProblem(v) !== null) return null;
  const o = v as Record<string, unknown>;
  return {
    comment: o.comment as string | undefined,
    match: (o.match as string[] | undefined) ?? [],
    pre: (o.pre as Step[] | undefined) ?? [],
    post: (o.post as Step[] | undefined) ?? [],
    msg: (o.msg as string[] | undefined) ?? [],
    replies: (o.replies as unknown[][] | undefined)?.map((r) => r.map(String)),
    include: o.include as string[] | undefined,
  };
}

/**
 * The rule as JSON fields, keeping the keys `old` had (and others it had
 * that the form does not show), leaving out empty optional ones it did
 * not have.
 */
export function ruleObject(
  rule: Rule,
  old: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const fields: Record<string, unknown> = {
    comment: rule.comment === "" ? undefined : rule.comment,
    match:
      rule.include && !rule.match.length && !("match" in old)
        ? undefined
        : rule.match,
    pre: rule.pre,
    post:
      rule.include && !rule.post.length && !("post" in old)
        ? undefined
        : rule.post,
    msg:
      rule.include && !rule.msg.length && !("msg" in old)
        ? undefined
        : rule.msg,
    replies: rule.replies
      ? rule.replies.map((r, k) =>
          replyValue(r, (old.replies as unknown[][] | undefined)?.[k]),
        )
      : undefined,
    include: rule.include,
  };
  const optional = new Set(["comment", "pre", "post", "replies"]);
  const want = (k: string) => {
    const v = fields[k];
    if (v === undefined) return false;
    if (optional.has(k) && Array.isArray(v) && v.length === 0 && !(k in old))
      return false;
    return true;
  };
  for (const k of Object.keys(old)) {
    if (!(RULE_KEYS as readonly string[]).includes(k)) out[k] = old[k];
    else if (want(k)) out[k] = fields[k];
  }
  for (const k of RULE_KEYS) if (!(k in out) && want(k)) out[k] = fields[k];
  return out;
}

/** A reply's type stays a number if it was one in the file. */
function replyValue(r: string[], old: unknown[] | undefined): unknown[] {
  if (r[2] !== undefined && typeof old?.[2] === "number" && /^\d+$/.test(r[2]))
    return [r[0], r[1], Number(r[2])];
  return r;
}

// ── The file ────────────────────────────────────────────────────────

export class DialogueFile {
  readonly text: string;
  readonly root: JNode;

  constructor(text: string) {
    this.text = text;
    this.root = parseJson(text);
  }

  private member(key: string): JMember | undefined {
    return this.root.kind === "object"
      ? this.root.members.find((m) => m.key === key)
      : undefined;
  }

  /** The `rules` array, if the file has one. */
  rulesNode(): (JNode & { kind: "array" }) | null {
    const r = this.member("rules")?.value;
    return r?.kind === "array" ? r : null;
  }

  location(): string | undefined {
    const v = this.member("location")?.value;
    return v?.kind === "value" && typeof v.value === "string"
      ? v.value
      : undefined;
  }

  /** Each rule's plain value and its text. */
  rules(): { value: unknown; text: string }[] {
    return (this.rulesNode()?.items ?? []).map((n) => ({
      value: plain(n),
      text: this.text.slice(n.start, n.end),
    }));
  }

  private with(splices: Splice[]): DialogueFile {
    return new DialogueFile(apply(this.text, splices));
  }

  setLocation(value: string | null): DialogueFile {
    if (this.root.kind !== "object")
      throw new Error("the file is not an object");
    const next: Record<string, unknown> = {};
    for (const m of this.root.members) next[m.key] = plain(m.value);
    if (value === null) delete next.location;
    else if ("location" in next) next.location = value;
    else {
      // A new location goes first, as in the other dialogues.
      const first = this.root.members[0];
      const { between, colon } = layout(this.text, this.root);
      const add = `"location"${colon}${JSON.stringify(value)}`;
      if (!first)
        return this.with([
          {
            start: this.root.start + 1,
            end: this.root.start + 1,
            text: ` ${add} `,
          },
        ]);
      return this.with([
        { start: first.keyStart, end: first.keyStart, text: add + between },
      ]);
    }
    return this.with(objectSplices(this.text, this.root, next));
  }

  /** Changes rule `i` to `next` (its whole JSON object). */
  setRule(i: number, next: Record<string, unknown>): DialogueFile {
    const n = this.rulesNode()?.items[i];
    if (!n) throw new Error("no such rule");
    if (n.kind !== "object")
      return this.with([{ start: n.start, end: n.end, text: compact(next) }]);
    return this.with(objectSplices(this.text, n, next));
  }

  /** Replaces rule `i` with this JSON text (checked to parse). */
  setRuleText(i: number, raw: string): DialogueFile {
    const n = this.rulesNode()?.items[i];
    if (!n) throw new Error("no such rule");
    parseJson(raw);
    return this.with([{ start: n.start, end: n.end, text: raw }]);
  }

  /** A new rule laid out like rule `like` (its braces and line breaks). */
  ruleText(rule: Record<string, unknown>, like?: number): string {
    const items = this.rulesNode()?.items ?? [];
    const model = items[like ?? items.length - 1] ?? items[0];
    if (!model || model.kind !== "object" || !model.members.length)
      return `{${compact(rule).slice(1, -1).replace(/^/, " ")} }`;
    const { between, colon } = layout(this.text, model);
    const open = this.text.slice(model.start + 1, model.members[0]!.keyStart);
    const close = this.text.slice(
      model.members.at(-1)!.value.end,
      model.end - 1,
    );
    const body = Object.entries(rule)
      .map(([k, v]) => `${JSON.stringify(k)}${colon}${compact(v)}`)
      .join(between);
    return `{${open}${body}${close}}`;
  }

  /** Puts a rule at position `at` (the end when `at` is the length). */
  insertRule(at: number, rule: Record<string, unknown>): DialogueFile {
    const arr = this.rulesNode();
    if (!arr) throw new Error("the file has no rules list");
    const items = arr.items;
    const raw = this.ruleText(rule, Math.min(at, items.length - 1));
    if (!items.length)
      return this.with([
        { start: arr.start + 1, end: arr.end - 1, text: `\n${raw}\n` },
      ]);
    const sep =
      items.length > 1 ? this.text.slice(items[0]!.end, items[1]!.start) : ", ";
    if (at < items.length)
      return this.with([
        { start: items[at]!.start, end: items[at]!.start, text: raw + sep },
      ]);
    const last = items.at(-1)!;
    return this.with([{ start: last.end, end: last.end, text: sep + raw }]);
  }

  removeRule(i: number): DialogueFile {
    const items = this.rulesNode()?.items ?? [];
    const n = items[i];
    if (!n) throw new Error("no such rule");
    const next = items[i + 1];
    const prev = items[i - 1];
    if (next) return this.with([{ start: n.start, end: next.start, text: "" }]);
    if (prev) return this.with([{ start: prev.end, end: n.end, text: "" }]);
    return this.with([{ start: n.start, end: n.end, text: "" }]);
  }

  /** Swaps rule `i` with the one after it (or before, with `by` -1). */
  moveRule(i: number, by: 1 | -1): DialogueFile {
    const items = this.rulesNode()?.items ?? [];
    const a = items[Math.min(i, i + by)];
    const b = items[Math.max(i, i + by)];
    if (!a || !b) return this;
    const ta = this.text.slice(a.start, a.end);
    const tb = this.text.slice(b.start, b.end);
    return this.with([
      { start: a.start, end: a.end, text: tb },
      { start: b.start, end: b.end, text: ta },
    ]);
  }
}

// ── Conditions and effects ──────────────────────────────────────────

export interface StepSpec {
  about: string;
  /** Names of the arguments; the last one repeats when `max` is 0. */
  args: string[];
  min: number;
  /** 0: no limit. */
  max: number;
  /** Patterns the arguments must start with, as `dialog_check.py` has them. */
  patterns?: (RegExp | null)[];
  /** Arguments that name a quest, and a step of it. */
  quest?: { name: number; step?: number; range?: boolean };
}

const D = /^\d/;

/** The conditions in `python/dialog/pre`. */
export const CONDITIONS: Record<string, StepSpec> = {
  token: {
    about:
      "The player's token is set to one of these values (kept with the player).",
    args: ["token", "value"],
    min: 2,
    max: 0,
  },
  npctoken: {
    about:
      "The NPC's token is set to one of these values (lost when the map resets).",
    args: ["token", "value"],
    min: 2,
    max: 0,
  },
  quest: {
    about:
      'The player is at or past this step of the quest ("=20": exactly at it, "10-30": between them).',
    args: ["quest", "step"],
    min: 2,
    max: 2,
    patterns: [null, /^(=|)\d+(|-\d+)/],
    quest: { name: 0, step: 1, range: true },
  },
  questdone: {
    about: "The player has finished the quest at least once.",
    args: ["quest"],
    min: 1,
    max: 1,
    quest: { name: 0 },
  },
  item: {
    about:
      "The player has this many of the item, by name (1 if left out); for money, its value in silver.",
    args: ["item name", "number"],
    min: 1,
    max: 2,
    patterns: [null, /^\d+/],
  },
  archininventory: {
    about: "The player has an item of this arch (skills and spells too).",
    args: ["arch"],
    min: 1,
    max: 1,
  },
  knowledgeknown: {
    about: "The player has this knowledge.",
    args: ["knowledge"],
    min: 1,
    max: 1,
  },
  level: {
    about: "The player is at least at this level.",
    args: ["level"],
    min: 1,
    max: 1,
    patterns: [D],
  },
  age: {
    about:
      "At least this long has passed since the marker was set (with marktime).",
    args: ["marker", "years", "months", "days", "hours", "minutes"],
    min: 6,
    max: 6,
    patterns: [null, D, D, D, D, D],
  },
};

/** The effects in `python/dialog/post`. */
export const EFFECTS: Record<string, StepSpec> = {
  settoken: {
    about: "Sets the player's token (kept with the player).",
    args: ["token", "value"],
    min: 2,
    max: 2,
  },
  setnpctoken: {
    about: "Sets the NPC's token (lost when the map resets).",
    args: ["token", "value"],
    min: 2,
    max: 2,
  },
  quest: {
    about: "Moves the player to this step of the quest.",
    args: ["quest", "step"],
    min: 2,
    max: 2,
    patterns: [null, /^\d+/],
    quest: { name: 0, step: 1 },
  },
  giveitem: {
    about:
      "Gives the player copies of an item the NPC has (by name; also from its NPC_Gift_Box).",
    args: ["item name", "number"],
    min: 1,
    max: 2,
    patterns: [null, D],
  },
  givecontents: {
    about:
      "Gives the player a copy of everything in the NPC's container of this name.",
    args: ["container name"],
    min: 1,
    max: 1,
  },
  takeitem: {
    about:
      "Takes items from the player, by name (1 if left out, 0 for all of them).",
    args: ["item name", "number"],
    min: 1,
    max: 2,
    patterns: [null, D],
  },
  connection: {
    about: "Triggers this connection on the NPC's map, as a button would.",
    args: ["connection"],
    min: 1,
    max: 1,
    patterns: [/^\d+/],
  },
  marktime: {
    about: "Remembers now under this marker, for an age condition.",
    args: ["marker"],
    min: 1,
    max: 1,
  },
  giveknowledge: {
    about: "Gives the player this knowledge.",
    args: ["knowledge code"],
    min: 1,
    max: 1,
  },
  animate: {
    about:
      "Plays an animation from a scene file; the NPC does not answer meanwhile.",
    args: ["scene file", "animation"],
    min: 1,
    max: 2,
  },
};

/** What a reply's type means. */
export const REPLY_TYPES: [string, string][] = [
  ["0", "says"],
  ["1", "replies"],
  ["2", "asks"],
];

/** Longest message the server takes without a warning. */
export const MAX_MSG = 2048;

// ── Checks ──────────────────────────────────────────────────────────

export interface Quest {
  file: string;
  title?: string;
  steps: number[];
  finishing?: number[];
}

export interface DialogueProblem {
  /** The rule, or `null` for the file. */
  rule: number | null;
  level: "error" | "warning";
  message: string;
}

/** Whether `word`, said by the player, triggers a rule with these words. */
export function answers(word: string, match: string[]): boolean {
  const w = word.toLowerCase();
  return match.some((k) => k === "*" || w.includes(k.toLowerCase()));
}

function stepProblems(
  step: unknown,
  specs: Record<string, StepSpec>,
  what: "condition" | "effect",
  quests: Record<string, Quest> | null,
): { level: "error" | "warning"; message: string }[] {
  if (!isStrings(step) || step.length === 0)
    return [{ level: "error", message: `A ${what} must be a list of words.` }];
  const [name, ...args] = step;
  const spec = specs[name!];
  if (!spec)
    return [
      {
        level: "error",
        message: `There is no ${what} ${name} (known: ${Object.keys(specs).join(", ")}).`,
      },
    ];
  const out: { level: "error" | "warning"; message: string }[] = [];
  if (args.length < spec.min)
    out.push({
      level: "error",
      message: `${name} needs ${spec.min === spec.max ? spec.min : `at least ${spec.min}`} argument${spec.min === 1 ? "" : "s"} (${spec.args.join(", ")}).`,
    });
  else if (spec.max && args.length > spec.max)
    out.push({
      level: "warning",
      message: `${name} takes ${spec.max === spec.min ? spec.max : `at most ${spec.max}`} argument${spec.max === 1 ? "" : "s"}; the rest is not used.`,
    });
  args.forEach((a, k) => {
    const p = spec.patterns?.[k];
    if (p && !p.test(a))
      out.push({
        level: "error",
        message: `${name}: ${spec.args[k]} "${a}" is not a number${spec.quest?.range && k === spec.quest.step ? ", =number or a range" : ""}.`,
      });
  });
  const q = spec.quest;
  const qname = q ? args[q.name] : undefined;
  if (q && qname && quests) {
    const quest = quests[qname];
    if (!quest)
      out.push({ level: "warning", message: `There is no quest ${qname}.` });
    else if (q.step !== undefined && args[q.step] !== undefined) {
      const nums = (args[q.step]!.match(/\d+/g) ?? []).map(Number);
      const missing = nums.filter(
        (n, k) =>
          !quest.steps.includes(n) &&
          // A range's ends need not be steps, but its start usually is.
          !(q.range && /-/.test(args[q.step!]!) && k > 0) &&
          !(n === 0 && q.range),
      );
      for (const n of missing)
        out.push({
          level: "warning",
          message: `The quest ${qname} has no step ${n}.`,
        });
    }
  }
  return out;
}

/**
 * What is wrong in a dialogue: its shape, rules that need words and
 * messages, conditions and effects that do not exist or have the wrong
 * arguments, quests and steps that do not exist (with `quests`), messages
 * longer than the server takes, replies no rule answers, and rules that
 * can never be used.
 */
export function dialogueProblems(
  file: DialogueFile,
  quests: Record<string, Quest> | null,
): DialogueProblem[] {
  const out: DialogueProblem[] = [];
  const add = (
    rule: number | null,
    level: DialogueProblem["level"],
    message: string,
  ) => out.push({ rule, level, message });
  const root = file.root;
  if (root.kind !== "object") {
    add(null, "error", "A dialogue is a JSON object with a rules list.");
    return out;
  }
  for (const m of root.members) {
    if (m.key === "location") {
      if (m.value.kind !== "value" || typeof m.value.value !== "string")
        add(null, "error", "The location must be a string.");
    } else if (m.key !== "rules")
      add(null, "warning", `The dialogue does not use "${m.key}".`);
  }
  const rulesNode = file.rulesNode();
  if (!rulesNode) {
    add(null, "error", "The dialogue has no rules list.");
    return out;
  }
  const rules = file.rules().map((r) => r.value);
  const shapes = rules.map(asRule);
  let catchAll: number | null = null;
  rules.forEach((v, i) => {
    if (!v || typeof v !== "object" || Array.isArray(v)) {
      add(i, "error", "A rule must be a JSON object.");
      return;
    }
    const o = v as Record<string, unknown>;
    for (const k of Object.keys(o))
      if (!(RULE_KEYS as readonly string[]).includes(k))
        add(i, "warning", `Rules do not use "${k}".`);
    if (o.comment !== undefined && typeof o.comment !== "string")
      add(i, "error", "The comment must be a string.");
    for (const key of ["pre", "post"] as const) {
      const x = o[key];
      if (x === undefined) continue;
      if (!Array.isArray(x) || (x.length > 0 && !x.some(Array.isArray))) {
        add(
          i,
          "error",
          `"${key}" must be a list of ${key === "pre" ? "conditions" : "effects"}, each a list: [["quest", "x", "10"]], not ["quest", "x", "10"].`,
        );
        continue;
      }
      for (const s of x)
        for (const p of stepProblems(
          s,
          key === "pre" ? CONDITIONS : EFFECTS,
          key === "pre" ? "condition" : "effect",
          quests,
        ))
          add(i, p.level, p.message);
    }
    if (o.include !== undefined) {
      if (!isStrings(o.include) || o.include.length === 0)
        add(i, "error", "include must be a list of dialogue files.");
      return;
    }
    if (!isStrings(o.match) || o.match.length === 0)
      add(
        i,
        "error",
        'A rule needs "match": the words it answers ("*" for anything).',
      );
    if (!isStrings(o.msg) || o.msg.length === 0)
      add(i, "error", 'A rule needs "msg": what the NPC says.');
    else
      o.msg.forEach((m, k) => {
        if (m.length > MAX_MSG)
          add(
            i,
            "warning",
            `Message ${k + 1} is ${m.length} characters; the server warns above ${MAX_MSG}.`,
          );
      });
    if (o.replies !== undefined) {
      const bad = repliesProblem(o.replies);
      if (bad) add(i, "error", bad);
      else if (shapes[i]?.replies)
        for (const r of shapes[i]!.replies!) {
          if (r[2] !== undefined && !["0", "1", "2"].includes(r[2]))
            add(
              i,
              "error",
              `The reply "${r[0]}" has type ${r[2]}; it must be 0, 1 or 2.`,
            );
          if (!shapes.some((s) => s && !s.include && answers(r[0]!, s.match)))
            add(i, "warning", `No rule answers the reply "${r[0]}".`);
        }
    }
    if (
      catchAll === null &&
      isStrings(o.match) &&
      o.match.includes("*") &&
      (o.pre === undefined || (Array.isArray(o.pre) && o.pre.length === 0))
    )
      catchAll = i;
  });
  if (catchAll !== null && catchAll < rules.length - 1)
    add(
      catchAll,
      "warning",
      `This rule answers everything with no conditions, so the ${rules.length - 1 - catchAll} rule${rules.length - 2 === catchAll ? "" : "s"} after it ${rules.length - 2 === catchAll ? "is" : "are"} never used.`,
    );
  return out;
}

/** The file an `include` names, from the dialogue at `path` (`maps/…`). */
export function includePath(path: string, include: string): string {
  const parts = path.split("/");
  const mount = parts[0]!;
  if (include.startsWith("/")) return `${mount}${include}`;
  const out = parts.slice(0, -1);
  for (const p of include.split("/")) {
    if (p === "..") {
      if (out.length > 1) out.pop();
    } else if (p && p !== ".") out.push(p);
  }
  return out.join("/");
}
