import { describe, expect, it } from "vitest";
import {
  animationFrames,
  FaceFile,
  faceAttrs,
  renamed,
  withFaceAttr,
  withFrames,
  type AnimationBlock,
  type FaceBlock,
} from "../src/lib/facefile";

const TEXT = [
  "# A brazier",
  "animation brazier",
  "brazier.111",
  "brazier.112",
  "mina",
  "face brazier.111",
  "magicmap yellow",
  "end",
  "face brazier.112",
  "magicmap yellow",
  "visibility 100",
  "end",
  "",
].join("\r\n");

describe("face files", () => {
  it("round-trips byte for byte", () => {
    const f = FaceFile.parse(TEXT);
    expect(f.toText()).toBe(TEXT);
    expect(f.faces().map((b) => b.name)).toEqual([
      "brazier.111",
      "brazier.112",
    ]);
    expect(f.animations().map((b) => b.name)).toEqual(["brazier"]);
    expect(faceAttrs(f.faces()[1]!)).toEqual([
      ["magicmap", "yellow"],
      ["visibility", "100"],
    ]);
  });

  it("edits only the lines it touches", () => {
    const f = FaceFile.parse(TEXT);
    const at = f.items.indexOf(f.faces()[0]!);
    let face = f.faces()[0]! as FaceBlock;
    face = withFaceAttr(face, "magicmap", "red", f.newline);
    face = withFaceAttr(face, "visibility", "50", f.newline);
    const out = f.replace(at, face).toText();
    expect(out).toBe(
      TEXT.replace(
        "face brazier.111\r\nmagicmap yellow\r\n",
        "face brazier.111\r\nmagicmap red\r\nvisibility 50\r\n",
      ),
    );
    const removed = withFaceAttr(face, "magicmap", null, f.newline);
    expect(faceAttrs(removed)).toEqual([["visibility", "50"]]);
  });

  it("edits animation frames and facings", () => {
    const f = FaceFile.parse(TEXT);
    const anim = f.animations()[0]! as AnimationBlock;
    expect(animationFrames(anim)).toEqual({
      frames: ["brazier.111", "brazier.112"],
      facings: 1,
    });
    const next = withFrames(
      anim,
      { frames: ["brazier.112", "brazier.111", "brazier.113"], facings: 1 },
      f.newline,
    );
    expect(next.lines.join("")).toBe(
      "animation brazier\r\nbrazier.112\r\nbrazier.111\r\nbrazier.113\r\nmina\r\n",
    );
    const four = withFrames(next, { frames: ["a", "b"], facings: 2 }, "\r\n");
    expect(animationFrames(four)).toEqual({ frames: ["a", "b"], facings: 2 });
    expect(four.lines[1]).toBe("facings 2\r\n");
    expect(renamed(four, "fire", "\r\n").lines[0]).toBe("animation fire\r\n");
  });

  it("adds and removes blocks", () => {
    const f = FaceFile.parse("face a.111\nend");
    const g = f.add(f.newFace("b.111"));
    expect(g.toText()).toBe("face a.111\nend\nface b.111\nend\n");
    const h = g.add(g.newAnimation("b", ["b.111", "a.111"]));
    expect(h.animations()[0]!.name).toBe("b");
    expect(h.remove(0).toText()).toBe(
      "face b.111\nend\nanimation b\nb.111\na.111\nmina\n",
    );
  });

  it("reports an unfinished block", () => {
    expect(() => FaceFile.parse("face a.111\nmagicmap red\n")).toThrow(
      "line 1: `face a.111` without `end`",
    );
  });
});
