// How maps are shown: zoom, floor smoothing, exits and neighbouring maps.
// The viewer and the editor each have their own, shared by the map view
// and the view menu. Zoom lasts while moving between maps; the rest is
// remembered in the browser.

export const ZOOM_MIN = 8;
export const ZOOM_MAX = 64;

export interface ViewSettings {
  /** Pixels per tile. */
  zoom: number;
  smoothing: boolean;
  showExits: boolean;
  /** How many tiles of the neighbouring maps to show; 0 hides them. */
  depth: number;
}

export type ViewKind = "view" | "edit";

function load(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // Storage can be blocked.
  }
}

function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not remembered; fine.
  }
}

function create(kind: ViewKind): ViewSettings {
  const depth = load(`cfedit.${kind}.neighbours`);
  const smoothing = load(`cfedit.${kind}.smoothing`);
  const state = $state<ViewSettings>({
    zoom: 32,
    smoothing: smoothing === null ? true : smoothing === "1",
    showExits: load(`cfedit.${kind}.showExits`) === "1",
    depth: depth !== null && /^\d+$/.test(depth) ? Number(depth) : 8,
  });
  $effect.root(() => {
    $effect(() =>
      save(`cfedit.${kind}.showExits`, state.showExits ? "1" : "0"),
    );
    $effect(() =>
      save(`cfedit.${kind}.smoothing`, state.smoothing ? "1" : "0"),
    );
    $effect(() => save(`cfedit.${kind}.neighbours`, String(state.depth)));
  });
  return state;
}

const all = new Map<ViewKind, ViewSettings>();

/** The settings for the viewer or the editor. */
export function viewSettings(kind: ViewKind): ViewSettings {
  let s = all.get(kind);
  if (!s) {
    s = create(kind);
    all.set(kind, s);
  }
  return s;
}
