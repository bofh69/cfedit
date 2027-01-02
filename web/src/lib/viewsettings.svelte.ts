// How maps are shown: zoom, floor smoothing, animation, exits, monster
// movement, the grid, the light, neighbouring maps, the minimap, the
// layers hidden and whether objects invisible in the game are drawn.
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
  /** Draw lines between the tiles of the focused map. */
  grid: boolean;
  /** Shade each tile by how dark it is in the game. */
  showLight: boolean;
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
  /** Draw the objects players can't see in the game (`invisible`). */
  showInvisible: boolean;
  /** In the editor: mark the tiles changed since the copy started. */
  showChanges: boolean;
}

export type ViewKind = "view" | "edit";

function create(kind: ViewKind): ViewSettings {
  const depth = load(`crossfire-creator.${kind}.neighbours`);
  const smoothing = load(`crossfire-creator.${kind}.smoothing`);
  const minimap = load(`crossfire-creator.${kind}.minimap`);
  const at = /^(\d+),(\d+)$/.exec(
    load(`crossfire-creator.${kind}.minimapAt`) ?? "",
  );
  const hidden = (load(`crossfire-creator.${kind}.hidden`) ?? "")
    .split(",")
    .filter((l): l is Layer => (LAYERS as readonly string[]).includes(l));
  const state = $state<ViewSettings>({
    zoom: 32,
    smoothing: smoothing === null ? true : smoothing === "1",
    animate: load(`crossfire-creator.${kind}.animate`) === "1",
    showExits: load(`crossfire-creator.${kind}.showExits`) === "1",
    grid: load(`crossfire-creator.${kind}.grid`) === "1",
    showLight: load(`crossfire-creator.${kind}.showLight`) === "1",
    showMovement: load(`crossfire-creator.${kind}.showMovement`) === "1",
    movementSelected:
      load(`crossfire-creator.${kind}.movementSelected`) === "1",
    depth: depth !== null && /^\d+$/.test(depth) ? Number(depth) : 8,
    minimap: minimap === null ? true : minimap === "1",
    minimapAt: at
      ? { right: Number(at[1]), bottom: Number(at[2]) }
      : { right: 8, bottom: 8 },
    hidden,
    showInvisible: load(`crossfire-creator.${kind}.showInvisible`) !== "0",
    showChanges: load(`crossfire-creator.${kind}.showChanges`) === "1",
  });
  $effect.root(() => {
    $effect(() =>
      save(`crossfire-creator.${kind}.showExits`, state.showExits ? "1" : "0"),
    );
    $effect(() =>
      save(`crossfire-creator.${kind}.grid`, state.grid ? "1" : "0"),
    );
    $effect(() =>
      save(`crossfire-creator.${kind}.showLight`, state.showLight ? "1" : "0"),
    );
    $effect(() =>
      save(
        `crossfire-creator.${kind}.showMovement`,
        state.showMovement ? "1" : "0",
      ),
    );
    $effect(() =>
      save(
        `crossfire-creator.${kind}.movementSelected`,
        state.movementSelected ? "1" : "0",
      ),
    );
    $effect(() =>
      save(`crossfire-creator.${kind}.smoothing`, state.smoothing ? "1" : "0"),
    );
    $effect(() =>
      save(`crossfire-creator.${kind}.minimap`, state.minimap ? "1" : "0"),
    );
    $effect(() =>
      save(`crossfire-creator.${kind}.animate`, state.animate ? "1" : "0"),
    );
    $effect(() =>
      save(
        `crossfire-creator.${kind}.minimapAt`,
        `${Math.round(state.minimapAt.right)},${Math.round(state.minimapAt.bottom)}`,
      ),
    );
    $effect(() =>
      save(`crossfire-creator.${kind}.neighbours`, String(state.depth)),
    );
    $effect(() =>
      save(`crossfire-creator.${kind}.hidden`, state.hidden.join(",")),
    );
    $effect(() =>
      save(
        `crossfire-creator.${kind}.showInvisible`,
        state.showInvisible ? "1" : "0",
      ),
    );
    $effect(() =>
      save(
        `crossfire-creator.${kind}.showChanges`,
        state.showChanges ? "1" : "0",
      ),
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
