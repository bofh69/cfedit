// Choosing the image for a map object, and caching loaded images.

import { faceUrl, type ArchIndex, type ObjectView } from "./api";

function attr(o: ObjectView, key: string): string | undefined {
  return o.attrs.find(([k]) => k === key)?.[1].trim();
}

/**
 * The face to draw for an object. An object's own `face` or `animation`
 * overrides its arch's; an animation is shown by its first frame.
 */
export function objectFace(
  o: ObjectView,
  index: ArchIndex,
): string | undefined {
  const arch = index.arches[o.arch];
  const own = attr(o, "face");
  if (own) return own;
  const ownAnim = attr(o, "animation");
  if (ownAnim && index.animations[ownAnim]) return index.animations[ownAnim];
  if (arch?.face) return arch.face;
  if (arch?.animation) return index.animations[arch.animation];
  return undefined;
}

/** Tile offset of a multi-part object's image from the head's tile. */
export function imageOffset(o: ObjectView, index: ArchIndex): [number, number] {
  const b = index.arches[o.arch]?.bounds;
  return b ? [b[0], b[1]] : [0, 0];
}

export function isFloor(o: ObjectView, index: ArchIndex): boolean {
  const own = attr(o, "is_floor");
  return own !== undefined
    ? own === "1"
    : index.arches[o.arch]?.is_floor === true;
}

export function isMultiPart(o: ObjectView, index: ArchIndex): boolean {
  return index.arches[o.arch]?.bounds !== undefined;
}

/**
 * The layer a map object is drawn in: floors (0), then other single-tile
 * objects (1), then multi-part objects (2), whose big images go over
 * everything so the tiles after them do not paint over them. Within a
 * layer, file order.
 */
export function drawLayer(o: ObjectView, index: ArchIndex): 0 | 1 | 2 {
  return isFloor(o, index) ? 0 : isMultiPart(o, index) ? 2 : 1;
}

/**
 * Loads face images once per face. `onload` is called whenever an image
 * finishes, so the caller can redraw.
 */
export class FaceCache {
  #images = new Map<string, HTMLImageElement | "failed">();
  #index: ArchIndex;
  #onload: () => void;

  constructor(index: ArchIndex, onload: () => void) {
    this.#index = index;
    this.#onload = onload;
  }

  /** The loaded image, or `null` while loading or when it failed. */
  get(face: string): HTMLImageElement | null {
    const cached = this.#images.get(face);
    if (cached === "failed") return null;
    if (cached)
      return cached.complete && cached.naturalWidth > 0 ? cached : null;
    const img = new Image();
    img.onload = () => this.#onload();
    img.onerror = () => {
      this.#images.set(face, "failed");
      this.#onload();
    };
    img.src = faceUrl(face, this.#index.commit);
    this.#images.set(face, img);
    return null;
  }

  failed(face: string): boolean {
    return this.#images.get(face) === "failed";
  }
}

/** The object's floor smooth level (its own `smoothlevel` overrides the arch's). */
export function smoothLevel(o: ObjectView, index: ArchIndex): number {
  const own = attr(o, "smoothlevel");
  if (own !== undefined) return Number.parseInt(own, 10) || 0;
  return index.arches[o.arch]?.smoothlevel ?? 0;
}
