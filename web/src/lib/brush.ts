// What the Paint and Fill tools draw with.

import type { ArchIndex, EditorObjectKind } from "./api";
import { faceUrl } from "./api";
import { objectFace } from "./faces";

export type Brush =
  | { kind: "arch"; arch: string }
  | { kind: "random"; id: number }
  /** A saved shape group (`id`) or a built-in one from an arch family. */
  | { kind: "shape"; id: number }
  | { kind: "shape"; family: string }
  | { kind: "prefab"; id: number };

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
