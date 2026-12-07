// An editable, lossless model of a `.quests` file, as the server's
// QuestLoader reads it:
//
//   quest scorn/GoblinKing
//   title The Goblin King
//   face quest_generic.111
//   parent scorn/Aristocracy
//   restart 1
//   description
//   Kill the goblin king.
//   end_description
//   step 10
//   description
//   I was asked to kill the goblin king.
//   end_description
//   setwhen
//   scorn/OtherQuest 10-20
//   end_setwhen
//   end_step
//   step 20
//   finishes_quest
//   …
//   end_step
//   end_quest
//
// Every line is kept with its own terminator, and lines the model does not
// know stay where they are, so an edit only changes the lines it touches.

export class QuestParseError extends Error {
  readonly line: number;

  constructor(line: number, message: string) {
    super(`line ${line}: ${message}`);
    this.line = line;
  }
}

/** A `description`, `comment` or `setwhen` block, with its lines. */
export interface Block {
  kind: string;
  start: string;
  lines: string[];
  end: string;
}

export type StepPart = { line: string } | { block: Block };

export interface Step {
  head: string;
  /** The step number, or `NaN` when the line has none. */
  number: number;
  parts: StepPart[];
  end: string;
}

export type QuestPart = { line: string } | { block: Block } | { step: Step };

export interface QuestDef {
  name: string;
  head: string;
  parts: QuestPart[];
  end: string;
}

export type QuestItem = QuestDef | string;

/** Keys of a quest, as the server reads them, and what they do. */
export const QUEST_FIELDS: {
  key: string;
  label: string;
  about: string;
  number?: boolean;
}[] = [
  {
    key: "title",
    label: "Title",
    about: "The quest's name, as the player sees it.",
  },
  {
    key: "face",
    label: "Face",
    about: "The picture shown with the quest (quest_generic.111 if left out).",
  },
  {
    key: "parent",
    label: "Parent",
    about:
      "A quest this one is part of: the client shows it under that quest. The parent must be defined first.",
  },
  {
    key: "restart",
    label: "Can be done again",
    about: "The quest can be done again once finished.",
    number: true,
  },
  {
    key: "is_system",
    label: "Hidden",
    about: "A system quest, which players do not see.",
    number: true,
  },
];

const BLOCK_ENDS: Record<string, string> = {
  description: "end_description",
  comment: "end_comment",
  setwhen: "end_setwhen",
};

function content(raw: string): string {
  return raw.replace(/[\r\n]+$/, "");
}

function terminator(raw: string): string {
  return raw.slice(content(raw).length);
}

/** A line's keyword and value, or `null` for blank lines and comments. */
function keyed(raw: string): [string, string] | null {
  const t = content(raw).trim();
  if (!t || t.startsWith("#")) return null;
  const m = /^(\S+)\s*(.*)$/.exec(t)!;
  return [m[1]!, m[2]!.trim()];
}

// ── Reading ─────────────────────────────────────────────────────────

/** The quest's value for `key` (not in its steps), if set. */
export function questField(q: QuestDef, key: string): string | undefined {
  for (const p of q.parts) {
    if (!("line" in p)) continue;
    const k = keyed(p.line);
    if (k && k[0] === key) return k[1];
  }
  return undefined;
}

function blockOf(
  parts: readonly (QuestPart | StepPart)[],
  kind: string,
): Block | undefined {
  for (const p of parts)
    if ("block" in p && p.block.kind === kind) return p.block;
  return undefined;
}

/** A block's text, its lines joined with `\n`, or `undefined` without one. */
export function blockText(b: Block | undefined): string | undefined {
  return b?.lines.map(content).join("\n");
}

export function questText(q: QuestDef, kind: "description" | "comment") {
  return blockText(blockOf(q.parts, kind));
}

export function stepsOf(q: QuestDef): Step[] {
  return q.parts.flatMap((p) => ("step" in p ? [p.step] : []));
}

export function stepText(s: Step): string | undefined {
  return blockText(blockOf(s.parts, "description"));
}

export function finishes(s: Step): boolean {
  return s.parts.some(
    (p) => "line" in p && keyed(p.line)?.[0] === "finishes_quest",
  );
}

/** The step's `setwhen` lines (blank lines left out). */
export function setwhenOf(s: Step): string[] {
  const b = blockOf(s.parts, "setwhen");
  return (b?.lines ?? []).map((l) => content(l).trim()).filter(Boolean);
}

/** A `setwhen` condition, as the server reads it. `to` is `null` for open. */
export type Condition =
  | { quest: string; finished: true }
  | { quest: string; finished: false; from: number; to: number };

