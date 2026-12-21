// The map editor's keyboard: what each key press asks for, worked out
// apart from doing it, so the rules can be read (and tested) in one place.
// The editor carries the actions out.

import { undoKey } from "./history.svelte";
import { TOOLS, type Tool } from "./maptools";
import type { ShortcutGroup } from "./shortcuts.svelte";

/** The parts of a KeyboardEvent the decision depends on. */
export interface KeyPress {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  repeat: boolean;
  defaultPrevented: boolean;
}

/** Where the key was pressed, and the editor's state that matters. */
export interface KeyContext {
  readonly: boolean;
  /** Typed in a text field, a select or the like, which keeps its keys. */
  inField: boolean;
  /** Pressed in a dialog over the map. */
  inDialog: boolean;
  /** Pressed on the map itself, or on nothing in particular. */
  forMap: boolean;
  /** Pressed on a button, link or checkbox. */
  onButton: boolean;
  /** Space is held down, as the mouse button. */
  spaceDown: boolean;
  /** The map has a path, so tiles can be destinations of exits. */
  hasPath: boolean;
  /** Something is selected on the map. */
  hasSelection: boolean;
}

/** The parts of the panel the letter keys jump to. */
export type JumpTarget = "a" | "t" | "o" | "p";

/** What a key press asks the editor to do. */
export type MapKeyAction =
  | { kind: "find" }
  | { kind: "stepFound"; by: 1 | -1 }
  | { kind: "undo" }
  | { kind: "redo" }
  | { kind: "copy"; cut: boolean }
  | { kind: "paste" }
  | { kind: "stepExit"; by: 1 | -1 }
  | { kind: "stepProblem"; by: 1 | -1 }
  /** The cursor by one tile (or to the edge), with Shift held or not. */
  | { kind: "arrow"; dx: number; dy: number; shift: boolean; edge: boolean }
  /** The cursor by a screen of tiles: up or down, or with Alt sideways. */
  | { kind: "page"; by: 1 | -1; sideways: boolean; shift: boolean }
  /** Space pressed: the mouse button goes down at the cursor. */
  | { kind: "spaceDown" }
  /** Space repeating while held: kept from scrolling the page. */
  | { kind: "swallow" }
  /** A click at the cursor. */
  | { kind: "enter" }
  /** Jumps to a part of the panel, if it is there. */
  | { kind: "jump"; to: JumpTarget }
  | { kind: "brushSize"; by: 1 | -1 }
  | { kind: "copyDestination" }
  | { kind: "fill" }
  /**
   * A Shift+letter command (see the editor's `command`); when it does not
   * apply now, `otherwise` is what the key does instead.
   */
  | { kind: "command"; key: string; otherwise: MapKeyAction | null }
  | { kind: "tool"; tool: Tool }
  | { kind: "deleteSelection" }
  | { kind: "selectNothing" }
  /** The brush put down at the cursor, whatever the tool (a bound key). */
  | { kind: "insert" }
  /** The chosen object at the cursor, or the top one, removed (bound). */
  | { kind: "deleteTop" };

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

const JUMPS: readonly string[] = ["a", "t", "o", "p"];

/**
 * What `e` asks of the map editor, or null when the key is not the
 * editor's (it is then left to the page).
 */
export function mapKeyAction(e: KeyPress, c: KeyContext): MapKeyAction | null {
  const mod = e.ctrlKey || e.metaKey;
  // Find in the map, not the browser's find in the page; F3 from the
  // search box too.
  if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "f")
    return c.inDialog ? null : { kind: "find" };
  if (e.key === "F3" && !mod && !e.altKey)
    return c.inDialog ? null : { kind: "stepFound", by: e.shiftKey ? -1 : 1 };
  // Keys in a field, or in a dialog over the map, are not for the map.
  if (e.defaultPrevented || c.inField || c.inDialog) return null;

  const key = e.key.toLowerCase();
  const undo = undoKey(e);
  if (undo) return { kind: undo };
  if (mod && (key === "c" || key === "x" || key === "v")) {
    // Copying works on an old version too, to bring objects back.
    if (c.readonly && key !== "c") return null;
    return key === "v" ? { kind: "paste" } : { kind: "copy", cut: key === "x" };
  }
  if (key === "x" && !mod && !e.altKey && (c.forMap || c.onButton))
    return { kind: "stepExit", by: e.shiftKey ? -1 : 1 };
  if (e.key === "F8" && !mod && !e.altKey)
    return { kind: "stepProblem", by: e.shiftKey ? -1 : 1 };
  const arrow = ARROWS[e.key];
  if (arrow && !e.altKey)
    return {
      kind: "arrow",
      dx: arrow[0],
      dy: arrow[1],
      shift: e.shiftKey,
      edge: mod,
    };
  if (!mod && (e.key === "PageUp" || e.key === "PageDown"))
    return {
      kind: "page",
      by: e.key === "PageUp" ? -1 : 1,
      sideways: e.altKey,
      shift: e.shiftKey,
    };
  if (e.key === " " && !e.altKey && c.forMap && !e.repeat && !c.spaceDown)
    return { kind: "spaceDown" };
  if (e.key === " " && c.forMap) return { kind: "swallow" };
  if (e.key === "Enter" && !mod && c.forMap) return { kind: "enter" };
  if (!mod && !e.altKey && !e.shiftKey && JUMPS.includes(e.key))
    return { kind: "jump", to: e.key as JumpTarget };
  if (
    !mod &&
    !e.altKey &&
    !c.readonly &&
    (e.key === "[" || e.key === "]") &&
    (c.forMap || c.onButton)
  )
    return { kind: "brushSize", by: e.key === "]" ? 1 : -1 };
  if (mod || e.altKey) return null;
  // Copying a destination works on an old version too.
  if (e.shiftKey && e.key === "D" && c.hasPath)
    return { kind: "copyDestination" };
  if (c.readonly) return null;
  if (e.shiftKey && e.key === "F") return { kind: "fill" };
  const plain = plainKey(e, c);
  return e.shiftKey ? { kind: "command", key: e.key, otherwise: plain } : plain;
}

