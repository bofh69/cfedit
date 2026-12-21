import { describe, expect, it } from "vitest";
import {
  BINDABLE,
  PRESETS,
  boundAction,
  chordOf,
  chordsByAction,
  presetOf,
  readKeymap,
  type ChordPress,
} from "../src/lib/keymap";

const press = (
  key: string,
  code = "",
  mods: Partial<ChordPress> = {},
): ChordPress & { defaultPrevented: boolean } => ({
  key,
  code,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  defaultPrevented: false,
  ...mods,
});

const ctx = { inField: false, inDialog: false, readonly: false };
const gridarta = PRESETS.find((p) => p.id === "gridarta")!.keys;

describe("chords", () => {
  it("names numpad keys by place, so Num Lock does not matter", () => {
    expect(chordOf(press("8", "Numpad8"))).toBe("Numpad8");
    expect(chordOf(press("ArrowUp", "Numpad8"))).toBe("Numpad8");
    expect(chordOf(press("Home", "Numpad7"))).toBe("Numpad7");
  });

  it("writes modifiers in order, letters upper case", () => {
    expect(chordOf(press("d", "KeyD", { ctrlKey: true, shiftKey: true }))).toBe(
      "Ctrl+Shift+D",
    );
    expect(chordOf(press("Insert", "Insert", { altKey: true }))).toBe(
      "Alt+Insert",
    );
    expect(chordOf(press(" ", "Space"))).toBe("Space");
  });

  it("leaves out the Shift that only changed what was typed", () => {
    expect(chordOf(press("?", "Slash", { shiftKey: true }))).toBe("?");
    expect(chordOf(press("D", "KeyD", { shiftKey: true }))).toBe("Shift+D");
  });

  it("is none for a modifier alone", () => {
    expect(chordOf(press("Shift", "ShiftLeft", { shiftKey: true }))).toBe(null);
  });
});

describe("bound keys", () => {
  it("moves the cursor with the Gridarta keypad, diagonals too", () => {
    expect(boundAction(press("7", "Numpad7"), ctx, gridarta)).toEqual({
      kind: "arrow",
      dx: -1,
      dy: -1,
      shift: false,
      edge: false,
    });
  });

  it("grows the selection with Shift when only the plain key is bound", () => {
    const a = boundAction(
      press("ArrowRight", "Numpad6", { shiftKey: true }),
      ctx,
      gridarta,
    );
    expect(a).toEqual({
      kind: "arrow",
      dx: 1,
      dy: 0,
      shift: true,
      edge: false,
    });
  });

  it("inserts and deletes with Insert and Delete", () => {
    expect(boundAction(press("Insert", "Insert"), ctx, gridarta)).toEqual({
      kind: "insert",
    });
    expect(boundAction(press("Delete", "Delete"), ctx, gridarta)).toEqual({
      kind: "deleteTop",
    });
  });

  it("leaves unbound keys, fields, dialogs and old versions alone", () => {
    expect(boundAction(press("ArrowUp", "ArrowUp"), ctx, gridarta)).toBe(null);
    const f = { ...ctx, inField: true };
    expect(boundAction(press("8", "Numpad8"), f, gridarta)).toBe(null);
    const d = { ...ctx, inDialog: true };
    expect(boundAction(press("8", "Numpad8"), d, gridarta)).toBe(null);
    const old = { ...ctx, readonly: true };
    expect(boundAction(press("Insert", "Insert"), old, gridarta)).toBe(null);
    // Moving the cursor works on an old version too.
    expect(boundAction(press("8", "Numpad8"), old, gridarta)).not.toBe(null);
  });
});

describe("keymaps", () => {
  it("reads only chords bound to known actions", () => {
    expect(
      readKeymap({ Insert: "insert", F9: "nothing", F10: 3, "": "undo" }),
    ).toEqual({ Insert: "insert" });
    expect(readKeymap(null)).toEqual({});
    expect(readKeymap(["Insert"])).toEqual({});
  });

  it("knows a preset and lists each action's keys", () => {
    expect(presetOf({ ...gridarta })).toBe("gridarta");
    expect(presetOf({})).toBe("none");
    expect(presetOf({ Insert: "insert" })).toBe(null);
    expect(chordsByAction(gridarta).get("insert")).toEqual([
      "Insert",
      "Numpad0",
    ]);
  });

  it("presets bind only actions that exist", () => {
    const ids = new Set(BINDABLE.map((b) => b.id));
    for (const p of PRESETS)
      for (const id of Object.values(p.keys)) expect(ids).toContain(id);
  });
});
