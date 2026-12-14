import { describe, expect, it } from "vitest";
import type { ArchIndex, FaceIndex, ObjectView } from "../src/lib/api";
import { animationOf, frameAt } from "../src/lib/animate";

const index: ArchIndex = {
  commit: "c",
  tile_size: 32,
  arches: {
    fountain: {
      animation: "fountain",
      anim: { speed: "0.5", animated: true },
    },
    torch: {
      animation: "torch",
      anim: { speed: "0.1", anim_speed: 4, animated: true },
    },
    still: { animation: "fountain", anim: { animated: true } },
    lava: {
      animation: "fountain",
      anim: { client_random: true, anim_speed: 2 },
    },
    off: {
      animation: "fountain",
      anim: { speed: "1", animated: false },
    },
    guard: {
      animation: "guard",
      anim: { speed: "0.2", animated: true, direction: 7 },
    },
    town: { animation: "fountain", parts: [[0, 0, "town.111"]] },
    rock: { face: "rock.111" },
  },
  animations: {},
  smooth_faces: {},
};

const faces: FaceIndex = {
  commit: "c",
  faces: {},
  animations: {
    fountain: { frames: ["f1", "f2", "f3"], facings: 1, file: "f.face" },
    torch: { frames: ["t1", "t2"], facings: 1, file: "t.face" },
    // Two frames for each of four facings: up, right, down, left.
    guard: {
      frames: ["u1", "u2", "r1", "r2", "d1", "d2", "l1", "l2"],
      facings: 4,
      file: "g.face",
    },
  },
};

function obj(arch: string, attrs: [string, string][] = []): ObjectView {
  return { arch, x: 1, y: 2, attrs };
}

const anim = (o: ObjectView) => animationOf(o, index, faces);

describe("animated faces", () => {
  it("moves a frame each time the object acts, by its speed", () => {
    const a = anim(obj("fountain"))!;
    expect(a.ticks).toBe(2);
    expect([0, 1, 2, 3, 4, 5, 6].map((t) => frameAt(a, t))).toEqual([
      "f1",
      "f1",
      "f2",
      "f2",
      "f3",
      "f3",
      "f1",
    ]);
  });

  it("moves every anim_speed ticks when that is set", () => {
    expect(anim(obj("torch"))!.ticks).toBe(4);
    expect(anim(obj("torch", [["anim_speed", "-1"]]))!.ticks).toBe(255);
  });

  it("stays still, with its own face, without speed or when is_animated 0", () => {
    expect(anim(obj("still"))).toBeNull();
    expect(anim(obj("off"))).toBeNull();
    expect(anim(obj("fountain", [["is_animated", "0"]]))).toBeNull();
    expect(anim(obj("fountain", [["speed", "0"]]))).toBeNull();
    // A map object's own speed makes it act.
    expect(anim(obj("still", [["speed", "1"]]))!.ticks).toBe(1);
  });

  it("is played by the client when it says so, from a random frame", () => {
    const a = anim(obj("lava"))!;
    expect(a.ticks).toBe(2);
    expect(a.phase).toBe(anim(obj("lava"))!.phase);
  });

  it("shows the frames of the direction it faces", () => {
    // Direction 7 (west) is the fourth facing.
    expect(anim(obj("guard"))!.frames).toEqual(["l1", "l2"]);
    expect(anim(obj("guard", [["direction", "3"]]))!.frames).toEqual([
      "r1",
      "r2",
    ]);
    expect(anim(obj("guard", [["direction", "0"]]))!.frames).toEqual([
      "u1",
      "u2",
    ]);
  });

  it("leaves alone what has no animation, or parts with faces", () => {
    expect(anim(obj("rock"))).toBeNull();
    expect(anim(obj("town"))).toBeNull();
    expect(anim(obj("fountain", [["animation", "NONE"]]))).toBeNull();
    expect(
      anim(
        obj("rock", [
          ["animation", "torch"],
          ["speed", "1"],
        ]),
      )!.frames,
    ).toEqual(["t1", "t2"]);
  });
});