export function parseCondition(line: string): Condition | null {
  const m = /^(\S+)\s+(.*)$/.exec(line.trim());
  if (!m) return null;
  const [, quest, state] = m as unknown as [string, string, string];
  let r: RegExpExecArray | null;
  if ((r = /^(\d+)-(\d+)/.exec(state)))
    return { quest, finished: false, from: +r[1]!, to: +r[2]! };
  if ((r = /^<=(\d+)/.exec(state)))
    return { quest, finished: false, from: 0, to: +r[1]! };
  if ((r = /^(\d+)/.exec(state)))
    return { quest, finished: false, from: +r[1]!, to: +r[1]! };
  if (state.includes("finished")) return { quest, finished: true };
  return null;
}

export function conditionText(c: Condition): string {
  if (c.finished) return `${c.quest} finished`;
  if (c.from === 0) return `${c.quest} <=${c.to}`;
  if (c.from === c.to) return `${c.quest} ${c.to}`;
  return `${c.quest} ${c.from}-${c.to}`;
}

// ── Changing (on a quest the caller has copied) ─────────────────────

function lineOf(text: string, newline: string): string[] {
  return text === "" ? [] : text.split("\n").map((l) => l + newline);
}

function setBlock(
  parts: (QuestPart | StepPart)[],
  kind: string,
  text: string | null,
  newline: string,
  insertAt: () => number,
) {
  const at = parts.findIndex((p) => "block" in p && p.block.kind === kind);
  if (text === null) {
    if (at >= 0) parts.splice(at, 1);
    return;
  }
  const end = BLOCK_ENDS[kind]!;
  if (text.split("\n").some((l) => l.trim() === end))
    throw new Error(`A line cannot be just “${end}”.`);
  const lines = lineOf(text, newline);
  if (at >= 0) {
    const b = (parts[at] as { block: Block }).block;
    // A last line without a terminator keeps the block closed.
    b.lines = lines;
    if (!terminator(b.start)) b.start += newline;
    return;
  }
  parts.splice(insertAt(), 0, {
    block: { kind, start: `${kind}${newline}`, lines, end: `${end}${newline}` },
  });
}

/** Where a new quest key goes: after the quest's other keys, before its
 * description, comment and steps. */
function fieldSlot(q: QuestDef): number {
  let last = -1;
  for (let i = 0; i < q.parts.length; i++) {
    const p = q.parts[i]!;
    if ("step" in p || "block" in p) break;
    if (keyed(p.line)) last = i;
  }
  return last + 1;
}

export function setQuestField(
  q: QuestDef,
  key: string,
  value: string | null,
  newline: string,
) {
  const at = q.parts.findIndex(
    (p) => "line" in p && keyed(p.line)?.[0] === key,
  );
  if (value === null) {
    if (at >= 0) {
      q.parts.splice(at, 1);
      setQuestField(q, key, null, newline);
    }
    return;
  }
  if (/[\r\n]/.test(value)) throw new Error("A value must be one line.");
  if (at >= 0) {
    const old = (q.parts[at] as { line: string }).line;
    q.parts[at] = { line: `${key} ${value}${terminator(old) || newline}` };
    return;
  }
  // The title goes first.
  const slot = key === "title" ? 0 : fieldSlot(q);
  q.parts.splice(slot, 0, { line: `${key} ${value}${newline}` });
}

export function setQuestText(
  q: QuestDef,
  kind: "description" | "comment",
  text: string | null,
  newline: string,
) {
  setBlock(q.parts, kind, text, newline, () => {
    // The description before the comment; both before the steps.
    const first = q.parts.findIndex((p) => "step" in p);
    if (kind === "description") {
      const comment = q.parts.findIndex(
        (p) => "block" in p && p.block.kind === "comment",
      );
      if (comment >= 0 && (first < 0 || comment < first)) return comment;
    }
    return first >= 0 ? first : q.parts.length;
  });
}

export function setStepNumber(s: Step, n: number, newline: string) {
  s.number = n;
  s.head = `step ${n}${terminator(s.head) || newline}`;
}

export function setFinishes(s: Step, on: boolean, newline: string) {
  if (on === finishes(s)) return;
  if (on) s.parts.unshift({ line: `finishes_quest${newline}` });
  else
    s.parts = s.parts.filter(
      (p) => !("line" in p && keyed(p.line)?.[0] === "finishes_quest"),
    );
}

