// Pure helpers for drawing a map without images: objects are grouped per
// tile and each arch name gets a stable colour.

import type { ArchIndex, MapView, ObjectView } from "./api";
import { drawLayer } from "./faces";

/**
 * A lookup for the objects that cover a tile, bottom first: those whose
 * head is there, and multi-part objects (a big face) with a part on it, in
 * the order they are drawn (see `drawLayer`), so a big object is listed the
 * same way on every tile it covers. The same rule as the editor's
 * `objectsCovering`.
 *
 * Built once per map: which tiles each big object's parts lie on is worked
 * out up front, so asking about a tile costs only that tile's objects (the
 * exit markers ask about every tile).
 */
export function coverLookup(
  map: MapView,
  stacks: ObjectView[][],
  index: ArchIndex | null,
): (x: number, y: number) => ObjectView[] {
  const head = (x: number, y: number) => stacks[y * map.width + x] ?? [];
  if (!index) return head;
  const order = new Map<ObjectView, number>();
  /** Big objects on tiles other than their head's, by tile. */
  const parts = new Map<number, ObjectView[]>();
  map.objects.forEach((o, i) => {
    order.set(o, i);
    const b = index.arches[o.arch]?.bounds;
    if (!b) return;
    for (
      let y = Math.max(0, o.y + b[1]);
      y <= Math.min(map.height - 1, o.y + b[3]);
      y++
    )
      for (
        let x = Math.max(0, o.x + b[0]);
        x <= Math.min(map.width - 1, o.x + b[2]);
        x++
      ) {
        if (x === o.x && y === o.y) continue;
        const k = y * map.width + x;
        const list = parts.get(k);
        if (list) list.push(o);
        else parts.set(k, [o]);
      }
  });
  const rank = (o: ObjectView) => drawLayer(o, index);
  return (x, y) => {
    const here = head(x, y);
    const extra = parts.get(y * map.width + x);
    const all = extra ? [...here, ...extra] : [...here];
    return all.sort(
      (a, b) => rank(a) - rank(b) || order.get(a)! - order.get(b)!,
    );
  };
}

/** Objects on each tile, bottom first, indexed by `y * width + x`. */
export function tileStacks(map: MapView): ObjectView[][] {
  const stacks: ObjectView[][] = Array.from(
    { length: map.width * map.height },
    () => [],
  );
  for (const o of map.objects) {
    if (o.x < 0 || o.y < 0 || o.x >= map.width || o.y >= map.height) continue;
    stacks[o.y * map.width + o.x]?.push(o);
  }
  return stacks;
}

/** A 32-bit FNV-1a hash of a string. */
export function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** A stable, readable colour for an arch name. */
export function archColour(arch: string): string {
  const h = hash(arch);
  const hue = h % 360;
  const sat = 35 + ((h >>> 9) % 30);
  const light = 45 + ((h >>> 17) % 20);
  return `hsl(${hue} ${sat}% ${light}%)`;
}

/** Objects outside the map's bounds, which the editor should warn about. */
export function outOfBounds(map: MapView): ObjectView[] {
  return map.objects.filter(
    (o) => o.x < 0 || o.y < 0 || o.x >= map.width || o.y >= map.height,
  );
}

/** A pointer event on a map tile, for editing tools. */
export interface TileEvent {
  x: number;
  y: number;
  kind: "down" | "drag" | "up";
  button: number;
  shift: boolean;
  /** Ctrl, or Cmd on a Mac. */
  ctrl: boolean;
  alt: boolean;
}

/**
 * The tiles on a straight line from `a` (excluded) to `b` (included), with
 * no diagonal gaps (Bresenham's algorithm).
 */
export function lineTiles(
  a: { x: number; y: number },
  b: { x: number; y: number },
): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  let { x, y } = a;
  const dx = Math.abs(b.x - x);
  const dy = -Math.abs(b.y - y);
  const sx = x < b.x ? 1 : -1;
  const sy = y < b.y ? 1 : -1;
  let err = dx + dy;
  while (x !== b.x || y !== b.y) {
    const e2 = 2 * err;
    // Step one axis at a time, so painted lines are 4-connected.
    if (
      e2 >= dy &&
      x !== b.x &&
      (e2 > dx || y === b.y || Math.abs(e2 - dy) <= Math.abs(e2 - dx))
    ) {
      err += dy;
      x += sx;
    } else {
      err += dx;
      y += sy;
    }
    out.push({ x, y });
  }
  return out;
}
