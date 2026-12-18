// Which tiles of a map differ from another version of it, such as the
// version a copy started from: a tile differs when the objects on it, in
// order, with their fields, text and inventories, are not the same.

import { tileKey, parseTileKey } from "./tilekey";
import type { MapView, ObjectView } from "./api";

/** How a tile changed: it was empty, it is empty now, or it is different. */
export type ChangeKind = "added" | "removed" | "changed";

export interface TileChange {
  x: number;
  y: number;
  kind: ChangeKind;
}

export const CHANGE_TEXT: Record<ChangeKind, string> = {
  added: "Filled since the copy started",
  removed: "Emptied since the copy started",
  changed: "Changed since the copy started",
};

/** An object as text, without the ids the browser's map model gives it. */
function objectText(o: ObjectView): string {
  return JSON.stringify([
    o.arch,
    o.attrs,
    o.msg ?? null,
    (o.inventory ?? []).map(objectText),
  ]);
}

/** The text of each tile that has objects, by its `"x,y"` key. */
export function tileTexts(map: MapView): Map<string, string> {
  const out = new Map<string, string>();
  for (const o of map.objects) {
    const key = tileKey(o.x, o.y);
    const t = objectText(o);
    const was = out.get(key);
    out.set(key, was === undefined ? t : `${was}\n${t}`);
  }
  return out;
}

/** The tiles of `now` that differ from `then`, in reading order. */
export function changedTiles(
  then: Map<string, string>,
  now: Map<string, string>,
): TileChange[] {
  const out: TileChange[] = [];
  const add = (key: string, kind: ChangeKind) => {
    const [x, y] = parseTileKey(key);
    out.push({ x, y, kind });
  };
  for (const [key, t] of now) {
    const was = then.get(key);
    if (was === undefined) add(key, "added");
    else if (was !== t) add(key, "changed");
  }
  for (const key of then.keys()) if (!now.has(key)) add(key, "removed");
  return out.sort((a, b) => a.y - b.y || a.x - b.x);
}

/** Whether the map's header (name, size, fields, text) differs. */
export function headerChanged(then: MapView, now: MapView): boolean {
  return (
    then.name !== now.name ||
    then.width !== now.width ||
    then.height !== now.height ||
    (then.msg ?? "") !== (now.msg ?? "") ||
    JSON.stringify(then.header) !== JSON.stringify(now.header)
  );
}

/** The colour a change is marked in on the map. */
export const CHANGE_COLOUR: Record<ChangeKind, string> = {
  added: "#30d158",
  removed: "#ff453a",
  changed: "#0a84ff",
};
