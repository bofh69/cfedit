// Find, replace and mass change in a map, as Gridarta does: find objects
// by name, arch, message, face, key string or any attribute (with * and ?),
// replace them with the brush, the clipboard or nothing, and set one
// attribute on all of them.

import type { ArchIndex, ObjectView } from "./api";
import { inRect, pasteAt, type Clip, type Rect } from "./editor";
import { MapObject, type MapDocument } from "./mapdoc";

/** Where to look in each object. */
export type FindField =
  "any" | "arch" | "name" | "msg" | "face" | "slaying" | "attribute";

export const FIND_FIELDS: [FindField, string][] = [
  ["any", "Anything"],
  ["arch", "Arch"],
  ["name", "Name"],
  ["msg", "Message"],
  ["face", "Face"],
  ["slaying", "Key string (slaying)"],
  ["attribute", "Attribute…"],
];

export interface FindQuery {
  field: FindField;
  /** For `attribute`: the attribute's key. */
  key?: string;
  /**
   * What to look for: with * or ?, the whole value must match the pattern;
   * without, it is found anywhere in the value. Case does not matter.
   */
  pattern: string;
}

/** A matcher for `pattern`, as described in FindQuery. */
export function matcher(pattern: string): (value: string) => boolean {
  const p = pattern.trim().toLowerCase();
  if (!/[*?]/.test(p)) return (v) => v.toLowerCase().includes(p);
  const re = new RegExp(
    "^" +
      p
        .split("")
        .map((c) =>
          c === "*"
            ? ".*"
            : c === "?"
              ? "."
              : c.replace(/[.+^${}()|[\]\\]/g, "\\$&"),
        )
        .join("") +
      "$",
    "s",
  );
  return (v) => re.test(v.toLowerCase());
}

function attr(o: ObjectView, key: string): string | undefined {
  return o.attrs.find(([k]) => k === key)?.[1];
}

/** The values of an object that `query` looks at. */
function valuesOf(
  o: ObjectView,
  q: FindQuery,
  index: ArchIndex | null,
): string[] {
  switch (q.field) {
    case "arch":
      return [o.arch];
    case "name":
      // A name of its own, else its arch's (which the arch is called).
      return [attr(o, "name") ?? o.arch];
    case "msg":
      return o.msg !== undefined ? [o.msg] : [];
    case "face": {
      const f = attr(o, "face") ?? index?.arches[o.arch]?.face;
      return f ? [f] : [];
    }
    case "slaying": {
      const s = attr(o, "slaying");
      return s !== undefined ? [s] : [];
    }
    case "attribute": {
      const v = q.key ? attr(o, q.key.trim()) : undefined;
      return v !== undefined ? [v] : [];
    }
    case "any":
      return [
        o.arch,
        ...o.attrs.map(([k, v]) => `${k} ${v}`),
        ...o.attrs.map(([, v]) => v),
        ...(o.msg !== undefined ? [o.msg] : []),
      ];
  }
}

/** One object found: on the map, or in an inventory (`item`). */
export interface Found {
  /** The map object's index in `objects`, and its id. */
  object: number;
  id: number | undefined;
  /** The inventory item, as a path of indexes, when it is inside. */
  item?: number[];
  x: number;
  y: number;
  arch: string;
}

/**
 * The objects that match, in map order, inventories included; within
 * `scope` (a selection) when given. Empty for an empty pattern, except for
 * an attribute, where it finds every object that has it.
 */
export function find(
  objects: readonly ObjectView[],
  q: FindQuery,
  index: ArchIndex | null,
  scope?: Rect | null,
): Found[] {
  if (!q.pattern.trim() && !(q.field === "attribute" && q.key?.trim()))
    return [];
  const match = q.pattern.trim() ? matcher(q.pattern) : () => true;
  const out: Found[] = [];
  const visit = (
    o: ObjectView,
    top: ObjectView,
    i: number,
    item?: number[],
  ) => {
    if (valuesOf(o, q, index).some(match))
      out.push({
        object: i,
        id: top.id,
        ...(item ? { item } : {}),
        x: top.x,
        y: top.y,
        arch: o.arch,
      });
    o.inventory?.forEach((it, n) => visit(it, top, i, [...(item ?? []), n]));
  };
  objects.forEach((o, i) => {
    if (scope && !inRect(scope, o.x, o.y)) return;
    if (scope?.objects && o.id !== undefined && !scope.objects.has(o.id))
      return;
    visit(o, o, i);
  });
  return out;
}

/** What found objects are replaced with. */
export type Replacement =
  | { kind: "nothing" }
  /** An arch each time: the brush's, or a pick from its random group. */
  | { kind: "arch"; pick: () => string | undefined }
  /** One object with its own attributes (a preset). */
  | { kind: "object"; lines: readonly string[] }
  /** The clipboard, its top left corner where the object was. */
  | { kind: "clip"; clip: Clip };

/**
 * Replaces the map objects with ids `ids` (inventory items are not
 * replaced), each with a chance of `density` (0 to 1). An arch or preset
 * takes the object's place in the stack; the clipboard is pasted on top.
 */
export function replace(
  doc: MapDocument,
  ids: ReadonlySet<number>,
  by: Replacement,
  density: number,
  random: () => number,
  width: number,
  height: number,
  index: ArchIndex | null,
): { doc: MapDocument; replaced: number } {
  const chosen = doc
    .objects()
    .filter((o) => ids.has(o.id) && (density >= 1 || random() < density));
  if (chosen.length === 0) return { doc, replaced: 0 };
  const nl = doc.newline;
  if (by.kind === "nothing")
    return {
      doc: doc.remove(new Set(chosen.map((o) => o.id))),
      replaced: chosen.length,
    };
  if (by.kind === "clip") {
    let d = doc.remove(new Set(chosen.map((o) => o.id)));
    for (const o of chosen)
      d = pasteAt(d, by.clip, o.view.x, o.view.y, width, height, index).doc;
    return { doc: d, replaced: chosen.length };
  }
  const next: MapObject[] = [];
  const gone = new Set<number>();
  for (const o of chosen) {
    const lines =
      by.kind === "object"
        ? by.lines.map((l) => l.replace(/\r?\n$/, nl))
        : (() => {
            const a = by.pick();
            return a ? MapObject.create(a, 0, 0, nl).lines : null;
          })();
    if (!lines) {
      gone.add(o.id);
      continue;
    }
    next.push(new MapObject(lines, o.id).movedTo(o.view.x, o.view.y, nl));
  }
  return {
    doc: doc.replaceMany(next).remove(gone),
    replaced: chosen.length,
  };
}

/**
 * Sets attribute `key` to `value` on the map objects with ids `ids`, or
 * takes it away when `value` is null. Inventory items are not changed.
 */
export function setAttribute(
  doc: MapDocument,
  ids: ReadonlySet<number>,
  key: string,
  value: string | null,
): { doc: MapDocument; changed: number } {
  const changed = doc
    .objects()
    .filter((o) => ids.has(o.id))
    .map((o) => o.withAttr(key, value, doc.newline))
    .filter((o) => o.lines.join("") !== doc.object(o.id)?.lines.join(""));
  return { doc: doc.replaceMany(changed), changed: changed.length };
}
