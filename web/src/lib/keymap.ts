// The map editor's own keys: keys the user binds to the editor's actions,
// on top of its built-in ones (mapkeys.ts), with presets such as the
// keys of Gridarta, the Java editor many map makers know. A key bound
// here wins over what it does built in; every other key does what it
// always does.

import type { KeyContext, KeyPress, MapKeyAction } from "./mapkeys";
import { TOOLS } from "./maptools";

/** A key and its modifiers, as written in the bindings: "Ctrl+Numpad8". */
export type Chord = string;

/** The user's bindings: each key and the id of the action it does. */
export type Keymap = Record<Chord, string>;

export interface Bindable {
  id: string;
  label: string;
  /** Changes the map, so it does nothing on an old version. */
  edits?: boolean;
  /** What it does; `shift` is whether Shift was held (to grow a selection). */
  action: (shift: boolean) => MapKeyAction;
}

const move =
  (dx: number, dy: number) =>
  (shift: boolean): MapKeyAction => ({
    kind: "arrow",
    dx,
    dy,
    shift,
    edge: false,
  });

/** What can be bound to a key, in the order the dialog lists it. */
export const BINDABLE: readonly Bindable[] = [
  { id: "cursor.up", label: "Cursor up", action: move(0, -1) },
  { id: "cursor.down", label: "Cursor down", action: move(0, 1) },
  { id: "cursor.left", label: "Cursor left", action: move(-1, 0) },
  { id: "cursor.right", label: "Cursor right", action: move(1, 0) },
  { id: "cursor.upleft", label: "Cursor up and left", action: move(-1, -1) },
  { id: "cursor.upright", label: "Cursor up and right", action: move(1, -1) },
  {
    id: "cursor.downleft",
    label: "Cursor down and left",
    action: move(-1, 1),
  },
  {
    id: "cursor.downright",
    label: "Cursor down and right",
    action: move(1, 1),
  },
  {
    id: "cursor.pageup",
    label: "Cursor a screen up",
    action: (shift) => ({ kind: "page", by: -1, sideways: false, shift }),
  },
  {
    id: "cursor.pagedown",
    label: "Cursor a screen down",
    action: (shift) => ({ kind: "page", by: 1, sideways: false, shift }),
  },
  {
    id: "click",
    label: "Click at the cursor",
    action: () => ({ kind: "enter" }),
  },
  {
    id: "insert",
    label: "Insert the brush at the cursor",
    edits: true,
    action: () => ({ kind: "insert" }),
  },
  {
    id: "deletetop",
    label: "Delete the chosen (or top) object at the cursor",
    edits: true,
    action: () => ({ kind: "deleteTop" }),
  },
  {
    id: "delete",
    label: "Remove what is selected",
    edits: true,
    action: () => ({ kind: "deleteSelection" }),
  },
  {
    id: "selectnothing",
    label: "Select nothing",
    action: () => ({ kind: "selectNothing" }),
  },
  { id: "undo", label: "Undo", edits: true, action: () => ({ kind: "undo" }) },
  { id: "redo", label: "Redo", edits: true, action: () => ({ kind: "redo" }) },
  { id: "find", label: "Find", action: () => ({ kind: "find" }) },
  {
    id: "exit.next",
    label: "Next exit",
    action: () => ({ kind: "stepExit", by: 1 }),
  },
  {
    id: "exit.prev",
    label: "Previous exit",
    action: () => ({ kind: "stepExit", by: -1 }),
  },
  {
    id: "problem.next",
    label: "Next problem",
    action: () => ({ kind: "stepProblem", by: 1 }),
  },
  {
    id: "problem.prev",
    label: "Previous problem",
    action: () => ({ kind: "stepProblem", by: -1 }),
  },
  {
    id: "brush.bigger",
    label: "Bigger brush",
    edits: true,
    action: () => ({ kind: "brushSize", by: 1 }),
  },
  {
    id: "brush.smaller",
    label: "Smaller brush",
    edits: true,
    action: () => ({ kind: "brushSize", by: -1 }),
  },
  ...TOOLS.map((t): Bindable => ({
    id: `tool.${t.id}`,
    label: `Tool: ${t.label}`,
    edits: true,
    action: () => ({ kind: "tool", tool: t.id }),
  })),
];

const BY_ID = new Map(BINDABLE.map((b) => [b.id, b]));

