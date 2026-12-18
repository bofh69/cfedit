// The content types painted on a map's tiles, and the tiles locked
// against generating. They belong to the private copy: loaded from and
// saved to the server, never written into the map file.

import { tileKey, parseTileKey } from "./tilekey";
import { copyOverlay, saveCopyOverlay } from "./api";
import type { Cell, Overlay, Types } from "./contentfill";
import { inRect, type Rect } from "./editor";

type Tile = { x: number; y: number };

/** Content type id that takes types and locks off tiles. */
export const CLEAR_TYPE = 0;
/** Content type id that locks tiles. */
export const LOCK_TYPE = -1;

const EMPTY: Overlay = { cells: {} };

/** The tile a `"x,y"` key names. */
function tileOf(key: string): Tile {
  const [x, y] = parseTileKey(key);
  return { x, y };
}

/**
 * The overlay with content type `id` painted on `tiles`: `CLEAR_TYPE`
 * takes types and locks off, `LOCK_TYPE` locks them. Null when nothing
 * changes.
 */
export function paintOverlay(
  overlay: Overlay,
  tiles: readonly Tile[],
  id: number,
): Overlay | null {
  const cells = { ...overlay.cells };
  const locked = { ...overlay.locked };
  let changed = false;
  for (const { x, y } of tiles) {
    const k = tileKey(x, y);
    if (id === CLEAR_TYPE) {
      if (k in cells || k in locked) {
        delete cells[k];
        delete locked[k];
        changed = true;
      }
    } else if (id === LOCK_TYPE) {
      if (!(k in locked)) {
        locked[k] = 1;
        changed = true;
      }
    } else if (cells[k] !== id) {
      cells[k] = id;
      changed = true;
    }
  }
  return changed ? { cells, locked } : null;
}

/** The painted or locked tiles inside `rect`. */
export function overlayTilesIn(overlay: Overlay, rect: Rect): Tile[] {
  return [
    ...new Set([
      ...Object.keys(overlay.cells),
      ...Object.keys(overlay.locked ?? {}),
    ]),
  ]
    .map(tileOf)
    .filter(({ x, y }) => inRect(rect, x, y));
}

/** The tiles to colour on the map: each type's colour, and the locks. */
export function overlayMarks(
  overlay: Overlay,
  types: Types,
): (Tile & { colour?: string; locked?: boolean })[] {
  const at = new Map<string, Tile & { colour?: string; locked?: boolean }>();
  const mark = (k: string) => {
    let t = at.get(k);
    if (!t) at.set(k, (t = tileOf(k)));
    return t;
  };
  for (const [k, id] of Object.entries(overlay.cells)) {
    const t = types.get(id);
    if (t) mark(k).colour = t.colour;
  }
  for (const k of Object.keys(overlay.locked ?? {})) mark(k).locked = true;
  return [...at.values()];
}

/**
 * The cells Generate fills: the painted tiles of a known type on the map,
 * not locked; only those in `selection` when any are.
 */
export function cellsToGenerate(
  overlay: Overlay,
  types: Types,
  width: number,
  height: number,
  selection: Rect | null,
): Cell[] {
  const locked = overlay.locked ?? {};
  const cells: Cell[] = Object.entries(overlay.cells).flatMap(([k, type]) => {
    // Locked tiles stay as they are, and constrain their neighbours.
    if (!types.has(type) || k in locked) return [];
    const { x, y } = tileOf(k);
    if (x >= width || y >= height) return [];
    return [{ x, y, type }];
  });
  const inSelection = selection
    ? cells.filter((c) => inRect(selection, c.x, c.y))
    : [];
  return inSelection.length > 0 ? inSelection : cells;
}

/**
 * A copy's overlay, as the editor shows and changes it. Changes are saved
 * a moment after they stop, and when the editor goes away.
 */
export class TypeOverlay {
  /** The overlay now. */
  value = $state.raw<Overlay>(EMPTY);
  /** Whether the types are shown on the map. */
  show = $state(true);
  /** Cells generating could not fill, marked on the map. */
  failed = $state.raw<Tile[]>([]);

  readonly painted = $derived(Object.keys(this.value.cells).length);
  readonly locked = $derived(Object.keys(this.value.locked ?? {}).length);

  #loaded = false;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #pending: (() => void) | null = null;

  /**
   * `saveTo` says which copy changes are saved to (none: not saved, as
   * for a read-only view); `onerror` is told when loading or saving fails.
   */
  constructor(
    private readonly saveTo: () => number | undefined,
    private readonly onerror: (message: string) => void,
  ) {}

  /** Loads copy `id`'s overlay; call the result to ignore a late answer. */
  load(id: number | undefined): () => void {
    this.#loaded = false;
    this.value = EMPTY;
    if (id === undefined) return () => {};
    let live = true;
    copyOverlay(id)
      .then((o) => {
        if (!live) return;
        const { cells, locked } = o as Partial<Overlay>;
        this.value = {
          cells: cells && typeof cells === "object" ? cells : {},
          locked: locked && typeof locked === "object" ? locked : {},
        };
        this.#loaded = true;
      })
      .catch((e: Error) => {
        if (live)
          this.onerror(`Could not load the content types: ${e.message}`);
      });
    return () => {
      live = false;
    };
  }

  /** Puts `next` in place, and saves it soon. */
  set(next: Overlay): void {
    this.value = next;
    this.failed = [];
    const id = this.saveTo();
    if (id === undefined || !this.#loaded) return;
    clearTimeout(this.#timer);
    this.#pending = () => {
      this.#pending = null;
      saveCopyOverlay(id, next).catch((e: Error) =>
        this.onerror(`Could not save the content types: ${e.message}`),
      );
    };
    this.#timer = setTimeout(() => this.#pending?.(), 600);
  }

  /** Paints content type `id` on `tiles` (see `paintOverlay`). */
  paint(tiles: readonly Tile[], id: number): void {
    const next = paintOverlay(this.value, tiles, id);
    if (next) this.set(next);
  }

  /** Saves a change still waiting to be saved, now. */
  flush(): void {
    clearTimeout(this.#timer);
    this.#pending?.();
  }
}
