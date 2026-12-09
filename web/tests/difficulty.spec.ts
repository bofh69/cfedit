import { describe, expect, it } from "vitest";
import type { ArchIndex } from "../src/lib/api";
import { suggestedDifficulty } from "../src/lib/difficulty";
import { MapDocument } from "../src/lib/mapdoc";

const index: ArchIndex = {
  commit: "c",
  tile_size: 32,
  arches: {
    orc: { monster: true, exp: 100 },
    orc_gen: { generator: true, other_arch: "orc", exp: 10 },
    rock: {},
  },
  animations: {},
  smooth_faces: {},
};

function map(objects: string, size = 9): MapDocument {
  return MapDocument.parse(
    `arch map\nwidth ${size}\nheight ${size}\nend\n${objects}`,
  );
}

describe("a map's difficulty from its monsters, as the server works it out", () => {
  it("is 1 with no monsters", () => {
    expect(suggestedDifficulty(map("arch rock\nend\n"), index)).toEqual({
      difficulty: 1,
      exp: 0,
    });
  });

  it("counts monsters, and generators with eight of what they make", () => {
    // 100 + 10 + 8 × 100 = 910; 910^1.75 / 82 = 1588.6: up to 2000 is 2.
    const doc = map("arch orc\nend\narch orc_gen\nx 1\nend\n");
    expect(suggestedDifficulty(doc, index)).toEqual({
      difficulty: 2,
      exp: 910,
    });
  });

  it("takes the objects' own values over their arches'", () => {
    // A generator limited to 4 makes 2: 10 + 2 × 100; the second orc is
    // worth 5000 and the rock is made a monster worth 1.
    const doc = map(
      "arch orc_gen\ngenerator_limit 4\nend\narch orc\nexp 5000\nend\narch rock\nmonster 1\nexp 1\nend\narch orc\nmonster 0\nend\n",
    );
    const { exp, difficulty } = suggestedDifficulty(doc, index);
    expect(exp).toBe(5211);
    // 5211^1.75 / 82 ≈ 39 500: up to 64 000 is level 7.
    expect(difficulty).toBe(7);
  });

  it("stops at 25", () => {
    const doc = map("arch orc\nexp 100000000\nend\n", 1);
    expect(suggestedDifficulty(doc, index).difficulty).toBe(25);
  });
});
