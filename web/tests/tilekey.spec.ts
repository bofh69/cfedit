import { describe, expect, it } from "vitest";
import { parseTileKey, tileKey } from "../src/lib/tilekey";

describe("tile keys", () => {
  it("joins the coordinates with a comma", () => {
    expect(tileKey(3, 7)).toBe("3,7");
    expect(tileKey(-1, 0)).toBe("-1,0");
  });

  it("parses back what tileKey made", () => {
    for (const [x, y] of [
      [0, 0],
      [12, 34],
      [-5, 9],
      [8, -2],
    ] as const)
      expect(parseTileKey(tileKey(x, y))).toEqual([x, y]);
  });

  it("tolerates spaces around the numbers", () => {
    expect(parseTileKey("3, 7")).toEqual([3, 7]);
  });
});