export function setStepText(s: Step, text: string | null, newline: string) {
  setBlock(s.parts, "description", text, newline, () => {
    const setwhen = s.parts.findIndex(
      (p) => "block" in p && p.block.kind === "setwhen",
    );
    return setwhen >= 0 ? setwhen : s.parts.length;
  });
}

/** Sets the step's `setwhen` conditions; none takes the block away. */
export function setSetwhen(s: Step, lines: string[], newline: string) {
  setBlock(
    s.parts,
    "setwhen",
    lines.length ? lines.join("\n") : null,
    newline,
    () => s.parts.length,
  );
}

export function newStep(n: number, text: string, newline: string): Step {
  const s: Step = {
    head: `step ${n}${newline}`,
    number: n,
    parts: [],
    end: `end_step${newline}`,
  };
  setStepText(s, text, newline);
  return s;
}

/** The index in `q.parts` of the `k`th step, or where a step `k` would go. */
function stepSlot(q: QuestDef, k: number): number {
  let seen = 0;
  let after = q.parts.length;
  for (let i = 0; i < q.parts.length; i++) {
    if ("step" in q.parts[i]!) {
      if (seen === k) return i;
      seen++;
      after = i + 1;
    }
  }
  return seen === 0 ? q.parts.length : after;
}

export function insertStep(q: QuestDef, k: number, step: Step) {
  q.parts.splice(stepSlot(q, k), 0, { step });
}

export function removeStep(q: QuestDef, k: number) {
  const i = stepSlot(q, k);
  if (q.parts[i] && "step" in q.parts[i]!) q.parts.splice(i, 1);
}

/** Swaps step `k` with the next or previous one. */
export function moveStep(q: QuestDef, k: number, by: 1 | -1) {
  const steps = stepsOf(q);
  const j = k + by;
  if (j < 0 || j >= steps.length) return;
  const a = stepSlot(q, k);
  const b = stepSlot(q, j);
  const pa = q.parts[a]!;
  q.parts[a] = q.parts[b]!;
  q.parts[b] = pa;
}

/** A step number after the others, in tens as the maps number them. */
export function nextStepNumber(q: QuestDef, after?: number): number {
  const ns = stepsOf(q)
    .map((s) => s.number)
    .filter(Number.isFinite);
  if (after === undefined) {
    const max = ns.length ? Math.max(...ns) : 0;
    return Math.floor(max / 10) * 10 + 10;
  }
  const bigger = ns.filter((n) => n > after);
  const next = bigger.length ? Math.min(...bigger) : Infinity;
  // Halfway to the next step, in fives if there is room.
  const tens = Math.floor(after / 10) * 10 + 10;
  const half = Math.round((after + next) / 2 / 5) * 5;
  for (const n of [tens, half])
    if (Number.isFinite(n) && n > after && n < next && !ns.includes(n))
      return n;
  let n = after + 1;
  while (ns.includes(n)) n++;
  return n;
}

// ── The file ────────────────────────────────────────────────────────

export class QuestFile {
  readonly items: readonly QuestItem[];
  readonly newline: string;

  constructor(items: readonly QuestItem[], newline: string) {
    this.items = items;
    this.newline = newline;
  }

  static parse(text: string): QuestFile {
    const lines = text.split(/(?<=\n)/);
    if (lines.length === 1 && lines[0] === "") lines.pop();
    const newline = text.includes("\r\n") ? "\r\n" : "\n";
    let i = 0;

    function block(kind: string, start: string): Block {
      const opened = i;
      const end = BLOCK_ENDS[kind]!;
      const out: Block = { kind, start, lines: [], end: "" };
      while (i < lines.length) {
        const raw = lines[i++]!;
        if (content(raw).trim() === end) {
          out.end = raw;
          return out;
        }
        out.lines.push(raw);
      }
      throw new QuestParseError(opened, `\`${kind}\` without \`${end}\``);
    }

    function step(head: string, value: string): Step {
      const opened = i;
      const s: Step = {
        head,
        number: /^-?\d+$/.test(value) ? Number(value) : NaN,
        parts: [],
        end: "",
      };
      while (i < lines.length) {
        const raw = lines[i++]!;
        const k = keyed(raw)?.[0];
        if (k === "end_step") {
          s.end = raw;
          return s;
        }
        if (k === "description" || k === "setwhen")
          s.parts.push({ block: block(k, raw) });
        else if (k === "end_quest" || k === "quest")
          throw new QuestParseError(
            i,
            `\`step ${value}\` without \`end_step\``,
          );
        else s.parts.push({ line: raw });
      }
      throw new QuestParseError(
        opened,
        `\`step ${value}\` without \`end_step\``,
      );
    }

    function quest(name: string, head: string): QuestDef {
      const opened = i;
      const q: QuestDef = { name, head, parts: [], end: "" };
      while (i < lines.length) {
        const raw = lines[i++]!;
        const k = keyed(raw);
        if (k?.[0] === "end_quest") {
          q.end = raw;
          return q;
        }
        if (k?.[0] === "description" || k?.[0] === "comment")
          q.parts.push({ block: block(k[0], raw) });
        else if (k?.[0] === "step") q.parts.push({ step: step(raw, k[1]) });
        else if (k?.[0] === "quest")
          throw new QuestParseError(
            i,
            `\`quest ${name}\` without \`end_quest\``,
          );
        else q.parts.push({ line: raw });
      }
      throw new QuestParseError(
        opened,
        `\`quest ${name}\` without \`end_quest\``,
      );
    }

    const items: QuestItem[] = [];
    while (i < lines.length) {
      const raw = lines[i]!;
      const k = keyed(raw);
      i++;
      if (k && k[0] === "quest" && k[1]) items.push(quest(k[1], raw));
      else items.push(raw);
    }
    return new QuestFile(items, newline);
  }

