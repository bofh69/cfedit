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

/**
 * What an edit of selection `r` acts on, without the objects that are not
 * drawn: the selection, or `only` the objects `chosen` in the tile list
 * (wherever their heads are, for big objects). `hidden` says whether that
 * left some out.
 */
export function editableIn(
  doc: MapDocument | null,
  drawn: ((o: MapObject) => boolean) | null,
  r: Rect,
  chosen?: ReadonlySet<number>,
): { rect: Rect; only?: ReadonlySet<number>; hidden: boolean } {
  if (chosen) {
    if (!doc || !drawn) return { rect: r, only: chosen, hidden: false };
    const only = new Set(
      [...chosen].filter((id) => {
        const o = doc.object(id);
        return o !== undefined && drawn(o);
      }),
    );
    return { rect: r, only, hidden: only.size < chosen.size };
  }
  if (!doc || !drawn) return { rect: r, hidden: false };
  const rect = shownOnly(doc, r, drawn);
  return {
    rect,
    hidden: objectsIn(doc, rect).length < objectsIn(doc, r).length,
  };
}
