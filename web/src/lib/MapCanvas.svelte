<script lang="ts" module>
  import { tileKey, parseTileKey } from "./tilekey";
  /**
   * The map left by following an exit or a neighbouring map, and when:
   * the next map shown (by this view or the one that replaces it) takes
   * the keyboard focus, so + and - and the arrow keys work on it at once.
   */
  let leaving: {
    path: string | undefined;
    map: object;
    at: number;
  } | null = null;

  /**
   * Set when moving to a neighbouring map: the tile moved to and where it
   * was in the view, so the new map can be scrolled to keep it there.
   */
  let arrival: {
    path: string;
    x: number;
    y: number;
    px: number;
    py: number;
  } | null = null;
</script>

<script lang="ts">
  import { tick, untrack } from "svelte";
  import { HANDOFF_MS, handoff, liveView, type Live } from "./mapview.svelte";
  import ViewMenu from "./ViewMenu.svelte";
  import { lightLevels } from "./light";
  import PaneTab from "./PaneTab.svelte";
  import ObjectPanel from "./ObjectPanel.svelte";
  import { locateTile } from "./tilecoord";
  import InventoryBox from "./InventoryBox.svelte";
  import { objectOfView, type MapObject } from "./mapdoc";
  import { useCommands } from "./commands.svelte";
  import { useShortcuts } from "./shortcuts.svelte";
  import { inDialog, onButton } from "./keys";
  import { viewSettings, ZOOM_MAX, ZOOM_MIN } from "./viewsettings.svelte";
  import {
    faceIndex,
    faceUrl,
    type ArchIndex,
    type FaceIndex,
    type MapView,
    type ObjectView,
  } from "./api";
  import { animationOf, frameAt, TICK, type Animated } from "./animate";
  import {
    FaceCache,
    objectImages,
    isFloor,
    isMultiPart,
    layerOf,
    isInvisible,
    objectFace,
    smoothLevel,
  } from "./faces";
  import type { Rect } from "./editor";
  import {
    EXIT,
    TELEPORTER,
    exitsOn,
    objectType,
    type Exit,
    type Link,
  } from "./exits";
  import { randomText } from "./overview";
  import { CHANGE_COLOUR, CHANGE_TEXT, type TileChange } from "./mapdiff";
  import { tabContext } from "./tabs.svelte";
  import { monsterMovement } from "./monsters";
  import {
    fileExists,
    isTiled,
    loadNeighbours,
    margins,
    place,
    type Neighbour,
    type Placed,
  } from "./neighbours";
  import {
    DEFAULT_SMOOTH_FACE,
    smoothOverlays,
    type SmoothGrid,
  } from "./smooth";
  import {
    archColour,
    lineTiles,
    outOfBounds,
    tileStacks,
    coverLookup,
    type TileEvent,
  } from "./tiles";

  let {
    map,
    index,
    onpointer,
    selection = null,
    ghost = null,
    inspector = true,
    objectOf,
    fill = false,
    heading = true,
    controls = true,
    cursor = "default",
    onhover,
    path,
    focus = null,
    onfollow,
    followExits,
    onexitnotfollowed,
    settings = "view",
    commit,
    overlay = [],
    marks = [],
    problems = [],
    changes = [],
    keyTile = null,
    label,
    ondestination,
  }: {
    map: MapView;
    index: ArchIndex | null;
    /** Called on press, on moving to another tile while pressed, and on release. */
    onpointer?: (e: TileEvent) => void;
    /** Selected tiles to outline. */
    selection?: Rect | null;
    /** Where a selection being moved would go, outlined dashed. */
    ghost?: Rect | null;
    /** Show the built-in tile list on hover. */
    inspector?: boolean;
    /** The object, with all its lines, behind a view of the map's; without
     * it the inspector rebuilds it from the view. */
    objectOf?: (o: ObjectView) => MapObject | undefined;
    /** As tall as the place it is in (a flex column), not 75% of the window. */
    fill?: boolean;
    /** Show the map's name and size above it (the page may show them). */
    heading?: boolean;
    /** Show the view menu above the map (the page may show it elsewhere). */
    controls?: boolean;
    cursor?: string;
    /** Called with the tile under the pointer, or `null`. */
    onhover?: (tile: { x: number; y: number } | null) => void;
    /** The map's path, to work out where exits lead. */
    path?: string;
    /** A tile to point out and scroll to, such as an exit's destination. */
    focus?: { x: number; y: number } | null;
    /**
     * In the viewer: offers to copy the inspected tile as a destination
     * for exits, with the arch of the top exit on it.
     */
    ondestination?: (t: { x: number; y: number; arch?: string }) => void;
    /** Called to follow an exit to another map. */
    onfollow?: (exit: Extract<Exit, { kind: "map" }>) => void;
    /**
     * Whether double-clicking an exit follows it. Default: in the viewer
     * (no `onpointer`); the editor turns it on for its Select tool, where
     * the clicks do nothing else.
     */
    followExits?: boolean;
    /**
     * Called when an exit is double-clicked while `followExits` is off,
     * to say why nothing happened.
     */
    onexitnotfollowed?: () => void;
    /**
     * Which saved view settings to use, so the viewer and the editor
     * each remember their own.
     */
    settings?: "view" | "edit";
    /** The commit the map was read at, to show its neighbours as they were. */
    commit?: string;
    /** Tiles painted with a content type, in the type's colour, or locked. */
    overlay?: { x: number; y: number; colour?: string; locked?: boolean }[];
    /** Tiles to point out as a problem, such as cells generation could not fill. */
    marks?: { x: number; y: number }[];
    /**
     * Tiles with problems found by the checks: a corner mark (red for an
     * error, orange for a warning), and `text` as the tile's tooltip.
     */
    problems?: { x: number; y: number; error: boolean; text: string }[];
    /**
     * Tiles that differ from the version the copy started from, framed
     * green (filled), red (emptied) or blue (changed).
     */
    changes?: TileChange[];
    /** The keyboard's tile cursor: outlined, and kept in view. */
    keyTile?: { x: number; y: number } | null;
    /** What a screen reader says for the map, which can take focus. */
    label?: string;
  } = $props();
  const inTab = tabContext();

  // Zoom, smoothing, exits and neighbours, shared with the view menu.
  // svelte-ignore state_referenced_locally
  const vs = viewSettings(settings);
  let scroller: HTMLDivElement | undefined = $state();
  /** The element as big as the whole drawing, which the view scrolls over. */
  let area: HTMLDivElement | undefined = $state();
  // The visible part of the drawing. Only that is drawn, so big maps and
  // high zoom levels cost no more than what fits in the view.
  let scrollX = $state(0);
  let scrollY = $state(0);
  let viewW = $state(0);
  let viewH = $state(0);
  /**
   * The tile clicked in a read-only view; the tile list keeps showing it
   * while the pointer moves away, so its links can be clicked.
   */
  let pinned = $state<{ x: number; y: number } | null>(null);

  let hover = $state.raw<{ x: number; y: number; stack: ObjectView[] } | null>(
    null,
  );
  let canvas: HTMLCanvasElement | undefined = $state();
  // Bumped when an image finishes loading, to redraw.
  let loaded = $state(0);

  const stacks = $derived(tileStacks(map));
  /** Each tile's darkness, 0 as light as it can be, 1 as dark; when shown. */
  const light = $derived(vs.showLight ? lightLevels(map, index) : null);
  /** What covers a tile: its own objects and any big object's parts. */
  const covering = $derived(coverLookup(map, stacks, index));
  const stackAt = (t: { x: number; y: number }) => covering(t.x, t.y);
  const exitsAt = (t: { x: number; y: number }) =>
    exitsOn(stackAt(t), index, path, map);
  /** Exits by their own tile only: one marker per exit, however big. */
  const ownExitsAt = (t: { x: number; y: number }) =>
    exitsOn(stacks[t.y * map.width + t.x] ?? [], index, path, map);

  /** How monsters move and generators spawn, while that is shown. */
  const movement = $derived.by(() => {
    if (!vs.showMovement) return null;
    if (!vs.movementSelected) return monsterMovement(map, index);
    // Only what is selected: in the editor the selection, in the viewer
    // the tile clicked.
    const sel =
      selection ??
      (pinned && !onpointer
        ? { x0: pinned.x, y0: pinned.y, x1: pinned.x, y1: pinned.y }
        : null);
    if (!sel) return monsterMovement(map, index, () => false);
    const inside = (x: number, y: number) =>
      sel.tiles
        ? sel.tiles.has(tileKey(x, y))
        : x >= sel.x0 && x <= sel.x1 && y >= sel.y0 && y <= sel.y1;
    return monsterMovement(
      map,
      index,
      (o, parts) =>
        (!sel.objects || (o.id !== undefined && sel.objects.has(o.id))) &&
        parts.some(([dx, dy]) => inside(o.x + dx, o.y + dy)),
    );
  });

  /** The tile whose exits are drawn: the pinned one, else the hovered one. */
  const active = $derived(
    pinned ?? (hover ? { x: hover.x, y: hover.y } : null),
  );
  const shown = $derived(active ? { ...active, stack: stackAt(active) } : null);

  // ── The object chosen in the inspector ─────────────────────────────
  /** Which object of the inspected tile is chosen, counted from the top,
   * and which item in it (as a path of indexes; empty for the object). */
  let chosenAt = $state(0);
  let itemPath = $state<number[]>([]);
  // Another tile starts with its top object.
  const shownKey = $derived(shown ? tileKey(shown.x, shown.y) : "");
  $effect(() => {
    void shownKey;
    chosenAt = 0;
    itemPath = [];
  });
  const chosenView = $derived(
    shown ? shown.stack[shown.stack.length - 1 - chosenAt] : undefined,
  );
  const chosen = $derived(
    chosenView ? (objectOf?.(chosenView) ?? objectOfView(chosenView)) : null,
  );
  const chosenTarget = $derived(chosen?.at(itemPath) ?? chosen);
  const trail = $derived(
    chosen
      ? itemPath.map((_, i) => ({
          path: itemPath.slice(0, i + 1),
          arch: chosen.at(itemPath.slice(0, i + 1))?.arch ?? "?",
        }))
      : [],
  );
  function choose(i: number) {
    chosenAt = i;
    itemPath = [];
  }
  const nothing = () => {};
  function archThumb(arch: string): string | null {
    return thumb({ arch, x: 0, y: 0, attrs: [] });
  }

  /**
   * Same-map links to draw, and tiles with exits to other maps, as JSON:
   * a string only changes when the links do, so moving the pointer over
   * tiles without exits does not redraw the map.
   */
  const linksJson = $derived.by(() => {
    const here: Link[] = [];
    // `path` is the map an exit leads to; exits without one (random maps,
    // paths outside the repository) lead to no map here.
    const away: { x: number; y: number; path?: string; random?: boolean }[] =
      [];
    const add = (
      t: { x: number; y: number },
      find: typeof exitsAt = ownExitsAt,
    ) => {
      for (const { exit } of find(t)) {
        if (exit.kind === "here") here.push({ from: t, to: exit });
        else if (exit.kind === "map") away.push({ ...t, path: exit.path });
        // A random map is made when used: fine without a map, but the map
        // it ends at must exist.
        else if (exit.kind === "random")
          away.push({ ...t, path: exit.final, random: true });
        else away.push(t);
      }
    };
    if (vs.showExits) {
      for (let y = 0; y < map.height; y++)
        for (let x = 0; x < map.width; x++) add({ x, y });
    } else if (active) add(active, exitsAt);
    return JSON.stringify({ here, away });
  });

  /** Whether the maps exits lead to exist, filled in as checks finish. */
  let exists = $state<Record<string, boolean>>({});
  $effect(() => {
    const { away } = JSON.parse(linksJson) as { away: { path?: string }[] };
    for (const { path: p } of away) {
      if (!p || untrack(() => p in exists)) continue;
      void fileExists(p).then((ok) => (exists = { ...exists, [p]: ok }));
    }
  });

  // ── Neighbouring maps ─────────────────────────────────────────────
  let neighbours = $state.raw<Neighbour[]>([]);
  /** The `neighboursKey` the neighbours were loaded for. */
  let neighboursFor = $state<string | null>(null);
  const tiled = $derived(isTiled(map));
  /** Changes only when the map's tile paths do, not on every edit. */
  const neighboursKey = $derived(
    JSON.stringify([
      path,
      commit,
      map.header.filter(([k]) => k.startsWith("tile_path_")),
    ]),
  );
  $effect(() => {
    void neighboursKey;
    if (vs.depth === 0 || !path || !tiled) {
      neighbours = [];
      return;
    }
    let live = true;
    const m = untrack(() => map);
    const key = neighboursKey;
    void loadNeighbours(path, m, commit).then((n) => {
      if (!live) return;
      neighbours = n;
      neighboursFor = key;
    });
    return () => {
      live = false;
    };
  });
  const placed = $derived(vs.depth > 0 ? place(map, neighbours) : []);
  const margin = $derived(margins(placed, vs.depth));
  const layers = $derived(
    placed.flatMap((p) => {
      if (!p.map) return [];
      const st = tileStacks(p.map);
      return [{ ...p, map: p.map, stacks: st, grid: gridOf(p.map, st) }];
    }),
  );
  /** The neighbour tile under the pointer, if any. */
  let hoverNb = $state<{ p: Placed; x: number; y: number } | null>(null);

  /** The map tile under a point of the canvas, relative to the focused map. */
  function pointAt(e: MouseEvent): { x: number; y: number } {
    if (!area) return { x: -1, y: -1 };
    const rect = area.getBoundingClientRect();
    return {
      x: Math.floor((e.clientX - rect.left) / vs.zoom) - margin.left,
      y: Math.floor((e.clientY - rect.top) / vs.zoom) - margin.top,
    };
  }

  function neighbourAt(t: {
    x: number;
    y: number;
  }): { p: Placed; x: number; y: number } | null {
    for (const p of placed) {
      const x = t.x - p.ox;
      const y = t.y - p.oy;
      if (x >= 0 && y >= 0 && x < p.width && y < p.height) return { p, x, y };
    }
    return null;
  }

  /** Moves to a neighbouring map, keeping the tile where it is on screen. */
  function enter(nb: { p: Placed; x: number; y: number }, e: MouseEvent) {
    if (!nb.p.map || !onfollow || !scroller) return;
    const box = scroller.getBoundingClientRect();
    arrival = {
      path: nb.p.path,
      x: nb.x,
      y: nb.y,
      px: e.clientX - box.left,
      py: e.clientY - box.top,
    };
    leaving = { path, map, at: Date.now() };
    onfollow({ kind: "map", path: nb.p.path, x: nb.x, y: nb.y });
  }

  // The map reached by following an exit or a neighbour takes the focus.
  $effect(() => {
    const m = map;
    const c = canvas;
    // Once the new map is here; not when the move was called off (asked
    // to save first, say).
    if (!c || !leaving || leaving.path === path || leaving.map === m) return;
    const fresh = Date.now() - leaving.at < 30_000;
    leaving = null;
    if (!fresh) return;
    c.focus({ preventScroll: true });
  });

  /**
   * A tile to scroll to once the neighbours are in place (scrolling
   * earlier would be cut short by the smaller canvas), and where in the
   * view it goes; `null` there means the middle.
   */
  let scrollTarget = $state<{
    x: number;
    y: number;
    px: number | null;
    py: number | null;
  } | null>(null);
  const settled = $derived(
    vs.depth === 0 || !path || !tiled || neighboursFor === neighboursKey,
  );

  // Point out the focused tile: pin it and scroll it into the middle, or
  // where it was when it was reached from a neighbouring map.
  $effect(() => {
    const f = focus;
    if (!f) return;
    pinned = { x: f.x, y: f.y };
    const a = untrack(() => arrival);
    arrival = null;
    const kept =
      a && a.path === untrack(() => path) && a.x === f.x && a.y === f.y;
    scrollTarget = {
      x: f.x,
      y: f.y,
      px: kept ? a.px : null,
      py: kept ? a.py : null,
    };
  });

  /** Scrolls so the middle of tile `t` is at (px, py) in the view. */
  function scrollTileTo(t: { x: number; y: number }, px: number, py: number) {
    if (!scroller) return;
    scroller.scrollLeft = (margin.left + t.x + 0.5) * vs.zoom - px;
    scroller.scrollTop = (margin.top + t.y + 0.5) * vs.zoom - py;
  }

  /**
   * The part of the map's view that is on the screen, from the view's
   * top left corner: the view can be taller than the window, or partly
   * scrolled out of the page. When too little of it shows to see a tile
   * round the one wanted, the page is scrolled to the view first.
   */
  function seen(): {
    left: number;
    top: number;
    width: number;
    height: number;
  } {
    const el = scroller!;
    // Hidden (a tab behind another): the whole view.
    if (!el.offsetParent)
      return {
        left: 0,
        top: 0,
        width: el.clientWidth,
        height: el.clientHeight,
      };
    const part = () => {
      const r = el.getBoundingClientRect();
      const x0 = r.left + el.clientLeft;
      const y0 = r.top + el.clientTop;
      let left = x0;
      let top = y0;
      let right = x0 + el.clientWidth;
      let bottom = y0 + el.clientHeight;
      right = Math.min(right, window.innerWidth);
      bottom = Math.min(bottom, window.innerHeight);
      left = Math.max(left, 0);
      top = Math.max(top, 0);
      // Clipped by the page's own scrolling boxes too.
      for (let p = el.parentElement; p; p = p.parentElement) {
        const o = getComputedStyle(p).overflowY;
        if (o !== "auto" && o !== "scroll" && o !== "hidden") continue;
        const b = p.getBoundingClientRect();
        left = Math.max(left, b.left);
        top = Math.max(top, b.top);
        right = Math.min(right, b.left + p.clientWidth);
        bottom = Math.min(bottom, b.top + p.clientHeight);
      }
      return {
        left: left - x0,
        top: top - y0,
        width: right - left,
        height: bottom - top,
      };
    };
    let v = part();
    const need = 3 * vs.zoom;
    if (v.width < need || v.height < need) {
      el.scrollIntoView({ block: "start", inline: "nearest" });
      v = part();
    }
    if (v.width <= 0 || v.height <= 0)
      return {
        left: 0,
        top: 0,
        width: el.clientWidth,
        height: el.clientHeight,
      };
    return v;
  }

  /** Scrolls tile `t` to the middle of the part of the view on screen. */
  function centreOn(t: { x: number; y: number }) {
    if (!scroller) return;
    const v = seen();
    scrollTileTo(t, v.left + v.width / 2, v.top + v.height / 2);
  }

  $effect(() => {
    const t = scrollTarget;
    // In a tab behind another, once it is in front: hidden, it cannot scroll.
    if (!t || !settled || !canvas || !inTab.active()) return;
    void margin;
    // Once the drawing area has its new size.
    void tick().then(() => {
      if (!scroller) return;
      if (t.px === null || t.py === null) centreOn(t);
      else scrollTileTo(t, t.px, t.py);
    });
    scrollTarget = null;
  });

  // Another view of this map handed over the part of it in view.
  /** The hand-off this view has taken. */
  let handedTo: object | null = null;
  const thisView: Live = {
    path: () => path,
    active: () => inTab.active(),
    spot: () =>
      scroller
        ? {
            tx: scroller.scrollLeft / vs.zoom - margin.left,
            ty: scroller.scrollTop / vs.zoom - margin.top,
          }
        : null,
  };
  $effect(() => liveView(thisView));
  $effect(() => {
    const h = handoff.v;
    if (
      !h ||
      h.path !== path ||
      h.from === thisView ||
      h === handedTo ||
      Date.now() - h.at > HANDOFF_MS ||
      !settled ||
      !canvas ||
      !inTab.active()
    )
      return;
    handedTo = h;
    void margin;
    void tick().then(() => {
      if (!scroller) return;
      scroller.scrollLeft = (margin.left + h.tx) * vs.zoom;
      scroller.scrollTop = (margin.top + h.ty) * vs.zoom;
    });
  });

  // Keep the keyboard's cursor in view, with a tile to spare round it.
  $effect(() => {
    const t = keyTile;
    if (!t || !scroller) return;
    void vs.zoom;
    untrack(() => reveal(t));
  });

  /**
   * How far Page Up and Page Down move the cursor: the tiles in view,
   * less one so that a tile of the last screen stays in view.
   */
  export function screenTiles(): { w: number; h: number } {
    const s = vs.zoom;
    return {
      w: Math.max(1, Math.floor((scroller?.clientWidth ?? 0) / s) - 1),
      h: Math.max(1, Math.floor((scroller?.clientHeight ?? 0) / s) - 1),
    };
  }

  /**
   * Where the keyboard's cursor (or, in the viewer, the inspected tile) is
   * and what is on it, top first, for a screen reader.
   */
  const spoken = $derived.by(() => {
    const t = keyTile ?? (onpointer ? null : pinned);
    if (!t || !label) return "";
    const names = [...stackAt(t)].reverse().map((o) => {
      const name = o.attrs.find(([k]) => k === "name")?.[1];
      return name ? `${o.arch} “${name}”` : o.arch;
    });
    const notes = tileNotes(t);
    return (
      `Tile ${t.x}, ${t.y}: ${names.length ? names.join(", ") : "empty"}` +
      (notes ? `. ${notes}` : "")
    );
  });

  /** What the checks and the changes say about tile `t`, if anything. */
  function tileNotes(t: { x: number; y: number }): string | undefined {
    const at = (p: { x: number; y: number }) => p.x === t.x && p.y === t.y;
    const change = changes.find(at);
    const notes = [
      problems.find(at)?.text,
      change && CHANGE_TEXT[change.kind],
    ].filter(Boolean);
    return notes.length ? notes.join(". ") : undefined;
  }

  /** In the viewer: inspects tile `t`, shows it and focuses the map. */
  export function inspect(t: { x: number; y: number }) {
    pinned = t;
    reveal(t);
    canvas?.focus();
  }

  /** The tile pinned in the viewer's inspector, with its top exit's arch. */
  export function inspected(): { x: number; y: number; arch?: string } | null {
    if (!pinned) return null;
    const t = pinned;
    const arch = stackAt(t)
      .filter(
        (o) =>
          o.x === t.x &&
          o.y === t.y &&
          [EXIT, TELEPORTER].includes(objectType(o, index)),
      )
      .at(-1)?.arch;
    return arch ? { ...pinned, arch } : { ...pinned };
  }

  /** Moves keyboard focus to the map. */
  export function focusMap(preventScroll = false) {
    canvas?.focus({ preventScroll });
  }

  /**
   * Follows the top exit on tile `t`, as double-clicking it does; false
   * when there is none.
   */
  export function followAt(t: { x: number; y: number }): boolean {
    const exits = exitsAt(t);
    if (exits.length === 0) return false;
    follow(exits.at(-1)!.exit);
    return true;
  }

  /** Follows an exit: on this map, points out where it leads. */
  function follow(exit: Exit) {
    if (exit.kind === "here") {
      pinned = { x: exit.x, y: exit.y };
      centreOn(exit);
    } else if (exit.kind === "map" && onfollow) {
      leaving = { path, map, at: Date.now() };
      onfollow(exit);
    } else if (exit.kind === "random" && exit.final && onfollow) {
      // The random levels are made in the game; go to where they end.
      leaving = { path, map, at: Date.now() };
      onfollow({ kind: "map", path: exit.final });
    }
  }

  /** Zooms by `step`, keeping the point (px, py) of the view still. */
  function zoomBy(step: number, px: number, py: number) {
    const el = scroller;
    if (!el) return;
    const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, vs.zoom + step));
    if (next === vs.zoom) return;
    const mx = (el.scrollLeft + px) / vs.zoom;
    const my = (el.scrollTop + py) / vs.zoom;
    vs.zoom = next;
    // Once the drawing area has its new size.
    void tick().then(() => {
      el.scrollLeft = mx * next - px;
      el.scrollTop = my * next - py;
    });
  }

  /**
   * Keys on the focused map, in the viewer: the arrow keys move the
   * inspected tile. (+ and - are in `onwindowkey`, to work from buttons
   * too.)
   */
  function onkeydown(e: KeyboardEvent) {
    const el = scroller;
    if (!el || e.metaKey) return;
    const page = e.key === "PageUp" || e.key === "PageDown";
    if (e.altKey && !page) return;
    const sc = screenTiles();
    // Page Up and Down move a screen; with Alt, left and right.
    const d = page
      ? e.altKey
        ? [e.key === "PageUp" ? -sc.w : sc.w, 0]
        : [0, e.key === "PageUp" ? -sc.h : sc.h]
      : {
          ArrowLeft: [-1, 0],
          ArrowRight: [1, 0],
          ArrowUp: [0, -1],
          ArrowDown: [0, 1],
        }[e.key];
    if (onpointer || (e.ctrlKey && (!d || page))) return;
    // The viewer: the arrow keys move the inspected tile, which is kept in
    // view; Enter follows an exit on it, Escape lets it go.
    if (d) {
      e.preventDefault();
      const from = pinned ?? (hover ? { x: hover.x, y: hover.y } : null);
      const far = e.ctrlKey ? Math.max(map.width, map.height) : 1;
      const to = from
        ? {
            x: Math.max(0, Math.min(map.width - 1, from.x + d[0]! * far)),
            y: Math.max(0, Math.min(map.height - 1, from.y + d[1]! * far)),
          }
        : firstTile();
      pinned = to;
      reveal(to);
    } else if (e.key === "Enter" && pinned) {
      const exits = exitsAt(pinned);
      if (exits.length > 0) {
        e.preventDefault();
        follow(exits.at(-1)!.exit);
      }
    } else if (e.key === "Escape" && pinned) {
      e.preventDefault();
      pinned = null;
    }
  }

  /** Where the keyboard starts: the top left tile in view. */
  function firstTile(): { x: number; y: number } {
    const el = scroller;
    const s = vs.zoom;
    const x = el ? Math.ceil(el.scrollLeft / s) - margin.left : 0;
    const y = el ? Math.ceil(el.scrollTop / s) - margin.top : 0;
    return {
      x: Math.max(0, Math.min(map.width - 1, x)),
      y: Math.max(0, Math.min(map.height - 1, y)),
    };
  }

  /** Scrolls just enough to show tile `t`, with a tile to spare round it. */
  function reveal(t: { x: number; y: number }) {
    const el = scroller;
    if (!el) return;
    const s = vs.zoom;
    const x = (margin.left + t.x) * s;
    const y = (margin.top + t.y) * s;
    // Into the part of the view on screen, not just the view.
    const v = seen();
    const left = el.scrollLeft + v.left;
    const top = el.scrollTop + v.top;
    if (x - s < left) el.scrollLeft = x - s - v.left;
    else if (x + 2 * s > left + v.width)
      el.scrollLeft = x + 2 * s - v.width - v.left;
    if (y - s < top) el.scrollTop = y - s - v.top;
    else if (y + 2 * s > top + v.height)
      el.scrollTop = y + 2 * s - v.height - v.top;
  }

  // Ctrl+wheel (and pinch on touchpads) zooms the map instead of the page,
  // keeping the point under the pointer still. Svelte's onwheel is
  // passive, so it could not stop the page zoom.
  $effect(() => {
    const el = scroller;
    if (!el) return;
    const onwheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const box = el.getBoundingClientRect();
      zoomBy(e.deltaY < 0 ? 8 : -8, e.clientX - box.left, e.clientY - box.top);
    };
    el.addEventListener("wheel", onwheel, { passive: false });
    return () => el.removeEventListener("wheel", onwheel);
  });
  const lost = $derived(outOfBounds(map));

  // Each tile's floor is the topmost floor object on it.
  function gridOf(m: MapView, st: ObjectView[][]): SmoothGrid | null {
    if (!index) return null;
    const levels: number[] = [];
    const faces: (string | undefined)[] = [];
    for (const stack of st) {
      const floor = stack.findLast((o) => isFloor(o, index));
      const face = floor ? objectFace(floor, index) : undefined;
      levels.push(floor ? smoothLevel(floor, index) : 0);
      faces.push(
        face ? (index.smooth_faces[face] ?? DEFAULT_SMOOTH_FACE) : undefined,
      );
    }
    return { width: m.width, height: m.height, levels, faces };
  }
  const smoothGrid = $derived(gridOf(map, stacks));

  // ── Animated faces ────────────────────────────────────────────────
  /** Every animation's frames, loaded when animation is first turned on. */
  let faces = $state.raw<FaceIndex | null>(null);
  $effect(() => {
    if (vs.animate && !faces) void faceIndex().then((f) => (faces = f));
  });
  /** The objects of the map that move. */
  const anims = $derived.by(() => {
    const out = new Map<ObjectView, Animated>();
    if (!vs.animate || !faces || !index) return out;
    for (const o of map.objects) {
      const a = animationOf(o, index, faces);
      if (a) out.set(o, a);
    }
    return out;
  });
  /** The server tick the map is drawn at. */
  let animTick = $state(0);
  /** The tiles drawn last, to know whether a new frame shows. */
  let drawnView = { x0: 0, y0: 0, x1: 0, y1: 0 };
  $effect(() => {
    const moving = [...anims];
    if (moving.length === 0) return;
    const timer = setInterval(() => {
      const next = Math.floor(performance.now() / TICK);
      const v = drawnView;
      const changed = moving.some(
        ([o, a]) =>
          o.x >= v.x0 &&
          o.x < v.x1 &&
          o.y >= v.y0 &&
          o.y < v.y1 &&
          frameAt(a, next) !== frameAt(a, animTick),
      );
      if (changed) animTick = next;
    }, TICK);
    return () => clearInterval(timer);
  });

  let frame = 0;
  // A redraw still waiting when the view goes away is dropped.
  $effect(() => () => {
    if (frame) cancelAnimationFrame(frame);
  });
  const cache = $derived(
    index
      ? new FaceCache(index, () => {
          // Batch redraws while many images arrive at once.
          if (frame) return;
          frame = requestAnimationFrame(() => {
            frame = 0;
            loaded++;
          });
        })
      : null,
  );

  function drawFallback(
    ctx: CanvasRenderingContext2D,
    o: ObjectView,
    s: number,
    inner: boolean,
  ) {
    ctx.fillStyle = archColour(o.arch);
    const inset = inner ? Math.max(2, Math.floor(s / 5)) : 0;
    ctx.fillRect(
      o.x * s + inset,
      o.y * s + inset,
      s - 2 * inset,
      s - 2 * inset,
    );
  }

  /** Drawing the minimap or a picture: its faces stay still. */
  let still = false;

  /** The largest picture saved, in pixels a side (browsers' canvas limit). */
  const PICTURE_MAX = 16384;

  /**
   * Saves the map as a PNG picture, as the view shows it (the layers
   * shown, smoothing, what players can't see) at the faces' own size, and
   * with `withNeighbours` the whole of every map it joins onto around it.
   * Resolves with the file's name, or null when there is nothing to save.
   */
  export async function savePicture(
    withNeighbours: boolean,
  ): Promise<string | null> {
    const around =
      withNeighbours && path && tiled
        ? place(map, await loadNeighbours(path, map, commit))
        : [];
    const parts = [
      ...around.flatMap((p) => {
        if (!p.map) return [];
        const st = tileStacks(p.map);
        return [{ ...p, map: p.map, stacks: st, grid: gridOf(p.map, st) }];
      }),
      {
        ox: 0,
        oy: 0,
        width: map.width,
        height: map.height,
        map,
        stacks,
        grid: smoothGrid,
      },
    ];
    const x0 = Math.min(...parts.map((p) => p.ox));
    const y0 = Math.min(...parts.map((p) => p.oy));
    const w = Math.max(...parts.map((p) => p.ox + p.width)) - x0;
    const h = Math.max(...parts.map((p) => p.oy + p.height)) - y0;
    if (w <= 0 || h <= 0) return null;
    const ts = index?.tile_size ?? 32;
    const s = Math.max(
      1,
      Math.min(ts, Math.floor(PICTURE_MAX / Math.max(w, h))),
    );
    const picture = document.createElement("canvas");
    picture.width = w * s;
    picture.height = h * s;
    const ctx = picture.getContext("2d");
    if (!ctx) return null;
    const all = { x0: 0, y0: 0, x1: Infinity, y1: Infinity };
    const paint = () => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, picture.width, picture.height);
      still = true;
      try {
        for (const p of parts) {
          ctx.save();
          ctx.translate((p.ox - x0) * s, (p.oy - y0) * s);
          ctx.beginPath();
          ctx.rect(0, 0, p.width * s, p.height * s);
          ctx.clip();
          drawMap(ctx, p.map, p.stacks, p.grid, s, all);
          ctx.restore();
        }
      } finally {
        still = false;
      }
    };
    // The first drawing asks for every face; the second has them all.
    paint();
    await cache?.settled();
    paint();
    const blob = await new Promise<Blob | null>((resolve) =>
      picture.toBlob(resolve, "image/png"),
    );
    if (!blob) return null;
    const base = (path?.split("/").at(-1) ?? map.name ?? "map") || "map";
    const name = `${base}${around.length ? "-with-neighbours" : ""}.png`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return name;
  }

  function draw(ctx: CanvasRenderingContext2D, o: ObjectView, s: number) {
    const a = still ? undefined : anims.get(o);
    const images = index
      ? objectImages(o, index, a ? frameAt(a, animTick) : undefined)
      : [];
    if (!index || !cache || images.length === 0) {
      // No image for this arch: a coloured square, smaller for non-floors.
      drawFallback(ctx, o, s, !(index && isFloor(o, index)));
      return;
    }
    const scale = s / index.tile_size;
    for (const [dx, dy, face] of images) {
      const img = cache.get(face);
      if (!img) {
        if (cache.failed(face))
          drawFallback(
            ctx,
            { ...o, x: o.x + dx, y: o.y + dy },
            s,
            !isFloor(o, index),
          );
        continue;
      }
      ctx.drawImage(
        img,
        (o.x + dx) * s,
        (o.y + dy) * s,
        img.naturalWidth * scale,
        img.naturalHeight * scale,
      );
    }
  }

  /**
   * Draws the tiles of a map in `r` (its own tile coordinates, end
   * exclusive): floors first, then floor smoothing, then other single-tile
   * objects in tile order (bottom of each stack first), then multi-part
   * objects, whose big images would otherwise be painted over by the tiles
   * to their right and below.
   */
  function drawMap(
    ctx: CanvasRenderingContext2D,
    m: MapView,
    st: ObjectView[][],
    grid: SmoothGrid | null,
    s: number,
    r: { x0: number; y0: number; x1: number; y1: number },
  ) {
    const x0 = Math.max(0, r.x0);
    const y0 = Math.max(0, r.y0);
    const x1 = Math.min(m.width, r.x1);
    const y1 = Math.min(m.height, r.y1);
    const hidden = new Set(vs.hidden);
    const invisible = !vs.showInvisible;
    const each = (f: (o: ObjectView) => void) => {
      for (let y = y0; y < y1; y++)
        for (let x = x0; x < x1; x++)
          for (const o of st[y * m.width + x] ?? [])
            if (
              (hidden.size === 0 || !hidden.has(layerOf(o, index))) &&
              !(invisible && isInvisible(o, index))
            )
              f(o);
    };
    each((o) => index && isFloor(o, index) && draw(ctx, o, s));
    if (vs.smoothing && !hidden.has("floor") && index && cache && grid) {
      const ts = index.tile_size;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          for (const ov of smoothOverlays(grid, x, y)) {
            const sheet = cache.get(ov.face);
            if (!sheet) continue;
            if (ov.edge > 0)
              ctx.drawImage(sheet, ov.edge * ts, 0, ts, ts, x * s, y * s, s, s);
            if (ov.corner > 0)
              ctx.drawImage(
                sheet,
                ov.corner * ts,
                ts,
                ts,
                ts,
                x * s,
                y * s,
                s,
                s,
              );
          }
        }
      }
    }
    const multi: ObjectView[] = [];
    each((o) => {
      if (index && isFloor(o, index)) return;
      if (index && isMultiPart(o, index)) multi.push(o);
      else draw(ctx, o, s);
    });
    for (const o of multi) draw(ctx, o, s);
  }

  /**
   * How many tiles beyond the view to draw, so multi-part objects whose
   * head is out of view still show the part of their image that is in it.
   */
  const reach = $derived.by(() => {
    let r = 1;
    for (const a of Object.values(index?.arches ?? {}))
      if (a.bounds)
        r = Math.max(r, -a.bounds[0], -a.bounds[1], a.bounds[2], a.bounds[3]);
    return r + 1;
  });

  /** A small padlock with its top right corner at (x, y), for locked tiles. */
  function drawLock(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    s: number,
  ) {
    const w = Math.max(7, Math.round(s * 0.32));
    const h = Math.round(w * 0.8);
    const left = x - w;
    const top = y + Math.round(w * 0.45);
    ctx.lineWidth = Math.max(1.5, w / 6);
    for (const [colour, extra] of [
      ["#000", 2],
      ["#fff", 0],
    ] as const) {
      ctx.strokeStyle = colour;
      ctx.lineWidth = Math.max(1.5, w / 6) + extra;
      ctx.beginPath();
      ctx.arc(left + w / 2, top, w * 0.28, Math.PI, 0);
      ctx.stroke();
      ctx.fillStyle = colour;
      ctx.fillRect(left - extra / 2, top - extra / 2, w + extra, h + extra);
    }
    ctx.lineWidth = 1;
  }

  /** The focused map's left and top margins the view was last drawn with. */
  let drawnMargin = { left: 0, top: 0 };

  $effect(() => {
    void loaded;
    void anims;
    void animTick;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const s = vs.zoom;
    const M = margin;
    const fullW = M.left + map.width + M.right;
    const fullH = M.top + map.height + M.bottom;
    const W = fullW * s;
    const H = fullH * s;
    // The canvas covers the view and stays put while the area scrolls
    // under it; (ox, oy) is where it is in the area.
    const cw = Math.max(1, Math.min(W, viewW || W));
    const ch = Math.max(1, Math.min(H, viewH || H));
    if (canvas.width !== cw) canvas.width = cw;
    if (canvas.height !== ch) canvas.height = ch;
    // When neighbours appear or go, the focused map moves in the canvas;
    // scroll by as much so it stays put on screen.
    if (
      scroller &&
      (M.left !== drawnMargin.left || M.top !== drawnMargin.top)
    ) {
      scroller.scrollLeft += (M.left - drawnMargin.left) * s;
      scroller.scrollTop += (M.top - drawnMargin.top) * s;
    }
    drawnMargin = { left: M.left, top: M.top };
    const ox = Math.max(0, Math.min(W - cw, scroller?.scrollLeft ?? scrollX));
    const oy = Math.max(0, Math.min(H - ch, scroller?.scrollTop ?? scrollY));
    void scrollX;
    void scrollY;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, cw, ch);
    ctx.translate(-ox, -oy);
    // The tiles in view, in the focused map's coordinates, end exclusive.
    const inView = {
      x0: Math.floor(ox / s) - M.left - reach,
      y0: Math.floor(oy / s) - M.top - reach,
      x1: Math.ceil((ox + cw) / s) - M.left + reach,
      y1: Math.ceil((oy + ch) / s) - M.top + reach,
    };

    // Neighbouring maps, each clipped to its own area, then dimmed.
    const visible = (p: Placed) => {
      const x0 = Math.max(p.ox, -M.left);
      const y0 = Math.max(p.oy, -M.top);
      const x1 = Math.min(p.ox + p.width, map.width + M.right);
      const y1 = Math.min(p.oy + p.height, map.height + M.bottom);
      return x1 > x0 && y1 > y0
        ? {
            x: (x0 + M.left) * s,
            y: (y0 + M.top) * s,
            w: (x1 - x0) * s,
            h: (y1 - y0) * s,
          }
        : null;
    };
    for (const l of layers) {
      ctx.save();
      ctx.translate((M.left + l.ox) * s, (M.top + l.oy) * s);
      ctx.beginPath();
      ctx.rect(0, 0, l.width * s, l.height * s);
      ctx.clip();
      drawMap(ctx, l.map, l.stacks, l.grid, s, {
        x0: Math.max(-M.left, inView.x0) - l.ox,
        y0: Math.max(-M.top, inView.y0) - l.oy,
        x1: Math.min(map.width + M.right, inView.x1) - l.ox,
        y1: Math.min(map.height + M.bottom, inView.y1) - l.oy,
      });
      ctx.restore();
    }
    if (placed.length > 0) {
      ctx.fillStyle = "rgba(0, 0, 0, 0.5)";
      ctx.fillRect(0, 0, W, M.top * s);
      ctx.fillRect(0, (M.top + map.height) * s, W, M.bottom * s);
      ctx.fillRect(0, M.top * s, M.left * s, map.height * s);
      ctx.fillRect(
        (M.left + map.width) * s,
        M.top * s,
        M.right * s,
        map.height * s,
      );
      // Tile paths that name maps that do not exist.
      ctx.fillStyle = "rgba(255, 90, 74, 0.25)";
      for (const p of placed) {
        const v = !p.map && visible(p);
        if (v) ctx.fillRect(v.x, v.y, v.w, v.h);
      }
    }

    // The focused map, in its own coordinates.
    drawnView = inView;
    ctx.save();
    ctx.translate(M.left * s, M.top * s);
    drawMap(ctx, map, stacks, smoothGrid, s, inView);

    // The light: each tile in view shaded by its darkness.
    const x0 = Math.max(0, inView.x0);
    const y0 = Math.max(0, inView.y0);
    const x1 = Math.min(map.width, inView.x1);
    const y1 = Math.min(map.height, inView.y1);
    if (light) {
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const level = light[y * map.width + x] ?? 0;
          if (level <= 0) continue;
          ctx.fillStyle = `rgba(0, 0, 30, ${0.75 * level})`;
          ctx.fillRect(x * s, y * s, s, s);
        }
      }
    }

    // The grid: a line along each tile edge in view.
    if (vs.grid) {
      ctx.strokeStyle = "rgba(0, 0, 0, 0.35)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let x = x0; x <= x1; x++) {
        ctx.moveTo(x * s + 0.5, y0 * s);
        ctx.lineTo(x * s + 0.5, y1 * s);
      }
      for (let y = y0; y <= y1; y++) {
        ctx.moveTo(x0 * s, y * s + 0.5);
        ctx.lineTo(x1 * s, y * s + 0.5);
      }
      ctx.stroke();
    }

    // Content types painted on the map: a tint and a frame in each colour.
    const shows = (t: { x: number; y: number }) =>
      t.x >= inView.x0 &&
      t.x < inView.x1 &&
      t.y >= inView.y0 &&
      t.y < inView.y1;
    for (const t of overlay) {
      if (!shows(t)) continue;
      if (t.colour) {
        ctx.globalAlpha = 0.35;
        ctx.fillStyle = t.colour;
        ctx.fillRect(t.x * s, t.y * s, s, s);
        ctx.globalAlpha = 0.9;
        ctx.strokeStyle = t.colour;
        ctx.strokeRect(t.x * s + 1.5, t.y * s + 1.5, s - 3, s - 3);
        ctx.globalAlpha = 1;
      }
      if (t.locked) drawLock(ctx, t.x * s + s - 2, t.y * s + 2, s);
    }
    ctx.globalAlpha = 1;
    // Changes since the copy started: a faint tint and a frame.
    ctx.lineWidth = 2;
    for (const t of changes) {
      if (!shows(t)) continue;
      const colour = CHANGE_COLOUR[t.kind];
      ctx.globalAlpha = 0.18;
      ctx.fillStyle = colour;
      ctx.fillRect(t.x * s, t.y * s, s, s);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = colour;
      ctx.strokeRect(t.x * s + 1, t.y * s + 1, s - 2, s - 2);
    }
    if (movement) drawMovement(ctx, movement, s, shows);
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#ff3b30";
    for (const t of marks) {
      ctx.beginPath();
      ctx.moveTo(t.x * s + 4, t.y * s + 4);
      ctx.lineTo((t.x + 1) * s - 4, (t.y + 1) * s - 4);
      ctx.moveTo((t.x + 1) * s - 4, t.y * s + 4);
      ctx.lineTo(t.x * s + 4, (t.y + 1) * s - 4);
      ctx.stroke();
      ctx.strokeRect(t.x * s + 1.5, t.y * s + 1.5, s - 3, s - 3);
    }
    ctx.lineWidth = 1;
    for (const t of problems) {
      // A triangle in the top right corner.
      const m = Math.max(6, s / 3);
      ctx.fillStyle = t.error ? "#ff3b30" : "#ff9f0a";
      ctx.beginPath();
      ctx.moveTo((t.x + 1) * s - m, t.y * s);
      ctx.lineTo((t.x + 1) * s, t.y * s);
      ctx.lineTo((t.x + 1) * s, t.y * s + m);
      ctx.closePath();
      ctx.fill();
    }

    const outline = (r: Rect, dashed: boolean) => {
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#ffd54a";
      ctx.setLineDash(dashed ? [6, 4] : []);
      if (r.tiles) {
        // A shaped selection: tint its tiles and draw the edges between
        // selected and unselected tiles.
        ctx.fillStyle = "rgba(255, 213, 74, 0.18)";
        ctx.beginPath();
        for (const t of r.tiles) {
          const [x, y] = parseTileKey(t);
          ctx.fillRect(x * s, y * s, s, s);
          const edge = (nx: number, ny: number) =>
            !r.tiles!.has(tileKey(nx, ny));
          if (edge(x, y - 1)) {
            ctx.moveTo(x * s, y * s + 1);
            ctx.lineTo((x + 1) * s, y * s + 1);
          }
          if (edge(x, y + 1)) {
            ctx.moveTo(x * s, (y + 1) * s - 1);
            ctx.lineTo((x + 1) * s, (y + 1) * s - 1);
          }
          if (edge(x - 1, y)) {
            ctx.moveTo(x * s + 1, y * s);
            ctx.lineTo(x * s + 1, (y + 1) * s);
          }
          if (edge(x + 1, y)) {
            ctx.moveTo((x + 1) * s - 1, y * s);
            ctx.lineTo((x + 1) * s - 1, (y + 1) * s);
          }
        }
        ctx.stroke();
      } else {
        ctx.strokeRect(
          r.x0 * s + 1,
          r.y0 * s + 1,
          (r.x1 - r.x0 + 1) * s - 2,
          (r.y1 - r.y0 + 1) * s - 2,
        );
      }
      ctx.setLineDash([]);
      ctx.lineWidth = 1;
    };
    const links = JSON.parse(linksJson) as {
      here: Link[];
      away: { x: number; y: number; path?: string; random?: boolean }[];
    };
    const missing = (t: { path?: string; random?: boolean }) =>
      t.path ? exists[t.path] === false : !t.random;
    // Exits: an arrow from each exit to where it leads on this map, and a
    // ring on exits that lead to other maps.
    ctx.strokeStyle = "#4ad7ff";
    ctx.fillStyle = "#4ad7ff";
    ctx.lineWidth = 2;
    for (const t of links.away) {
      // Red for exits that lead to no map in the repository.
      ctx.strokeStyle = missing(t) ? "#ff5a4a" : "#4ad7ff";
      ctx.beginPath();
      ctx.arc((t.x + 0.5) * s, (t.y + 0.5) * s, s * 0.35, 0, 2 * Math.PI);
      ctx.stroke();
    }
    ctx.strokeStyle = "#4ad7ff";
    for (const { from, to } of links.here) {
      const x0 = (from.x + 0.5) * s;
      const y0 = (from.y + 0.5) * s;
      const x1 = (to.x + 0.5) * s;
      const y1 = (to.y + 0.5) * s;
      ctx.strokeRect(to.x * s + 2, to.y * s + 2, s - 4, s - 4);
      const len = Math.hypot(x1 - x0, y1 - y0);
      if (len < 1) continue;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      const ux = (x1 - x0) / len;
      const uy = (y1 - y0) / len;
      const head = Math.max(6, s / 3);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(
        x1 - ux * head - uy * head * 0.5,
        y1 - uy * head + ux * head * 0.5,
      );
      ctx.lineTo(
        x1 - ux * head + uy * head * 0.5,
        y1 - uy * head - ux * head * 0.5,
      );
      ctx.closePath();
      ctx.fill();
    }
    ctx.lineWidth = 1;
    if (pinned && !onpointer) {
      outline(
        { x0: pinned.x, y0: pinned.y, x1: pinned.x, y1: pinned.y },
        false,
      );
    }

    if (selection) outline(selection, false);
    if (ghost) outline(ghost, true);
    if (keyTile) {
      // The keyboard's cursor: a white frame inside a dark one, which
      // shows on any floor and inside the selection's outline.
      const k = keyTile;
      ctx.setLineDash([]);
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(0, 0, 0, 0.8)";
      ctx.strokeRect(k.x * s + 3.5, k.y * s + 3.5, s - 7, s - 7);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "#ffffff";
      ctx.strokeRect(k.x * s + 3.5, k.y * s + 3.5, s - 7, s - 7);
    }
    ctx.restore();

    if (s >= 16) {
      ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
      // Only the lines in view, as one path.
      ctx.beginPath();
      for (let x = Math.floor(ox / s); x <= Math.ceil((ox + cw) / s); x++) {
        ctx.moveTo(x * s + 0.5, oy);
        ctx.lineTo(x * s + 0.5, oy + ch);
      }
      for (let y = Math.floor(oy / s); y <= Math.ceil((oy + ch) / s); y++) {
        ctx.moveTo(ox, y * s + 0.5);
        ctx.lineTo(ox + cw, y * s + 0.5);
      }
      ctx.stroke();
    }

    if (placed.length > 0) {
      // A bright frame round the focused map, and the neighbours' names.
      const fx = M.left * s;
      const fy = M.top * s;
      ctx.lineWidth = 4;
      ctx.strokeStyle = "#000";
      ctx.strokeRect(fx - 1, fy - 1, map.width * s + 2, map.height * s + 2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#fff";
      ctx.strokeRect(fx - 1, fy - 1, map.width * s + 2, map.height * s + 2);
      ctx.lineWidth = 1;
      ctx.font = `12px ${getComputedStyle(canvas).getPropertyValue("--font-ui") || "sans-serif"}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (const p of placed) {
        if (p.dir.length > 1) continue; // corners are too small to label
        const v = visible(p);
        if (!v) continue;
        const name =
          (p.path.split("/").at(-1) ?? p.path) + (p.map ? "" : " (missing)");
        const w = ctx.measureText(name).width + 10;
        const cx = v.x + v.w / 2;
        const cy = v.y + v.h / 2;
        ctx.fillStyle = "rgba(0, 0, 0, 0.75)";
        ctx.fillRect(cx - w / 2, cy - 9, w, 18);
        ctx.fillStyle = p.map ? "#fff" : "#ff8a7d";
        ctx.fillText(name, cx, cy);
      }
    }
  });

  /**
   * Monster movement: a green tint where monsters may wander, violet
   * steps where they pace or circle, a red frame on monsters that never
   * move, a dashed white frame on monsters that stay until they see an
   * enemy, and a dashed orange frame round where each generator spawns.
   */
  function drawMovement(
    ctx: CanvasRenderingContext2D,
    mv: NonNullable<typeof movement>,
    s: number,
    shows: (t: { x: number; y: number }) => boolean,
  ) {
    const tint = (tiles: Set<string>, colour: string) => {
      ctx.fillStyle = colour;
      for (const k of tiles) {
        const [x, y] = parseTileKey(k);
        if (shows({ x, y })) ctx.fillRect(x * s, y * s, s, s);
      }
    };
    tint(mv.wander, "rgba(90, 220, 110, 0.22)");
    tint(mv.paced, "rgba(199, 125, 255, 0.22)");
    // The steps, with a dark edge so they show on any floor.
    ctx.lineCap = "round";
    ctx.beginPath();
    for (const [x0, y0, x1, y1] of mv.steps) {
      ctx.moveTo((x0 + 0.5) * s, (y0 + 0.5) * s);
      ctx.lineTo((x1 + 0.5) * s, (y1 + 0.5) * s);
    }
    const width = Math.max(2, s / 10);
    ctx.lineWidth = width + 2;
    ctx.strokeStyle = "rgba(0, 0, 0, 0.7)";
    ctx.stroke();
    ctx.lineWidth = width;
    ctx.strokeStyle = "#c77dff";
    ctx.stroke();
    ctx.lineCap = "butt";
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#ff4d4d";
    for (const t of mv.still) {
      if (shows(t)) ctx.strokeRect(t.x * s + 3, t.y * s + 3, s - 6, s - 6);
    }
    ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
    ctx.setLineDash([4, 3]);
    for (const t of mv.waiting) {
      if (shows(t)) ctx.strokeRect(t.x * s + 3, t.y * s + 3, s - 6, s - 6);
    }
    ctx.strokeStyle = "#ffb347";
    ctx.setLineDash([6, 4]);
    for (const r of mv.spawns) {
      ctx.strokeRect(
        r.x0 * s + 1,
        r.y0 * s + 1,
        (r.x1 - r.x0 + 1) * s - 2,
        (r.y1 - r.y0 + 1) * s - 2,
      );
    }
    ctx.setLineDash([]);
    ctx.lineWidth = 1;
  }

  // The minimap: the whole drawing (the map and its neighbours) at a few
  // pixels a tile, in the corner of the view, with the part in view
  // outlined. Shown only when the drawing does not fit the view.
  const MINIMAP_SIZE = 160;
  let minimap: HTMLCanvasElement | undefined = $state();
  /** The minimap's pixels per tile. */
  const mini = $derived.by(() => {
    const w = margin.left + map.width + margin.right;
    const h = margin.top + map.height + margin.bottom;
    const s = Math.min(8, MINIMAP_SIZE / Math.max(w, h, 1));
    return { s, w: Math.ceil(w * s), h: Math.ceil(h * s) };
  });
  const showMinimap = $derived(
    vs.minimap &&
      viewW > 0 &&
      ((margin.left + map.width + margin.right) * vs.zoom > viewW ||
        (margin.top + map.height + margin.bottom) * vs.zoom > viewH),
  );
  /** The scroll bars' size, so the minimap sits inside them. */
  let bars = $state({ right: 0, bottom: 0 });
  $effect(() => {
    void viewW;
    void viewH;
    void vs.zoom;
    void margin;
    if (!scroller) return;
    bars = {
      right: scroller.offsetWidth - scroller.clientWidth,
      bottom: scroller.offsetHeight - scroller.clientHeight,
    };
  });
  /** The part of the drawing in view, in minimap pixels. */
  const miniView = $derived({
    x: (scrollX / vs.zoom) * mini.s,
    y: (scrollY / vs.zoom) * mini.s,
    w: (viewW / vs.zoom) * mini.s,
    h: (viewH / vs.zoom) * mini.s,
  });

  $effect(() => {
    void loaded;
    if (!minimap || !showMinimap) return;
    const ctx = minimap.getContext("2d");
    if (!ctx) return;
    const { s, w, h } = mini;
    const M = margin;
    if (minimap.width !== w) minimap.width = w;
    if (minimap.height !== h) minimap.height = h;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, w, h);
    const all = { x0: 0, y0: 0, x1: Infinity, y1: Infinity };
    // No floor smoothing: too small to see.
    for (const l of layers) {
      ctx.save();
      ctx.translate((M.left + l.ox) * s, (M.top + l.oy) * s);
      ctx.beginPath();
      ctx.rect(0, 0, l.width * s, l.height * s);
      ctx.clip();
      drawMap(ctx, l.map, l.stacks, null, s, all);
      ctx.restore();
    }
    if (placed.length > 0) {
      // Neighbours dimmed, as in the view.
      ctx.fillStyle = "rgba(0, 0, 0, 0.5)";
      ctx.fillRect(0, 0, w, h);
    }
    ctx.save();
    ctx.translate(M.left * s, M.top * s);
    ctx.beginPath();
    ctx.rect(0, 0, map.width * s, map.height * s);
    ctx.clip();
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, map.width * s, map.height * s);
    still = true;
    try {
      drawMap(ctx, map, stacks, null, s, all);
    } finally {
      still = false;
    }
    ctx.restore();
  });

  /**
   * A drag on the minimap while the button is held: with the left button
   * it moves the view, with the right one the minimap itself, from where
   * the pointer and the minimap were when it started.
   */
  let miniDrag:
    | null
    | { move: false }
    | {
        move: true;
        x: number;
        y: number;
        right: number;
        bottom: number;
      } = null;
  /** Where the minimap is drawn: where it was put, kept inside the view. */
  const miniAt = $derived({
    right: clamp(vs.minimapAt.right, viewW - mini.w - 2),
    bottom: clamp(vs.minimapAt.bottom, viewH - mini.h - 2),
  });
  function clamp(v: number, max: number) {
    return Math.max(0, Math.min(v, Math.max(0, max)));
  }
  /** Moves the view so the minimap point under the pointer is in its middle. */
  function miniMove(e: PointerEvent) {
    if (!scroller || !minimap) return;
    const box = minimap.getBoundingClientRect();
    const tx = (e.clientX - box.left) / mini.s;
    const ty = (e.clientY - box.top) / mini.s;
    scroller.scrollLeft = tx * vs.zoom - scroller.clientWidth / 2;
    scroller.scrollTop = ty * vs.zoom - scroller.clientHeight / 2;
  }
  function miniDown(e: PointerEvent & { currentTarget: HTMLElement }) {
    if (e.button !== 0 && e.button !== 2) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    // The click is on the map, so the keys go to it after; without moving
    // the view, which the click itself moves.
    canvas?.focus({ preventScroll: true });
    if (e.button === 2) {
      miniDrag = { move: true, x: e.clientX, y: e.clientY, ...miniAt };
    } else {
      miniDrag = { move: false };
      miniMove(e);
    }
  }
  function miniPointerMove(e: PointerEvent) {
    const d = miniDrag;
    if (!d) return;
    if (!d.move) return miniMove(e);
    vs.minimapAt = {
      right: clamp(d.right - (e.clientX - d.x), viewW - mini.w - 2),
      bottom: clamp(d.bottom - (e.clientY - d.y), viewH - mini.h - 2),
    };
  }

  // Shift+M shows or hides the minimap, and + and - zoom, from the map,
  // from nothing focused or from a button (a tool's, say), not from a
  // field or a dialog. Only the view's main map, the one with a label,
  // takes them, before the editor's M for the Move tool.
  function toggleMinimap() {
    vs.minimap = !vs.minimap;
  }
  function onwindowkey(e: KeyboardEvent) {
    if (
      !mainMap() ||
      e.defaultPrevented ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      inDialog(e) ||
      !(e.target === document.body || e.target === canvas || onButton(e))
    )
      return;
    if (e.key === "M" && e.shiftKey) {
      e.preventDefault();
      toggleMinimap();
    } else if (e.key === "+" || e.key === "=" || e.key === "-") {
      const el = scroller;
      if (!el) return;
      e.preventDefault();
      // Round the keyboard's tile (or the pinned one), else the middle.
      const k = keyTile ?? (onpointer ? null : pinned);
      const px = k
        ? (margin.left + k.x + 0.5) * vs.zoom - el.scrollLeft
        : el.clientWidth / 2;
      const py = k
        ? (margin.top + k.y + 0.5) * vs.zoom - el.scrollTop
        : el.clientHeight / 2;
      zoomBy(e.key === "-" ? -8 : 8, px, py);
    }
  }
  /** Whether this is the main map, on screen: it has the commands and keys. */
  const mainMap = () =>
    !!label && !!canvas?.isConnected && !!canvas.offsetParent;
  useCommands(() =>
    mainMap()
      ? [
          {
            label: vs.minimap ? "Hide the minimap" : "Show the minimap",
            group: "Map view",
            keys: "Shift+M",
            run: toggleMinimap,
          },
        ]
      : [],
  );
  useShortcuts(() =>
    mainMap()
      ? [
          {
            title: "Map view",
            keys: [
              ["Shift+M", "Show or hide the minimap"],
              ["Drag on the minimap", "Move the view"],
              ["Right-drag on the minimap", "Move the minimap"],
            ],
          },
        ]
      : [],
  );

  let pressed: { x: number; y: number; button: number } | null = null;
  /**
   * Read-only: a press that pins a tile. While the button is held the pin
   * follows the pointer; a click that does not move unpins a tile that
   * was already pinned.
   */
  let pinning: { wasPinned: boolean; moved: boolean } | null = null;
  /**
   * A middle-button drag that scrolls the map: where the pointer and the
   * scroll position were when it started.
   */
  let panning = $state<{
    x: number;
    y: number;
    left: number;
    top: number;
  } | null>(null);

  function tileAt(e: MouseEvent): { x: number; y: number } | null {
    const { x, y } = pointAt(e);
    return x < 0 || y < 0 || x >= map.width || y >= map.height
      ? null
      : { x, y };
  }

  function emit(
    t: { x: number; y: number },
    kind: TileEvent["kind"],
    e: PointerEvent,
    button: number,
  ) {
    onpointer?.({
      ...t,
      kind,
      button,
      shift: e.shiftKey,
      alt: e.altKey,
      ctrl: e.ctrlKey || e.metaKey,
    });
  }

  function ondown(e: PointerEvent) {
    // The middle button scrolls the map, in the viewer and the editor.
    if (e.button === 1) {
      if (!scroller || pressed || pinning) return;
      e.preventDefault();
      (e.currentTarget as HTMLCanvasElement).setPointerCapture(e.pointerId);
      panning = {
        x: e.clientX,
        y: e.clientY,
        left: scroller.scrollLeft,
        top: scroller.scrollTop,
      };
      return;
    }
    if (panning) return;
    if (!onpointer) {
      // Read-only: pressing pins a tile and dragging moves the pin;
      // clicking the pinned tile again lets go.
      const t = tileAt(e);
      if (e.button !== 0 || !t) return;
      (e.currentTarget as HTMLCanvasElement).setPointerCapture(e.pointerId);
      pinning = {
        wasPinned: pinned?.x === t.x && pinned?.y === t.y,
        moved: false,
      };
      pinned = t;
      return;
    }
    const t = tileAt(e);
    if (!t) return;
    e.preventDefault();
    // Keeping the default away also keeps the focus where it was (on a
    // problem in the list, say, whose Up and Down would then not reach the
    // map): pressing on the map focuses it.
    if (label) canvas?.focus({ preventScroll: true });
    (e.currentTarget as HTMLCanvasElement).setPointerCapture(e.pointerId);
    pressed = { ...t, button: e.button };
    emit(t, "down", e, e.button);
  }

  function onup(e: PointerEvent) {
    if (panning) {
      // Only the middle button's release ends it (or a cancel).
      if (e.button === 1 || e.type === "pointercancel") panning = null;
      return;
    }
    if (pinning) {
      if (!pinning.moved && pinning.wasPinned) pinned = null;
      pinning = null;
      return;
    }
    if (!pressed) return;
    const t = tileAt(e) ?? pressed;
    const button = pressed.button;
    pressed = null;
    emit(t, "up", e, button);
  }

  function onmove(e: PointerEvent) {
    if (panning && scroller) {
      // The map follows the pointer, as if dragged by hand.
      scroller.scrollLeft = panning.left - (e.clientX - panning.x);
      scroller.scrollTop = panning.top - (e.clientY - panning.y);
      return;
    }
    if (pinning) {
      const t = tileAt(e);
      if (t && (t.x !== pinned?.x || t.y !== pinned?.y)) {
        pinned = t;
        pinning.moved = true;
      }
    }
    if (pressed) {
      const t = tileAt(e);
      if (t && (t.x !== pressed.x || t.y !== pressed.y)) {
        // Pointer events can skip tiles on a fast drag; visit every tile
        // on the line from the last one.
        const button = pressed.button;
        for (const step of lineTiles(pressed, t)) emit(step, "drag", e, button);
        pressed = { ...t, button };
      }
    }
    const { x, y } = pointAt(e);
    if (x < 0 || y < 0 || x >= map.width || y >= map.height) {
      if (hover) onhover?.(null);
      hover = null;
      const nb = neighbourAt({ x, y });
      if (nb?.p !== hoverNb?.p || nb?.x !== hoverNb?.x || nb?.y !== hoverNb?.y)
        hoverNb = nb;
      return;
    }
    hoverNb = null;
    if (hover?.x !== x || hover?.y !== y) {
      onhover?.({ x, y });
      hover = { x, y, stack: stackAt({ x, y }) };
    }
  }

  function thumb(o: ObjectView): string | null {
    const face = index ? objectFace(o, index) : undefined;
    return index && face ? faceUrl(face, index.commit) : null;
  }
</script>

<svelte:window onkeydowncapture={onwindowkey} />

{#if heading || controls || !index}
  <div class="toolbar">
    {#if heading}
      <strong>{map.name ?? "(unnamed map)"}</strong>
      <span class="muted">
        {map.width} × {map.height}, {map.objects.length} objects
      </span>
    {/if}
    {#if controls}
      <ViewMenu
        kind={settings}
        {map}
        neighbours={tiled && !!path}
        arches={!!index}
        onsave={(n) => void savePicture(n)}
      />
    {/if}
    {#if !index}
      <span class="muted">
        No arch repository configured: showing coloured squares.
      </span>
    {/if}
  </div>
{/if}
{#if lost.length > 0}
  <p class="warn">{lost.length} object(s) lie outside the map.</p>
{/if}
<div class={["layout", { fill }]}>
  <div class="viewport">
    <div
      class="scroll"
      bind:this={scroller}
      bind:clientWidth={viewW}
      bind:clientHeight={viewH}
      onscroll={(e) => {
        scrollX = e.currentTarget.scrollLeft;
        scrollY = e.currentTarget.scrollTop;
      }}
    >
      <div
        class="area"
        bind:this={area}
        style:width="{(margin.left + map.width + margin.right) * vs.zoom}px"
        style:height="{(margin.top + map.height + margin.bottom) * vs.zoom}px"
      >
        <canvas
          bind:this={canvas}
          tabindex={label ? 0 : undefined}
          role={label ? "application" : undefined}
          aria-label={label}
          {onkeydown}
          style:cursor={panning
            ? "grabbing"
            : hoverNb?.p.map && onfollow
              ? "pointer"
              : cursor}
          title={hoverNb
            ? `${hoverNb.p.path} (${hoverNb.x}, ${hoverNb.y})` +
              (!hoverNb.p.map
                ? ": no such map"
                : onfollow
                  ? ": double-click to go there"
                  : "")
            : hover
              ? tileNotes(hover)
              : undefined}
          onpointerdown={ondown}
          onmousedown={(e) => {
            // No autoscroll or paste from the middle button over the map.
            if (e.button === 1) e.preventDefault();
          }}
          onauxclick={(e) => e.button === 1 && e.preventDefault()}
          onpointermove={onmove}
          onpointerup={onup}
          onpointercancel={onup}
          onpointerleave={() => {
            if (!pressed && !pinning && !panning) {
              hover = null;
              onhover?.(null);
            }
            hoverNb = null;
          }}
          ondblclick={(e) => {
            // Double-clicking a neighbouring map goes there; double-clicking
            // an exit follows it.
            const nb = neighbourAt(pointAt(e));
            if (nb) return enter(nb, e);
            const t = tileAt(e);
            const exits = t ? exitsAt(t) : [];
            if (exits.length === 0) return;
            if (followExits ?? !onpointer) follow(exits.at(-1)!.exit);
            else onexitnotfollowed?.();
          }}
          oncontextmenu={(e) => onpointer && e.preventDefault()}
        ></canvas>
      </div>
      {#if label}
        <p class="visually-hidden" aria-live="polite">{spoken}</p>
      {/if}
    </div>
    {#if showMinimap}
      <!-- A pointer aid: the keyboard moves round the map on its own. -->
      <div
        class="minimap"
        aria-hidden="true"
        title="The whole map: click or drag to move the view, drag with the right button to move the minimap; Shift+M hides it"
        style:right="{bars.right + miniAt.right}px"
        style:bottom="{bars.bottom + miniAt.bottom}px"
        style:width="{mini.w}px"
        style:height="{mini.h}px"
        onpointerdown={miniDown}
        onpointermove={miniPointerMove}
        onpointerup={() => (miniDrag = null)}
        onpointercancel={() => (miniDrag = null)}
        oncontextmenu={(e) => e.preventDefault()}
      >
        <canvas bind:this={minimap}></canvas>
        <div
          class="in-view"
          style:left="{miniView.x}px"
          style:top="{miniView.y}px"
          style:width="{miniView.w}px"
          style:height="{miniView.h}px"
        ></div>
      </div>
    {/if}
  </div>
  {#if inspector}
    <!-- The tile inspector is a tab of the right pane. -->
    <PaneTab side="right" id="tile" label="Tile" icon="tile" order={2}>
      <aside>
        {#if shown}
          <h3>
            Tile {shown.x}, {shown.y}
            {#if pinned}
              <button class="minor" onclick={() => (pinned = null)}>
                unpin
              </button>
              {#if ondestination}
                <button
                  class="minor"
                  title="Copy this tile as the destination of exits (Shift+D)"
                  onclick={() => {
                    const t = inspected();
                    if (t) ondestination(t);
                  }}
                >
                  copy as destination
                </button>
              {/if}
            {/if}
          </h3>
          {#if shown.stack.length === 0}
            <p class="muted">Empty</p>
          {/if}
          <ol reversed class="stack" aria-label="Objects on the tile">
            {#each [...shown.stack].reverse() as o, i (i)}
              {const src = $derived(thumb(o))}
              <li>
                <button
                  class="pick"
                  aria-pressed={i === chosenAt}
                  onclick={() => choose(i)}
                >
                  {#if src}
                    <img class="thumb" {src} alt="" />
                  {:else}
                    <span class="swatch" style:background={archColour(o.arch)}
                    ></span>
                  {/if}
                  {o.arch}
                </button>
                {#if o.x !== shown.x || o.y !== shown.y}
                  <div class="attr part">
                    part of a big object at
                    <button
                      class="link"
                      onclick={() => (pinned = { x: o.x, y: o.y })}
                    >
                      {o.x}, {o.y}
                    </button>
                  </div>
                {/if}
                {#each exitsOn([o], index, path, map) as { exit }, j (j)}
                  <div class="exit">
                    {#if exit.kind === "here"}
                      leads to
                      <button class="link" onclick={() => follow(exit)}>
                        {exit.x}, {exit.y} on this map
                      </button>
                    {:else if exit.kind === "map"}
                      leads to
                      {#if onfollow && exists[exit.path] !== false}
                        <button class="link" onclick={() => follow(exit)}>
                          {exit.path}{exit.x !== undefined
                            ? ` (${exit.x}, ${exit.y})`
                            : ""}
                        </button>
                      {:else}
                        {exit.path}
                      {/if}
                      {#if exists[exit.path] === false}
                        <span class="missing">(no such map)</span>
                      {/if}
                    {:else if exit.kind === "random"}
                      leads to {randomText(exit)}{#if exit.final}, ending at
                        {#if onfollow && exists[exit.final] !== false}
                          {const final = $derived(exit.final)}
                          <button
                            class="link"
                            onclick={() => follow({ kind: "map", path: final })}
                          >
                            {final}
                          </button>
                        {:else}
                          {exit.final}
                        {/if}
                        {#if exists[exit.final] === false}
                          <span class="missing">(no such map)</span>
                        {/if}
                      {/if}
                    {:else}
                      leads to {exit.target}
                      <span class="missing">(not a map in the repository)</span>
                    {/if}
                  </div>
                {/each}
              </li>
            {/each}
          </ol>
          {#if chosen && chosenTarget}
            <!-- The chosen object's values, as the editor shows them. -->
            <ObjectPanel
              object={chosen}
              target={chosenTarget}
              {trail}
              {index}
              mapPath={path}
              readonly
              blockError={null}
              onselect={(p) => (itemPath = p)}
              onsetattr={nothing}
              onaddattr={() => false}
              onsetblock={nothing}
              ondelete={nothing}
              locate={(o, keys, t) =>
                locateTile(o.view, keys, t, {
                  index,
                  path,
                  map,
                  here: inspect,
                  open:
                    onfollow &&
                    ((p, at) => onfollow({ kind: "map", path: p, ...at })),
                })}
            >
              <InventoryBox
                object={chosen}
                {itemPath}
                targetArch={chosenTarget.arch}
                held={null}
                tileSelected={false}
                readonly
                thumb={archThumb}
                drag={{ start: nothing, over: nothing, drop: nothing }}
                onselect={(p) => (itemPath = p)}
                onadd={nothing}
                onpickup={nothing}
                onputinside={nothing}
                onputontile={nothing}
                oncancel={nothing}
                onmove={nothing}
                ontakeout={nothing}
              />
            </ObjectPanel>
          {/if}
        {:else if hoverNb}
          <p>
            {hoverNb.p.path}, tile {hoverNb.x}, {hoverNb.y}{hoverNb.p.map
              ? ""
              : ": no such map"}.
          </p>
          {#if hoverNb.p.map && onfollow}
            <p class="muted">Double-click to go there.</p>
          {/if}
        {:else}
          <p class="muted">
            Point at a tile to see what is on it (top first){onpointer
              ? ""
              : "; click to keep it shown, or drag to move it. Double-click an exit to follow it"}.
            Drag with the middle button to scroll.
          </p>
        {/if}
      </aside>
    </PaneTab>
  {/if}
</div>

<style>
  .toolbar {
    display: flex;
    gap: 16px;
    align-items: center;
    padding: 8px 0;
    flex-wrap: wrap;
  }
  .layout {
    display: flex;
    gap: 16px;
    align-items: flex-start;
  }
  /* A fixed size, whatever the zoom: a view that shrank to fit the map
     would leave the pointer outside it, where Ctrl+wheel zooms the page. */
  .viewport {
    position: relative;
    flex: 1;
    min-width: 0;
  }
  .layout.fill {
    flex: 1;
    min-height: 240px;
    align-items: stretch;
  }
  .fill .viewport {
    display: flex;
    flex-direction: column;
  }
  .fill .scroll {
    flex: 1;
    height: auto;
  }
  .scroll {
    height: 75vh;
    min-height: 240px;
    overflow: auto;
    /* Holds what is read out, which would otherwise hang below the map
       and make the page round it scroll. */
    position: relative;
    border: 1px solid var(--border);
    /* Hatched beyond the map's edge, so a map smaller than the view
       shows where it ends. */
    background-color: var(--panel);
    background-image: repeating-linear-gradient(
      45deg,
      transparent 0 6px,
      rgba(127, 127, 127, 0.25) 6px 7px
    );
  }
  canvas {
    display: block;
    position: sticky;
    left: 0;
    top: 0;
    touch-action: none;
    outline: 1px solid rgba(127, 127, 127, 0.6);
  }
  .minimap {
    position: absolute;
    overflow: hidden;
    border: 1px solid rgba(255, 255, 255, 0.6);
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.5);
    cursor: pointer;
    touch-action: none;
    opacity: 0.9;
  }
  .minimap canvas {
    position: static;
    width: 100%;
    height: 100%;
    outline: none;
  }
  .in-view {
    position: absolute;
    border: 1px solid #ffd54a;
    background: rgba(255, 213, 74, 0.15);
    pointer-events: none;
  }
  canvas:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }

  h3 {
    margin: 0 0 8px;
    font-size: 14px;
  }
  ol {
    padding-left: 20px;
    margin: 0;
  }
  .stack {
    margin-bottom: 8px;
  }
  .pick {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    border: 1px solid transparent;
    border-radius: 5px;
    background: none;
    padding: 1px 4px;
    text-align: left;
  }
  .pick:hover {
    background: var(--panel);
  }
  .pick[aria-pressed="true"] {
    border-color: var(--accent);
    background: var(--panel);
  }
  .thumb {
    width: 24px;
    height: 24px;
    object-fit: contain;
    vertical-align: middle;
    image-rendering: pixelated;
    margin-right: 4px;
  }
  .swatch {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 2px;
    margin-right: 4px;
  }
  .attr {
    color: var(--muted);
    font-family: var(--font-mono);
    font-size: 12px;
  }
  .exit {
    color: #1b8fb5;
    font-size: 12px;
  }
  .missing {
    color: #d9483b;
  }
  .link {
    border: 0;
    background: none;
    padding: 0;
    color: var(--accent);
    cursor: pointer;
    text-decoration: underline;
    font: inherit;
  }
  h3 .minor {
    font-weight: normal;
    margin-left: 8px;
  }
  .muted {
    color: var(--muted);
  }
  .warn {
    color: #b9770e;
  }
</style>