  toText(): string {
    let out = "";
    for (const item of this.items)
      out += typeof item === "string" ? item : questDefText(item);
    return out;
  }

  /** The quests, with their positions in `items`. */
  quests(): { at: number; quest: QuestDef }[] {
    return this.items.flatMap((item, at) =>
      typeof item === "string" ? [] : [{ at, quest: item }],
    );
  }

  /** A new file where the quest at `at` is changed by `change`, which gets
   * a copy it may change in place. */
  update(at: number, change: (q: QuestDef) => void): QuestFile {
    const item = this.items[at];
    if (typeof item !== "object") throw new Error("no quest there");
    const copy = structuredClone(item);
    change(copy);
    const items = [...this.items];
    items[at] = copy;
    return new QuestFile(items, this.newline);
  }

  rename(at: number, name: string): QuestFile {
    if (!/^\S+$/.test(name)) throw new Error("A quest name is one word.");
    return this.update(at, (q) => {
      q.name = name;
      q.head = `quest ${name}${terminator(q.head) || this.newline}`;
    });
  }

  remove(at: number): QuestFile {
    const items = [...this.items];
    items.splice(at, 1);
    // The blank line that parted it from the next quest.
    if (typeof items[at] === "string" && content(items[at]).trim() === "")
      items.splice(at, 1);
    return new QuestFile(items, this.newline);
  }

  /** Appends a quest with a title and a first step, after a blank line. */
  add(name: string, title: string): QuestFile {
    if (!/^\S+$/.test(name)) throw new Error("A quest name is one word.");
    const nl = this.newline;
    const items = [...this.items];
    const text = this.toText();
    if (text && !text.endsWith("\n")) items.push(nl);
    if (text.trim()) items.push(nl);
    const q: QuestDef = {
      name,
      head: `quest ${name}${nl}`,
      parts: [],
      end: `end_quest${nl}`,
    };
    setQuestField(q, "title", title, nl);
    setQuestText(q, "description", "", nl);
    insertStep(q, 0, newStep(10, "", nl));
    items.push(q);
    return new QuestFile(items, nl);
  }
}

function blockLines(b: Block): string {
  return b.start + b.lines.join("") + b.end;
}

function stepText_(s: Step): string {
  let out = s.head;
  for (const p of s.parts) out += "line" in p ? p.line : blockLines(p.block);
  return out + s.end;
}

function questDefText(q: QuestDef): string {
  let out = q.head;
  for (const p of q.parts)
    out +=
      "line" in p
        ? p.line
        : "block" in p
          ? blockLines(p.block)
          : stepText_(p.step);
  return out + q.end;
}

// ── Checks ──────────────────────────────────────────────────────────

export interface QuestInfoLike {
  file: string;
  steps: number[];
}

export interface QuestProblem {
  /** The quest's position in `items`, or `null` for the file. */
  at: number | null;
  /** The step's index in the quest, or `null` for the quest itself. */
  step: number | null;
  level: "error" | "warning";
  message: string;
}

const QUEST_KEYS = new Set(QUEST_FIELDS.map((f) => f.key));

/**
 * What is wrong in the file: lines the server does not know, quests
 * defined twice (here or in another file), step numbers that are not
 * numbers or come twice, steps without descriptions, quests no step
 * finishes, faces and parent quests that do not exist, and `setwhen`
 * conditions the server cannot read or that name quests or steps that do
 * not exist. `quests` is the quest index, `faces` the face names.
 */
