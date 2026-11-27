// The keyboard shortcuts of what is on screen, for the `?` overview. Each
// view adds its groups while it is shown (`useShortcuts`), so the overview
// lists only the keys that work there.

export interface ShortcutGroup {
  title: string;
  keys: [string, string][];
}

let next = 0;
/**
 * Each shown view's groups, as a function read when the overview opens.
 * Not reactive state: nothing needs to follow it, and changing state from
 * effects as views come and go lost entries.
 */
const live = new Map<number, () => ShortcutGroup[]>();

/** The groups of every view on screen, in the order the views began. */
export function currentShortcuts(): ShortcutGroup[] {
  return [...live.entries()]
    .sort(([a], [b]) => a - b)
    .flatMap(([, groups]) => groups());
}

/**
 * Adds a view's shortcut groups while the component calling this is
 * shown. `groups` is called when the overview opens; return an empty list
 * when the view's keys do not apply (an editor that is not active).
 */
export function useShortcuts(groups: () => ShortcutGroup[]) {
  // Fixed per view, so its groups keep their place.
  const id = next++;
  $effect(() => {
    live.set(id, groups);
    return () => live.delete(id);
  });
}
