// How maps are shown: zoom, floor smoothing, animation, exits, monster
// movement, neighbouring maps, the minimap and the layers hidden.
// The viewer and the editor each have their own, shared by the map view
// and the view menu. Zoom lasts while moving between maps; the rest is
// remembered in the browser.

import { LAYERS, type Layer } from "./faces";
import { loadString as load, saveString as save } from "./storage";

export const ZOOM_MIN = 8;
export const ZOOM_MAX = 64;

export interface ViewSettings {
  /** Pixels per tile. */
  zoom: number;
  smoothing: boolean;
  /** Play animated faces, as the game does. */
  animate: boolean;
  showExits: boolean;
  /** Show how monsters move with no enemy, and where generators spawn. */
  showMovement: boolean;
  /** Show it for the selected monsters and generators only. */
  movementSelected: boolean;
  /** How many tiles of the neighbouring maps to show; 0 hides them. */
  depth: number;
  /** Show a small picture of the whole map, when it does not fit the view. */
  minimap: boolean;
  /**
   * Where the minimap is: its distance in pixels from the view's right
   * and bottom edges (inside the scroll bars).
   */
  minimapAt: { right: number; bottom: number };
  /** Layers not drawn. */
  hidden: Layer[];
  /** In the editor: mark the tiles changed since the copy started. */
  showChanges: boolean;
}

export type ViewKind = "view" | "edit";

function create(kind: ViewKind): ViewSettings {
  const depth = load(`cfedit.${kind}.neighbours`);
  const smoothing = load(`cfedit.${kind}.smoothing`);
  const minimap = load(`cfedit.${kind}.minimap`);
  const at = /^(\d+),(\d+)$/.exec(load(`cfedit.${kind}.minimapAt`) ?? "");
  const hidden = (load(`cfedit.${kind}.hidden`) ?? "")
    .split(",")
    .filter((l): l is Layer => (LAYERS as readonly string[]).includes(l));
  const state = $state<ViewSettings>({
    zoom: 32,
    smoothing: smoothing === null ? true : smoothing === "1",
    animate: load(`cfedit.${kind}.animate`) === "1",
    showExits: load(`cfedit.${kind}.showExits`) === "1",
    showMovement: load(`cfedit.${kind}.showMovement`) === "1",
    movementSelected: load(`cfedit.${kind}.movementSelected`) === "1",
    depth: depth !== null && /^\d+$/.test(depth) ? Number(depth) : 8,
    minimap: minimap === null ? true : minimap === "1",
    minimapAt: at
      ? { right: Number(at[1]), bottom: Number(at[2]) }
      : { right: 8, bottom: 8 },
    hidden,
    showChanges: load(`cfedit.${kind}.showChanges`) === "1",
  });
  $effect.root(() => {
    $effect(() =>
      save(`cfedit.${kind}.showExits`, state.showExits ? "1" : "0"),
    );
    $effect(() =>
      save(`cfedit.${kind}.showMovement`, state.showMovement ? "1" : "0"),
    );
    $effect(() =>
      save(
        `cfedit.${kind}.movementSelected`,
        state.movementSelected ? "1" : "0",
      ),
    );
    $effect(() =>
      save(`cfedit.${kind}.smoothing`, state.smoothing ? "1" : "0"),
    );
    $effect(() => save(`cfedit.${kind}.minimap`, state.minimap ? "1" : "0"));
    $effect(() => save(`cfedit.${kind}.animate`, state.animate ? "1" : "0"));
    $effect(() =>
      save(
        `cfedit.${kind}.minimapAt`,
        `${Math.round(state.minimapAt.right)},${Math.round(state.minimapAt.bottom)}`,
      ),
    );
    $effect(() => save(`cfedit.${kind}.neighbours`, String(state.depth)));
    $effect(() => save(`cfedit.${kind}.hidden`, state.hidden.join(",")));
    $effect(() =>
      save(`cfedit.${kind}.showChanges`, state.showChanges ? "1" : "0"),
    );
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