export function questProblems(
  file: QuestFile,
  quests: Record<string, QuestInfoLike> | null,
  faces: Set<string> | null,
  path?: string,
): QuestProblem[] {
  const out: QuestProblem[] = [];
  const own = new Map<string, number[]>();
  for (const { quest } of file.quests())
    own.set(
      quest.name,
      stepsOf(quest).map((s) => s.number),
    );
  const stepsOfQuest = (name: string) => own.get(name) ?? quests?.[name]?.steps;

  for (const item of file.items)
    if (typeof item === "string") {
      const k = keyed(item);
      if (k)
        out.push({
          at: null,
          step: null,
          level: "warning",
          message: `The server does not know the line “${content(item).trim()}” outside a quest.`,
        });
    }

  const seen = new Set<string>();
  const defined: string[] = [];
  for (const { at, quest } of file.quests()) {
    const add = (
      step: number | null,
      level: QuestProblem["level"],
      message: string,
    ) => out.push({ at, step, level, message });
    if (seen.has(quest.name))
      add(
        null,
        "error",
        `The quest ${quest.name} is defined twice in this file.`,
      );
    seen.add(quest.name);
    const elsewhere = quests?.[quest.name];
    if (elsewhere && path !== undefined && elsewhere.file !== path)
      add(
        null,
        "error",
        `The quest ${quest.name} is also defined in ${elsewhere.file}.`,
      );

    for (const p of quest.parts) {
      if (!("line" in p)) continue;
      const k = keyed(p.line);
      if (!k) continue;
      const field = QUEST_FIELDS.find((f) => f.key === k[0]);
      if (!QUEST_KEYS.has(k[0]))
        add(
          null,
          "warning",
          `The server does not know the line “${content(p.line).trim()}” in a quest.`,
        );
      else if (field?.number && !/^-?\d+$/.test(k[1]))
        add(null, "error", `${field.label} (${k[0]}) must be a whole number.`);
    }
    if (!questField(quest, "title"))
      add(null, "warning", "The quest has no title.");
    const face = questField(quest, "face");
    if (face && faces && !faces.has(face))
      add(null, "error", `There is no face ${face}.`);
    const parent = questField(quest, "parent");
    if (parent) {
      if (parent === quest.name)
        add(null, "error", "A quest cannot be its own parent.");
      else if (own.has(parent) && !defined.includes(parent))
        add(
          null,
          "error",
          `The parent ${parent} must be defined before this quest.`,
        );
      else if (!own.has(parent) && quests && !(parent in quests))
        add(null, "error", `There is no quest ${parent}.`);
    }
    defined.push(quest.name);

    const steps = stepsOf(quest);
    if (steps.length === 0) add(null, "warning", "The quest has no steps.");
    else if (!steps.some(finishes))
      add(null, "warning", "No step finishes the quest.");
    const numbers = new Set<number>();
    steps.forEach((s, k) => {
      if (!Number.isFinite(s.number)) {
        add(k, "error", "The step number must be a whole number.");
        return;
      }
      if (s.number <= 0)
        add(k, "error", "Step numbers start at 1 (0 is a quest not started).");
      if (numbers.has(s.number))
        add(k, "error", `There are two steps ${s.number}.`);
      numbers.add(s.number);
      if (!stepText(s)?.trim())
        add(
          k,
          "warning",
          "The step has no description: the player sees nothing.",
        );
      for (const p of s.parts) {
        if (!("line" in p)) continue;
        const kw = keyed(p.line);
        if (kw && kw[0] !== "finishes_quest")
          add(
            k,
            "warning",
            `The server does not know the line “${content(p.line).trim()}” in a step.`,
          );
      }
      for (const line of setwhenOf(s)) {
        const c = parseCondition(line);
        if (!c) {
          add(
            k,
            "error",
            `The server cannot read the condition “${line}” (quest, then N, A-B, <=N or finished).`,
          );
          continue;
        }
        const ns = stepsOfQuest(c.quest);
        if (!ns) {
          if (quests) add(k, "warning", `There is no quest ${c.quest}.`);
          continue;
        }
        if (c.finished) continue;
        // A range's end need not be a step, but its start usually is.
        const want = c.from === 0 ? c.to : c.from;
        if (want > 0 && !ns.includes(want))
          add(k, "warning", `The quest ${c.quest} has no step ${want}.`);
      }
    });
  }
  return out;
}
