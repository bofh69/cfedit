import { describe, expect, it } from "vitest";
import type { ArchIndex } from "../src/lib/api";
import { eventKinds, eventsOf, newEvent, scriptFile } from "../src/lib/events";
import { MapDocument } from "../src/lib/mapdoc";

const MAP =
  "arch map\nname Test\nwidth 3\nheight 2\nend\n" +
  "arch npc\nx 1\ny 1\n" +
  "arch event_apply\ntitle Python\nslaying /a/b.py\nname one two\nend\n" +
  "arch sword\nend\n" +
  "arch event_say\nslaying hi.py\nend\n" +
  "end\n";

const npc = () => MapDocument.parse(MAP).objects()[0]!;

const index = (names: string[]): ArchIndex => ({
  commit: "c",
  tile_size: 32,
  arches: Object.fromEntries(names.map((n) => [n, {}])),
  animations: {},
  smooth_faces: {},
});

describe("eventsOf", () => {
  it("lists the event items of an object with their paths", () => {
    expect(eventsOf(npc())).toEqual([
      {
        path: [0],
        kind: "apply",
        plugin: "Python",
        script: "/a/b.py",
        options: "one two",
      },
      { path: [2], kind: "say", plugin: "", script: "hi.py", options: "" },
    ]);
  });

  it("is empty when no item is an event", () => {
    const o = MapDocument.parse(
      "arch map\nend\narch chest\narch sword\nend\nend\n",
    ).objects()[0]!;
    expect(eventsOf(o)).toEqual([]);
  });
});

describe("eventKinds", () => {
  it("lists the event arches without their prefix, sorted", () => {
    expect(
      eventKinds(index(["event_say", "wall", "event_apply", "eventual"])),
    ).toEqual(["apply", "say"]);
  });

  it("is empty without an index", () => {
    expect(eventKinds(null)).toEqual([]);
  });
});

describe("scriptFile", () => {
  it("resolves absolute paths under maps/", () => {
    expect(scriptFile("/python/IPO/seen.py", "maps/x/y/map")).toBe(
      "maps/python/IPO/seen.py",
    );
    expect(scriptFile("/python/IPO/seen.py", undefined)).toBe(
      "maps/python/IPO/seen.py",
    );
  });

  it("resolves relative paths from the map's folder", () => {
    expect(scriptFile("z.py", "maps/x/y/map")).toBe("maps/x/y/z.py");
    expect(scriptFile("../z.py", "maps/x/y/map")).toBe("maps/x/z.py");
    expect(scriptFile("./z.py", "maps/x/map")).toBe("maps/x/z.py");
  });

  it("is null for an empty script or one that cannot be found", () => {
    expect(scriptFile("", "maps/x/map")).toBeNull();
    expect(scriptFile("  ", "maps/x/map")).toBeNull();
    expect(scriptFile("z.py", undefined)).toBeNull();
    expect(scriptFile("../../../z.py", "maps/x/y/map")).toBeNull();
    expect(scriptFile("/", "maps/x/map")).toBeNull();
  });
});

describe("newEvent", () => {
  it("makes a Python event item with the script and options", () => {
    const e = newEvent("say", "/a/b.py", "hello", "\n");
    expect(e.arch).toBe("event_say");
    expect(e.lines.join("")).toBe(
      "arch event_say\ntitle Python\nslaying /a/b.py\nname hello\nend\n",
    );
    expect(e.view.attrs).toEqual([
      ["title", "Python"],
      ["slaying", "/a/b.py"],
      ["name", "hello"],
    ]);
  });

  it("leaves out empty script and options", () => {
    const e = newEvent("apply", "  ", "", "\n");
    expect(e.view.attrs).toEqual([["title", "Python"]]);
  });

  it("is found again by eventsOf once added to an object", () => {
    const e = newEvent("apply", "/a.py", "", "\n");
    const added = npc().withAdded([], e, "\n");
    expect(eventsOf(added).map((ev) => [ev.kind, ev.script])).toEqual([
      ["apply", "/a/b.py"],
      ["say", "hi.py"],
      ["apply", "/a.py"],
    ]);
  });
});
