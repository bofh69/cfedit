import { describe, expect, it } from "vitest";
import { MapDocument, MapObject, MapParseError } from "../src/lib/mapdoc";

const MAP =
  "arch map\nname Test\nwidth 3\nheight 2\nmsg\nhello\nendmsg\nend\n" +
  "arch grass\nend\n" +
  "arch chest\nx 1\ny 1\nname box\narch sword\nend\nend\n";

describe("MapDocument", () => {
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
    expect(extra.toText()).toContain("arch sword\nend\nweight 5\nend\n");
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
