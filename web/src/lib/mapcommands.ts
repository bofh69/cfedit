// The map editor's commands in the Ctrl+K palette: which are offered for
// what the editor holds now, and the brushes found by typing their names.
// The editor does the work, through `MapActions`.

import type { EditorObject } from "./api";
import type { Brush } from "./brush";
import type { Command } from "./commands.svelte";
import type { EraseMode } from "./editor";
import type { BuiltinShape } from "./groups";
import { ERASE_MODES, TOOLS, type Tool } from "./maptools";
import type { Turn } from "./transform";

/** What the commands offered depend on. */
export interface MapState {
  readonly: boolean;
  /** The copy started from a version in git, so its changes can be shown. */
  hasOrigin: boolean;
  showChanges: boolean;
  /** The map has a path, for destinations. */
  hasPath: boolean;
  /** The neighbouring maps, as a word ("north") and their paths. */
  neighbours: [string, string][];
  hasSelection: boolean;
  hasClipboard: boolean;
  /** A destination for exits is held. */
  hasDestination: boolean;
  /** The destination held is the way back of an exit followed. */
  hasWayBack: boolean;
  /** The content types' commands are offered. */
  typesInUse: boolean;
  /** The library's groups and prefabs, and the built-in walls. */
  objects: EditorObject[];
  builtins: BuiltinShape[];
  /** Every arch, to paint with. */
  arches: string[];
}

/** What the commands do. */
export interface MapActions {
  focusMap(): void;
  /** Goes to a panel: the brushes, the tile list, the object or the map. */
  jump(to: "a" | "t" | "o" | "p"): void;
  find(): void;
  stepFound(by: 1 | -1): void;
  stepProblem(by: 1 | -1): void;
  stepExit(by: 1 | -1): void;
  stepChange(by: 1 | -1): void;
  toggleChanges(): void;
  copyDestination(): void;
  goToWayBack(): void;
  setExitToDestination(): void;
  linkBothWays(): void;
  openMap(path: string): void;
  /** Saves the map as a PNG picture, with its neighbours or not. */
  savePicture(withNeighbours: boolean): void;
  copySelection(cut: boolean): void;
  paste(): void;
  pasteTiled(): void;
  reselect(how: "grow" | "shrink" | "invert"): void;
  deleteSelection(): void;
  selectNothing(): void;
  turnSelection(turn: Turn): void;
  savePrefab(): void;
  saveExample(): void;
  setTool(t: Tool): void;
  setEraseMode(m: EraseMode): void;
  stepBrushSize(by: 1 | -1): void;
  undo(): void;
  redo(): void;
  fillFromKeys(): void;
  generate(): void;
  regenerate(): void;
  clearTypes(): void;
  toggleTypes(): void;
  chooseBrush(b: Brush): void;
}

const GROUP = "Map editor";

