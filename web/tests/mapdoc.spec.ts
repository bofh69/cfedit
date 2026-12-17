import { describe, expect, it } from "vitest";
import { MapDocument, MapObject, MapParseError } from "../src/lib/mapdoc";

const MAP =
  "arch map\nname Test\nwidth 3\nheight 2\nmsg\nhello\nendmsg\nend\n" +
  "arch grass\nend\n" +
  "arch chest\nx 1\ny 1\nname box\narch sword\nend\nend\n";

describe("MapDocument", () => {
  it("parses arch files, keeping `More` between parts", () => {
    const text =
      "Object big\nface big.x11\nend\nMore\nObject big_2\nx 1\nend\nObject small\nend\n";
    const doc = MapDocument.parseArch(text);
    expect(doc.toText()).toBe(text);
    expect(doc.items.filter((i) => typeof i !== "string").length).toBe(3);
    const part = doc.items.find(
      (i) => typeof i !== "string" && i.arch === "big_2",
    );
    expect(typeof part !== "string" && part?.view.x).toBe(1);
    expect(() => MapDocument.parse(text)).toThrow("not a map");
  });

  it("round-trips text exactly", () => {
    for (const text of [MAP, MAP.replaceAll("\n", "\r\n"), MAP.slice(0, -1)]) {
      expect(MapDocument.parse(text).toText()).toBe(text);
    }
  });

  it("builds the same view as the server", () => {
    const v = MapDocument.parse(MAP).view();
    expect(v.name).toBe("Test");
    expect([v.width, v.height]).toEqual([3, 2]);
    expect(v.msg).toBe("hello");
    expect(v.objects.map((o) => [o.arch, o.x, o.y])).toEqual([
      ["grass", 0, 0],
      ["chest", 1, 1],
    ]);
    expect(v.objects[1]!.attrs).toEqual([["name", "box"]]);
    expect(v.objects[1]!.inventory?.[0]?.arch).toBe("sword");
  });

  it("adds objects at the end, fixing a missing final newline", () => {
    const doc = MapDocument.parse(MAP.slice(0, -1));
    const added = doc.add([MapObject.create("wall", 2, 0, doc.newline)]);
    expect(added.toText()).toBe(MAP + "arch wall\nx 2\nend\n");
  });

  it("removes and moves objects, touching only their lines", () => {
    const doc = MapDocument.parse(MAP);
    const [grass, chest] = doc.objects();
    const removed = doc.remove(new Set([grass!.id]));
    expect(removed.toText()).toBe(MAP.replace("arch grass\nend\n", ""));
    const moved = doc.replace(chest!.movedTo(0, 1, "\n"));
    expect(moved.toText()).toBe(
      MAP.replace("arch chest\nx 1\ny 1\n", "arch chest\ny 1\n"),
    );
    const moved2 = doc.replace(grass!.movedTo(2, 1, "\n"));
    expect(moved2.toText()).toContain("arch grass\nx 2\ny 1\nend\n");
  });

  it("sets and removes attributes, not inside inventories", () => {
    const doc = MapDocument.parse(MAP);
    const chest = doc.objects()[1]!;
    const named = doc.replace(chest.withAttr("name", "crate", "\n"));
    expect(named.toText()).toContain("name crate\narch sword");
    const extra = doc.replace(chest.withAttr("weight", "5", "\n"));
    expect(extra.toText()).toContain(
      "name box\nweight 5\narch sword\nend\nend\n",
    );
    const header = doc.withHeaderAttr("width", "10");
    expect(header.view().width).toBe(10);
    expect(header.toText()).toContain("width 10\nheight 2");
  });

  it("keeps ids stable across edits for undo and selection", () => {
    const doc = MapDocument.parse(MAP);
    const chest = doc.objects()[1]!;
    const edited = doc.replace(chest.withAttr("name", "crate", "\n"));
    expect(edited.object(chest.id)?.view.attrs).toContainEqual([
      "name",
      "crate",
    ]);
    expect(doc.object(chest.id)?.view.attrs).toContainEqual(["name", "box"]);
  });

  it("reports errors with line numbers", () => {
    expect(() => MapDocument.parse("arch map\nwidth 1\n")).toThrow(
      MapParseError,
    );
    expect(() => MapDocument.parse("arch map\nmsg\nhi\n")).toThrow(/line 2/);
    expect(() => MapDocument.parse("arch grass\nend\n")).toThrow(/not a map/);
  });
});

