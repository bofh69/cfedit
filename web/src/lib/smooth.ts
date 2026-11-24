// Floor smoothing: blending a floor's edges onto neighbouring tiles whose
// floor has a lower smooth level.
//
// Ported from drawsmooth() in crossfire-web-client's GameMap.svelte
// (GPL-2.0), which mirrors drawsmooth() in the GTK client's map.c. Here it
// works on the floor of each tile, since the editor has whole maps rather
// than the server's per-layer view.
//
// A smooth face is a sprite sheet 16 tiles wide and 2 tiles tall:
//   row 0: edge blends, column = bitmask of neighbours N=2 E=4 S=8 W=1
//   row 1: corner blends, column = bitmask of neighbours NE=2 SE=4 SW=8 NW=1

/** Used when a face does not name its own smooth face (as in the server). */
export const DEFAULT_SMOOTH_FACE = "default_smoothed.111";

// Neighbour offsets: N, NE, E, SE, S, SW, W, NW.
const DX = [0, 1, 1, 1, 0, -1, -1, -1] as const;
const DY = [-1, -1, 0, 1, 1, 1, 0, -1] as const;
// Edge bit per direction (diagonals add nothing).
const EDGE = [2, 0, 4, 0, 8, 0, 1, 0] as const;
// Corner bit per direction (cardinals add nothing).
const CORNER = [0, 2, 0, 4, 0, 8, 0, 1] as const;
// Corner bits an edge already covers, e.g. N covers NW and NE.
const EDGE_COVERS = [1 + 2, 0, 2 + 4, 0, 4 + 8, 0, 8 + 1, 0] as const;

/** Per-tile smooth data, indexed by `y * width + x`. */
export interface SmoothGrid {
  width: number;
  height: number;
  /** The floor's smooth level, 0 for none. */
  levels: number[];
  /** The floor's smooth face (sprite sheet), if it has a floor. */
  faces: (string | undefined)[];
}

/** One sprite-sheet overlay to draw on a tile. */
export interface Overlay {
  face: string;
  /** Column in row 0, or 0 for no edge overlay. */
  edge: number;
  /** Column in row 1, or 0 for no corner overlay. */
  corner: number;
}

/**
 * The overlays for tile (x, y), lowest smooth level first. Tiles without a
 * floor or with smooth level 0 get none.
 */
export function smoothOverlays(
  grid: SmoothGrid,
  x: number,
  y: number,
): Overlay[] {
  const here = y * grid.width + x;
  const myLevel = grid.levels[here] ?? 0;
  if (myLevel === 0 || grid.faces[here] === undefined) return [];

  const levels = new Array<number>(8).fill(0);
  const faces = new Array<string | undefined>(8).fill(undefined);
  for (let i = 0; i < 8; i++) {
    const nx = x + DX[i]!;
    const ny = y + DY[i]!;
    if (nx < 0 || ny < 0 || nx >= grid.width || ny >= grid.height) continue;
    const n = ny * grid.width + nx;
    const level = grid.levels[n] ?? 0;
    if (level > myLevel && grid.faces[n] !== undefined) {
      levels[i] = level;
      faces[i] = grid.faces[n];
    }
  }

  const done = new Array<boolean>(8).fill(false);
  const out: Overlay[] = [];
  for (;;) {
    let lowest = -1;
    for (let i = 0; i < 8; i++) {
      if (
        levels[i]! > 0 &&
        !done[i] &&
        (lowest < 0 || levels[i]! < levels[lowest]!)
      )
        lowest = i;
    }
    if (lowest < 0) break;
    let edge = 0;
    let corner = 15;
    for (let i = 0; i < 8; i++) {
      if (levels[i] === levels[lowest] && faces[i] === faces[lowest]) {
        done[i] = true;
        edge += EDGE[i]!;
        corner &= ~EDGE_COVERS[i]!;
      } else {
        corner &= ~CORNER[i]!;
      }
    }
    out.push({ face: faces[lowest]!, edge, corner });
  }
  return out;
}
