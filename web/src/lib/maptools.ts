// The map editor's tools and their settings, as the toolbar offers them.

import type { EraseMode, InsertMode } from "./editor";
import { LAYERS, LAYER_NAMES } from "./faces";

export type Tool =
  | "paint"
  | "erase"
  | "fill"
  | "pick"
  | "select"
  | "wand"
  | "move"
  | "line"
  | "rect";

/** The tools, in toolbar order, with their key and the hint shown for each. */
export const TOOLS: { id: Tool; label: string; key: string; hint: string }[] = [
  {
    id: "select",
    label: "Select",
    key: "s",
    hint: "Click a tile to inspect it, or drag to select an area (Shift adds, Ctrl takes away). Ctrl+C/X/V copy, cut and paste; Delete removes. Double-click an exit to follow it. From the keyboard: the arrow keys move the selection, Shift+arrows grow it, Space held while moving selects an area, Enter follows an exit",
  },
  {
    id: "wand",
    label: "Wand",
    key: "w",
    hint: "Click to select the objects like the top one there: the same arch (or group, or type), up to the walls; a wall piece selects the whole wall. Only those objects are deleted, copied or moved. Shift adds to the selection, Ctrl takes away. From the keyboard: Space at the cursor (Shift+Space adds, Ctrl+Space takes away)",
  },
  {
    id: "move",
    label: "Move",
    key: "m",
    hint: "Drag the selection (or the tile under the pointer) to move what is on it, or use the arrow keys (or hold Space and move the cursor). On one tile, only the objects chosen in the tile list move",
  },
  {
    id: "paint",
    label: "Paint",
    key: "b",
    hint: "Click or drag to draw with the brush (an arch, a group, or a prefab to stamp); a floor replaces the floor. Size draws on a square of tiles at once ([ and ] change it). Right-click erases. From the keyboard: Space draws at the cursor; hold it and use the arrow keys to draw a stroke",
  },
  {
    id: "line",
    label: "Line",
    key: "l",
    hint: "Drag to draw a straight line with the brush. From the keyboard: hold Space at one end, move the cursor with the arrow keys and let go at the other",
  },
  {
    id: "rect",
    label: "Rect",
    key: "r",
    hint: "Drag to draw a rectangle with the brush; hold Shift to fill it (a shape group with an inside puts walls round the edge and its inside within). From the keyboard: hold Space at one corner, move the cursor with the arrow keys and let go at the other (Shift+Space fills)",
  },
  {
    id: "erase",
    label: "Erase",
    key: "e",
    hint: "Click or drag to remove what Removes says: the top object, everything on the tile, or one layer; Shift removes everything on the tile. Size erases a square of tiles at once ([ and ] change it). From the keyboard: Space at the cursor, held while moving to erase a stroke (Shift+Space for everything)",
  },
  {
    id: "fill",
    label: "Fill",
    key: "f",
    hint: "Fill the connected area that has the same object on the chosen layer: the floor, or the top object above it. Inside a selection of several tiles, every area in it is filled. From the keyboard: Space fills from the cursor; Shift+F fills from the cursor, or every area of the selection",
  },
  {
    id: "pick",
    label: "Pick",
    key: "i",
    hint: "Click a tile to draw with its top arch (Alt+click works with any tool). From the keyboard: Space at the cursor, or Alt+Enter with any tool",
  },
];

/** How many tiles across Paint and Erase can work on at once. */
export const BRUSH_SIZES = [1, 2, 3, 4, 5, 7, 9];

/** Where Paint puts an arch on a tile, with how the toolbar says it. */
export const INSERT_MODES: [InsertMode, string][] = [
  ["auto", "Auto: floors and walls replace their own kind"],
  ["top", "On top"],
  ["abovefloor", "Just above the floor"],
];

/** What Erase can remove from a tile, with how the toolbar says it. */
export const ERASE_MODES: [EraseMode, string][] = [
  ["top", "The top object"],
  ["bottom", "The bottom object"],
  ["tile", "Everything on the tile"],
  ["notfloor", "Everything but the floor"],
  ["notfloorwall", "Everything but floors and walls"],
  ...LAYERS.map((l): [EraseMode, string] => [l, `Only ${LAYER_NAMES[l]}`]),
];

/** How a selection gesture joins the selection already there. */
export type AreaMode = "replace" | "add" | "subtract";

/** Shift adds and Ctrl takes away; held, they override the toolbar's mode. */
export function areaMode(
  chosen: AreaMode,
  shift: boolean,
  ctrl: boolean,
): AreaMode {
  return shift ? "add" : ctrl ? "subtract" : chosen;
}

/** What the wand compares: the same arch, shape or random group, or type. */
export type WandMode = "arch" | "group" | "type";
