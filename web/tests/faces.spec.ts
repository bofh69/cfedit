import { describe, expect, it } from "vitest";
import type { ArchIndex, ObjectView } from "../src/lib/api";
import {
  imageOffset,
  isFloor,
  isInvisible,
  layerOf,
  objectFace,
  objectImages,
} from "../src/lib/faces";

const index: ArchIndex = {
  commit: "abc1234",
  tile_size: 32,
  arches: {
    grass: { face: "grass.111", is_floor: true },
    titan: { animation: "titan", bounds: [-1, -1, 1, 1] },
    ghost: {},
    town: {
      face: "jcity_6.111",
      bounds: [0, 0, 1, 1],
      parts: [
        [0, 0, "jcity_6.111"],
        [1, 0, "jcity_E.111"],
        [0, 1, "jcity_7.111"],
        [1, 1, "jcity_F.111"],
      ],
    },
  },
  animations: { titan: "titan.x71", fire: "fire.111" },
  smooth_faces: {},
};

const obj = (arch: string, attrs: [string, string][] = []): ObjectView => ({
  arch,
  x: 0,
  y: 0,
  attrs,
});

describe("objectFace", () => {
  it("uses the arch face", () => {
    expect(objectFace(obj("grass"), index)).toBe("grass.111");
  });
  it("uses the first animation frame when there is no face", () => {
    expect(objectFace(obj("titan"), index)).toBe("titan.x71");
  });
  it("lets the object override face and animation", () => {
    expect(objectFace(obj("grass", [["face", "lava.111"]]), index)).toBe(
      "lava.111",
    );
    expect(objectFace(obj("grass", [["animation", "fire"]]), index)).toBe(
      "fire.111",
    );
  });
  it("is undefined for unknown arches and faceless arches", () => {
    expect(objectFace(obj("nope"), index)).toBeUndefined();
    expect(objectFace(obj("ghost"), index)).toBeUndefined();
  });
});

describe("layout helpers", () => {
  it("offsets multi-part images by the smallest part offset", () => {
    expect(imageOffset(obj("titan"), index)).toEqual([-1, -1]);
    expect(imageOffset(obj("grass"), index)).toEqual([0, 0]);
  });
  it("draws one big image, or each part's own face", () => {
    expect(objectImages(obj("titan"), index)).toEqual([[-1, -1, "titan.x71"]]);
    expect(objectImages(obj("ghost"), index)).toEqual([]);
    expect(objectImages(obj("town"), index)).toEqual([
      [0, 0, "jcity_6.111"],
      [1, 0, "jcity_E.111"],
      [0, 1, "jcity_7.111"],
      [1, 1, "jcity_F.111"],
    ]);
    expect(
      objectImages(obj("town", [["face", "ruins.111"]]), index)[0],
    ).toEqual([0, 0, "ruins.111"]);
  });
  it("knows floors, with object overrides", () => {
    expect(isFloor(obj("grass"), index)).toBe(true);
    expect(isFloor(obj("grass", [["is_floor", "0"]]), index)).toBe(false);
    expect(isFloor(obj("titan"), index)).toBe(false);
  });
});

describe("layerOf", () => {
  const ix: ArchIndex = {
    ...index,
    arches: {
      grass: { is_floor: true },
      wall: { blocksview: true, no_pick: true },
      pillar: { blocks: true, no_pick: true },
      door: { type: 23, no_pick: true },
      exit: { type: 66, no_pick: true },
      orc: { alive: true },
      sword: { type: 15 },
      button: { type: 30, no_pick: true },
      weak_wall: { alive: true, blocksview: true, no_pick: true },
      golem: { alive: true, blocks: true, no_pick: true },
      // A generator that is not a monster, and a monster that breeds.
      stalker_gen: { alive: true, generator: true, no_pick: true },
      mouse: { alive: true, generator: true, monster: true, no_pick: true },
    },
  };
  it("sorts objects by their arch", () => {
    const got = Object.keys(ix.arches).map((a) => layerOf(obj(a), ix));
    expect(got).toEqual([
      "floor",
      "wall",
      "wall",
      "wall",
      "exit",
      "monster",
      "item",
      "other",
      "wall",
      "monster",
      "other",
      "monster",
    ]);
  });
  it("lets the object's own flags win", () => {
    expect(layerOf(obj("sword", [["no_pick", "1"]]), ix)).toBe("other");
    expect(layerOf(obj("button", [["is_floor", "1"]]), ix)).toBe("floor");
    expect(layerOf(obj("sword", [["type", "41"]]), ix)).toBe("exit");
    expect(layerOf(obj("orc", [["alive", "0"]]), ix)).toBe("item");
    expect(layerOf(obj("orc", [["generator", "1"]]), ix)).toBe("other");
    expect(layerOf(obj("stalker_gen", [["monster", "1"]]), ix)).toBe("monster");
  });
  it("puts unknown arches and maps without an index in everything else", () => {
    expect(layerOf(obj("nothing"), ix)).toBe("other");
    expect(layerOf(obj("sword"), null)).toBe("other");
    expect(layerOf(obj("x", [["is_floor", "1"]]), null)).toBe("floor");
  });
});

describe("isInvisible", () => {
  const ix: ArchIndex = {
    ...index,
    arches: { dungeon_magic: { invisible: true }, sword: {} },
  };
  it("follows the arch, unless the object sets its own value", () => {
    expect(isInvisible(obj("dungeon_magic"), ix)).toBe(true);
    expect(isInvisible(obj("sword"), ix)).toBe(false);
    expect(isInvisible(obj("dungeon_magic", [["invisible", "0"]]), ix)).toBe(
      false,
    );
    expect(isInvisible(obj("sword", [["invisible", "1"]]), ix)).toBe(true);
    expect(isInvisible(obj("sword"), null)).toBe(false);
  });
});
