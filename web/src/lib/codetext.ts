// What the text editor knows about each kind of file: which kind a path
// is, the problems to mark on its lines, and what to offer while typing.
// Kept apart from CodeMirror, so it can be tested on its own.

import type { ArchIndex, FaceIndex } from "./api";
import { MapDocument, MapParseError } from "./mapdoc";
import {
  FaceFile,
  FaceParseError,
  FACE_FIELDS,
  MAGICMAP_COLOURS,
} from "./facefile";
import { TreasureFile, TreasureParseError, ENTRY_FIELDS } from "./treasurefile";
import { QuestFile, QuestParseError, QUEST_FIELDS } from "./questfile";
import { AnimFile, animProblems, isAnimFile } from "./animfile";
import {
  LicenceFile,
  licenceProblems,
  isLicenceFile,
  FIELDS,
} from "./licensefile";
import {
  bitsOf,
  MOVES,
  valueNames,
  type FieldInfo,
  type TypeSchema,
} from "./typeschema";

export type TextKind =
  | "map"
  | "arch"
  | "face"
  | "treasure"
  | "quest"
  | "dialogue"
  | "scene"
  | "licence"
  | "python"
  | "text";

/** The kind of a file, from its path (and, for maps, its first line). */
export function textKind(path: string, text: string): TextKind {
  if (text.startsWith("arch map")) return "map";
  if (path.endsWith(".arc")) return "arch";
  if (path.endsWith(".face")) return "face";
  if (path.endsWith(".trs")) return "treasure";
  if (path.endsWith(".quests")) return "quest";
  if (path.endsWith(".msg")) return "dialogue";
  if (path.endsWith(".py")) return "python";
  if (isAnimFile(path, text)) return "scene";
  if (isLicenceFile(path)) return "licence";
  return "text";
}

/** A problem on a line (from 1), or on the whole file (`null`). */
export interface TextProblem {
  line: number | null;
  level: "error" | "warning";
  message: string;
}

/** What the checks look things up in; each may be missing. */
export interface TextContext {
  index: ArchIndex | null;
  faces: FaceIndex | null;
  schema?: TypeSchema | null;
}

const content = (raw: string) => raw.replace(/\r$/, "");

/** The file's lines, without line endings. */
function linesOf(text: string): string[] {
  const out = text.split("\n").map(content);
  if (out.at(-1) === "") out.pop();
  return out;
}

const BLOCK_ENDS: Record<string, string> = {
  msg: "endmsg",
  lore: "endlore",
  maplore: "endmaplore",
};

/** A key and its value, the way the server splits an attribute line. */
function keyed(line: string): [string, string] | null {
  const t = line.trimStart();
  if (!t || t.startsWith("#")) return null;
  const sp = t.search(/\s/);
  return sp < 0 ? [t, ""] : [t.slice(0, sp), t.slice(sp + 1).trim()];
}

/**
 * The names an object text refers to, line by line: arches, faces,
 * animations and treasure lists, outside `msg` and `lore` blocks.
 */
function* references(lines: string[]) {
  let endKey: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (endKey) {
      if (line.trim() === endKey) endKey = null;
      continue;
    }
    const kv = keyed(line);
    if (!kv) continue;
    const [k, v] = kv;
    if (BLOCK_ENDS[k]) {
      endKey = BLOCK_ENDS[k];
      continue;
    }
    yield { line: i + 1, key: k, value: v };
  }
}

