// The keyboard shortcuts of what is on screen, for the `?` overview. Each
// view adds its groups while it is shown (`useShortcuts`), so the overview
// lists only the keys that work there.

import { untrack } from "svelte";

export interface ShortcutGroup {
  title: string;
  keys: [string, string][];
}

let next = 0;
const live = $state<{ id: number; groups: ShortcutGroup[] }[]>([]);

/** The groups of every view on screen, in the order the views began. */
export function currentShortcuts(): ShortcutGroup[] {
  return [...live].sort((a, b) => a.id - b.id).flatMap((e) => e.groups);
}

/**
 * Adds a view's shortcut groups while the component calling this is
 * shown. `groups` is re-read when what it reads changes; return an empty
 * list when the view's keys do not apply (an editor that is not active).
 */
export function useShortcuts(groups: () => ShortcutGroup[]) {
  // Fixed per view, so its groups keep their place when they change.
  const id = next++;
  $effect(() => {
    const g = groups();
    // Changing the list must not make this effect depend on it.
    untrack(() => live.push({ id, groups: g }));
    return () =>
      untrack(() => {
        const i = live.findIndex((e) => e.id === id);
        if (i >= 0) live.splice(i, 1);
      });
  });
}
