import { describe, expect, it } from "vitest";
import type { Overlay, Types } from "../src/lib/contentfill";
import {
  CLEAR_TYPE,
  LOCK_TYPE,
  cellsToGenerate,
  overlayMarks,
  overlayTilesIn,
  paintOverlay,
} from "../src/lib/typeoverlay.svelte";

const types: Types = new Map([
  [1, { name: "floor", colour: "#123" } as never],
  [2, { name: "wall", colour: "#456" } as never],
]);

describe("type overlay", () => {
  it("paints, locks and clears tiles", () => {
    const empty: Overlay = { cells: {} };
    const painted = paintOverlay(empty, [{ x: 1, y: 2 }], 1)!;
    expect(painted.cells).toEqual({ "1,2": 1 });
    expect(paintOverlay(painted, [{ x: 1, y: 2 }], 1)).toBeNull();

    const locked = paintOverlay(painted, [{ x: 3, y: 3 }], LOCK_TYPE)!;
    expect(locked.locked).toEqual({ "3,3": 1 });

    const cleared = paintOverlay(
      locked,
      [
        { x: 1, y: 2 },
        { x: 3, y: 3 },
      ],
      CLEAR_TYPE,
    )!;
    expect(cleared).toEqual({ cells: {}, locked: {} });
    expect(paintOverlay(cleared, [{ x: 0, y: 0 }], CLEAR_TYPE)).toBeNull();
  });

  it("does not change the overlay it is given", () => {
    const o: Overlay = { cells: { "0,0": 1 }, locked: {} };
    paintOverlay(o, [{ x: 0, y: 0 }], 2);
    expect(o.cells).toEqual({ "0,0": 1 });
  });

  it("marks the tiles with their type's colour and locks", () => {
    const marks = overlayMarks(
      { cells: { "0,0": 1, "1,0": 9 }, locked: { "0,0": 1, "2,2": 1 } },
      types,
    );
    expect(marks).toEqual([
      { x: 0, y: 0, colour: "#123", locked: true },
      { x: 2, y: 2, locked: true },
    ]);
  });

  it("finds the painted and locked tiles in a rectangle", () => {
    const tiles = overlayTilesIn(
      { cells: { "0,0": 1, "5,5": 1 }, locked: { "1,1": 1 } },
      { x0: 0, y0: 0, x1: 2, y1: 2 },
    );
    expect(tiles).toEqual([
      { x: 0, y: 0 },
      { x: 1, y: 1 },
    ]);
  });

  it("generates the unlocked painted tiles, in the selection if any", () => {
    const o: Overlay = {
      cells: { "0,0": 1, "1,0": 2, "2,0": 1, "9,9": 1, "3,0": 7 },
      locked: { "2,0": 1 },
    };
    expect(cellsToGenerate(o, types, 5, 5, null)).toEqual([
      { x: 0, y: 0, type: 1 },
      { x: 1, y: 0, type: 2 },
    ]);
    expect(
      cellsToGenerate(o, types, 5, 5, { x0: 1, y0: 0, x1: 1, y1: 0 }),
    ).toEqual([{ x: 1, y: 0, type: 2 }]);
    // A selection with nothing to generate in it: everything.
    expect(
      cellsToGenerate(o, types, 5, 5, { x0: 4, y0: 4, x1: 4, y1: 4 }),
    ).toHaveLength(2);
  });
});
