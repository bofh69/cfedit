// What the Paint and Fill tools draw with.

import type { ArchIndex, EditorObjectKind } from "./api";
import { faceUrl } from "./api";
import { objectFace } from "./faces";
import { MapDocument, MapObject } from "./mapdoc";

export type Brush =
  | { kind: "arch"; arch: string }
  | { kind: "random"; id: number }
  /** A saved shape group (`id`) or a built-in one from an arch family. */
  | { kind: "shape"; id: number }
  | { kind: "shape"; family: string }
  | { kind: "prefab"; id: number }
  /** One object with its own attributes, as in a pickmap: a preset. */
  | { kind: "object"; lines: string[] }
  /**
   * A content type (by id) to paint on the overlay for content-type fill;
   * id 0 clears the overlay and -1 locks tiles.
   */
  | { kind: "content"; id: number };

/** A palette: brushes of any kind, in order. */
export interface Palette {
  items: Brush[];
}

export function sameBrush(a: Brush | null, b: Brush | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** A face image URL for an arch, or `null`. */
export function archThumb(
  arch: string,
  index: ArchIndex | null,
): string | null {
  if (!index) return null;
  const face = objectFace({ arch, x: 0, y: 0, attrs: [] }, index);
  return face ? faceUrl(face, index.commit) : null;
}

/** An editor object being edited in the group editor. */
export interface Editing {
  id?: number;
  kind: EditorObjectKind;
  name: string;
  shared: boolean;
  data: unknown;
  version?: number;
  /** Whether the user may change it; others can only save a copy. */
  mine: boolean;
}

/** The object a preset brush places, at (0, 0). */
export function presetObject(b: { lines: string[] }): MapObject {
  return new MapObject(b.lines);
}

/** A change to a palette's items, for the map editor's undo list. */
export interface PaletteEdit {
  palette: number;
  before: Brush[];
  after: Brush[];
  /** What changed, such as "Added grass to Walls". */
  what: string;
}

/** The drag-and-drop type of a brush (its JSON), to drop on a palette. */
export const BRUSH_TYPE = "application/x-crossfire-creator-brush";

/**
 * A brush that draws `o`: its arch when it is plain, or a preset of it
 * when it has attributes, a message or an inventory of its own.
 */
export function brushOf(o: MapObject): Brush {
  const plain =
    o.view.attrs.length === 0 &&
    o.view.msg === undefined &&
    !o.view.inventory?.length;
  return plain
    ? { kind: "arch", arch: o.arch }
    : {
        kind: "object",
        lines: o
          .movedTo(0, 0, "\n")
          .lines.map((l) => l.replace(/\r?\n$/, "\n")),
      };
}

/**
 * A palette from a pickmap: its objects in reading order (top row first),
 * each once. Objects with their own attributes become presets; plain ones
 * become arch brushes.
 */
export function paletteFromMap(text: string): Brush[] {
  const doc = MapDocument.parse(text);
  const objects = doc
    .objects()
    .map((o, i) => ({ o, i }))
    .sort(
      (a, b) => a.o.view.y - b.o.view.y || a.o.view.x - b.o.view.x || a.i - b.i,
    );
  const seen = new Set<string>();
  const out: Brush[] = [];
  for (const { o } of objects) {
    const b = brushOf(o);
    const k = JSON.stringify(b);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(b);
  }
  return out;
}
