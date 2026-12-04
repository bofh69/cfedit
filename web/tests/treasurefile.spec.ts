import { describe, expect, it } from "vitest";
import type { ArchIndex } from "../src/lib/api";
import {
  addBranch,
  chainAt,
  entryAttr,
  entryAt,
  entryBranch,
  entryRef,
  insertEntry,
  moveEntry,
  newEntry,
  removeBranch,
  removeEntry,
  setEntryAttr,
  setEntryRef,
  shares,
  TreasureFile,
  treasureProblems,
  TreasureParseError,
} from "../src/lib/treasurefile";

const TEXT = [
  "# Orcs",
  "##",
  "treasure orc",
  "\tarch bow",
  "\t\tchance 30",
  "\tyes",
  "\t\tarch arrow",
  "\t\t\tnrof 30",
  "\tend",
  "more",
  "# coins",
  "\tlist orc_coins",
  "end",
  "",
  "##",
  "treasureone orc_coins",
  "\tarch silvercoin",
  "\t\tchance 3",
  "more",
  "\tarch goldcoin",
  "\t\tchance 1",
  "more",
  "\tlist NONE",
  "\t\tchance 4",
  "end",
  "",
].join("\n");

const nl = "\n";

describe("treasure files", () => {
  it("round-trips byte for byte, CRLF too", () => {
    expect(TreasureFile.parse(TEXT).toText()).toBe(TEXT);
    const crlf = TEXT.replaceAll("\n", "\r\n");
    expect(TreasureFile.parse(crlf).toText()).toBe(crlf);
  });

  it("reads lists, entries and branches", () => {
    const f = TreasureFile.parse(TEXT);
    const [orc, coins] = f.lists();
    expect(orc!.list.name).toBe("orc");
    expect(orc!.list.kind).toBe("treasure");
    expect(coins!.list.kind).toBe("treasureone");
    const bow = orc!.list.chain.entries[0]!;
    expect(entryRef(bow)).toEqual({ kind: "arch", name: "bow" });
    expect(entryAttr(bow, "chance")).toBe("30");
    const arrow = entryAt(orc!.list, [0, "yes", 0]);
    expect(entryAttr(arrow, "nrof")).toBe("30");
    expect(entryRef(orc!.list.chain.entries[1]!)).toEqual({
      kind: "list",
      name: "orc_coins",
    });
  });

  it("gives shares of a treasureone list and chances of others", () => {
    const f = TreasureFile.parse(TEXT);
    const [orc, coins] = f.lists();
    expect(shares(coins!.list.chain, true)).toEqual([0.375, 0.125, 0.5]);
    expect(shares(orc!.list.chain, false)).toEqual([0.3, 1]);
  });

  it("says where an unclosed list starts", () => {
    expect(() => TreasureFile.parse("treasure x\n\tarch a\nmore\n")).toThrow(
      TreasureParseError,
    );
    expect(() => TreasureFile.parse("treasure x\n\tarch a\nmore\n")).toThrow(
      /line 1/,
    );
  });

  it("changes attributes in place and adds new ones before branches", () => {
    let f = TreasureFile.parse(TEXT);
    f = f.update(2, (l) => {
      const bow = l.chain.entries[0]!;
      setEntryAttr(bow, "chance", "40", 0, nl);
      setEntryAttr(bow, "magic", "2", 0, nl);
    });
    expect(f.toText()).toBe(
      TEXT.replace("\t\tchance 30\n\tyes", "\t\tchance 40\n\t\tmagic 2\n\tyes"),
    );
    f = f.update(2, (l) =>
      setEntryAttr(l.chain.entries[0]!, "magic", null, 0, nl),
    );
    expect(f.toText()).toBe(TEXT.replace("chance 30", "chance 40"));
  });

  it("indents attributes by depth when the entry has none", () => {
    const f = TreasureFile.parse(TEXT).update(2, (l) => {
      setEntryAttr(entryAt(l, [1]), "magic", "1", 0, nl);
    });
    expect(f.toText()).toContain("\tlist orc_coins\n\t\tmagic 1\nend");
  });

  it("changes what an entry makes", () => {
    const f = TreasureFile.parse(TEXT).update(2, (l) =>
      setEntryRef(entryAt(l, [0, "yes", 0]), "list", "quivers", 1, nl),
    );
    expect(f.toText()).toBe(TEXT.replace("\t\tarch arrow", "\t\tlist quivers"));
  });

  it("adds, removes and moves entries with their more lines", () => {
    let f = TreasureFile.parse(TEXT);
    f = f.update(5, (l) =>
      insertEntry(l.chain, 3, newEntry("arch", "platinacoin", 0, nl), 0, nl),
    );
    expect(f.toText()).toBe(
      TEXT.replace(
        "\t\tchance 4\nend",
        "\t\tchance 4\nmore\n\tarch platinacoin\nend",
      ),
    );
    f = f.update(5, (l) => moveEntry(l.chain, 3, 0));
    expect(
      f.lists()[1]!.list.chain.entries.map((e) => entryRef(e)!.name),
    ).toEqual(["platinacoin", "silvercoin", "goldcoin", "NONE"]);
    f = f.update(5, (l) => removeEntry(l.chain, 0));
    expect(f.toText()).toBe(TEXT);
    f = f.update(5, (l) => removeEntry(l.chain, 2));
    expect(f.toText()).toBe(
      TEXT.replace("more\n\tlist NONE\n\t\tchance 4\nend", "end"),
    );
  });

  it("adds and removes branches", () => {
    let f = TreasureFile.parse(TEXT);
    f = f.update(2, (l) =>
      addBranch(entryAt(l, [0]), "no", newEntry("arch", "sling", 1, nl), 0, nl),
    );
    expect(f.toText()).toContain(
      "\tyes\n\t\tarch arrow\n\t\t\tnrof 30\n\tend\n\tno\n\t\tarch sling\n\tend\nmore",
    );
    f = f.update(2, (l) => {
      const bow = entryAt(l, [0]);
      removeBranch(bow, "no");
      removeBranch(bow, "yes");
      expect(entryBranch(bow, "yes")).toBeUndefined();
    });
    expect(f.toText()).toBe(
      TEXT.replace("\tyes\n\t\tarch arrow\n\t\t\tnrof 30\n\tend\n", ""),
    );
    // A yes branch goes before an existing no branch.
    f = f.update(2, (l) => {
      const bow = entryAt(l, [0]);
      addBranch(bow, "no", newEntry("arch", "sling", 1, nl), 0, nl);
      addBranch(bow, "yes", newEntry("arch", "arrow", 1, nl), 0, nl);
      expect(chainAt(l, [0, "yes"]).entries).toHaveLength(1);
    });
    expect(f.toText()).toContain("\tyes\n\t\tarch arrow\n\tend\n\tno\n");
  });

  it("renames, changes the kind of, adds and removes lists", () => {
    let f = TreasureFile.parse(TEXT);
    f = f.rename(5, "coins").setKind(5, "treasure");
    expect(f.toText()).toContain("##\ntreasure coins\n");
    f = f.add("treasureone", "elf", newEntry("arch", "elvenbow", 0, nl));
    expect(
      f.toText().endsWith("end\n\n##\ntreasureone elf\n\tarch elvenbow\nend\n"),
    ).toBe(true);
    const at = f.lists().find((l) => l.list.name === "elf")!.at;
    f = f.remove(at);
    expect(f.toText()).toBe(
      TEXT.replace("treasureone orc_coins", "treasure coins") + "\n",
    );
  });
});

