import { describe, expect, it } from "vitest";
import type { EditorObject } from "../src/lib/api";
import {
  mapCommands,
  type MapActions,
  type MapState,
} from "../src/lib/mapcommands";

const state = (over: Partial<MapState> = {}): MapState => ({
  readonly: false,
  hasOrigin: false,
  showChanges: false,
  hasPath: true,
  neighbours: [],
  hasSelection: false,
  hasClipboard: false,
  hasDestination: false,
  hasWayBack: false,
  typesInUse: false,
  objects: [],
  builtins: [],
  arches: [],
  ...over,
});

/** Actions that record what was asked of them. */
function recorder() {
  const calls: unknown[][] = [];
  const actions = new Proxy({} as MapActions, {
    get:
      (_, name) =>
      (...args: unknown[]) =>
        calls.push([name, ...args]),
  });
  return { calls, actions };
}

const labels = (s: MapState) =>
  mapCommands(s, recorder().actions).map((c) => c.label);

describe("map editor commands", () => {
  it("offers only looking around in a read-only map", () => {
    const l = labels(state({ readonly: true, hasSelection: true }));
    expect(l).toContain("Copy the selection");
    expect(l).not.toContain("Undo");
    expect(l).not.toContain("Cut the selection");
  });

  it("offers what fits what is held", () => {
    expect(labels(state())).not.toContain("Paste");
    expect(labels(state({ hasClipboard: true }))).toContain("Paste");
    expect(labels(state({ hasClipboard: true }))).not.toContain(
      "Paste tiled over the selection",
    );
    expect(labels(state({ hasClipboard: true, hasSelection: true }))).toContain(
      "Paste tiled over the selection",
    );
    expect(labels(state({ hasDestination: true }))).toContain(
      "Link the tile and the destination both ways",
    );
    expect(
      labels(state({ hasDestination: true, hasPath: false })),
    ).not.toContain("Link the tile and the destination both ways");
    expect(labels(state({ typesInUse: true }))).toContain("Generate");
    expect(labels(state({ hasOrigin: true, showChanges: true }))).toContain(
      "Hide the changes since the copy started",
    );
  });

  it("runs what it says", () => {
    const { calls, actions } = recorder();
    const list = mapCommands(
      state({ hasSelection: true, neighbours: [["north", "maps/a/n"]] }),
      actions,
    );
    const run = (label: string) => list.find((c) => c.label === label)!.run();
    run("Rotate the selection clockwise");
    run("Go to the map to the north");
    run("Tool: Paint");
    run("Erase: everything on the tile");
    run("Shrink the selection by a tile");
    expect(calls).toEqual([
      ["turnSelection", "rotate"],
      ["openMap", "maps/a/n"],
      ["setTool", "paint"],
      ["setEraseMode", "tile"],
      ["reselect", "shrink"],
    ]);
  });

  it("finds brushes by name only", () => {
    const list = mapCommands(
      state({
        objects: [
          { id: 4, kind: "random", name: "Flowers" },
          { id: 5, kind: "example", name: "Room" },
        ] as unknown as EditorObject[],
        builtins: [{ family: "bwall", group: { slots: [] } }],
        arches: ["grass"],
      }),
      recorder().actions,
    );
    const brushes = list.filter((c) => c.searchOnly);
    expect(brushes.map((c) => [c.label, c.group])).toEqual([
      ["Flowers", "Random group"],
      ["bwall", "Wall group"],
      ["grass", "Arch"],
    ]);
  });
});
