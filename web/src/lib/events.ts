// The events in an object's inventory: scripts that run when something
// happens to the object, such as a player applying it or saying a word.

import type { ArchIndex } from "./api";
import { resolveMapPath } from "./exits";
import { MapObject } from "./mapdoc";

/** One event item in an object's inventory. */
export interface EventItem {
  /** Where the event is in the object's inventory. */
  path: number[];
  /** The arch name without `event_`, such as `apply` or `say`. */
  kind: string;
  /** The plugin that runs the script, such as `Python`. */
  plugin: string;
  /** The script path, as written in the file. */
  script: string;
  /** Options passed to the script. */
  options: string;
}

const PREFIX = "event_";

function attr(o: MapObject, key: string): string {
  return o.view.attrs.find(([k]) => k === key)?.[1]?.trim() ?? "";
}

/** The event items directly in an object's inventory, in file order. */
export function eventsOf(o: MapObject): EventItem[] {
  const events: EventItem[] = [];
  o.items().forEach((item, i) => {
    if (!item.arch.startsWith(PREFIX)) return;
    events.push({
      path: [i],
      kind: item.arch.slice(PREFIX.length),
      plugin: attr(item, "title"),
      script: attr(item, "slaying"),
      options: attr(item, "name"),
    });
  });
  return events;
}

/** The kinds of event the arch repository has, sorted, without `event_`. */
export function eventKinds(index: ArchIndex | null): string[] {
  return Object.keys(index?.arches ?? {})
    .filter((name) => name.startsWith(PREFIX))
    .map((name) => name.slice(PREFIX.length))
    .sort();
}

/**
 * The repository path of an event's script. Absolute paths are under the
 * maps tree (`/a/b.py` is `maps/a/b.py`); relative ones are relative to the
 * map's folder. `null` for an empty script, a relative one without a map,
 * or one that climbs above `maps/`.
 */
export function scriptFile(
  script: string,
  mapPath: string | undefined,
): string | null {
  const s = script.trim();
  if (!s) return null;
  if (s.startsWith("/")) return resolveMapPath("maps/", s);
  return mapPath ? resolveMapPath(mapPath, s) : null;
}

/** A new event item of `kind`, running `script` with `options`. */
export function newEvent(
  kind: string,
  script: string,
  options: string,
  nl: string,
): MapObject {
  let item = MapObject.create(PREFIX + kind, 0, 0, nl).withAttr(
    "title",
    "Python",
    nl,
  );
  if (script.trim()) item = item.withAttr("slaying", script.trim(), nl);
  if (options.trim()) item = item.withAttr("name", options.trim(), nl);
  return item;
}
