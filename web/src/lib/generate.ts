// Generate: fills tiles painted with content types with arches learned
// from the saved examples, solved in a worker.

import { tileKey } from "./tilekey";
import type { ArchIndex } from "./api";
import type { Groups } from "./brushgroups";
import {
  buildProblem,
  byTile,
  cellOf,
  DIRECTIONS,
  learn,
  libraryTokens,
  placeTiles,
  tokenName,
  type Cell,
  type Example,
  type Types,
} from "./contentfill";
import { rng } from "./groups";
import type { MapDocument } from "./mapdoc";
import { solveInWorker } from "./solver";

/** The map with the cells filled, or why they could not be, and where. */
export type Generated =
  | { ok: true; doc: MapDocument }
  | { ok: false; message: string; failed: { x: number; y: number }[] };

/**
 * Fills `cells` of `doc` with tiles learned from the library's examples
 * (arches in groups count as their group), fitting the tiles around them.
 * Throws when the worker fails.
 */
export async function generateContent(
  doc: MapDocument,
  cells: Cell[],
  ctx: {
    groups: Groups;
    types: Types;
    index: ArchIndex | null;
    width: number;
    height: number;
  },
): Promise<Generated> {
  const { groups, types, index, width, height } = ctx;
  const tok = libraryTokens(
    groups.objects,
    groups.builtins,
    groups.randomGroup,
  );
  const examples = groups.objects
    .filter((o) => o.kind === "example")
    .map((o) => o.data as Example);
  const rules = learn(examples, types, tok);
  const tiles = byTile(doc);
  const built = buildProblem(
    rules,
    types,
    cells,
    (x, y) =>
      x < 0 || y < 0 || x >= width || y >= height
        ? null
        : cellOf(tiles.get(tileKey(x, y)) ?? [], index),
    tok,
    tokenName(groups.objects),
  );
  if ("error" in built)
    return {
      ok: false,
      message: `${built.error} (tile ${built.x}, ${built.y})`,
      failed: [{ x: built.x, y: built.y }],
    };
  const seed = (Math.random() * 2 ** 32) >>> 0;
  const outcome = await solveInWorker(built.problem, seed);
  if (!outcome.ok) {
    const c = cells[outcome.cell]!;
    const from = outcome.from >= 0 ? cells[outcome.from] : undefined;
    return {
      ok: false,
      message:
        `Could not fill tile ${c.x}, ${c.y}` +
        (from
          ? `: no tile of its type fits ${DIRECTIONS[(outcome.dir + 2) % 4]} of tile ${from.x}, ${from.y}`
          : "") +
        ", even after backing up and trying other seeds. Add examples that show these tiles side by side, or paint fewer tiles.",
      failed: [c],
    };
  }
  return {
    ok: true,
    doc: placeTiles(
      doc,
      cells,
      outcome.tiles,
      rules,
      tok,
      groups.randomGroup,
      rng(seed),
      index,
    ),
  };
}
