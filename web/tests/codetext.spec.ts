import { describe, expect, it } from "vitest";
import {
  jsonErrorLine,
  offerAt,
  textKind,
  textProblems,
  type TextContext,
} from "../src/lib/codetext";
import type { ArchIndex, FaceIndex } from "../src/lib/api";

const index = {
  commit: "c",
  tile_size: 32,
  arches: { chest: {}, grass: {}, door: {} },
  animations: {},
  smooth_faces: {},
  treasures: { orc: { file: "arch/orc.trs" } },
} as ArchIndex;

const faces = {
  commit: "c",
  faces: { "chest.111": "arch/chest.base.111.png" },
  animations: { walk: { file: "arch/walk.anim" } },
} as unknown as FaceIndex;

const ctx: TextContext = { index, faces };

describe("textKind", () => {
  it("knows a file's kind by its path and first line", () => {
    expect(textKind("maps/a/b", "arch map\nend\n")).toBe("map");
    expect(textKind("arch/x.arc", "")).toBe("arch");
    expect(textKind("arch/x.face", "")).toBe("face");
    expect(textKind("arch/x.trs", "")).toBe("treasure");
    expect(textKind("maps/x.quests", "")).toBe("quest");
    expect(textKind("maps/x.msg", "")).toBe("dialogue");
    expect(textKind("maps/x.py", "")).toBe("python");
    expect(textKind("maps/x.animation", "")).toBe("scene");
    expect(textKind("arch/x.base.LICENSE", "")).toBe("licence");
    expect(textKind("maps/README", "hello")).toBe("text");
  });
});

describe("textProblems", () => {
  it("marks unknown arches, faces, animations and lists on their lines", () => {
    const map = [
      "arch map",
      "name Test",
      "end",
      "arch chest",
      "face chest.111",
      "msg",
      "arch inside a message is just text",
      "endmsg",
      "end",
      "arch nosuch",
      "face nosuch.111",
      "animation nope",
      "randomitems orc",
      "randomitems nolist",
      "end",
      "",
    ].join("\n");
    expect(textProblems("map", "maps/t", map, ctx)).toEqual([
      { line: 10, level: "error", message: "No arch is named nosuch." },
      { line: 11, level: "warning", message: "No image is named nosuch.111." },
      { line: 12, level: "warning", message: "No animation is named nope." },
      {
        line: 14,
        level: "warning",
        message: "No treasure list is named nolist.",
      },
    ]);
    // Without the indexes nothing is looked up.
    expect(
      textProblems("map", "maps/t", map, { index: null, faces: null }),
    ).toEqual([]);
  });

  it("gives the line a parse error is on", () => {
    const p = textProblems("map", "maps/t", "arch map\nend\narch chest\n", ctx);
    expect(p).toHaveLength(1);
    expect(p[0]!.line).toBe(3);
    expect(p[0]!.level).toBe("error");
  });

  it("finds Object names defined twice in an arch file", () => {
    const arc = "Object a\nend\nObject b\narch a\nend\nend\nObject a\nend\n";
    expect(textProblems("arch", "arch/x.arc", arc, ctx)).toEqual([
      {
        line: 7,
        level: "error",
        message: "a is defined twice in this file (first on line 1).",
      },
    ]);
  });

  it("puts a JSON error on its line", () => {
    const text = '{\n  "location": "x",\n  "rules": [,]\n}\n';
    const p = textProblems("dialogue", "maps/x.msg", text, ctx);
    expect(p).toHaveLength(1);
    expect(p[0]!.line).toBe(3);
    expect(jsonErrorLine("a\nb\nc", "at position 3")).toBe(2);
    expect(jsonErrorLine("x", "at line 4 column 2")).toBe(4);
    expect(jsonErrorLine('{\n"a": 1,\n}', "Unexpected token")).toBe(3);
    expect(jsonErrorLine('{"a":', "Unexpected end")).toBe(1);
  });

  it("numbers scene and licence lines from 1", () => {
    const p = textProblems(
      "licence",
      "arch/x.base.LICENSE",
      "license cc-by-sa-4.0\nnonsense\n",
      ctx,
    );
    expect(p.some((x) => x.line === 2)).toBe(true);
    const s = textProblems(
      "scene",
      "maps/x.animation",
      "[Config]\nname= A\n[A]\n0 spin\n",
      ctx,
    );
    expect(s.some((x) => x.line === 4)).toBe(true);
  });
});

describe("offerAt", () => {
  it("offers keys at the start of a line", () => {
    const o = offerAt("treasure", "\tch", ctx)!;
    expect(o.what).toBe("key");
    expect(o.from).toBe(1);
    expect(o.options).toContain("chance");
  });

  it("offers names after keys that take them", () => {
    expect(offerAt("map", "arch ch", ctx)).toEqual({
      from: 5,
      options: ["chest", "grass", "door"],
      what: "value",
    });
    expect(offerAt("map", "face ", ctx)!.options).toEqual(["chest.111"]);
    expect(offerAt("map", "animation w", ctx)!.options).toEqual(["walk"]);
    expect(offerAt("treasure", "\tlist o", ctx)!.options).toEqual([
      "NONE",
      "orc",
    ]);
    expect(offerAt("face", "magicmap r", ctx)!.options).toContain("red");
    // An arch file's own Objects are arches too.
    expect(
      offerAt("arch", "arch ", ctx, "Object mine\nend\n")!.options,
    ).toContain("mine");
    // Values of other keys, and plain text, get nothing.
    expect(offerAt("map", "hp 1", ctx)).toBeNull();
    expect(offerAt("text", "he", ctx)).toBeNull();
  });
});