describe("message blocks", () => {
  const text =
    "arch map\r\nname T\r\nwidth 1\r\nheight 1\r\nend\r\narch sign\r\nmsg\r\nold\r\nendmsg\r\nname a sign\r\nend\r\narch chest\r\nend\r\n";

  it("changes a message in place, keeping its terminators", () => {
    const doc = MapDocument.parse(text);
    const sign = doc.objects()[0]!;
    expect(sign.block("msg")).toBe("old");
    const next = doc.replace(sign.withBlock("msg", "new\nlines", doc.newline));
    expect(next.toText()).toBe(
      text.replace("msg\r\nold\r\n", "msg\r\nnew\r\nlines\r\n"),
    );
  });

  it("adds a message before end and removes it again", () => {
    const doc = MapDocument.parse(text);
    const chest = doc.objects()[1]!;
    const added = chest.withBlock("msg", "hello\n\nworld\n", doc.newline);
    expect(added.lines.join("")).toBe(
      "arch chest\r\nmsg\r\nhello\r\n\r\nworld\r\nendmsg\r\nend\r\n",
    );
    expect(added.view.msg).toBe("hello\n\nworld");
    expect(added.withBlock("msg", "", doc.newline).lines.join("")).toBe(
      "arch chest\r\nend\r\n",
    );
    const sign = doc.objects()[0]!;
    expect(doc.replace(sign.withBlock("msg", null, doc.newline)).toText()).toBe(
      text.replace("msg\r\nold\r\nendmsg\r\n", ""),
    );
  });

  it("refuses a line that would end the block", () => {
    const chest = MapDocument.parse(text).objects()[1]!;
    expect(() => chest.withBlock("msg", "a\nendmsg\nb", "\n")).toThrow();
    // Another block's end line is fine.
    expect(chest.withBlock("msg", "endlore", "\n").block("msg")).toBe(
      "endlore",
    );
  });

  it("edits the map's own message and lore", () => {
    const doc = MapDocument.parse(text);
    const next = doc
      .withHeaderBlock("msg", "Created by me")
      .withHeaderBlock("maplore", "Long ago");
    expect(next.view().msg).toBe("Created by me");
    expect(next.header()!.block("maplore")).toBe("Long ago");
    expect(next.toText()).toContain(
      "height 1\r\nmsg\r\nCreated by me\r\nendmsg\r\nmaplore\r\nLong ago\r\nendmaplore\r\nend\r\n",
    );
  });
});

describe("inventories", () => {
  const text =
    "arch map\nwidth 2\nheight 1\nend\narch chest\nx 1\nmsg\narch not_an_item\nendmsg\narch sword\nname Biter\nend\narch bag\narch coin\nend\nend\nend\n";
  const chest = () => MapDocument.parse(text).objects()[0]!;

  it("addresses items by path, skipping message text", () => {
    const c = chest();
    expect(c.items().map((i) => i.arch)).toEqual(["sword", "bag"]);
    expect(c.at([1, 0])?.arch).toBe("coin");
    expect(c.at([])).toBe(c);
    expect(c.at([2])).toBeUndefined();
  });

  it("changes and removes nested items, keeping the rest", () => {
    const c = chest();
    const named = c.withItem([1, 0], c.at([1, 0])!.withAttr("nrof", "5", "\n"));
    expect(named.id).toBe(c.id);
    expect(named.lines.join("")).toBe(
      text
        .slice(text.indexOf("arch chest"))
        .replace("arch coin\nend", "arch coin\nnrof 5\nend"),
    );
    const gone = c.withItem([0], null);
    expect(gone.items().map((i) => i.arch)).toEqual(["bag"]);
    expect(gone.view.msg).toBe("arch not_an_item");
  });

  it("puts a new attribute before the inventory", () => {
    const c = chest().withAttr("type", "15", "\n");
    expect(c.lines.join("")).toContain(
      "endmsg\ntype 15\narch sword\nname Biter\nend\n",
    );
    expect(c.items().map((i) => i.arch)).toEqual(["sword", "bag"]);
  });

  it("adds items at the end or before an index, with the file's newline", () => {
    const c = chest();
    const potion = MapObject.create("potion", 0, 0, "\n");
    expect(
      c
        .withAdded([], potion, "\n")
        .items()
        .map((i) => i.arch),
    ).toEqual(["sword", "bag", "potion"]);
    expect(
      c
        .withAdded([1], potion, "\n", 0)
        .at([1])!
        .items()
        .map((i) => i.arch),
    ).toEqual(["potion", "coin"]);
    const crlf = MapDocument.parse(text.replace(/\n/g, "\r\n")).objects()[0]!;
    expect(crlf.withAdded([], potion, "\n").lines.join("")).toContain(
      "arch potion\r\nend\r\nend\r\n",
    );
  });
});
