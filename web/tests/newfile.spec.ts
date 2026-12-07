import { describe, expect, it } from "vitest";
import { AnimFile, animProblems } from "../src/lib/animfile";
import { DialogueFile, dialogueProblems } from "../src/lib/dialogue";
import { FaceFile } from "../src/lib/facefile";
import { LicenceFile, licenceProblems } from "../src/lib/licensefile";
import { MapDocument } from "../src/lib/mapdoc";
import {
  BLANK_PNG,
  NEW_KIND,
  NEW_KINDS,
  nameProblem,
  pngSize,
  type NewKind,
} from "../src/lib/newfile";
import { QuestFile, questProblems } from "../src/lib/questfile";
import { TreasureFile, treasureProblems } from "../src/lib/treasurefile";

/** A kind's path and text for a folder and name, with its extras' defaults. */
function make(kind: NewKind, folder: string, name: string) {
  const extra = Object.fromEntries(
    kind.extras.map((x) => [x.key, x.initial(folder, name)]),
  );
  const path = kind.path(folder, name, extra);
  return {
    extra,
    path,
    text: kind.text?.({ folder, name, path, extra }) ?? null,
  };
}

const k = (id: string) => NEW_KIND.get(id)!;

describe("new files", () => {
  it("names files as the repositories do", () => {
    const paths = NEW_KINDS.map((kind) => {
      const folder = kind.mount === "arch" ? "arch/misc" : "maps/scorn/inn";
      return make(kind, folder, "goblin_king").path;
    });
    expect(paths).toEqual([
      "maps/scorn/inn/goblin_king",
      "arch/misc/goblin_king.arc",
      "arch/misc/goblin_king.face",
      "arch/misc/goblin_king.base.111.png",
      "arch/misc/goblin_king.base.LICENSE",
      "arch/misc/goblin_king.trs",
      "maps/scorn/inn/goblin_king.msg",
      "maps/scorn/inn/goblin_king.quests",
      "maps/scorn/inn/goblin_king.animation",
      "maps/scorn/inn/goblin_king.py",
      "maps/scorn/inn/goblin_king",
    ]);
    expect(make(k("quest"), "maps/scorn/inn", "goblin").extra).toEqual({
      quest: "scorn/Goblin",
      title: "Goblin",
    });
    expect(make(k("dialogue"), "maps/scorn/inn", "bob").extra.location).toBe(
      "scorn/inn/bob",
    );
  });

  it("starts each kind from a file its editor finds nothing wrong in", () => {
    const map = make(k("map"), "maps/test", "new_map").text!;
    expect(map).toBe(
      "arch map\nname New map\nwidth 16\nheight 16\ndifficulty 1\nend\n",
    );
    expect(MapDocument.parse(map).toText()).toBe(map);
    const arch = make(k("arch"), "arch/misc", "lamp").text!;
    expect(MapDocument.parseArch(arch).toText()).toBe(arch);
    const face = make(k("face"), "arch/misc", "lamp").text!;
    expect(FaceFile.parse(face).toText()).toBe(face);
    const trs = TreasureFile.parse(
      make(k("treasure"), "arch/misc", "loot").text!,
    );
    expect(treasureProblems(trs, null)).toEqual([]);
    const msg = new DialogueFile(make(k("dialogue"), "maps/test", "bob").text!);
    expect(dialogueProblems(msg, null)).toEqual([]);
    const quests = QuestFile.parse(make(k("quest"), "maps/test", "q").text!);
    expect(questProblems(quests, null, null)).toEqual([]);
    expect(
      animProblems(AnimFile.parse(make(k("scene"), "maps/test", "s").text!)),
    ).toEqual([]);
    // The licence leaves the author and source to fill in.
    const lic = make(k("licence"), "arch/misc", "lamp");
    expect(
      licenceProblems(LicenceFile.parse(lic.text!), lic.path).map(
        (p) => p.message,
      ),
    ).toEqual([
      "Comment is empty.",
      "Author is empty.",
      "Source is empty.",
      "cc-by-sa-4.0 asks for the author to be named: fill in Author or Attribution.",
    ]);
    expect(make(k("image"), "arch/misc", "lamp").text).toBeNull();
    const png = Uint8Array.from(atob(BLANK_PNG), (c) => c.charCodeAt(0));
    expect(pngSize(png)).toEqual({ width: 32, height: 32 });
  });

  it("says what is wrong with a folder or name", () => {
    const p = (id: string, folder: string, name: string, extra = {}) =>
      nameProblem(k(id), folder, name, {
        ...Object.fromEntries(
          k(id).extras.map((x) => [x.key, x.initial(folder, name)]),
        ),
        ...extra,
      });
    expect(p("map", "maps/test", "ok")).toBeNull();
    expect(p("map", "arch/misc", "ok")).toBe(
      "Map files go in the maps repository (a folder under maps/).",
    );
    expect(p("text", "maps/../x", "ok")).toMatch(/folder cannot/);
    expect(p("text", "", "ok")).toBe("Pick a folder.");
    expect(p("text", "maps", "a b")).toMatch(/no spaces/);
    expect(p("text", "maps", ".hidden")).toMatch(/dot/);
    expect(p("map", "maps", "m", { width: "0" })).toBe(
      "Width must be a whole number of at least 1.",
    );
    expect(p("image", "arch/a", "x", { frame: "1/1" })).toMatch(/frame/);
  });
});
