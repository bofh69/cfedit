// What a request and git both changed in a file since the copy's origin:
// both diffs start from the origin, so their tiles, and the origin's lines
// they touch, can be compared.

import { tileKey } from "./tilekey";
import type { Changes } from "./api";

export interface Tile {
  x: number;
  y: number;
}

/** The tiles of a map's changes. */
export function changedTiles(c: Changes | null): Tile[] {
  return c?.structure?.kind === "map"
    ? c.structure.tiles.map((t) => ({ x: t.x, y: t.y }))
    : [];
}

/** The origin's lines a diff removes or changes, and those it adds lines
 * before (a line added at the end counts as touching the last line). */
export function touchedLines(c: Changes): Set<number> {
  const out = new Set<number>();
  for (const h of c.hunks) {
    // A hunk of a new file starts at 0.
    let old = Math.max(h.old_start, 1);
    // Lines added right after removed ones replace them.
    let replacing = false;
    for (const l of h.lines) {
      if (l[0] === "-") {
        out.add(old++);
        replacing = true;
      } else if (l[0] === "+") {
        if (!replacing) out.add(old);
      } else {
        old++;
        replacing = false;
      }
    }
  }
  return out;
}

/** Runs of numbers, as "3", "5–7". */
export function runs(lines: Iterable<number>): string[] {
  const out: [number, number][] = [];
  for (const n of [...lines].sort((a, b) => a - b)) {
    const last = out.at(-1);
    if (last && n === last[1] + 1) last[1] = n;
    else out.push([n, n]);
  }
  return out.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`));
}

/** What both the request and git changed: tiles for maps (and the header),
 * otherwise lines of the origin. */
export function bothChanged(
  request: Changes,
  git: Changes,
): { tiles: Tile[]; header: string[]; lines: number[] } {
  const r = request.structure,
    g = git.structure;
  if (r?.kind === "map" && g?.kind === "map") {
    const theirs = new Set(g.tiles.map((t) => tileKey(t.x, t.y)));
    const keys = new Set(g.header.map((h) => h.key));
    return {
      tiles: changedTiles(request).filter((t) => theirs.has(tileKey(t.x, t.y))),
      header: r.header.map((h) => h.key).filter((k) => keys.has(k)),
      lines: [],
    };
  }
  const theirs = touchedLines(git);
  return {
    tiles: [],
    header: [],
    lines: [...touchedLines(request)]
      .filter((l) => theirs.has(l))
      .sort((a, b) => a - b),
  };
}