/** A letter for a tool, Delete or Escape, with no Ctrl or Alt. */
function plainKey(e: KeyPress, c: KeyContext): MapKeyAction | null {
  const tool = TOOLS.find((t) => t.key === e.key.toLowerCase());
  if (tool) return { kind: "tool", tool: tool.id };
  if ((e.key === "Delete" || e.key === "Backspace") && c.hasSelection)
    return { kind: "deleteSelection" };
  if (e.key === "Escape") return { kind: "selectNothing" };
  return null;
}

/**
 * The map editor's keys, for the shortcuts overview. `contentTypes`:
 * whether the content-type keys work now.
 */
export function mapShortcuts(
  readonly: boolean,
  contentTypes: boolean,
): ShortcutGroup[] {
  return [
    {
      title: "Map editor: tools",
      keys: readonly
        ? []
        : TOOLS.map((t): [string, string] => [t.key.toUpperCase(), t.label]),
    },
    {
      title: "Map editor: the cursor",
      keys: [
        ["Tab, G", "Focus the map"],
        [
          "Arrows",
          readonly
            ? "Move the cursor and the selection"
            : "Move the cursor; with Select, the selection follows",
        ],
        ["Shift+arrows", "Grow the selection" + (readonly ? "" : " (Select)")],
        ["Ctrl+arrows", "Move the cursor to the map's edge"],
        ["Page Up, Page Down", "Move the cursor a screen up or down"],
        ["Alt+Page Up, Alt+Page Down", "A screen left or right"],
        ["Space", "The mouse button: hold it and use the arrows to drag"],
        ["Enter", "Click at the cursor; with Select, follow an exit"],
        ["Alt+Enter", "Draw with the arch at the cursor (as Alt+click)"],
        ["Shift+Space, Ctrl+Space", "Press with Shift or Ctrl held"],
        ["+  -", "Zoom in and out"],
      ],
    },
    {
      title: "Map editor: going to",
      keys: [
        [
          "A, T, O, P",
          "Go to the brushes, the tile list, the object's fields, the map's fields",
        ],
        ["Arrows (in a list)", "Move between the objects or items"],
        ["Ctrl+Enter, Shift+Enter", "In the tile list: choose more, or a run"],
        ["F8, Shift+F8", "Go to the next or previous problem"],
        ["Ctrl+F", "Find, replace and change objects"],
        ["F3, Shift+F3", "Go to the next or previous object found"],
        ["X, Shift+X", "Go to the next or previous exit"],
      ],
    },
    {
      title: "Map editor: editing",
      keys: readonly
        ? [["Ctrl+C", "Copy what is selected"]]
        : [
            ["Ctrl+Z", "Undo"],
            ["Ctrl+Y, Ctrl+Shift+Z", "Redo"],
            ["Ctrl+C, Ctrl+X, Ctrl+V", "Copy, cut and paste"],
            ["Delete", "Remove what is selected"],
            ["Arrows (Move)", "Move what is selected"],
            ["[  ]", "Make the brush smaller or bigger (Paint, Erase)"],
            ["Shift+F", "Fill from the cursor, or every area of the selection"],
            [
              "Shift+H, Shift+V",
              "Mirror the selection left to right, top to bottom",
            ],
            ["Shift+T", "Rotate the selection clockwise"],
            ["Shift+P", "Save the selection as a prefab"],
            ["Shift+E", "Save the selection as an example"],
            ["Escape", "Select nothing"],
          ],
    },
    {
      title: "Map editor: exits",
      keys: [
        ["Shift+D", "Copy the tile as a destination"],
        ...(readonly
          ? []
          : ([
              ["Shift+W", "Set the exit on the tile to the destination"],
              ["Shift+L", "Link the tile and the destination both ways"],
            ] as [string, string][])),
      ],
    },
    {
      title: "Map editor: content types",
      keys:
        readonly || !contentTypes
          ? []
          : [
              ["Shift+G", "Generate"],
              ["Shift+R", "Re-roll what was generated"],
              ["Shift+C", "Clear the types off the selection or map"],
              ["Shift+S", "Show or hide the types"],
            ],
    },
  ];
}