/** Problems with the names a map or arch file refers to. */
function referenceProblems(
  lines: string[],
  ctx: TextContext,
  own: Set<string>,
): TextProblem[] {
  const out: TextProblem[] = [];
  const arches = ctx.index?.arches;
  for (const { line, key, value } of references(lines)) {
    if (!value) continue;
    if ((key === "arch" || key === "other_arch") && arches) {
      if (value !== "map" && !arches[value] && !own.has(value))
        out.push({
          line,
          level: "error",
          message: `No arch is named ${value}.`,
        });
    } else if (key === "face" && ctx.faces) {
      if (!ctx.faces.faces[value])
        out.push({
          line,
          level: "warning",
          message: `No image is named ${value}.`,
        });
    } else if (key === "animation" && ctx.faces) {
      if (value !== "NONE" && !ctx.faces.animations[value])
        out.push({
          line,
          level: "warning",
          message: `No animation is named ${value}.`,
        });
    } else if (key === "randomitems" && ctx.index?.treasures) {
      if (value !== "none" && !ctx.index.treasures[value])
        out.push({
          line,
          level: "warning",
          message: `No treasure list is named ${value}.`,
        });
    }
  }
  return out;
}

/**
 * Whether a JSON text is fine so far: it parses, or the parser only ran
 * out of text (its error is at the very end).
 */
function jsonFineSoFar(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch (e) {
    const m = (e as Error).message;
    const pos = /position (\d+)/.exec(m);
    return (
      /end of (JSON )?(input|data)|EOF|Unterminated string/i.test(m) ||
      (pos !== null && Number(pos[1]) >= text.length)
    );
  }
}

/**
 * The line (from 1) a JSON syntax error is on, for a text that does not
 * parse: from the message when it
 * says, else the shortest start of the text that is already wrong.
 */
export function jsonErrorLine(text: string, message: string): number | null {
  const lc = /line (\d+)/.exec(message);
  if (lc) return Number(lc[1]);
  const pos = /position (\d+)/.exec(message);
  if (pos) return text.slice(0, Number(pos[1])).split("\n").length;
  // It only ends too soon: the error is on its last line.
  if (jsonFineSoFar(text)) return text.trimEnd().split("\n").length;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (jsonFineSoFar(text.slice(0, mid + 1))) lo = mid + 1;
    else hi = mid;
  }
  return text.slice(0, lo).split("\n").length;
}

function parseError(e: unknown): TextProblem {
  const line =
    e instanceof MapParseError ||
    e instanceof FaceParseError ||
    e instanceof TreasureParseError ||
    e instanceof QuestParseError
      ? e.line
      : null;
  const message = (e as Error).message.replace(/^line \d+: /, "");
  return {
    line,
    level: "error",
    message: message.charAt(0).toUpperCase() + message.slice(1),
  };
}

/** What is wrong in a file's text, for markers on its lines. */
export function textProblems(
  kind: TextKind,
  path: string,
  text: string,
  ctx: TextContext,
): TextProblem[] {
  const lines = linesOf(text);
  try {
    switch (kind) {
      case "map":
        MapDocument.parse(text);
        return referenceProblems(lines, ctx, new Set());
      case "arch": {
        MapDocument.parseArch(text);
        const out: TextProblem[] = [];
        const seen = new Map<string, number>();
        lines.forEach((l, i) => {
          const m = /^Object\s+(\S+)/.exec(l);
          if (!m) return;
          const first = seen.get(m[1]!);
          if (first !== undefined)
            out.push({
              line: i + 1,
              level: "error",
              message: `${m[1]} is defined twice in this file (first on line ${first}).`,
            });
          else seen.set(m[1]!, i + 1);
        });
        return [...out, ...referenceProblems(lines, ctx, new Set(seen.keys()))];
      }
      case "face":
        FaceFile.parse(text);
        return [];
      case "treasure":
        TreasureFile.parse(text);
        return [];
      case "quest":
        QuestFile.parse(text);
        return [];
      case "dialogue":
        try {
          JSON.parse(text);
        } catch (e) {
          return [
            {
              line: jsonErrorLine(text, (e as Error).message),
              level: "error",
              message: `Not valid JSON: ${(e as Error).message}`,
            },
          ];
        }
        return [];
      case "scene":
        return animProblems(AnimFile.parse(text)).map((p) => ({
          ...p,
          line: p.line === null ? null : p.line + 1,
        }));
      case "licence":
        return licenceProblems(LicenceFile.parse(text), path).map((p) => ({
          ...p,
          line: p.line === null ? null : p.line + 1,
        }));
      default:
        return [];
    }
  } catch (e) {
    return [parseError(e)];
  }
}