describe("treasure checks", () => {
  const index: ArchIndex = {
    commit: "",
    tile_size: 32,
    arches: { bow: {}, arrow: {}, silvercoin: {}, goldcoin: {} },
    animations: {},
    smooth_faces: {},
    treasures: { orc: { file: "monster/orc.trs" }, other: { file: "x.trs" } },
  };

  it("finds missing arches and lists, NONE and own lists are fine", () => {
    const f = TreasureFile.parse(TEXT);
    expect(
      treasureProblems(f, index, "arch/monster/orc.trs").map((p) => p.message),
    ).toEqual([]);
    const g = TreasureFile.parse(
      TEXT.replace("arch arrow", "arch arow").replace(
        "list orc_coins",
        "list orc_gold",
      ),
    );
    expect(treasureProblems(g, index, "arch/monster/orc.trs")).toEqual([
      {
        at: 2,
        path: [0, "yes", 0],
        level: "error",
        message: "There is no arch arow.",
      },
      {
        at: 2,
        path: [1],
        level: "error",
        message: "There is no treasure list orc_gold.",
      },
    ]);
  });

  it("finds lists defined twice, bad numbers, unknown lines and empty lists", () => {
    const f = TreasureFile.parse(
      "treasure other\n\tarch bow\n\t\tchance lots\n\t\tcolour red\nend\ntreasure e\nend\ntreasure e\n\tarch\nend\n",
    );
    expect(
      treasureProblems(f, index, "arch/a.trs").map((p) => p.message),
    ).toEqual([
      "The list other is also defined in x.trs.",
      "Chance must be a whole number.",
      "The server does not know `colour`.",
      "The list e has no entries.",
      "The list e is defined twice in this file.",
      "The entry's arch has no name.",
    ]);
  });
});
