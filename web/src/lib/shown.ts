// Which objects of a map are drawn: those not on a hidden layer and, unless
// invisible objects are shown, not invisible in the game. Editing acts on
// the shown objects only, so a hidden layer is left alone.

import type { ArchIndex } from "./api";
import { objectsIn, type Rect } from "./editor";
import { isInvisible, layerOf, type Layer } from "./faces";
import type { MapDocument, MapObject } from "./mapdoc";

/**
 * Whether an object is drawn, or `null` when every object is (nothing is
 * hidden and invisible objects are shown).
 */
export function shownFilter(
  hidden: readonly Layer[],
  showInvisible: boolean,
  index: ArchIndex | null,
): ((o: MapObject) => boolean) | null {
  if (hidden.length === 0 && showInvisible) return null;
  return (o) =>
    !hidden.includes(layerOf(o.view, index)) &&
    (showInvisible || !isInvisible(o.view, index));
}

/**
 * The selection limited to the shown objects on its tiles. A selection
 * that already has every object on its tiles is returned as it is.
 */
export function shownOnly(
  doc: MapDocument,
  r: Rect,
  shown: (o: MapObject) => boolean,
): Rect {
  const on = objectsIn(doc, r);
  if (on.every(shown)) return r;
  return { ...r, objects: new Set(on.filter(shown).map((o) => o.id)) };
}
