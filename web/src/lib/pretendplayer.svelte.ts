// The pretend player NPC dialogues are tried with: one for every dialogue,
// so a quest can be followed from one NPC to the next, and remembered in
// the browser.

import { loadString, saveString } from "./storage";
import { newPlayer, type PretendPlayer } from "./talk";

const KEY = "crossfire-creator.pretendPlayer";

function load(): PretendPlayer {
  try {
    const saved = JSON.parse(loadString(KEY) ?? "null") as unknown;
    if (saved && typeof saved === "object")
      return { ...newPlayer(), ...(saved as Partial<PretendPlayer>) };
  } catch {
    // A broken one is forgotten.
  }
  return newPlayer();
}

export const pretend = $state<{ player: PretendPlayer }>({ player: load() });

$effect.root(() => {
  $effect(() => saveString(KEY, JSON.stringify(pretend.player)));
});

/** Starts again with a new player. */
export function resetPlayer() {
  pretend.player = newPlayer();
}
