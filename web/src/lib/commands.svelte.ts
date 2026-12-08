// The commands of what is on screen, for the Ctrl+K palette. Each view
// adds its commands while it is shown (`useCommands`), as the `?` overview
// does with its keys (shortcuts.svelte.ts). A view in a tab that is not
// in front adds none.

import { tabContext } from "./tabs.svelte";

export interface Command {
  /** What it does, as the palette lists it: "Undo", "Tool: Paint". */
  label: string;
  /** What it is, shown beside it and searched too: "Map editor", "Arch". */
  group: string;
  /** Its shortcut, if it has one. */
  keys?: string;
  /** Listed only when the search has text (arches: too many otherwise). */
  searchOnly?: boolean;
  /** Made from the text typed ("Go to tile 10, 10"): listed whatever it is. */
  typed?: boolean;
  run: () => void;
}

/** Commands made from what is typed, such as "12, 4" for a tile. */
export type CommandsFor = (query: string) => Command[];

let next = 0;
/** Each shown view's commands; read when the palette searches. */
const live = new Map<
  number,
  { commands: () => Command[]; typed?: CommandsFor }
>();

/** Every view's commands, in the order the views began. */
export function currentCommands(query: string): Command[] {
  const views = [...live.entries()].sort(([a], [b]) => a - b).map(([, v]) => v);
  return [
    ...views.flatMap((v) =>
      (v.typed?.(query) ?? []).map((c) => ({ ...c, typed: true })),
    ),
    ...views.flatMap((v) => v.commands()),
  ];
}

/**
 * Adds a view's commands while the component calling this is shown.
 * `commands` is called when the palette searches, so it may build many;
 * return none when they do not apply (an editor that is not active).
 * `typed` makes commands from the text typed; they are listed first,
 * whatever the text.
 */
export function useCommands(commands: () => Command[], typed?: CommandsFor) {
  const id = next++;
  const tab = tabContext();
  $effect(() => {
    live.set(id, {
      commands: () => (tab.active() ? commands() : []),
      typed: typed && ((q) => (tab.active() ? typed(q) : [])),
    });
    return () => live.delete(id);
  });
}
