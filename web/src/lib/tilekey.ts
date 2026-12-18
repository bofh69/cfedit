// The `"x,y"` strings that key tiles in sets and maps.

/** The key of tile (x, y). */
export const tileKey = (x: number, y: number): string => `${x},${y}`;

/** The coordinates a `tileKey` was made from. */
export const parseTileKey = (k: string): [number, number] =>
  k.split(",").map(Number) as [number, number];
