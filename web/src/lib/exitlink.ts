// Pointing exits at places: a tile copied as a destination (a map and x,
// y) is set on an exit's `slaying`, `hp` and `sp`, and two tiles can be
// linked both ways, each exit leading to the other. When a tile has no
// exit, one is made, from the arch the other end suggests (stairs up for
// stairs down) or a plain `exit`.

import type { ArchIndex } from "./api";
import { EXIT, TELEPORTER, objectType } from "./exits";
import { MapDocument, MapObject } from "./mapdoc";

/** A place to lead to: a map's path (mount first) and a tile on it. */
export interface Destination {
  path: string;
  x: number;
  y: number;
  /** The arch of the exit on that tile, if it has one. */
  arch?: string;
  /**
   * Set when the destination is the way back of a link made on another
   * map: the tile its exit is on, which leads here. Linking with it then
   * only sets that end.
   */
  back?: { path: string; x: number; y: number };
}

/** The plain, invisible exit arch. */
export const PLAIN_EXIT = "exit";

/**
 * The `slaying` for an exit leading to map `path`: absolute, from the
 * maps root (the path without its mount).
 */
export function slayingFor(path: string): string {
  return "/" + path.split("/").slice(1).join("/");
}

/** Whether `o` moves whoever uses it: an exit or a teleporter. */
export function isExit(o: MapObject, index: ArchIndex | null): boolean {
  const t = objectType(o.view, index);
  return t === EXIT || t === TELEPORTER;
}

/**
 * The exit on tile (x, y): object `prefer` if it is one there, else the
 * top one.
 */
export function exitAt(
  doc: MapDocument,
  x: number,
  y: number,
  index: ArchIndex | null,
  prefer?: number | null,
): MapObject | undefined {
  const here = doc
    .objects()
    .filter((o) => o.view.x === x && o.view.y === y && isExit(o, index));
  return here.find((o) => o.id === prefer) ?? here.at(-1);
}

/**
 * The arch for the other end of an exit of arch `arch`: stairs or a
 * ladder going the other way when there is one, else the same arch.
 */
export function counterpart(arch: string, index: ArchIndex | null): string {
  const swaps: [RegExp, string][] = [
    [/down/, "up"],
    [/up/, "down"],
    [/_do$/, "_up"],
    [/_up$/, "_do"],
  ];
  for (const [from, to] of swaps) {
    const other = arch.replace(from, to);
    const info = index?.arches[other];
    if (
      other !== arch &&
      info &&
      (info.type === EXIT || info.type === TELEPORTER)
    )
      return other;
  }
  return arch;
}

/** What `pointExit` did. */
export interface Pointed {
  doc: MapDocument;
  /** The exit's id. */
  id: number;
  /** A new exit was made: the tile had none. */
  created: boolean;
}

/**
 * Points the exit on tile (x, y) (object `prefer` when it is one there)
 * at `to`, making one of arch `arch` on top of the tile when it has none.
 */
export function pointExit(
  doc: MapDocument,
  at: { x: number; y: number },
  to: Destination,
  index: ArchIndex | null,
  arch: string,
  prefer?: number | null,
): Pointed {
  const nl = doc.newline;
  let o = exitAt(doc, at.x, at.y, index, prefer);
  const created = !o;
  if (!o) {
    o = MapObject.create(arch, at.x, at.y, nl);
    doc = doc.add([o]);
  }
  const next = o
    .withAttr("slaying", slayingFor(to.path), nl)
    .withAttr("hp", String(to.x), nl)
    .withAttr("sp", String(to.y), nl);
  return { doc: doc.replace(next), id: next.id, created };
}

/** What `linkBoth` did. */
export interface Linked extends Pointed {
  /** The exit made or changed at the destination, on the same map. */
  there?: { id: number; created: boolean };
  /**
   * The way back, when the destination is on another map: this tile, to
   * be set on the exit there.
   */
  back?: Destination;
}

/**
 * Links tile `here` on map `path` and destination `to` both ways: the
 * exit here leads there, and the exit there leads here. On the same map
 * both are set now; for another map only this end is, and `back` is the
 * destination to set on the other one. A destination that is itself a
 * way back only sets this end.
 */
export function linkBoth(
  doc: MapDocument,
  path: string,
  here: { x: number; y: number },
  to: Destination,
  index: ArchIndex | null,
  prefer?: number | null,
): Linked {
  const hereArch = counterpart(to.arch ?? PLAIN_EXIT, index);
  const first = pointExit(doc, here, to, index, hereArch, prefer);
  const madeArch = first.doc.object(first.id)!.arch;
  if (to.back) return first;
  const self: Destination = { path, x: here.x, y: here.y, arch: madeArch };
  if (to.path !== path)
    return {
      ...first,
      back: { ...self, back: { path: to.path, x: to.x, y: to.y } },
    };
  if (to.x === here.x && to.y === here.y) return first;
  const second = pointExit(
    first.doc,
    to,
    self,
    index,
    counterpart(madeArch, index),
  );
  return {
    ...first,
    doc: second.doc,
    there: { id: second.id, created: second.created },
  };
}

/** A destination's name for messages: its path and tile. */
export function destinationLabel(d: Destination): string {
  return `${d.path} ${d.x}, ${d.y}`;
}
