// How dark each tile of a map is in the game, from the map's darkness and
// the light its objects give off. Follows the Crossfire server
// (common/los.cpp, expand_lighted_sight; ihypot in common/utils.cpp).

import type { ArchIndex, MapView, ObjectView } from "./api";

/** The darkest a map gets (the server's MAX_DARKNESS). */
const MAX_DARKNESS = 5;

/** The server's ihypot: a rough hypotenuse, cut down to a whole number. */
export function ihypot(a: number, b: number): number {
  let lo = Math.abs(a);
  let hi = Math.abs(b);
  if (lo > hi) [lo, hi] = [hi, lo];
  return Math.trunc((Math.SQRT2 - 1) * lo + hi);
}

/** The header's `darkness`, from 0 to 5; missing or odd values are 0. */
function darknessOf(map: MapView): number {
  const value = map.header.find(([key]) => key === "darkness")?.[1];
  const n = parseInt(value ?? "", 10);
  return Number.isNaN(n) ? 0 : Math.min(Math.max(n, 0), MAX_DARKNESS);
}

/** An object's light: its own `glow_radius`, else its arch's; 0 for none. */
function glowOf(o: ObjectView, index: ArchIndex | null): number {
  const own = o.attrs.find(([key]) => key === "glow_radius")?.[1];
  if (own !== undefined) return parseInt(own, 10) || 0;
  return index?.arches[o.arch]?.glow_radius ?? 0;
}

/**
 * One value per tile (`y * width + x`): 0 as light as the tile can be, 1 as
 * dark. A tile starts at the map's darkness; each light takes off what it
 * gives within its radius, falling off with distance. A tile's light is the
 * strongest of the objects on it, and no less than 0, so a negative
 * `glow_radius` does nothing, as in the server (common/map.cpp,
 * update_position).
 */
export function lightLevels(
  map: MapView,
  index: ArchIndex | null,
): Float32Array {
  const { width, height } = map;
  const raw = new Int32Array(width * height).fill(darknessOf(map));
  // The strongest light on each tile.
  const glow = new Int32Array(width * height);
  for (const o of map.objects) {
    if (o.x < 0 || o.y < 0 || o.x >= width || o.y >= height) continue;
    const i = o.y * width + o.x;
    glow[i] = Math.max(glow[i] ?? 0, glowOf(o, index));
  }
  for (let i = 0; i < glow.length; i++) {
    const r = glow[i] ?? 0;
    if (r <= 0) continue;
    const x0 = i % width;
    const y0 = Math.floor(i / width);
    const reach = r;
    for (
      let y = Math.max(0, y0 - reach);
      y <= Math.min(height - 1, y0 + reach);
      y++
    ) {
      for (
        let x = Math.max(0, x0 - reach);
        x <= Math.min(width - 1, x0 + reach);
        x++
      ) {
        const h = ihypot(x - x0, y - y0);
        const at = y * width + x;
        raw[at] = (raw[at] ?? 0) - Math.max(r - h, 0);
      }
    }
  }
  const out = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    const level = Math.min(Math.max(raw[i] ?? 0, 0), MAX_DARKNESS);
    out[i] = level / MAX_DARKNESS;
  }
  return out;
}

/**
 * Whether the overlay has anything to show: the map is dark. On a bright
 * map lights change nothing (the server does not even work them out).
 */
export function hasLight(map: MapView): boolean {
  return darknessOf(map) > 0;
}
