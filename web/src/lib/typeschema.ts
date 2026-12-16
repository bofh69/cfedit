// The object type schema: which attributes each Crossfire object type
// uses, with labels, descriptions and value kinds. Generated from a
// crossfire-server checkout by scripts/gen-type-schema.py, and loaded only
// when the attribute form is first shown.

export type FieldKind = "int" | "float" | "string" | "bool" | "move" | "bits";

export interface FieldInfo {
  kind: FieldKind;
  /** For `bits`: each bit's value and name. */
  bits?: [number, string][];
  /**
   * For an `int` made of bit ranges (attack_movement): each range's mask,
   * what it says, and its values' names.
   */
  parts?: FieldPart[];
  /**
   * For whole numbers kept in a smaller field than the server reads them
   * into: the smallest and largest value the field holds. A value outside
   * wraps round to another when the server loads it.
   */
  range?: [number, number];
  /**
   * What the key does, from the server's source (an index into `texts`),
   * for keys a type's page does not describe.
   */
  about?: number;
}

export interface FieldPart {
  mask: number;
  name: string;
  values: [number, string][];
}

export interface TypeDef {
  /** The documentation page number; virtual types have their own. */
  page: number;
  name: string;
  /** The object type number. */
  type: number;
  /** Flags that must be set (true) or unset (false) for this page to apply. */
  when?: [string, boolean][];
  desc: string;
  /** Map-file key, label, and description (an index into `texts`). */
  attrs: [string, string, number][];
}

export interface TypeSchema {
  source: string;
  fields: Record<string, FieldInfo>;
  types: TypeDef[];
  texts: string[];
}

let loading: Promise<TypeSchema> | null = null;

export function loadSchema(): Promise<TypeSchema> {
  loading ??= import("./typeschema.json")
    .then((m) => m.default as unknown as TypeSchema)
    .catch((e: unknown) => {
      loading = null; // Try again next time.
      throw e;
    });
  return loading;
}

/** Whether a flag value means set. */
export function isSet(value: string | undefined): boolean {
  if (value === undefined) return false;
  const v = value.trim();
  return v !== "" && v !== "0";
}

/**
 * The page that describes an object of `type`: among the pages for that
 * type, the first whose flag conditions hold, else one without
 * conditions, else the generic one.
 */
export function typeFor(
  schema: TypeSchema,
  type: number,
  flag: (key: string) => boolean,
): TypeDef | undefined {
  const pages = schema.types.filter((t) => t.type === type);
  const matching = pages.find(
    (t) => t.when && t.when.every(([k, want]) => flag(k) === want),
  );
  return (
    matching ??
    pages.find((t) => !t.when) ??
    schema.types.find((t) => t.page === 0)
  );
}

/** Movement types, as written in map files. */
export const MOVES = ["walk", "fly_low", "fly_high", "swim", "boat"] as const;

/** The movement types a `move_*` value names. */
export function parseMoves(value: string | undefined): Set<string> {
  const out = new Set<string>();
  if (!value) return out;
  for (const word of value.trim().split(/\s+/)) {
    const neg = word.startsWith("-");
    const w = neg ? word.slice(1) : word;
    let names: string[] = [];
    if (/^\d+$/.test(w)) names = MOVES.filter((_, i) => (Number(w) >> i) & 1);
    else if (w === "all") names = [...MOVES];
    else if (w === "flying") names = ["fly_low", "fly_high"];
    else if ((MOVES as readonly string[]).includes(w)) names = [w];
    for (const n of names) {
      if (neg) out.delete(n);
      else out.add(n);
    }
  }
  return out;
}

/** Writes movement types the way map files do; nothing is `0`. */
export function formatMoves(moves: Set<string>): string {
  if (MOVES.every((m) => moves.has(m))) return "all";
  const names = MOVES.filter((m) => moves.has(m));
  return names.length ? names.join(" ") : "0";
}

/** A bit field's value as a number; anything else is 0. */
export function bitsOf(value: string | undefined): number {
  return value && /^\d+$/.test(value.trim()) ? Number(value) : 0;
}

/**
 * What a value of a bit field, movement field or field of bit ranges
 * means, in words: "fire, cold", "walk fly_low", "rushes at the enemy;
 * walks in a small circle". Null for other fields and for values that
 * are not numbers (the checks report those).
 */
export function valueNames(
  field: FieldInfo | undefined,
  value: string,
): string | null {
  const v = value.trim();
  if (!field) return null;
  if (field.kind === "move") {
    const moves = parseMoves(v);
    return moves.size ? MOVES.filter((m) => moves.has(m)).join(" ") : "none";
  }
  if (!/^\d+$/.test(v)) return null;
  const n = Number(v);
  if (field.kind === "bits" && field.bits) {
    const names = field.bits.filter(([b]) => n & b).map(([, s]) => s);
    const known = field.bits.reduce((a, [b]) => a | b, 0);
    if (n & ~known) names.push(`unknown ${n & ~known}`);
    return names.length ? names.join(", ") : "none";
  }
  if (field.parts) {
    const all = field.parts.reduce((a, p) => a | p.mask, 0);
    const names = field.parts.map((p) => {
      const part = n & p.mask;
      return (
        p.values.find(([pv]) => pv === part)?.[1] ?? `unknown ${p.name} ${part}`
      );
    });
    if (n & ~all) names.push(`unknown ${n & ~all}`);
    return names.join("; ");
  }
  return null;
}
