import { describe, expect, it } from "vitest";
import type { ArchIndex, ObjectView } from "../src/lib/api";
import { imageOffset, isFloor, objectFace } from "../src/lib/faces";

const index: ArchIndex = {
  commit: "abc1234",
  tile_size: 32,
  arches: {
    grass: { face: "grass.111", is_floor: true },
    titan: { animation: "titan", bounds: [-1, -1, 1, 1] },
    ghost: {},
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
  it("knows floors, with object overrides", () => {
    expect(isFloor(obj("grass"), index)).toBe(true);
    expect(isFloor(obj("grass", [["is_floor", "0"]]), index)).toBe(false);
    expect(isFloor(obj("titan"), index)).toBe(false);
  });
});
