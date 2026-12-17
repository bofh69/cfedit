// The tiles a copy changed since it started: the map it started from is
// read from git when the changes are first shown, and compared with the
// map as it is now.

import { fileText, type MapView } from "./api";
import { MapDocument } from "./mapdoc";
import {
  changedTiles,
  headerChanged,
  tileTexts,
  type TileChange,
} from "./mapdiff";

/** Where a copy started: a file at a commit. */
export interface Origin {
  path: string;
  commit: string;
}

export class CopyChanges {
  #origin: () => Origin | null;
  #show: () => boolean;
  #view: () => MapView | null;
  /** The map the copy started from, once read. */
  #map = $state.raw<{
    key: string;
    view: MapView;
    tiles: Map<string, string>;
  } | null>(null);
  #error = $state<string | null>(null);

  /**
   * Must be made while a component starts, which reads the origin when
   * `show` first says so.
   */
  constructor(
    origin: () => Origin | null,
    show: () => boolean,
    view: () => MapView | null,
  ) {
    this.#origin = origin;
    this.#show = show;
    this.#view = view;
    $effect(() => {
      const o = this.#origin();
      const key = this.#key;
      if (!o || !key || !this.#show() || this.#map?.key === key) return;
      let live = true;
      this.#error = null;
      fileText(o.path, o.commit)
        .then((t) => {
          if (!live) return;
          const v = MapDocument.parse(t).view();
          this.#map = { key, view: v, tiles: tileTexts(v) };
        })
        .catch((e: Error) => live && (this.#error = e.message));
      return () => {
        live = false;
      };
    });
  }

  get #key(): string | null {
    const o = this.#origin();
    return o ? `${o.commit}:${o.path}` : null;
  }

  /** The map started from, while the changes are shown. */
  readonly shown = $derived.by(() => {
    const m = this.#map;
    return m && m.key === this.#key && this.#show() ? m : null;
  });

  /** The tiles changed, while they are shown. */
  readonly tiles = $derived.by((): TileChange[] => {
    const v = this.#view();
    return this.shown && v ? changedTiles(this.shown.tiles, tileTexts(v)) : [];
  });

  /** What the view menu says about the changes; undefined: none to show. */
  readonly summary = $derived.by((): string | undefined => {
    if (!this.#origin()) return undefined;
    if (this.#error) return `Changes not read: ${this.#error}`;
    const v = this.#view();
    if (!this.shown || !v) return "";
    const n = this.tiles.length;
    const head = headerChanged(this.shown.view, v);
    if (n === 0) return head ? "Map properties changed" : "No changes";
    return (
      `${n} tile${n === 1 ? "" : "s"} changed` +
      (head ? ", and the map properties" : "")
    );
  });
}