export function mapCommands(s: MapState, a: MapActions): Command[] {
  const c = (label: string, run: () => void, keys?: string): Command => ({
    label,
    group: GROUP,
    keys,
    run,
  });
  const out: Command[] = [
    c("Focus the map", a.focusMap, "G"),
    c("Go to the tile list", () => a.jump("t"), "T"),
    c("Go to the object's fields", () => a.jump("o"), "O"),
    c("Go to the map's fields", () => a.jump("p"), "P"),
    c("Find, replace and change objects", a.find, "Ctrl+F"),
    c("Go to the next object found", () => a.stepFound(1), "F3"),
    c("Go to the previous object found", () => a.stepFound(-1), "Shift+F3"),
    c("Go to the next problem", () => a.stepProblem(1), "F8"),
    c("Go to the next exit", () => a.stepExit(1), "X"),
    c("Go to the previous exit", () => a.stepExit(-1), "Shift+X"),
    c("Go to the previous problem", () => a.stepProblem(-1), "Shift+F8"),
  ];
  if (s.hasOrigin)
    out.push(
      c(
        s.showChanges
          ? "Hide the changes since the copy started"
          : "Show the changes since the copy started",
        a.toggleChanges,
      ),
      c("Go to the next change since the copy started", () => a.stepChange(1)),
      c("Go to the previous change since the copy started", () =>
        a.stepChange(-1),
      ),
    );
  if (s.hasPath)
    out.push(
      c(
        "Copy the tile as a destination for exits",
        a.copyDestination,
        "Shift+D",
      ),
    );
  if (s.hasWayBack) out.push(c("Go to where the way back goes", a.goToWayBack));
  if (s.hasSelection)
    out.push(c("Copy the selection", () => a.copySelection(false), "Ctrl+C"));
  for (const [word, to] of s.neighbours)
    out.push(c(`Go to the map to the ${word}`, () => a.openMap(to)));
  out.push(c("Save the map as a PNG picture", () => a.savePicture(false)));
  if (s.neighbours.length)
    out.push(
      c("Save the map and its neighbours as a PNG picture", () =>
        a.savePicture(true),
      ),
    );
  if (s.readonly) return out;

  if (s.hasSelection)
    out.push(
      c("Grow the selection by a tile", () => a.reselect("grow")),
      c("Shrink the selection by a tile", () => a.reselect("shrink")),
    );
  out.push(c("Invert the selection", () => a.reselect("invert")));
  if (s.hasClipboard && s.hasSelection)
    out.push(c("Paste tiled over the selection", a.pasteTiled));
  out.push(
    c("Go to the brushes", () => a.jump("a"), "A"),
    ...TOOLS.map((t) =>
      c(`Tool: ${t.label}`, () => a.setTool(t.id), t.key.toUpperCase()),
    ),
    c("Undo", a.undo, "Ctrl+Z"),
    c("Redo", a.redo, "Ctrl+Y"),
    c("Make the brush bigger", () => a.stepBrushSize(1), "]"),
    c("Make the brush smaller", () => a.stepBrushSize(-1), "["),
    ...ERASE_MODES.map(([m, label]) =>
      c(`Erase: ${label.toLowerCase()}`, () => a.setEraseMode(m)),
    ),
  );
  if (s.hasClipboard) out.push(c("Paste", a.paste, "Ctrl+V"));
  if (s.hasDestination && s.hasPath)
    out.push(
      c(
        "Set the exit on the tile to the destination",
        a.setExitToDestination,
        "Shift+W",
      ),
      c(
        "Link the tile and the destination both ways",
        a.linkBothWays,
        "Shift+L",
      ),
    );
  if (s.hasSelection)
    out.push(
      c("Cut the selection", () => a.copySelection(true), "Ctrl+X"),
      c("Delete what is selected", a.deleteSelection, "Delete"),
      c("Select nothing", a.selectNothing, "Escape"),
      c(
        "Mirror the selection left to right",
        () => a.turnSelection("flipX"),
        "Shift+H",
      ),
      c(
        "Mirror the selection top to bottom",
        () => a.turnSelection("flipY"),
        "Shift+V",
      ),
      c(
        "Rotate the selection clockwise",
        () => a.turnSelection("rotate"),
        "Shift+T",
      ),
      c("Save the selection as a prefab", a.savePrefab, "Shift+P"),
      c("Save the selection as an example", a.saveExample, "Shift+E"),
    );
  out.push(
    c("Fill from the cursor or the selection", a.fillFromKeys, "Shift+F"),
  );
  if (s.typesInUse)
    out.push(
      c("Generate", a.generate, "Shift+G"),
      c("Re-roll what was generated", a.regenerate, "Shift+R"),
      c("Clear the content types", a.clearTypes, "Shift+C"),
      c("Show or hide the content types", a.toggleTypes, "Shift+S"),
    );
  out.push(...brushCommands(s, a.chooseBrush));
  return out;
}

/** The brushes, found by typing their names. */
function brushCommands(s: MapState, choose: (b: Brush) => void): Command[] {
  const of = (label: string, group: string, b: Brush): Command => ({
    label,
    group,
    searchOnly: true,
    run: () => choose(b),
  });
  const out: Command[] = [];
  for (const o of s.objects) {
    if (o.kind === "random")
      out.push(of(o.name, "Random group", { kind: "random", id: o.id }));
    else if (o.kind === "shape")
      out.push(of(o.name, "Shape group", { kind: "shape", id: o.id }));
    else if (o.kind === "prefab")
      out.push(of(o.name, "Prefab", { kind: "prefab", id: o.id }));
  }
  for (const b of s.builtins)
    out.push(of(b.family, "Wall group", { kind: "shape", family: b.family }));
  for (const arch of s.arches)
    out.push(of(arch, "Arch", { kind: "arch", arch }));
  return out;
}