/** Ready-made sets of bindings. */
export const PRESETS: readonly { id: string; label: string; keys: Keymap }[] = [
  { id: "none", label: "None (the built-in keys only)", keys: {} },
  {
    id: "gridarta",
    label: "Gridarta",
    // The numeric keypad moves the cursor (with Num Lock on or off: the
    // keys are told apart by where they are), 5 clicks, Insert puts the
    // brush down and Delete takes the top object off, as in Gridarta.
    keys: {
      Numpad8: "cursor.up",
      Numpad2: "cursor.down",
      Numpad4: "cursor.left",
      Numpad6: "cursor.right",
      Numpad7: "cursor.upleft",
      Numpad9: "cursor.upright",
      Numpad1: "cursor.downleft",
      Numpad3: "cursor.downright",
      Numpad5: "click",
      NumpadEnter: "click",
      Insert: "insert",
      Numpad0: "insert",
      Delete: "deletetop",
      NumpadDecimal: "deletetop",
    },
  },
];

/** The parts of a key press a chord is made from. */
export type ChordPress = Pick<
  KeyPress,
  "key" | "shiftKey" | "ctrlKey" | "metaKey" | "altKey"
> & { code: string };

/** Keys that are only modifiers: never bound on their own. */
const MODIFIERS = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph"]);

/**
 * The chord of a key press, or null for a modifier alone. Keys of the
 * numeric keypad go by where they are ("Numpad8"), so they are the same
 * with Num Lock on or off; others by what they type, letters upper case.
 * Shift is left out where it only changed what a key types ("?", "D").
 */
export function chordOf(e: ChordPress): Chord | null {
  if (MODIFIERS.has(e.key)) return null;
  const numpad = e.code.startsWith("Numpad");
  let key = numpad ? e.code : e.key;
  if (key === " ") key = "Space";
  else if (key.length === 1) key = key.toUpperCase();
  const typed = !numpad && e.key.length === 1 && !/[a-z]/i.test(e.key);
  const mods = [
    e.ctrlKey || e.metaKey ? "Ctrl" : "",
    e.altKey ? "Alt" : "",
    e.shiftKey && !typed ? "Shift" : "",
  ].filter(Boolean);
  return [...mods, key].join("+");
}

/** The chord with Shift taken off, or null when it has none. */
function withoutShift(c: Chord): Chord | null {
  const parts = c.split("+");
  const i = parts.indexOf("Shift");
  if (i < 0) return null;
  parts.splice(i, 1);
  return parts.join("+");
}

/** A keymap read from the settings: only chords bound to known actions. */
export function readKeymap(v: unknown): Keymap {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: Keymap = {};
  for (const [chord, id] of Object.entries(v as Record<string, unknown>))
    if (typeof id === "string" && BY_ID.has(id) && chord) out[chord] = id;
  return out;
}

/**
 * What a key press does by the user's bindings, or null when it is not
 * bound (the built-in keys then decide). A chord with Shift that is not
 * bound does what it does without Shift, with Shift held: Shift+Numpad6
 * grows the selection as Shift+Right does.
 */
export function boundAction(
  e: ChordPress & Pick<KeyPress, "defaultPrevented">,
  c: Pick<KeyContext, "inField" | "inDialog" | "readonly">,
  keys: Keymap,
): MapKeyAction | null {
  if (e.defaultPrevented || c.inField || c.inDialog) return null;
  const chord = chordOf(e);
  if (!chord) return null;
  let id: string | undefined = keys[chord];
  let shift = false;
  if (!id) {
    const plain = withoutShift(chord);
    id = plain ? keys[plain] : undefined;
    shift = !!id;
  }
  const b = id ? BY_ID.get(id) : undefined;
  if (!b || (b.edits && c.readonly)) return null;
  return b.action(shift);
}

/** The label of action `id`, for lists of the bindings. */
export function bindableLabel(id: string): string {
  return BY_ID.get(id)?.label ?? id;
}

/** The chords bound to each action, in the order they were bound. */
export function chordsByAction(keys: Keymap): Map<string, Chord[]> {
  const out = new Map<string, Chord[]>();
  for (const [chord, id] of Object.entries(keys))
    out.set(id, [...(out.get(id) ?? []), chord]);
  return out;
}

/** The name of the preset `keys` is exactly, if it is one. */
export function presetOf(keys: Keymap): string | null {
  const same = (a: Keymap, b: Keymap) =>
    Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([k, v]) => b[k] === v);
  return PRESETS.find((p) => same(p.keys, keys))?.id ?? null;
}
