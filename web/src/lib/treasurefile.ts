// An editable, lossless model of a `.trs` file: treasure lists, each a
// chain of entries. A list starts with `treasure NAME` (every entry is
// rolled on its own) or `treasureone NAME` (one entry is picked, weighted
// by `chance`). Each entry names an arch (`arch NAME`) or another list
// (`list NAME`) with attributes such as `chance`, `magic` and `nrof`, and
// may have a `yes` chain (used when the entry was made) and a `no` chain
// (when it was not), each ending in `end`. Entries are joined by `more`
// and the chain ends in `end`, as the server reads it:
//
//   treasure orc
//   	arch bow
//   		chance 30
//   	yes
//   		arch arrow
//   			nrof 30
//   	end
//   more
//   	list orc_coins
//   end
//
// Like the face file model, every line is kept with its own terminator,
// and comments stay with the entry they are in, so an edit only changes
// the lines it touches.

import type { ArchIndex } from "./api";

export class TreasureParseError extends Error {
  readonly line: number;

  constructor(line: number, message: string) {
    super(`line ${line}: ${message}`);
    this.line = line;
  }
}

/** A line of an entry, or one of its `yes`/`no` branches. */
export type Part =
  { line: string } | { branch: "yes" | "no"; line: string; chain: Chain };

export interface Entry {
  parts: Part[];
}

/** Entries joined by `more` lines, closed by `end`. */
export interface Chain {
  entries: Entry[];
  /** `mores[i]` is the line between entries `i` and `i + 1`. */
  mores: string[];
  end: string;
}

export interface TreasureList {
  kind: "treasure" | "treasureone";
  name: string;
  header: string;
  chain: Chain;
}

export type TreasureItem = TreasureList | string;

/** Where an entry is: its index in the top chain, then a branch and an
 * index in that branch's chain, and so on. */
export type EntryPath = (number | "yes" | "no")[];

/** The attributes an entry can have besides `arch` or `list`. */
export const ENTRY_FIELDS: {
  key: string;
  label: string;
  about: string;
  number?: boolean;
}[] = [
  {
    key: "chance",
    label: "Chance",
    about:
      "In a treasure list: the percent chance the entry is made (100 when left out). In a treasureone list: its weight against the other entries.",
    number: true,
  },
  {
    key: "magic",
    label: "Magic",
    about:
      "The most magic the item gets. For a list: the difficulty at least needed to use it.",
    number: true,
  },
  {
    key: "nrof",
    label: "Number",
    about: "Up to this many are made (a random number from 1).",
    number: true,
  },
  {
    key: "nrof_rolls",
    label: "Number rolls",
    about: "Rolls for the number made, added up, which evens it out.",
    number: true,
  },
  {
    key: "artifact",
    label: "Artifact",
    about: "Makes the item this artifact.",
  },
  {
    key: "change_name",
    label: "Change name",
    about: "Gives the item this name.",
  },
  {
    key: "change_title",
    label: "Change title",
    about: "Gives the item this title.",
  },
  {
    key: "change_slaying",
    label: "Change slaying",
    about: "Sets the item's slaying.",
  },
  {
    key: "list_magic_value",
    label: "List magic value",
    about: "For a list: the magic its items get.",
    number: true,
  },
  {
    key: "list_magic_adjustment",
    label: "List magic adjustment",
    about: "For a list: added to the magic its items get.",
    number: true,
  },
];

/** `list NONE` makes nothing: in a treasureone list, the chance of no item. */
export const NOTHING = "NONE";

const KNOWN = new Set(["arch", "list", ...ENTRY_FIELDS.map((f) => f.key)]);

function content(raw: string): string {
  return raw.replace(/[\r\n]+$/, "");
}

function terminator(raw: string): string {
  return raw.slice(content(raw).length);
}

function indentOf(raw: string): string {
  return /^[ \t]*/.exec(raw)![0];
}

function split(text: string): [string, string] {
  const m = /^(\S+)\s*(.*)$/.exec(text);
  return m ? [m[1]!, m[2]!.trim()] : ["", ""];
}

/** A line's keyword and value, or `null` for blank lines and comments. */
function keyed(raw: string): [string, string] | null {
  const t = content(raw).trim();
  if (!t || t.startsWith("#")) return null;
  return split(t);
}

const tabs = (n: number) => "\t".repeat(n);

// ── Reading entries ─────────────────────────────────────────────────

/** What the entry makes: an arch or another list. */
export function entryRef(
  e: Entry,
): { kind: "arch" | "list"; name: string } | null {
  for (const p of e.parts) {
    if ("branch" in p) continue;
    const k = keyed(p.line);
    if (k && (k[0] === "arch" || k[0] === "list"))
      return { kind: k[0], name: k[1] };
  }
  return null;
}

