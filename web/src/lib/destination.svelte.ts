// The tile copied as a destination for exits, shared by every map editor
// and viewer in the page (so it can be copied on one map and set on an
// exit on another), and kept over a reload.

import type { Destination } from "./exitlink";

const STORE = "crossfire-creator.destination";

function load(): Destination | null {
  try {
    const d = JSON.parse(sessionStorage.getItem(STORE) ?? "null") as unknown;
    return d && typeof d === "object" && "path" in d
      ? (d as Destination)
      : null;
  } catch {
    return null;
  }
}

export const destination = $state<{ value: Destination | null }>({
  value: load(),
});

/** Holds `d` as the destination, or lets go of it (`null`). */
export function holdDestination(d: Destination | null) {
  destination.value = d;
  try {
    if (d) sessionStorage.setItem(STORE, JSON.stringify(d));
    else sessionStorage.removeItem(STORE);
  } catch {
    // Not kept over a reload; fine.
  }
}
