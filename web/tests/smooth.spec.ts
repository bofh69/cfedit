import { describe, expect, it } from "vitest";
import { smoothOverlays, type SmoothGrid } from "../src/lib/smooth";

// 3×3 grid; the centre has level 1, neighbours as given.
function grid(levels: number[], faces?: (string | undefined)[]): SmoothGrid {
  return {
    width: 3,
    height: 3,
    levels,
    faces: faces ?? levels.map(() => "s.111"),
  };
}

describe("smoothOverlays", () => {
  it("draws nothing when no neighbour is higher", () => {
    expect(smoothOverlays(grid([1, 1, 1, 1, 1, 1, 1, 1, 1]), 1, 1)).toEqual([]);
  });

  it("draws nothing on tiles with smooth level 0", () => {
    expect(smoothOverlays(grid([5, 5, 5, 5, 0, 5, 5, 5, 5]), 1, 1)).toEqual([]);
  });

  it("uses the edge bit for a higher north neighbour", () => {
    expect(smoothOverlays(grid([0, 9, 0, 0, 1, 0, 0, 0, 0]), 1, 1)).toEqual([
      { face: "s.111", edge: 2, corner: 0 },
    ]);
  });

  it("uses the corner bit for a lone diagonal", () => {
    // NE neighbour only.
    expect(smoothOverlays(grid([0, 0, 9, 0, 1, 0, 0, 0, 0]), 1, 1)).toEqual([
      { face: "s.111", edge: 0, corner: 2 },
    ]);
  });

  it("lets an edge cover its corners", () => {
    // N and NE: the north edge covers the NE corner.
    expect(smoothOverlays(grid([0, 9, 9, 0, 1, 0, 0, 0, 0]), 1, 1)).toEqual([
      { face: "s.111", edge: 2, corner: 0 },
    ]);
  });

  it("draws lower levels first, one overlay per level and face", () => {
    const faces = ["a", "a", "a", "b", "c", "b", "b", "b", "b"];
    // N = a at level 5, S = b at level 7.
    const levels = [0, 5, 0, 0, 1, 0, 0, 7, 0];
    expect(smoothOverlays(grid(levels, faces), 1, 1)).toEqual([
      { face: "a", edge: 2, corner: 0 },
      { face: "b", edge: 8, corner: 0 },
    ]);
  });
});
