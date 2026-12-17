// Choosing the image for a map object, and caching loaded images.

import { faceUrl, type ArchIndex, type ObjectView } from "./api";
import { EXIT, TELEPORTER } from "./exits";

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

/**
 * The images to draw for an object: each as a tile offset from the object's
 * tile and a face. One, unless its arch is built from parts with faces of
 * their own; then one per part, with the object's own face on the head.
 */
export function objectImages(
  o: ObjectView,
  index: ArchIndex,
  /** The face to show instead, such as a frame of its animation. */
  shown?: string,
): [number, number, string][] {
  const face = shown ?? objectFace(o, index);
  const parts = index.arches[o.arch]?.parts;
  if (parts)
    return parts.map(([x, y, f]) =>
      x === 0 && y === 0 && face ? [x, y, face] : [x, y, f],
    );
  return face ? [[...imageOffset(o, index), face]] : [];
}

export function isFloor(o: ObjectView, index: ArchIndex): boolean {
  const own = attr(o, "is_floor");
  return own !== undefined
    ? own === "1"
    : index.arches[o.arch]?.is_floor === true;
}

/**
 * Not seen in the game: `invisible` other than 0, as on `dungeon_magic`
 * and the other markers only the server uses. The object's own value
 * overrides its arch's.
 */
export function isInvisible(o: ObjectView, index: ArchIndex | null): boolean {
  const own = attr(o, "invisible");
  if (own !== undefined) {
    const n = parseInt(own.trim(), 10);
    return Number.isFinite(n) && n !== 0;
  }
  return index?.arches[o.arch]?.invisible === true;
}

/** The layers of a map that can be shown or hidden, in the View menu's order. */
export const LAYERS = [
  "floor",
  "wall",
  "exit",
  "monster",
  "item",
  "other",
] as const;
export type Layer = (typeof LAYERS)[number];

export const LAYER_NAMES: Record<Layer, string> = {
  floor: "Floors",
  wall: "Walls and doors",
  exit: "Exits and teleporters",
  monster: "Monsters",
  item: "Items",
  other: "Everything else",
};

/** Door types: locked doors and doors. */
const DOORS = new Set([20, 23]);

/**
 * The layer an object is in: a floor; a wall or door (it blocks the
 * view, or blocks walking and cannot be picked up, breakable ones
 * included); a monster (or another living thing, but not a generator
 * that is not a monster itself);
 * an exit or teleporter; an item (it can be picked up);
 * or everything else (buttons, spawn points, generators, scenery that is
 * not a wall).
 * An object's own flags override its arch's.
 */
export function layerOf(o: ObjectView, index: ArchIndex | null): Layer {
  const arch = index?.arches[o.arch];
  const flag = (key: string, base: boolean | undefined) => {
    const own = attr(o, key);
    return own !== undefined ? own === "1" : base === true;
  };
  if (flag("is_floor", arch?.is_floor)) return "floor";
  const type = Number(attr(o, "type") ?? arch?.type ?? 0);
  // Buildings on the world maps are exits that may block the view.
  if (type === EXIT || type === TELEPORTER) return "exit";
  const noPick = flag("no_pick", arch?.no_pick);
  // Breakable walls and doors are alive too: they are walls here.
  if (
    DOORS.has(type) ||
    flag("blocksview", arch?.blocksview) ||
    (noPick &&
      !flag("alive", arch?.alive) &&
      (attr(o, "no_pass") === "1" || arch?.blocks === true))
  )
    return "wall";
  if (flag("alive", arch?.alive)) {
    // A generator that is not a monster itself (a mouse hole, a stalker
    // generator) is not one here; one that is (a mouse, which breeds) is.
    if (flag("generator", arch?.generator) && !flag("monster", arch?.monster))
      return "other";
    return "monster";
  }
  // Without the arch index nothing is known to stay put.
  if (!noPick && arch) return "item";
  return "other";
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
