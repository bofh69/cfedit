// Pure helpers for drawing a map without images: objects are grouped per
// tile and each arch name gets a stable colour.

import type { MapView, ObjectView } from "./api";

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
