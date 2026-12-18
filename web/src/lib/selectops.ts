// Selection operations (grow, shrink, invert) and tiled paste. Like the
// editing operations in editor.ts, these take a document or a selection and
// return a new one.

import { tileKey } from "./tilekey";
import type { ArchIndex } from "./api";
import { inRect, place, rectOfTiles, type Clip, type Rect } from "./editor";
import { MapObject, type MapDocument } from "./mapdoc";

/**
 * A selection of exactly these tiles. A full rectangle comes back without
 * `tiles`, so only odd shapes carry the set.
 */
function fromTiles(tiles: Set<string>): Rect | null {
  const r = rectOfTiles(tiles);
  if (!r) return null;
  const area = (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1);
  return area === tiles.size ? { x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y1 } : r;
}

/** Whether (x, y) is on the map. */
const onMap = (x: number, y: number, width: number, height: number) =>
  x >= 0 && y >= 0 && x < width && y < height;

/** The selection plus every tile next to it, clipped to the map. */
export function growSelection(r: Rect, width: number, height: number): Rect {
  const tiles = new Set<string>();
  const x0 = Math.max(0, r.x0 - 1);
  const y0 = Math.max(0, r.y0 - 1);
  const x1 = Math.min(width - 1, r.x1 + 1);
  const y1 = Math.min(height - 1, r.y1 + 1);
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      let near = false;
      for (let dy = -1; dy <= 1 && !near; dy++)
        for (let dx = -1; dx <= 1 && !near; dx++)
          near = inRect(r, x + dx, y + dy);
      if (near) tiles.add(tileKey(x, y));
    }
  // Grows from a selection that is not empty, so there is always a tile.
  return fromTiles(tiles) ?? r;
}

/**
 * The tiles of the selection whose 8 neighbours are all selected. Neighbours
 * off the map count as selected, so a selection of the whole map stays whole.
 * `null` when no tile is left.
 */
export function shrinkSelection(
  r: Rect,
  width: number,
  height: number,
): Rect | null {
  const tiles = new Set<string>();
  for (let y = r.y0; y <= r.y1; y++)
    for (let x = r.x0; x <= r.x1; x++) {
      if (!inRect(r, x, y)) continue;
      let inside = true;
      for (let dy = -1; dy <= 1 && inside; dy++)
        for (let dx = -1; dx <= 1 && inside; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          inside = !onMap(nx, ny, width, height) || inRect(r, nx, ny);
        }
      if (inside) tiles.add(tileKey(x, y));
    }
  return fromTiles(tiles);
}

/**
 * Every map tile not in the selection. With no selection, the whole map.
 * `null` when no tile is left.
 */
export function invertSelection(
  r: Rect | null,
  width: number,
  height: number,
): Rect | null {
  const tiles = new Set<string>();
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (!r || !inRect(r, x, y)) tiles.add(tileKey(x, y));
  return fromTiles(tiles);
}

/**
 * Pastes the clip again and again from the selection's top-left corner, in
 * steps of the clip's size, over the selection's bounding box. Only the
 * objects that land on the selected tiles are kept.
 */
export function pasteTiled(
  doc: MapDocument,
  clip: Clip,
  r: Rect,
  width: number,
  height: number,
  index: ArchIndex | null,
): { doc: MapDocument; pasted: number } {
  if (clip.width <= 0 || clip.height <= 0) return { doc, pasted: 0 };
  const added: MapObject[] = [];
  for (let y = r.y0; y <= r.y1; y += clip.height)
    for (let x = r.x0; x <= r.x1; x += clip.width)
      for (const c of clip.objects) {
        const nx = x + c.dx;
        const ny = y + c.dy;
        if (!onMap(nx, ny, width, height) || !inRect(r, nx, ny)) continue;
        // Copies get new ids; the line terminator follows this file.
        const lines = c.lines.map((l) => l.replace(/\r?\n$/, doc.newline));
        added.push(new MapObject(lines).movedTo(nx, ny, doc.newline));
      }
  if (added.length === 0) return { doc, pasted: 0 };
  return { doc: place(doc, added, index), pasted: added.length };
}