/** Words that open or close blocks in object files. */
const OBJECT_WORDS = ["arch", "end", "msg", "endmsg", "lore", "endlore"];
const MAP_WORDS = ["maplore", "endmaplore"];
const ARCH_WORDS = ["Object", "More"];
const TREASURE_WORDS = ["treasure", "treasureone", "yes", "no", "more", "end"];

/** What can be typed at the start of a line of a kind of file. */
export function keysFor(kind: TextKind, ctx: TextContext): string[] {
  const schemaKeys = Object.keys(ctx.schema?.fields ?? {});
  switch (kind) {
    case "map":
      return [...OBJECT_WORDS, ...MAP_WORDS, ...schemaKeys];
    case "arch":
      return [...OBJECT_WORDS, ...ARCH_WORDS, ...schemaKeys];
    case "face":
      return ["face", "end", ...FACE_FIELDS.map((f) => f.key)];
    case "treasure":
      return [
        ...TREASURE_WORDS,
        "arch",
        "list",
        ...ENTRY_FIELDS.map((f) => f.key),
      ];
    case "quest":
      return [
        "quest",
        "end_quest",
        "step",
        "end_step",
        "description",
        "end_description",
        "comment",
        "end_comment",
        "setwhen",
        "end_setwhen",
        "finishes_quest",
        ...QUEST_FIELDS.map((f) => f.key),
      ];
    case "licence":
      return FIELDS.map((f) => f.key);
    default:
      return [];
  }
}

/** What to offer for a value, by its key, in a kind of file. */
function valuesFor(
  kind: TextKind,
  key: string,
  ctx: TextContext,
  text: string,
): string[] | null {
  const arches = () => {
    const out = Object.keys(ctx.index?.arches ?? {});
    if (kind === "arch")
      for (const m of text.matchAll(/^Object\s+(\S+)/gm)) out.push(m[1]!);
    return out;
  };
  const lists = () => Object.keys(ctx.index?.treasures ?? {});
  const faces = () => Object.keys(ctx.faces?.faces ?? {});
  const animations = () => Object.keys(ctx.faces?.animations ?? {});
  switch (kind) {
    case "map":
    case "arch":
      if (key === "arch" || key === "other_arch") return arches();
      if (key === "face") return faces();
      if (key === "animation") return animations();
      if (key === "randomitems") return lists();
      return null;
    case "treasure":
      if (key === "arch") return arches();
      if (key === "list") return ["NONE", ...lists()];
      return null;
    case "face":
      if (key === "face") return faces();
      if (key === "magicmap") return [...MAGICMAP_COLOURS];
      return null;
    case "quest":
      if (key === "face") return faces();
      return null;
    default:
      return null;
  }
}

/** What to offer at a point: where the word starts, and the choices. */
export interface Offer {
  /** The offset in the line where the word being typed starts. */
  from: number;
  options: string[];
  /** Attribute keys, or values of one. */
  what: "key" | "value";
  /**
   * For names of bits: what each option puts in place of the value, from
   * `replaceFrom` on (the number with that bit set), and what it is.
   */
  replaceFrom?: number;
  inserts?: string[];
  details?: string[];
}

/** A map or arch file's field with named values, by its key. */
function namedField(
  kind: TextKind,
  key: string,
  ctx: TextContext,
): FieldInfo | undefined {
  if (kind !== "map" && kind !== "arch") return undefined;
  const fields = ctx.schema?.fields;
  const f = fields?.[key] ?? fields?.[key.toLowerCase()];
  return f && (f.kind === "move" || (f.kind === "bits" && f.bits) || f.parts)
    ? f
    : undefined;
}