/** The entry's attribute `key`, if set. */
export function entryAttr(e: Entry, key: string): string | undefined {
  for (const p of e.parts) {
    if ("branch" in p) continue;
    const k = keyed(p.line);
    if (k && k[0] === key) return k[1];
  }
  return undefined;
}

/** Every keyword line of the entry (not its branches), in order. */
export function entryLines(e: Entry): [string, string][] {
  const out: [string, string][] = [];
  for (const p of e.parts) {
    if ("branch" in p) continue;
    const k = keyed(p.line);
    if (k) out.push(k);
  }
  return out;
}

export function entryBranch(e: Entry, which: "yes" | "no"): Chain | undefined {
  for (const p of e.parts)
    if ("branch" in p && p.branch === which) return p.chain;
  return undefined;
}

/** `chance` as a number: 100 when left out, as the server reads it. */
export function chanceOf(e: Entry): number {
  const v = entryAttr(e, "chance");
  if (v === undefined) return 100;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/**
 * How likely each entry of a chain is: for a `treasureone` list's own
 * chain, its share of the summed chances; otherwise its own chance (at
 * most 100 %).
 */
export function shares(chain: Chain, one: boolean): number[] {
  const chances = chain.entries.map(chanceOf);
  if (!one) return chances.map((c) => Math.max(0, Math.min(100, c)) / 100);
  const total = chances.reduce((a, c) => a + Math.max(0, c), 0);
  return chances.map((c) => (total > 0 ? Math.max(0, c) / total : 0));
}

// ── Changing entries (on a list the caller has copied) ──────────────

/** The chain at `path` (a path to an entry, then a branch), or the top. */
export function chainAt(list: TreasureList, path: EntryPath): Chain {
  let chain = list.chain;
  for (let i = 0; i + 1 < path.length; i += 2) {
    const e = chain.entries[path[i] as number];
    const b = e && entryBranch(e, path[i + 1] as "yes" | "no");
    if (!b) throw new Error("no such branch");
    chain = b;
  }
  return chain;
}

export function entryAt(list: TreasureList, path: EntryPath): Entry {
  const e = chainAt(list, path.slice(0, -1)).entries[path.at(-1) as number];
  if (!e) throw new Error("no such entry");
  return e;
}

/** How deep a chain is: 0 for the list's own. */
export function depthOf(chainPath: EntryPath): number {
  return chainPath.length / 2;
}

/** Sets `key` (keeping the line where it was), or takes it away. */
export function setEntryAttr(
  e: Entry,
  key: string,
  value: string | null,
  depth: number,
  newline: string,
) {
  const at = e.parts.findIndex(
    (p) => !("branch" in p) && keyed(p.line)?.[0] === key,
  );
  if (value === null) {
    if (at >= 0) {
      e.parts.splice(at, 1);
      // A second line for the same key would now count; take it too.
      setEntryAttr(e, key, null, depth, newline);
    }
    return;
  }
  if (at >= 0) {
    const old = e.parts[at]!.line;
    e.parts[at] = {
      line: `${indentOf(old)}${key} ${value}${terminator(old) || newline}`,
    };
    return;
  }
  // A new attribute goes after the entry's last keyword line, before its
  // branches, indented like the attributes already there.
  let last = -1;
  let indent = tabs(depth + 2);
  let found = false;
  e.parts.forEach((p, i) => {
    if ("branch" in p) return;
    const k = keyed(p.line);
    if (!k) return;
    last = i;
    if (k[0] !== "arch" && k[0] !== "list" && !found) {
      indent = indentOf(p.line);
      found = true;
    }
  });
  if (last < 0) last = e.parts.findIndex((p) => "branch" in p) - 1;
  if (last < -1) last = e.parts.length - 1;
  e.parts.splice(last + 1, 0, { line: `${indent}${key} ${value}${newline}` });
}

/** Makes the entry make arch or list `name`. */
export function setEntryRef(
  e: Entry,
  kind: "arch" | "list",
  name: string,
  depth: number,
  newline: string,
) {
  const at = e.parts.findIndex((p) => {
    if ("branch" in p) return false;
    const k = keyed(p.line)?.[0];
    return k === "arch" || k === "list";
  });
  if (at >= 0) {
    const old = e.parts[at]!.line;
    e.parts[at] = {
      line: `${indentOf(old)}${kind} ${name}${terminator(old) || newline}`,
    };
  } else {
    // After any comments that lead the entry.
    let i = 0;
    while (i < e.parts.length) {
      const p = e.parts[i]!;
      if ("branch" in p || keyed(p.line)) break;
      i++;
    }
    e.parts.splice(i, 0, {
      line: `${tabs(depth + 1)}${kind} ${name}${newline}`,
    });
  }
}

export function newEntry(
  kind: "arch" | "list",
  name: string,
  depth: number,
  newline: string,
): Entry {
  return { parts: [{ line: `${tabs(depth + 1)}${kind} ${name}${newline}` }] };
}

/** Puts `entry` at position `at` of a chain at `depth`. */
export function insertEntry(
  chain: Chain,
  at: number,
  entry: Entry,
  depth: number,
  newline: string,
) {
  if (chain.entries.length > 0) {
    // All `more` lines of a chain look alike: a new one can go anywhere.
    const like = chain.mores[0] ?? `${tabs(depth)}more${newline}`;
    chain.mores.splice(Math.min(at, chain.mores.length), 0, like);
  }
  chain.entries.splice(at, 0, entry);
}

export function removeEntry(chain: Chain, at: number) {
  chain.entries.splice(at, 1);
  if (chain.mores.length > 0)
    chain.mores.splice(Math.min(at, chain.mores.length - 1), 1);
}

export function moveEntry(chain: Chain, from: number, to: number) {
  if (to < 0 || to >= chain.entries.length) return;
  const [e] = chain.entries.splice(from, 1);
  chain.entries.splice(to, 0, e!);
}

/** Gives the entry a `yes` or `no` branch holding `first`. */
export function addBranch(
  e: Entry,
  which: "yes" | "no",
  first: Entry,
  depth: number,
  newline: string,
) {
  if (entryBranch(e, which)) return;
  const pad = tabs(depth + 1);
  const part: Part = {
    branch: which,
    line: `${pad}${which}${newline}`,
    chain: { entries: [first], mores: [], end: `${pad}end${newline}` },
  };
  const no = e.parts.findIndex((p) => "branch" in p && p.branch === "no");
  if (which === "yes" && no >= 0) e.parts.splice(no, 0, part);
  else e.parts.push(part);
}

export function removeBranch(e: Entry, which: "yes" | "no") {
  e.parts = e.parts.filter((p) => !("branch" in p && p.branch === which));
}

// ── The file ────────────────────────────────────────────────────────

export class TreasureFile {
  readonly items: readonly TreasureItem[];
  readonly newline: string;

  constructor(items: readonly TreasureItem[], newline: string) {
    this.items = items;
    this.newline = newline;
  }

  static parse(text: string): TreasureFile {
    const lines = text.split(/(?<=\n)/);
    if (lines.length === 1 && lines[0] === "") lines.pop();
    const newline = text.includes("\r\n") ? "\r\n" : "\n";
    let i = 0;

    function chain(opened: number, what: string): Chain {
      const out: Chain = { entries: [], mores: [], end: "" };
      let entry: Entry = { parts: [] };
      while (i < lines.length) {
        const raw = lines[i]!;
        const k = keyed(raw)?.[0];
        i++;
        if (k === "more") {
          out.entries.push(entry);
          out.mores.push(raw);
          entry = { parts: [] };
        } else if (k === "end") {
          // `end` right after the header: a list with no entries.
          if (out.entries.length > 0 || entry.parts.length > 0)
            out.entries.push(entry);
          out.end = raw;
          return out;
        } else if (k === "yes" || k === "no") {
          entry.parts.push({
            branch: k,
            line: raw,
            chain: chain(i, `\`${k}\``),
          });
        } else {
          entry.parts.push({ line: raw });
        }
      }
      throw new TreasureParseError(opened, `${what} without \`end\``);
    }

    const items: TreasureItem[] = [];
    while (i < lines.length) {
      const raw = lines[i]!;
      const k = keyed(raw);
      if (k && (k[0] === "treasure" || k[0] === "treasureone") && k[1]) {
        i++;
        const c = chain(i, `\`${k[0]} ${k[1]}\``);
        items.push({ kind: k[0], name: k[1], header: raw, chain: c });
      } else {
        items.push(raw);
        i++;
      }
    }
    return new TreasureFile(items, newline);
  }

  toText(): string {
    let out = "";
    for (const item of this.items)
      out += typeof item === "string" ? item : listText(item);
    return out;
  }

  /** The lists, with their positions in `items`. */
  lists(): { at: number; list: TreasureList }[] {
    return this.items.flatMap((item, at) =>
      typeof item === "string" ? [] : [{ at, list: item }],
    );
  }

  /**
   * A new file where the list at `at` is changed by `change`, which gets
   * a copy it may change in place.
   */
  update(at: number, change: (list: TreasureList) => void): TreasureFile {
    const item = this.items[at];
    if (typeof item !== "object") throw new Error("no list there");
    const copy = structuredClone(item);
    change(copy);
    const items = [...this.items];
    items[at] = copy;
    return new TreasureFile(items, this.newline);
  }

  rename(at: number, name: string): TreasureFile {
    return this.update(at, (l) => {
      l.name = name;
      l.header = `${indentOf(l.header)}${l.kind} ${name}${terminator(l.header) || this.newline}`;
    });
  }

  setKind(at: number, kind: TreasureList["kind"]): TreasureFile {
    return this.update(at, (l) => {
      l.kind = kind;
      l.header = `${indentOf(l.header)}${kind} ${l.name}${terminator(l.header) || this.newline}`;
    });
  }

  remove(at: number): TreasureFile {
    const items = [...this.items];
    items.splice(at, 1);
    // The `##` line that led into it, as in the arch repository.
    const before = items[at - 1];
    if (typeof before === "string" && content(before).trim() === "##")
      items.splice(at - 1, 1);
    return new TreasureFile(items, this.newline);
  }

  /** Appends a list (with `first` as its entry, if given), after a `##` line. */
  add(kind: TreasureList["kind"], name: string, first?: Entry): TreasureFile {
    const nl = this.newline;
    const items = [...this.items];
    const text = this.toText();
    if (text && !text.endsWith("\n")) items.push(nl);
    if (text.trim()) items.push(nl);
    items.push(`##${nl}`);
    items.push({
      kind,
      name,
      header: `${kind} ${name}${nl}`,
      chain: { entries: first ? [first] : [], mores: [], end: `end${nl}` },
    });
    return new TreasureFile(items, nl);
  }
}

function chainText(c: Chain): string {
  let out = "";
  c.entries.forEach((e, i) => {
    for (const p of e.parts) {
      out += p.line;
      if ("branch" in p) out += chainText(p.chain);
    }
    if (i < c.mores.length) out += c.mores[i];
  });
  return out + c.end;
}

function listText(l: TreasureList): string {
  return l.header + chainText(l.chain);
}

// ── Checks ──────────────────────────────────────────────────────────

export interface TreasureProblem {
  /** The list's position in `items`. */
  at: number;
  /** The entry, or `null` for the list itself. */
  path: EntryPath | null;
  level: "error" | "warning";
  message: string;
}

/**
 * What is wrong in the file: entries that make nothing, arches and lists
 * that do not exist, values that are not numbers, lines the server does
 * not know, and lists defined twice. `path` is the file's own (`arch/…`),
 * to tell lists defined elsewhere from its own.
 */
export function treasureProblems(
  file: TreasureFile,
  index: ArchIndex | null,
  path?: string,
): TreasureProblem[] {
  const out: TreasureProblem[] = [];
  const lists = file.lists();
  const own = new Set(lists.map((l) => l.list.name));
  const rel = path?.split("/").slice(1).join("/");
  const seen = new Set<string>();

  for (const { at, list } of lists) {
    const add = (
      p: EntryPath | null,
      level: TreasureProblem["level"],
      message: string,
    ) => out.push({ at, path: p, level, message });
    if (seen.has(list.name))
      add(
        null,
        "error",
        `The list ${list.name} is defined twice in this file.`,
      );
    seen.add(list.name);
    const elsewhere = index?.treasures?.[list.name];
    if (elsewhere && rel !== undefined && elsewhere.file !== rel)
      add(
        null,
        "error",
        `The list ${list.name} is also defined in ${elsewhere.file}.`,
      );

    const walk = (chain: Chain, base: EntryPath) => {
      chain.entries.forEach((e, i) => {
        const p = [...base, i];
        const ref = entryRef(e);
        if (!ref) add(p, "error", "The entry names no arch or list.");
        else if (!ref.name)
          add(p, "error", `The entry's ${ref.kind} has no name.`);
        else if (ref.kind === "arch" && index && !(ref.name in index.arches))
          add(p, "error", `There is no arch ${ref.name}.`);
        else if (
          ref.kind === "list" &&
          ref.name !== NOTHING &&
          index?.treasures &&
          !own.has(ref.name) &&
          !(ref.name in index.treasures)
        )
          add(p, "error", `There is no treasure list ${ref.name}.`);
        let refs = 0;
        for (const [k, v] of entryLines(e)) {
          if (k === "arch" || k === "list") {
            if (++refs === 2)
              add(p, "error", "The entry names more than one arch or list.");
            continue;
          }
          const field = ENTRY_FIELDS.find((f) => f.key === k);
          if (!KNOWN.has(k))
            add(p, "warning", `The server does not know \`${k}\`.`);
          else if (field?.number && !/^-?\d+$/.test(v))
            add(p, "error", `${field.label} must be a whole number.`);
        }
        for (const which of ["yes", "no"] as const) {
          const b = entryBranch(e, which);
          if (b) walk(b, [...p, which]);
        }
      });
    };
    if (list.chain.entries.length === 0)
      add(null, "warning", `The list ${list.name} has no entries.`);
    walk(list.chain, []);
  }
  return out;
}
