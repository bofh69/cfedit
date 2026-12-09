import { describe, expect, it } from "vitest";
import {
  mapKeyAction,
  mapShortcuts,
  type KeyContext,
  type KeyPress,
} from "../src/lib/mapkeys";

const ctx = (over: Partial<KeyContext> = {}): KeyContext => ({
  readonly: false,
  inField: false,
  inDialog: false,
  forMap: true,
  onButton: false,
  spaceDown: false,
  hasPath: true,
  hasSelection: false,
  ...over,
});

/** A key press: "Ctrl+Shift+z" style, the last part the key. */
function key(spec: string, over: Partial<KeyPress> = {}): KeyPress {
  const parts = spec === "+" ? ["+"] : spec.split("+");
  const k = parts.pop()!;
  return {
    key: k === "Space" ? " " : k,
    ctrlKey: parts.includes("Ctrl"),
    shiftKey: parts.includes("Shift"),
    altKey: parts.includes("Alt"),
    metaKey: parts.includes("Meta"),
    repeat: false,
    defaultPrevented: false,
    ...over,
  };
}

const act = (spec: string, c: Partial<KeyContext> = {}, over = {}) =>
  mapKeyAction(key(spec, over), ctx(c));

describe("map editor keys", () => {
  it("finds, even from a field, but not in a dialog", () => {
    expect(act("Ctrl+f", { inField: true })).toEqual({ kind: "find" });
    expect(act("F3", { inField: true })).toEqual({ kind: "stepFound", by: 1 });
    expect(act("Shift+F3")).toEqual({ kind: "stepFound", by: -1 });
    expect(act("Ctrl+f", { inDialog: true })).toBeNull();
    expect(act("F3", { inDialog: true })).toBeNull();
  });

  it("leaves keys in fields and dialogs alone", () => {
    expect(act("Ctrl+z", { inField: true })).toBeNull();
    expect(act("b", { inDialog: true })).toBeNull();
    expect(act("b", {}, { defaultPrevented: true })).toBeNull();
  });

  it("undoes, redoes, copies and pastes", () => {
    expect(act("Ctrl+z")).toEqual({ kind: "undo" });
    expect(act("Ctrl+Shift+Z")).toEqual({ kind: "redo" });
    expect(act("Meta+y")).toEqual({ kind: "redo" });
    expect(act("Ctrl+x")).toEqual({ kind: "copy", cut: true });
    expect(act("Ctrl+v")).toEqual({ kind: "paste" });
    // An old version can only be copied from.
    expect(act("Ctrl+c", { readonly: true })).toEqual({
      kind: "copy",
      cut: false,
    });
    expect(act("Ctrl+x", { readonly: true })).toBeNull();
  });

  it("goes through exits from the map or a button only", () => {
    expect(act("x")).toEqual({ kind: "stepExit", by: 1 });
    expect(act("Shift+X", { forMap: false, onButton: true })).toEqual({
      kind: "stepExit",
      by: -1,
    });
    expect(act("x", { forMap: false })).toBeNull();
  });

  it("moves the cursor", () => {
    expect(act("ArrowLeft")).toEqual({
      kind: "arrow",
      dx: -1,
      dy: 0,
      shift: false,
      edge: false,
    });
    expect(act("Ctrl+Shift+ArrowDown")).toEqual({
      kind: "arrow",
      dx: 0,
      dy: 1,
      shift: true,
      edge: true,
    });
    expect(act("Alt+PageUp")).toEqual({
      kind: "page",
      by: -1,
      sideways: true,
      shift: false,
    });
  });

  it("uses Space and Enter as the mouse button on the map", () => {
    expect(act("Space")).toEqual({ kind: "spaceDown" });
    expect(act("Space", {}, { repeat: true })).toEqual({ kind: "swallow" });
    expect(act("Space", { spaceDown: true })).toEqual({ kind: "swallow" });
    expect(act("Space", { forMap: false })).toBeNull();
    expect(act("Enter")).toEqual({ kind: "enter" });
    expect(act("Enter", { forMap: false })).toBeNull();
  });

  it("jumps to the panel and sizes the brush", () => {
    expect(act("t")).toEqual({ kind: "jump", to: "t" });
    expect(act("]")).toEqual({ kind: "brushSize", by: 1 });
    expect(act("[", { readonly: true })).toBeNull();
    expect(act("[", { forMap: false })).toBeNull();
  });

  it("chooses tools, and falls back to them from Shift commands", () => {
    expect(act("b")).toEqual({ kind: "tool", tool: "paint" });
    expect(act("Shift+S")).toEqual({
      kind: "command",
      key: "S",
      otherwise: { kind: "tool", tool: "select" },
    });
    expect(act("Shift+F")).toEqual({ kind: "fill" });
    expect(act("b", { readonly: true })).toBeNull();
    expect(act("Alt+b")).toBeNull();
  });

  it("copies a destination, even on an old version", () => {
    expect(act("Shift+D", { readonly: true })).toEqual({
      kind: "copyDestination",
    });
    expect(act("Shift+D", { hasPath: false })).toEqual({
      kind: "command",
      key: "D",
      otherwise: null,
    });
  });

  it("deletes only a selection, and Escape selects nothing", () => {
    expect(act("Delete")).toBeNull();
    expect(act("Backspace", { hasSelection: true })).toEqual({
      kind: "deleteSelection",
    });
    expect(act("Escape")).toEqual({ kind: "selectNothing" });
  });

  it("lists only the keys that work", () => {
    const titles = (g: ReturnType<typeof mapShortcuts>) =>
      g.filter((x) => x.keys.length).map((x) => x.title);
    expect(titles(mapShortcuts(true, true))).not.toContain("Map editor: tools");
    expect(titles(mapShortcuts(false, false))).not.toContain(
      "Map editor: content types",
    );
    expect(titles(mapShortcuts(false, true))).toContain(
      "Map editor: content types",
    );
  });
});