/**
 * The names a bit field's value can take next, after `key value` and a
 * name being typed: each bit not yet set, or each other value of a range.
 * Picking one writes the number, as the server reads only numbers.
 */
function namedOffer(field: FieldInfo, before: string): Offer | null {
  const m = /^(\s*\S+ +)(.*)$/.exec(before)!;
  const start = m[1]!.length;
  const rest = m[2]!;
  if (field.kind === "move") {
    const word = /(\S*)$/.exec(rest)![1]!;
    return {
      from: before.length - word.length,
      options: [...MOVES, "all", "flying"],
      what: "value",
    };
  }
  // Not while a number is being typed: after it, a space brings the names.
  const parts = /^(?:(\d+)\s+)?([A-Za-z_]*)$/.exec(rest);
  if (!parts) return null;
  const n = bitsOf(parts[1]);
  const choices: [string, number, string][] = [];
  if (field.bits)
    for (const [bit, name] of field.bits)
      if (!(n & bit)) choices.push([name, n | bit, String(bit)]);
  for (const p of field.parts ?? [])
    for (const [v, name] of p.values)
      if ((n & p.mask) !== v) choices.push([name, (n & ~p.mask) | v, p.name]);
  if (!choices.length) return null;
  return {
    from: before.length - parts[2]!.length,
    options: choices.map((c) => c[0]),
    what: "value",
    replaceFrom: start,
    inserts: choices.map((c) => String(c[1])),
    details: choices.map((c) => c[2]),
  };
}

/**
 * What to offer while typing, given the line up to the cursor: keys at
 * the start of a line, and names after keys that take an arch, face,
 * animation, treasure list or colour.
 */
export function offerAt(
  kind: TextKind,
  before: string,
  ctx: TextContext,
  text = "",
): Offer | null {
  const key = /^(\s*)([A-Za-z_]\w*)?$/.exec(before);
  if (key) {
    const options = keysFor(kind, ctx);
    return options.length
      ? { from: key[1]!.length, options: [...new Set(options)], what: "key" }
      : null;
  }
  const named = /^\s*([A-Za-z_]\w*) +/.exec(before);
  const field = named && namedField(kind, named[1]!, ctx);
  if (field) return namedOffer(field, before);
  const value = /^\s*([A-Za-z_]\w*) +(\S*)$/.exec(before);
  if (!value) return null;
  const options = valuesFor(kind, value[1]!, ctx, text);
  return options?.length
    ? {
        from: before.length - value[2]!.length,
        options: [...new Set(options)],
        what: "value",
      }
    : null;
}

/** A note after a line: what its value means. */
export interface ValueHint {
  /** The line, from 1. */
  line: number;
  text: string;
}

/**
 * What the values of bit fields mean, line by line, in a map or arch
 * file: `attacktype 20` is "fire, cold". Text blocks are skipped.
 */
export function valueHints(
  kind: TextKind,
  text: string,
  ctx: TextContext,
): ValueHint[] {
  if ((kind !== "map" && kind !== "arch") || !ctx.schema) return [];
  const out: ValueHint[] = [];
  let block: string | null = null;
  linesOf(text).forEach((raw, i) => {
    const line = raw.trim();
    if (block) {
      if (line === block) block = null;
      return;
    }
    const m = /^([A-Za-z_]\w*)(?: +(.*))?$/.exec(line);
    if (!m) return;
    const key = m[1]!;
    if (key === "msg" || key === "lore" || key === "maplore") {
      block = "end" + key;
      return;
    }
    const field = namedField(kind, key, ctx);
    if (!field || m[2] === undefined) return;
    const names = valueNames(field, m[2]);
    // Movement types written as words need no note.
    if (names !== null && (field.kind !== "move" || /\d/.test(m[2])))
      out.push({ line: i + 1, text: names });
  });
  return out;
}
