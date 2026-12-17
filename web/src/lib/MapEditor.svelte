<script lang="ts" module>
  import { tick, type Snippet } from "svelte";
  import type { Clip } from "./editor";
  import type { MapInfo, MapView } from "./api";
  /** Copied objects, shared by every map editor in the page. */
  let clipboard = $state.raw<Clip | null>(null);
</script>

<script lang="ts">
  import BrushPanel from "./BrushPanel.svelte";
  import MapCanvas from "./MapCanvas.svelte";
  import MapOverview from "./MapOverview.svelte";
  import { exits } from "./overview";
  import {
    replace as replaceFound,
    setAttribute,
    type Replacement,
  } from "./find";
  import FindPanel, { type ReplaceWith } from "./FindPanel.svelte";
  import ObjectPanel from "./ObjectPanel.svelte";
  import InventoryBox from "./InventoryBox.svelte";
  import { headerValueProblem, type HeaderField } from "./mapheader";
  import {
    locateTile,
    onMap,
    pickMap,
    type Locate,
    type Tile,
  } from "./tilecoord";
  import TilePicker from "./TilePicker.svelte";
  import MapProperties from "./MapProperties.svelte";
  import ContentTypeBar from "./ContentTypeBar.svelte";
  import ProblemList from "./ProblemList.svelte";
  import HistoryPanel from "./HistoryPanel.svelte";
  import TileStack from "./TileStack.svelte";
  import ShrinkDialog from "./ShrinkDialog.svelte";
  import PaneTab from "./PaneTab.svelte";
  import { panes } from "./panes.svelte";
  import { inDialog, inField, onButton } from "./keys";
  import { useShortcuts } from "./shortcuts.svelte";
  import { useCommands, type Command } from "./commands.svelte";
  import { typedTile } from "./palette";
  import ExitFixDialog from "./ExitFixDialog.svelte";
  import {
    fixesByFile,
    fixExitsInto,
    movesTiles,
    type ExitFix,
    type TileMove,
  } from "./exitfix";
  import { isTiled, tilePath } from "./neighbours";
  import { shownFilter, shownOnly } from "./shown";
  import {
    attachPaths,
    neighbourText,
    relativeMapPath,
    type Side,
  } from "./tiling";
  import {
    createFile,
    exitsInto,
    faceUrl,
    fileText,
    mapView,
    type ArchIndex,
  } from "./api";
  import {
    CHANGE_TEXT,
    changedTiles,
    headerChanged,
    tileTexts,
    type TileChange,
  } from "./mapdiff";
  import { viewSettings } from "./viewsettings.svelte";
  import {
    buildProblem,
    byTile,
    cellOf,
    DIRECTIONS,
    libraryTokens,
    tokenName,
    learn,
    placeTiles,
    region,
    snapshot,
    type ContentType,
    type Example,
    type Overlay,
    type Types,
  } from "./contentfill";
  import { solveInWorker } from "./solver";
  import {
    brushTiles,
    copyIn,
    deleteIn,
    erase,
    type EraseMode,
    floodFill,
    inRect,
    type FillLayer,
    moveIn,
    place,
    objectsAt,
    objectsCovering,
    stackAt,
    emptyTiles,
    wallsOn,
    cropMap,
    cropLosses,
    trimStart,
    usedLines,
    objectsIn,
    paint,
    pasteAt,
    pick,
    rectFrom,
    combine,
    sameRect,
    shiftRect,
    wandSelect,
    type InsertMode,
    putOnTile,
    addInto,
    moveInto,
    moveOut,
    reorderItem,
    type Slot,
    type Rect,
    type WandMatch,
  } from "./editor";
  import { exitOf, objectType } from "./exits";
  import { go } from "./route";
  import {
    PLAIN_EXIT,
    counterpart,
    destinationLabel,
    exitAt,
    linkBoth,
    pointExit,
  } from "./exitlink";
  import { destination, holdDestination } from "./destination.svelte";
  import {
    NO_TURN,
    shapeRemap,
    thenTurn,
    turnClip,
    turnsFor,
    turnTiles,
    type Turn,
    type TurnMatrix,
  } from "./transform";
  import { lineTiles } from "./tiles";
  import { isFloor, objectFace } from "./faces";
  import {
    BRUSH_TYPE,
    brushOf,
    presetObject,
    type Brush,
    type PaletteEdit,
  } from "./brush";
  import {
    builtinShapes,
    drawShape,
    pickRandom,
    rejoinAround,
    retile,
    rng,
    shapeArches,
    type RandomGroup,
    type ShapeGroup,
  } from "./groups";
  import {
    library,
    loadLibrary,
    randomGroup,
    saveObject,
    setPaletteItems,
  } from "./library.svelte";
  import { ATTR_NAME, MapDocument, MapObject } from "./mapdoc";
  import type { TileEvent } from "./tiles";
  import type { Problem } from "./checks";
  import {
    marksOf,
    randomStyles,
    summaryOf,
    toneOf,
    useChecks,
  } from "./checks.svelte";
  import { tabContext } from "./tabs.svelte";
  import { UndoHistory } from "./history.svelte";
  import {
    CLEAR_TYPE,
    TypeOverlay,
    cellsToGenerate,
    overlayMarks,
    overlayTilesIn,
  } from "./typeoverlay.svelte";
  import {
    BRUSH_SIZES,
    ERASE_MODES,
    TOOLS,
    type Tool,
    type WandMode,
  } from "./maptools";
  import {
    growSelection,
    invertSelection,
    pasteTiled,
    shrinkSelection,
  } from "./selectops";
  import MapToolbar from "./MapToolbar.svelte";
  import { mapKeyAction, mapShortcuts, type MapKeyAction } from "./mapkeys";
  import { loadStringList, saveStringList } from "./storage";

  let {
    text,
    index,
    readonly = false,
    active: shown = true,
    path,
    copyId,
    origin = null,
    focus = null,
    onopen,
    onchange,
    onproblems,
    oninfo,
    tools,
  }: {
    text: string;
    index: ArchIndex | null;
    readonly?: boolean;
    /** Whether the editor is visible; keyboard shortcuts only work then. */
    active?: boolean;
    /** The map's path, for exits and neighbouring maps. */
    path?: string;
    /** The copy being edited, whose content-type overlay is shown. */
    copyId?: number;
    /**
     * The file the copy started from, in git, to mark the tiles changed
     * since; `null` for a new file.
     */
    origin?: { path: string; commit: string } | null;
    /** A tile to scroll to and point out. */
    focus?: { x: number; y: number } | null;
    /** Called to go to another map, such as a neighbour. */
    onopen?: (path: string, tile?: { x: number; y: number }) => void;
    /** Called with the new file text after each edit. */
    onchange?: (text: string) => void;
    /** The map's problems, each time the checks run. */
    onproblems?: (problems: Problem[]) => void;
    /** Called with the map's name, size and object count when they change. */
    oninfo?: (info: MapInfo) => void;
    /** More at the end of the toolbar: the copy's saving, say. */
    tools?: Snippet;
  } = $props();
  const tab = tabContext();
  /** Shown, and in the tab in front: only then do its keys work. */
  const active = $derived(shown && tab.active());

  let doc = $state.raw<MapDocument | null>(null);
  let parseError = $state<string | null>(null);
  let tool = $state<Tool>("select");
  let fillLayer = $state<FillLayer>("floor");
  /** How many tiles across Paint and Erase work on at once. */
  let brushSize = $state(1);
  /** What Erase (and a right-click while painting) removes from a tile. */
  let eraseMode = $state<EraseMode>("top");
  /**
   * Floor fills and the wand stop at walls; off, fills only look at the
   * floor layer and the wand only at what it matches.
   */
  let stopAtWalls = $state(true);
  /** Where Paint puts an arch that is not a floor (see `InsertMode`). */
  let insertMode = $state<InsertMode>("auto");
  /** The share of a fill's tiles that are filled, 1 to 100. */
  let fillDensity = $state(100);
  /** Whether no two tiles of a fill are next to each other. */
  let fillApart = $state(false);
  let brush = $state<Brush | null>(null);
  let wandMode = $state<WandMode>("arch");
  let wandContiguous = $state(true);
  /** The selection when a Shift or Ctrl drag started, to add to or cut from. */
  let baseSelection: Rect | null = null;
  let selectOp: "replace" | "add" | "subtract" = "replace";
  /** Redoes the last fill, line or rectangle with new random picks. */
  let lastRoll = $state<(() => void) | null>(null);
  let pendingRoll: (() => void) | null = null;
  /** The brush's arch, when it is a single arch. */
  const arch = $derived(brush?.kind === "arch" ? brush.arch : null);
  void loadLibrary();

  const builtins = $derived(index ? builtinShapes(index) : []);
  const randomOf = (b: Brush | null): RandomGroup | undefined =>
    b?.kind === "random" ? randomGroup(b.id) : undefined;
  function shapeOf(b: Brush | null): ShapeGroup | undefined {
    if (b?.kind !== "shape") return undefined;
    if ("family" in b)
      return builtins.find((f) => f.family === b.family)?.group;
    return library.objects.find((o) => o.id === b.id && o.kind === "shape")
      ?.data as ShapeGroup | undefined;
  }
  /** The prefab brush's clip, mirrored and rotated as the user asked. */
  function prefabOf(b: Brush | null): Clip | undefined {
    if (b?.kind !== "prefab") return undefined;
    const clip = library.objects.find(
      (o) => o.id === b.id && o.kind === "prefab",
    )?.data as Clip | undefined;
    return clip
      ? prefabTurns.reduce((c, t) => turnClip(c, t, index, pieceRemap), clip)
      : undefined;
  }
  /** Turns applied to the prefab brush before stamping; reset on a new brush. */
  let prefabTurns = $state<Turn[]>([]);
  /** Swaps wall pieces for the turned ones, for every known shape group. */
  const pieceRemap = $derived(
    shapeRemap([
      ...library.objects
        .filter((o) => o.kind === "shape")
        .map((o) => o.data as ShapeGroup),
      ...builtins.map((b) => b.group),
    ]),
  );

  /**
   * The objects being turned or mirrored: lifted off the map (`base`)
   * and put down turned at each step, so turning a long selection twice
   * gives back what was under the tiles it swept over. Each step turns
   * the objects as first lifted (`clip`, the selection `rect` then) by
   * all the turns so far (`m`), round twice the first selection's centre
   * (`centre2`). `last` is the map and selection the last step left.
   */
  let turning: {
    base: MapDocument;
    clip: Clip;
    rect: Rect;
    centre2: { x: number; y: number };
    m: TurnMatrix;
    last: { doc: MapDocument; rect: Rect };
  } | null = null;

  /** What turning the selection does, for the history. */
  const TURN_WHAT: Record<Turn, string> = {
    flipX: "Mirror left to right",
    flipY: "Mirror top to bottom",
    rotate: "Rotate",
  };

  function turnSelection(turn: Turn) {
    if (!doc || !view || !selection) return;
    const r = selection;
    let t = turning;
    if (!t || t.last.doc !== doc || !sameRect(t.last.rect, r)) {
      t = {
        base: deleteIn(doc, r),
        clip: copyIn(doc, r),
        rect: r,
        centre2: { x: r.x0 + r.x1, y: r.y0 + r.y1 },
        m: NO_TURN,
        last: { doc, rect: r },
      };
    }
    const m = thenTurn(t.m, turn);
    const run = turnsFor(m);
    const from = t.clip;
    const clip = run.reduce((c, u) => turnClip(c, u, index, pieceRemap), from);
    const w = view.width;
    const h = view.height;
    if (clip.width > w || clip.height > h) {
      notice = "Turned, the selection would not fit on the map.";
      return;
    }
    // Round the same centre, moved in if it would leave the map.
    const at = (c2: number, size: number, max: number) =>
      Math.max(0, Math.min(max - size, Math.floor((c2 - (size - 1)) / 2)));
    const x0 = at(t.centre2.x, clip.width, w);
    const y0 = at(t.centre2.y, clip.height, h);
    const next: Rect = {
      x0,
      y0,
      x1: x0 + clip.width - 1,
      y1: y0 + clip.height - 1,
    };
    const first = t.rect;
    if (first.tiles) {
      let tiles: Iterable<string> = [...first.tiles].map((k) => {
        const [x, y] = k.split(",").map(Number) as [number, number];
        return `${x - first.x0},${y - first.y0}`;
      });
      let tw = first.x1 - first.x0 + 1;
      let th = first.y1 - first.y0 + 1;
      for (const u of run) {
        tiles = turnTiles(tiles, tw, th, u);
        if (u === "rotate") [tw, th] = [th, tw];
      }
      next.tiles = new Set(
        [...tiles].map((k) => {
          const [x, y] = k.split(",").map(Number) as [number, number];
          return `${x + x0},${y + y0}`;
        }),
      );
    }
    const placed = pasteAt(t.base, clip, x0, y0, w, h, index).doc;
    edit(TURN_WHAT[turn], () => placed);
    turning = { ...t, m, last: { doc: placed, rect: next } };
    selection = next;
    if (keyTile && !inRect(next, keyTile.x, keyTile.y))
      keyTile = { x: x0, y: y0 };
    select(null);
  }

  /** What the brush is called, for the toolbar. */
  const brushName = $derived.by(() => {
    if (!brush) return null;
    if (brush.kind === "arch") return brush.arch;
    if (brush.kind === "shape" && "family" in brush) return brush.family;
    if (brush.kind === "object") return presetObject(brush).arch;
    if (brush.kind === "content" && brush.id === 0) return "Clear";
    if (brush.kind === "content" && brush.id === -1) return "Lock";
    const id = brush.id;
    return library.objects.find((o) => o.id === id)?.name ?? "(deleted)";
  });
  /** The pieces of every shape group, to find walls to re-tile. */
  const allWalls = $derived(
    new Set([
      ...builtins.flatMap((b) =>
        b.group.slots.filter((p) => typeof p === "string"),
      ),
      ...library.objects
        .filter((o) => o.kind === "shape")
        .flatMap((o) => [...shapeArches(o.data as ShapeGroup, randomGroup)]),
    ] as string[]),
  );
  /** Picks the arches of one stroke, so they can be told apart from the next. */
  let strokeRandom = rng(1);
  const shapeContext = (width: number, height: number) => ({
    width,
    height,
    lookup: randomGroup,
    random: strokeRandom,
  });

  // Fill the layer the brush's arches belong on; it can still be changed.
  $effect(() => {
    const b = brush;
    if (!b || !index) return;
    const arches =
      b.kind === "arch"
        ? [b.arch]
        : (randomOf(b)?.entries.map((e) => e.arch) ?? []);
    if (arches.length === 0) return;
    const floors = arches.every((a) => index.arches[a]?.is_floor);
    fillLayer = floors ? "floor" : "top";
  });

  /** Steps the brush size up or down through the sizes on offer. */
  function stepBrushSize(dir: 1 | -1) {
    const i = BRUSH_SIZES.indexOf(brushSize);
    const next =
      BRUSH_SIZES[Math.max(0, Math.min(BRUSH_SIZES.length - 1, i + dir))]!;
    brushSize = next;
    flash(`Brush size ${next}`);
  }

  /** The tile the brush is aimed at: the pointer's, or the keyboard's. */
  let aim = $state<{ x: number; y: number } | null>(null);
  $effect(() => {
    if (keyTile) aim = keyTile;
  });

  /** The square a brush bigger than one tile covers, at the aimed tile. */
  const sizeGhost = $derived.by((): Rect | null => {
    if (brushSize < 2 || !aim || !view || readonly) return null;
    const sized =
      tool === "erase" || (tool === "paint" && brush?.kind !== "prefab");
    if (!sized) return null;
    const ts = brushTiles(aim.x, aim.y, brushSize, view.width, view.height);
    if (!ts.length) return null;
    return { x0: ts[0]!.x, y0: ts[0]!.y, x1: ts.at(-1)!.x, y1: ts.at(-1)!.y };
  });

  /** Where a prefab would be stamped, under the pointer. */
  const stampGhost = $derived.by((): Rect | null => {
    const clip = tool === "paint" ? prefabOf(brush) : undefined;
    if (!clip || !hoverTile) return null;
    return {
      x0: hoverTile.x,
      y0: hoverTile.y,
      x1: hoverTile.x + clip.width - 1,
      y1: hoverTile.y + clip.height - 1,
    };
  });
  /** The tiles a multi-part arch would cover, at the aimed tile. */
  const partsGhost = $derived.by((): Rect | null => {
    if (tool !== "paint" || !arch || !aim || readonly) return null;
    const b = index?.arches[arch]?.bounds;
    if (!b) return null;
    return {
      x0: aim.x + b[0],
      y0: aim.y + b[1],
      x1: aim.x + b[2],
      y1: aim.y + b[3],
    };
  });
  let recent = $state<string[]>(loadStringList("cfedit.recentArches"));
  /** A state to go back to: the map and the content types painted on it. */
  interface MapStep {
    /** What the edit did, as the history panel lists it. */
    what: string;
    doc: MapDocument;
    overlay: Overlay;
    /** The selection then, so undoing a move puts it back too. */
    selection: Rect | null;
  }
  /**
   * An item added to or taken from a palette in the brush panel, undone
   * and redone with the map's edits.
   */
  type Step = MapStep | PaletteEdit;
  const isPalette = (s: Step): s is PaletteEdit => "palette" in s;
  const history = new UndoHistory<Step>();
  let selection = $state<Rect | null>(null);
  /** Where a selection being dragged with the Move tool would land. */
  let ghost = $state<Rect | null>(null);
  let anchor: { x: number; y: number } | null = null;
  /** A single selected tile, for the tile list. */
  const tile = $derived(
    selection && selection.x0 === selection.x1 && selection.y0 === selection.y1
      ? { x: selection.x0, y: selection.y0 }
      : null,
  );
  const selectedCount = $derived(
    doc && selection ? objectsIn(doc, selection).length : 0,
  );
  let selectedId = $state<number | null>(null);
  /** When more than one object on the tile is chosen in the tile list. */
  let several = $state.raw<Set<number> | null>(null);
  /** Where a Shift+click in the tile list starts its run. */
  let stackAnchor: number | null = null;
  /** The objects chosen in the tile list (none: the whole selection). */
  const chosen = $derived(
    several ?? new Set(selectedId !== null ? [selectedId] : []),
  );
  /** What moving a one-tile selection moves: the chosen objects, if any. */
  const movingOnly = $derived(tile && chosen.size > 0 ? chosen : undefined);
  let hoverTile = $state<{ x: number; y: number } | null>(null);
  /**
   * The keyboard's tile cursor, where Space and Enter use the tool; shown
   * once a key moves it. `spaceDown`: Space is held, as the mouse button.
   */
  let keyTile = $state<{ x: number; y: number } | null>(null);
  let keyAnchor: { x: number; y: number } | null = null;
  let spaceDown = false;
  let canvasRef: ReturnType<typeof MapCanvas> | undefined = $state();
  let mapPane: HTMLDivElement | undefined = $state();

  /**
   * Jumps from the map to a tab of the right pane: A the brushes (their
   * search), T the tile list, O the object's fields, P the map's.
   */
  function jump(key: string): boolean {
    const to = { a: "brushes", t: "tile", o: "tile", p: "map" }[key];
    if (!to) return false;
    panes.reveal("right", to);
    void tick().then(() => focusIn(key));
    return true;
  }

  function focusIn(key: string) {
    // The tab in front of the right pane, which is this editor's.
    const box = panes.targets.right?.querySelector<HTMLElement>(
      ":scope > .panetab:not([hidden])",
    );
    const q = (sel: string) =>
      box?.querySelector<HTMLElement>(sel) ?? undefined;
    const el =
      key === "a"
        ? (q('.brushes input[type="search"]') ??
          q(".brushes input, .brushes button"))
        : key === "t"
          ? (q(".tiles ol button.selected") ?? q(".tiles ol button"))
          : key === "o"
            ? q(
                ".object input, .object textarea, .object select, .object button",
              )
            : key === "p"
              ? q(".mapprops input")
              : null;
    el?.focus();
    return !!el;
  }
  let notice = $state<string | null>(null);
  /** A short message shown over the map that fades away by itself. */
  let toast = $state<{ text: string; key: number } | null>(null);
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  function flash(text: string) {
    clearTimeout(toastTimer);
    toast = { text, key: (toast?.key ?? 0) + 1 };
    toastTimer = setTimeout(() => (toast = null), 1600);
  }

  // ── Content-type overlay ──────────────────────────────────────────
  // What content type each tile is painted with. It belongs to the copy
  // (saved on the server, never in the map file).
  const overlay = new TypeOverlay(
    () => (readonly ? undefined : copyId),
    (message) => (notice = message),
  );
  $effect(() => overlay.load(copyId));
  // Save what is still waiting when the editor goes away.
  $effect(() => () => overlay.flush());

  // ── Checks ────────────────────────────────────────────────────────
  const checks = useChecks(() =>
    view && path ? { map: view, path, index } : null,
  );
  const problems = $derived(checks.problems);
  const problemMarks = $derived(marksOf(problems));
  const problemSummary = $derived(summaryOf(problems));
  $effect(() => onproblems?.(problems));
  /** The problem last gone to with F8, for the next one. */
  let problemAt = -1;

  /** Selects a tile and an object on it (or an inventory item in it). */
  function showProblem(p: {
    x: number;
    y: number;
    object?: number;
    item?: number[];
  }) {
    if (!doc || !view) return;
    const id = p.object !== undefined ? view.objects[p.object]?.id : undefined;
    selection = rectFrom(p, p);
    keyTile = { x: p.x, y: p.y };
    keyAnchor = keyTile;
    select(id ?? null, p.item ?? []);
  }

  /** The selected object's index in the map's objects, for the overview. */
  const selectedIndex = $derived.by(() => {
    if (!view || selectedId === null) return null;
    const i = view.objects.findIndex((o) => o.id === selectedId);
    return i < 0 ? null : i;
  });

  /** X and Shift+X: the next or previous exit, from the selected one. */
  function stepExit(by: 1 | -1) {
    if (!view) return;
    const list = exits(view, index, path);
    if (list.length === 0) {
      flash("No exits on this map.");
      return;
    }
    const at = list.findIndex((e) => e.object === selectedIndex);
    const next =
      at < 0
        ? by > 0
          ? 0
          : list.length - 1
        : (at + by + list.length) % list.length;
    const e = list[next]!;
    showProblem(e);
    flash(`Exit ${next + 1} of ${list.length}: ${e.label} ${e.detail}`);
  }

  // ── Exits: destinations and links ─────────────────────────────────
  /** The tile exits are set from: the selected one, else the cursor. */
  function exitTile(): { x: number; y: number } | null {
    return tile ?? (selection ? null : keyTile);
  }

  /** Shift+D: copies the tile as a destination for exits. */
  function copyDestination() {
    const t = exitTile();
    if (!doc || !path) return;
    if (!t) {
      flash("Select one tile to copy as a destination.");
      return;
    }
    const arch = exitAt(doc, t.x, t.y, index, selectedId)?.arch;
    const d = { path, x: t.x, y: t.y, ...(arch ? { arch } : {}) };
    holdDestination(d);
    flash(`Destination copied: ${destinationLabel(d)}`);
  }

  /** The tile and destination for setting an exit, or why not. */
  function exitTarget() {
    const d = destination.value;
    const t = exitTile();
    if (!doc || !path || readonly) return null;
    if (!d) {
      flash("Copy a tile as a destination first (Shift+D).");
      return null;
    }
    if (!t) {
      flash("Select the one tile to put the exit on.");
      return null;
    }
    return { d, t };
  }

  /** Shift+W: the exit on the tile leads to the destination. */
  function setExitToDestination() {
    const at = exitTarget();
    if (!at || !doc) return;
    const { d, t } = at;
    const arch = counterpart(d.arch ?? PLAIN_EXIT, index);
    const r = pointExit(doc, t, d, index, arch, selectedId);
    edit("Set the exit's destination", () => r.doc);
    select(r.id);
    flash(
      `${r.created ? "Made an exit" : "The exit"} to ${destinationLabel(d)}.`,
    );
  }

  /** Shift+L: the exit here and the one at the destination lead to each other. */
  function linkBothWays() {
    const at = exitTarget();
    if (!at || !doc || !path) return;
    const { d, t } = at;
    if (d.path === path && d.x === t.x && d.y === t.y) {
      flash("The destination is this tile: pick another one to link.");
      return;
    }
    const r = linkBoth(doc, path, t, d, index, selectedId);
    edit("Link exits both ways", () => r.doc);
    select(r.id);
    if (r.back) {
      holdDestination(r.back);
      flash(
        `This exit leads to ${destinationLabel(d)}. The way back is copied: set it on the exit there to finish.`,
      );
    } else if (d.back) {
      holdDestination(null);
      flash(`Linked both ways with ${destinationLabel(d)}.`);
    } else flash(`Linked both ways with ${d.x}, ${d.y}.`);
  }

  /** Goes to the tile a copied way back belongs on. */
  function goToWayBack() {
    const b = destination.value?.back;
    if (!b) return;
    if (b.path === path) goToTile(b);
    else onopen?.(b.path, { x: b.x, y: b.y });
  }

  /** F8 and Shift+F8: the next or previous problem, on the map. */
  function stepProblem(by: 1 | -1) {
    if (problems.length === 0) {
      flash("No problems found.");
      return;
    }
    problemAt =
      (Math.max(-1, Math.min(problemAt, problems.length)) +
        by +
        problems.length) %
      problems.length;
    const p = problems[problemAt]!;
    showProblem(p);
    flash(`${problemAt + 1} of ${problems.length}: ${p.message}`);
  }
  let generating = $state(false);
  /** Whether the last edit was a Generate, which Re-roll redoes. */
  let generated = $state<MapDocument | null>(null);

  const contentTypes = $derived(
    library.objects.filter((o) => o.kind === "content"),
  );
  const types = $derived<Types>(
    new Map(
      contentTypes.map((o) => [
        o.id,
        { ...(o.data as ContentType), name: o.name },
      ]),
    ),
  );
  const overlayTiles = $derived(
    overlay.show ? overlayMarks(overlay.value, types) : [],
  );

  /** Fills the area like the Fill tool would, on the overlay. */
  function fillTypes(x: number, y: number, id: number) {
    if (!doc || !view) return;
    const tiles = byTile(doc);
    const key = (tx: number, ty: number) => {
      const here = tiles.get(`${tx},${ty}`) ?? [];
      const c = cellOf(here, index);
      const what =
        fillLayer === "floor" ? c.floor.join("|") : (here.at(-1)?.arch ?? "");
      return `${what}#${overlay.value.cells[`${tx},${ty}`] ?? ""}`;
    };
    overlay.paint(region(view.width, view.height, x, y, key), id);
  }

  /** Arches in groups count as their group in examples. */
  function tokens() {
    return libraryTokens(library.objects, builtins, randomGroup);
  }

  /**
   * Fills the painted tiles (those in the selection, if it has any) with
   * arches learned from the examples, as one undo step.
   */
  async function generate() {
    if (!doc || !view || generating) return;
    notice = null;
    overlay.failed = [];
    const cells = cellsToGenerate(
      overlay.value,
      types,
      view.width,
      view.height,
      selection,
    );
    if (cells.length === 0) {
      notice =
        overlay.locked > 0 && overlay.painted > 0
          ? "Every painted tile is locked; unlock some to generate them."
          : "Paint content types on the map first (Types tab), then Generate.";
      return;
    }
    const tok = tokens();
    const examples = library.objects
      .filter((o) => o.kind === "example")
      .map((o) => o.data as Example);
    const rules = learn(examples, types, tok);
    const start = doc;
    const tiles = byTile(start);
    const { width, height } = view;
    const built = buildProblem(
      rules,
      types,
      cells,
      (x, y) =>
        x < 0 || y < 0 || x >= width || y >= height
          ? null
          : cellOf(tiles.get(`${x},${y}`) ?? [], index),
      tok,
      tokenName(library.objects),
    );
    if ("error" in built) {
      notice = `${built.error} (tile ${built.x}, ${built.y})`;
      overlay.failed = [{ x: built.x, y: built.y }];
      return;
    }
    const seed = (Math.random() * 2 ** 32) >>> 0;
    generating = true;
    let outcome;
    try {
      outcome = await solveInWorker(built.problem, seed);
    } catch (e) {
      notice = `Generating failed: ${(e as Error).message}`;
      return;
    } finally {
      generating = false;
    }
    if (doc !== start) {
      notice = "The map changed while generating; try again.";
      return;
    }
    if (!outcome.ok) {
      const c = cells[outcome.cell]!;
      const from = outcome.from >= 0 ? cells[outcome.from] : undefined;
      overlay.failed = [c];
      notice =
        `Could not fill tile ${c.x}, ${c.y}` +
        (from
          ? `: no tile of its type fits ${DIRECTIONS[(outcome.dir + 2) % 4]} of tile ${from.x}, ${from.y}`
          : "") +
        ", even after backing up and trying other seeds. Add examples that show these tiles side by side, or paint fewer tiles.";
      return;
    }
    const before = doc;
    doc = placeTiles(
      doc,
      cells,
      outcome.tiles,
      rules,
      tok,
      randomGroup,
      rng(seed),
      index,
    );
    commit(
      before,
      `Generate ${cells.length} tile${cells.length === 1 ? "" : "s"}`,
    );
    generated = doc;
    notice = `Generated ${cells.length} tile${cells.length === 1 ? "" : "s"}.`;
  }

  /** Generates the last generated area again, with a new seed. */
  async function regenerate() {
    if (generated !== doc) return;
    undoStep();
    await generate();
  }

  /** Takes types and locks off the selection, or off the whole map. */
  function clearOverlay() {
    const was = overlay.value;
    const tiles = selection ? overlayTilesIn(was, selection) : [];
    if (tiles.length > 0) overlay.paint(tiles, CLEAR_TYPE);
    else overlay.set({ cells: {}, locked: {} });
    commit(doc!, "Clear content types", was);
  }

  /** Saves the selection, with the types painted on it, as an example. */
  async function saveExample() {
    if (!doc || !view || !selection) return;
    const sel = selection;
    const ex = snapshot(
      doc,
      sel,
      overlay.value,
      view.width,
      view.height,
      index,
    );
    if (!ex.cells.some((c) => c.label !== null && types.has(c.label))) {
      notice =
        "Paint content types on the tiles of the selection first: they say what the tiles are an example of.";
      return;
    }
    const labelled = [
      ...new Set(ex.cells.flatMap((c) => (c.label === null ? [] : [c.label]))),
    ].map((id) => types.get(id)?.name ?? "?");
    const name = prompt("Name for the example:", labelled.join(", "));
    if (!name?.trim()) return;
    try {
      await saveObject({
        kind: "example",
        name: name.trim(),
        shared: false,
        data: { ...ex, source: path },
      });
      notice = `Saved the example “${name.trim()}”. Generate now learns from it.`;
    } catch (e) {
      notice = `Could not save the example: ${(e as Error).message}`;
    }
  }

  let lastEmitted: string | null = null;
  let strokeStart: MapDocument | null = null;
  let strokeOverlay: Overlay = { cells: {} };
  let strokeSelection: Rect | null = null;
  let strokeWhat = "Edit";

  const view = $derived(doc?.view() ?? null);

  // ── Tiling ────────────────────────────────────────────────────────
  const TILE_KEY: Record<Side, string> = {
    n: "tile_path_1",
    e: "tile_path_2",
    s: "tile_path_3",
    w: "tile_path_4",
  };
  const SIDE_WORDS: [Side, string][] = [
    ["n", "north"],
    ["e", "east"],
    ["s", "south"],
    ["w", "west"],
  ];

  /** Creates the map on `side` of this one at `to`, tiled back to it. */
  async function createNeighbour(side: Side, to: string) {
    if (!doc || !view || !path || readonly) return;
    const name = to.slice(to.lastIndexOf("/") + 1);
    const text = neighbourText(
      name,
      view.width,
      view.height,
      side,
      relativeMapPath(to, path),
      view.header,
    );
    try {
      await createFile(to, { text });
    } catch (e) {
      notice = `Could not create ${to}: ${(e as Error).message}`;
      return;
    }
    setHeader(TILE_KEY[side], relativeMapPath(path, to));
    const word = SIDE_WORDS.find(([s]) => s === side)![1];
    flash(`Created ${to}, tiled to the ${word}.`);
  }

  /** Fills in the empty sides the neighbours' tile paths can work out. */
  async function attachNeighbours() {
    if (!doc || !view || !path || readonly) return;
    const found = await attachPaths(path, view, (p) =>
      mapView(p).catch(() => null),
    );
    if (found.length === 0) {
      notice = "No side could be worked out from the neighbours.";
      return;
    }
    edit(found.length === 1 ? "Attach the map" : "Attach the maps", (d) =>
      found.reduce(
        (acc, f) => acc.withHeaderAttr(TILE_KEY[f.side], f.value),
        d,
      ),
    );
    flash(
      found.length === 1
        ? "Tiled 1 side to its neighbour."
        : `Tiled ${found.length} sides to their neighbours.`,
    );
  }

  // ── Changes since the copy started ────────────────────────────────
  const viewSet = viewSettings("edit");
  /** Whether an object is drawn; editing leaves the others alone. */
  const drawn = $derived(
    shownFilter(viewSet.hidden, viewSet.showInvisible, index),
  );
  /**
   * What an edit of the selection acts on, without the objects on hidden
   * layers: the selection, or `only` the objects chosen in the tile list
   * (wherever their heads are, for big objects). `hidden` says whether
   * that left some out.
   */
  function editable(
    r: Rect,
    chosen?: ReadonlySet<number>,
  ): { rect: Rect; only?: ReadonlySet<number>; hidden: boolean } {
    const d = doc;
    if (chosen) {
      if (!d || !drawn) return { rect: r, only: chosen, hidden: false };
      const only = new Set(
        [...chosen].filter((id) => {
          const o = d.object(id);
          return o !== undefined && drawn(o);
        }),
      );
      return { rect: r, only, hidden: only.size < chosen.size };
    }
    if (!d || !drawn) return { rect: r, hidden: false };
    const rect = shownOnly(d, r, drawn);
    return {
      rect,
      hidden: objectsIn(d, rect).length < objectsIn(d, r).length,
    };
  }
  /** The map the copy started from, read when the changes are first shown. */
  let originMap = $state.raw<{
    key: string;
    view: MapView;
    tiles: Map<string, string>;
  } | null>(null);
  let originError = $state<string | null>(null);
  const originKey = $derived(origin ? `${origin.commit}:${origin.path}` : null);
  $effect(() => {
    const key = originKey;
    if (!key || !origin || !viewSet.showChanges || originMap?.key === key)
      return;
    let live = true;
    originError = null;
    fileText(origin.path, origin.commit)
      .then((t) => {
        if (!live) return;
        const v = MapDocument.parse(t).view();
        originMap = { key, view: v, tiles: tileTexts(v) };
      })
      .catch((e: Error) => live && (originError = e.message));
    return () => {
      live = false;
    };
  });
  const shownOrigin = $derived(
    originMap && originMap.key === originKey && viewSet.showChanges
      ? originMap
      : null,
  );
  const changes = $derived<TileChange[]>(
    shownOrigin && view ? changedTiles(shownOrigin.tiles, tileTexts(view)) : [],
  );
  /** What the view menu says about the changes; undefined: none to show. */
  const changeSummary = $derived.by(() => {
    if (!origin) return undefined;
    if (originError) return `Changes not read: ${originError}`;
    if (!shownOrigin || !view) return "";
    const n = changes.length;
    const head = headerChanged(shownOrigin.view, view);
    if (n === 0) return head ? "Map properties changed" : "No changes";
    return (
      `${n} tile${n === 1 ? "" : "s"} changed` +
      (head ? ", and the map properties" : "")
    );
  });
  /** The change last gone to, for the next one. */
  let changeAt = -1;

  /** The next or previous tile changed since the copy started. */
  function stepChange(by: 1 | -1) {
    if (!origin) return;
    if (!viewSet.showChanges) {
      viewSet.showChanges = true;
      flash("Showing the changes since the copy started.");
      return;
    }
    if (changes.length === 0) {
      flash(shownOrigin ? "No tiles changed." : "Reading the changes…");
      return;
    }
    changeAt =
      (Math.max(-1, Math.min(changeAt, changes.length)) + by + changes.length) %
      changes.length;
    const c = changes[changeAt]!;
    goToTile(c);
    flash(
      `${changeAt + 1} of ${changes.length}: ${c.x}, ${c.y}, ${CHANGE_TEXT[c.kind].toLowerCase()}`,
    );
  }

  // ── Find, replace and mass change ─────────────────────────────────
  let findPanel: FindPanel | undefined = $state();
  const openFind = () => findPanel?.open();
  /** Find opens in its tab of the right pane. */
  const revealFind = () => panes.reveal("right", "find");
  const stepFound = (by: 1 | -1) => findPanel?.step(by);

  /** What the brush replaces found objects with, or why it cannot. */
  function brushReplacement(): Replacement | string {
    const b = brush;
    if (!b) return "Choose a brush first.";
    if (b.kind === "arch") return { kind: "arch", pick: () => b.arch };
    if (b.kind === "random") {
      const g = randomOf(b);
      const r = rng(Date.now());
      return g
        ? { kind: "arch", pick: () => pickRandom(g, r) }
        : "The random group is empty.";
    }
    if (b.kind === "object")
      return { kind: "object", lines: presetObject(b).lines };
    if (b.kind === "prefab") {
      const clip = prefabOf(b);
      return clip ? { kind: "clip", clip } : "The prefab is gone.";
    }
    return "A shape group or a content type cannot replace objects.";
  }

  function replaceAll(
    ids: Set<number>,
    replaceWith: ReplaceWith,
    percent: number,
  ) {
    if (!doc || !view || ids.size === 0) return;
    const by: Replacement | string =
      replaceWith === "nothing"
        ? { kind: "nothing" }
        : replaceWith === "clipboard"
          ? clipboard
            ? { kind: "clip", clip: clipboard }
            : "Nothing copied yet."
          : brushReplacement();
    if (typeof by === "string") {
      notice = by;
      return;
    }
    const density = Math.max(1, Math.min(100, percent || 100)) / 100;
    const random = rng(Date.now());
    const w = view.width;
    const h = view.height;
    let n = 0;
    edit("Replace what was found", (d) => {
      const r = replaceFound(d, ids, by, density, random, w, h, index);
      n = r.replaced;
      return r.doc;
    });
    select(null);
    flash(n === 1 ? "Replaced 1 object." : `Replaced ${n} objects.`);
  }

  function setOnFound(ids: Set<number>, setKey: string, setValue: string) {
    const key = setKey.trim();
    if (!doc || ids.size === 0) return;
    if (!ATTR_NAME.test(key)) {
      notice = "Attribute names are letters, digits and _.";
      return;
    }
    const value = setValue.trim() === "" ? null : setValue.trim();
    let n = 0;
    edit(`Set ${setKey} on what was found`, (d) => {
      const r = setAttribute(d, ids, key, value);
      n = r.changed;
      return r.doc;
    });
    flash(
      `${value === null ? "Took away" : "Set"} ${key} on ${n} object${n === 1 ? "" : "s"}.`,
    );
  }

  $effect(() => {
    if (view)
      oninfo?.({
        name: view.name,
        width: view.width,
        height: view.height,
        objects: view.objects.length,
      });
  });
  const stack = $derived(
    doc && tile ? objectsCovering(doc, tile.x, tile.y, index).reverse() : [],
  );
  /** The inventory item being edited inside the selected object, by path. */
  let selectedPath = $state<number[]>([]);
  /** The object `selectedPath` belongs to; another selection resets it. */
  let pathFor = $state<number | null>(null);
  const selectedObject = $derived(
    selectedId !== null ? (doc?.object(selectedId) ?? null) : null,
  );
  const itemPath = $derived(
    pathFor === selectedId && selectedObject?.at(selectedPath)
      ? selectedPath
      : [],
  );
  /** What the object panel edits: the selected object or an item in it. */
  const target = $derived(selectedObject?.at(itemPath) ?? selectedObject);
  /** The items from the selected object down to the target. */
  const trail = $derived(
    selectedObject
      ? itemPath.map((_, i) => ({
          path: itemPath.slice(0, i + 1),
          arch: selectedObject.at(itemPath.slice(0, i + 1))?.arch ?? "?",
        }))
      : [],
  );

  /** The problems of the target: those of its object and item, no others. */
  const targetProblems = $derived(
    problems.filter(
      (p) =>
        p.object === selectedIndex &&
        (p.item ?? []).join(",") === itemPath.join(","),
    ),
  );

  /** Where the target exit leads, for its "Go there" button, or why not. */
  const follow = $derived.by((): Locate | undefined => {
    const m = view;
    if (!target || !m) return undefined;
    const exit = exitOf(target.view, index, path, m);
    if (!exit) return undefined;
    if (exit.kind === "here") {
      const t = { x: exit.x, y: exit.y };
      return onMap(t, m) ? () => showProblem(t) : "It is off the map.";
    }
    if (exit.kind === "elsewhere")
      return `It leads to ${exit.target}, which is not one of the maps here.`;
    if (exit.kind === "random" && !exit.final)
      return "It leads to a random map, made when a player goes there.";
    const open = onopen;
    if (!open) return "Maps cannot be opened from here.";
    if (exit.kind === "random") return () => open(exit.final!);
    const at = exit.x !== undefined ? { x: exit.x, y: exit.y ?? 0 } : undefined;
    return () => open(exit.path, at);
  });

  // Parse when the text changes from outside (loading, the text tab, a
  // restored version), but not for the text this editor just produced.
  $effect(() => {
    const t = text;
    if (t === lastEmitted) return;
    try {
      doc = MapDocument.parse(t);
      parseError = null;
      // What is shown now; text coming back to an earlier emit (redo)
      // must still be parsed.
      lastEmitted = t;
    } catch (e) {
      doc = null;
      parseError = (e as Error).message;
    }
  });

  function chooseBrush(b: Brush) {
    if (b.kind === "arch") return choose(b.arch);
    brush = b;
    prefabTurns = [];
    // Re-roll redraws with the brush it was drawn with, not a new one.
    lastRoll = null;
    if (tool === "pick" || tool === "select" || tool === "erase")
      tool = "paint";
  }

  function choose(a: string) {
    brush = { kind: "arch", arch: a };
    prefabTurns = [];
    lastRoll = null;
    recent = [a, ...recent.filter((r) => r !== a)].slice(0, 16);
    saveStringList("cfedit.recentArches", recent);
    if (tool === "pick" || tool === "select" || tool === "erase")
      tool = "paint";
  }

  function emit() {
    if (!doc) return;
    lastEmitted = doc.toText();
    onchange?.(lastEmitted);
  }

  /**
   * Records the state before a finished edit for undo: the map, and the
   * painted content types when the edit changed those.
   */
  function commit(
    before: MapDocument,
    what: string,
    overlayBefore: Overlay = overlay.value,
    selectionBefore: Rect | null = selection,
  ) {
    lastRoll = pendingRoll;
    pendingRoll = null;
    if (!doc || (doc === before && overlay.value === overlayBefore)) {
      lastRoll = null;
      return;
    }
    history.record({
      what,
      doc: before,
      overlay: overlayBefore,
      selection: selectionBefore,
    });
    if (doc !== before) emit();
  }

  /** Records a palette change for undo (it is already saved). */
  function paletteEdited(e: PaletteEdit) {
    lastRoll = null;
    pendingRoll = null;
    history.record(e);
  }

  /** Puts a palette's items back as they were before or after `e`. */
  function redoPalette(e: PaletteEdit, back: boolean) {
    setPaletteItems(e.palette, back ? e.before : e.after).then(
      () => flash(back ? `Undone: ${e.what}` : `Redone: ${e.what}`),
      (err: Error) => flash(`The palette could not be changed: ${err.message}`),
    );
  }

  /**
   * Goes to a state from the undo or redo list; `quiet` leaves telling
   * the page about the new text to the caller.
   */
  function restore(step: MapStep, quiet = false) {
    const changed = step.doc !== doc;
    doc = step.doc;
    if (step.selection !== selection) {
      selection = step.selection;
      select(null);
    }
    if (step.overlay !== overlay.value) overlay.set(step.overlay);
    if (changed && !quiet) emit();
  }

  /**
   * From the history panel: undoes (`by` < 0) or redoes `by` steps at
   * once, telling the page about the text once.
   */
  function travel(by: number) {
    lastRoll = null;
    if (!doc || by === 0) return;
    const start = doc;
    for (let i = 0; i < Math.abs(by); i++) {
      const step = by < 0 ? history.undo(swapStep) : history.redo(swapStep);
      if (!step) break;
      if (isPalette(step)) redoPalette(step, by < 0);
      else restore(step, true);
    }
    if (doc !== start) emit();
    canvasRef?.focusMap();
  }

  function edit(what: string, change: (d: MapDocument) => MapDocument) {
    if (!doc || readonly) return;
    const before = doc;
    doc = change(doc);
    commit(before, what);
  }

  /**
   * What goes on the other list when a step is undone or redone: a
   * palette change itself, or the map's state now to come back to.
   */
  function swapStep(step: Step): Step {
    return isPalette(step) || !doc
      ? step
      : { what: step.what, doc, overlay: overlay.value, selection };
  }

  function undoStep() {
    lastRoll = null;
    if (!doc) return;
    const prev = history.undo(swapStep);
    if (!prev) return;
    if (isPalette(prev)) redoPalette(prev, true);
    else restore(prev);
  }

  function redoStep() {
    lastRoll = null;
    if (!doc) return;
    const next = history.redo(swapStep);
    if (!next) return;
    if (isPalette(next)) redoPalette(next, false);
    else restore(next);
  }

  /**
   * The message shown when the stroke began. It is taken away when the
   * stroke ends, not when it begins, so the map does not move under the
   * pointer in the middle of a drag.
   */
  let staleNotice: string | null = null;

  /**
   * A press, drag or release on the map, from the mouse or from the keys
   * (Space and Enter). Each kind of tool has its own handler; a press
   * starts a stroke, which a release records as one undo step.
   */
  function onpointer(e: TileEvent) {
    if (!doc || !view) return;
    if (e.kind === "down") startStroke(e);
    if (e.kind === "up") {
      if (notice === staleNotice) notice = null;
      staleNotice = null;
    }
    const picking = e.alt || tool === "pick";
    if (picking || tool === "select" || readonly) pointSelect(e, picking);
    else if (tool === "wand") pointWand(e);
    else if (tool === "line" || tool === "rect") pointShape(e, tool);
    else if (tool === "move") pointMove(e);
    else pointBrush(e);
  }

  /** Remembers the state a stroke starts from, to undo it as one step. */
  function startStroke(e: TileEvent) {
    // A click moves the keyboard's cursor too, once it is shown.
    if (keyTile) keyTile = { x: e.x, y: e.y };
    strokeStart = doc;
    strokeOverlay = overlay.value;
    strokeSelection = selection;
    strokeWhat = e.button === 2 && tool === "paint" ? "Erase" : strokeLabel();
    staleNotice = notice;
    strokeRandom = rng((Math.random() * 2 ** 32) >>> 0);
  }

  /** What a stroke with the tool and brush in use does, for the history. */
  function strokeLabel(): string {
    const b = brushName ?? "the brush";
    switch (tool) {
      case "paint":
        return `Paint ${b}`;
      case "line":
        return `Line of ${b}`;
      case "rect":
        return `Rectangle of ${b}`;
      case "fill":
        return fillWhat();
      case "erase":
        return "Erase";
      case "move":
        return "Move";
      default:
        return "Edit";
    }
  }

  /** A fill with the brush, for the history. */
  function fillWhat(): string {
    return `Fill with ${brushName ?? "the brush"}`;
  }

  /** Records the finished stroke for undo. */
  function endStroke() {
    if (strokeStart)
      commit(strokeStart, strokeWhat, strokeOverlay, strokeSelection);
    strokeStart = null;
  }

  /**
   * Select (and Pick, and any tool on an old version): a click selects a
   * tile, a drag an area; Shift adds and Ctrl takes away. Pick also
   * chooses the top arch there as the brush.
   */
  function pointSelect(e: TileEvent, picking: boolean) {
    const { x, y } = e;
    if (e.kind === "down") {
      anchor = { x, y };
      selectOp = picking
        ? "replace"
        : e.shift
          ? "add"
          : e.ctrl
            ? "subtract"
            : "replace";
      baseSelection = selection;
      selection = combine(baseSelection, rectFrom(anchor, anchor), selectOp);
      select(
        selectOp === "replace"
          ? (objectsCovering(doc!, x, y, index).at(-1)?.id ?? null)
          : null,
      );
      if (picking && !readonly) {
        const a = pick(doc!, x, y, index);
        if (a) choose(a);
      }
    } else if (e.kind === "drag" && anchor && !picking) {
      selection = combine(baseSelection, rectFrom(anchor, { x, y }), selectOp);
      select(null);
    } else if (e.kind === "up") {
      anchor = null;
    }
  }

  /** The wand: a click selects the objects like the one there. */
  function pointWand(e: TileEvent) {
    if (e.kind === "down")
      wand(e.x, e.y, e.shift ? "add" : e.ctrl ? "subtract" : "replace");
  }

  /** Line and Rect: drag from one end (corner) to the other, then draw. */
  function pointShape(e: TileEvent, shape: "line" | "rect") {
    const at = { x: e.x, y: e.y };
    if (e.kind === "down") {
      anchor = at;
      ghost = shapeTilesRect(shape, anchor, anchor, e.shift);
      return;
    }
    if (!anchor) return;
    const tiles = shapeTilesRect(shape, anchor, at, e.shift);
    if (e.kind === "drag") {
      ghost = tiles;
      return;
    }
    ghost = null;
    anchor = null;
    drawTiles(tiles);
    endStroke();
  }

  /**
   * Move: drag the selection (or the tile pressed on) to move what is on
   * it; the ghost shows where it would land.
   */
  function pointMove(e: TileEvent) {
    const { x, y } = e;
    if (e.kind === "down") {
      if (!selection || !inRect(selection, x, y)) {
        // A new tile: everything on it moves.
        selection = rectFrom({ x, y }, { x, y });
        select(null);
      }
      anchor = { x, y };
      ghost = selection;
    } else if (anchor && selection && doc && view) {
      const dx = x - anchor.x;
      const dy = y - anchor.y;
      const moved = shiftRect(selection, dx, dy);
      if (e.kind === "drag") ghost = moved;
      else {
        const { width, height } = view;
        const e = editable(selection, movingOnly);
        const next = moveIn(doc, e.rect, dx, dy, width, height, index, e.only);
        if (next !== doc) {
          doc = next;
          selection = moved;
        } else if (dx || dy) {
          notice = "That would move objects off the map.";
        }
        ghost = null;
        anchor = null;
      }
    }
    if (e.kind === "up") endStroke();
  }

  /**
   * Paint, Erase and Fill, and the right button (which erases). Paint and
   * Erase work on a square of tiles round the one pointed at; with a
   * content type as the brush they paint or take off types instead.
   */
  function pointBrush(e: TileEvent) {
    const { x, y } = e;
    if (e.kind === "up" || !doc || !view) {
      if (e.kind === "up") endStroke();
      return;
    }
    const { width, height } = view;
    const tiles = brushTiles(x, y, brushSize, width, height);
    const erasing = e.button === 2 || tool === "erase";
    if (brush?.kind === "content" && erasing) {
      // With a content type chosen, erasing takes types off tiles.
      overlay.paint(tiles, CLEAR_TYPE);
    } else if (erasing) {
      const mode = e.shift ? "tile" : eraseMode;
      const g = shapeOf(brush);
      let d = doc;
      for (const t of tiles) {
        d = erase(d, t.x, t.y, mode, index, drawn ?? undefined);
        // Erasing a wall piece re-joins the pieces around it.
        if (g) d = rejoinAround(d, g, t.x, t.y, shapeContext(width, height));
      }
      doc = d;
    } else if (tool === "paint") {
      const first = e.kind === "down";
      if (brush?.kind === "prefab") paintWithBrush(x, y, first);
      else if (brush?.kind === "content") overlay.paint(tiles, brush.id);
      else tiles.forEach((t, i) => paintWithBrush(t.x, t.y, first && i === 0));
    } else if (tool === "fill" && e.kind === "down") {
      // Inside a selection of several tiles, fill every area in it.
      const sel = selection;
      const inside = sel && manyTiles(sel) && inRect(sel, x, y);
      fillWithBrush(x, y, inside ? sel : undefined);
    }
  }

  function paintWithBrush(x: number, y: number, first: boolean) {
    if (!doc || !view) return;
    const b = brush;
    if (!b) {
      if (first) notice = "Choose an arch or a group in the panel first.";
      return;
    }
    if (b.kind === "content") {
      overlay.paint([{ x, y }], b.id);
    } else if (b.kind === "arch") {
      doc = paint(doc, b.arch, x, y, index, insertMode);
    } else if (b.kind === "random") {
      const g = randomOf(b);
      const a = g && pickRandom(g, strokeRandom);
      if (a) doc = paint(doc, a, x, y, index, insertMode);
      else if (first) notice = "That random group has no arches.";
    } else if (b.kind === "shape") {
      const g = shapeOf(b);
      if (g)
        doc = drawShape(
          doc,
          g,
          x,
          y,
          shapeContext(view.width, view.height),
          (d, piece) => putOnTile(d, piece, insertMode, index),
        );
    } else if (b.kind === "object") {
      // A preset: this object, with its attributes, on top (a floor
      // replaces the floor), unless the same object is already on top.
      const want = presetObject(b).movedTo(x, y, doc.newline).lines.join("");
      if (objectsAt(doc, x, y).at(-1)?.lines.join("") === want) return;
      const clip = {
        width: 1,
        height: 1,
        objects: [{ dx: 0, dy: 0, lines: b.lines }],
      };
      doc = pasteAt(doc, clip, x, y, view.width, view.height, index).doc;
    } else if (first) {
      // A prefab is stamped once per click, with its top-left corner here.
      const clip = prefabOf(b);
      if (!clip) return;
      const r = pasteAt(doc, clip, x, y, view.width, view.height, index);
      doc = r.doc;
      if (r.skipped)
        notice = `${r.skipped} object(s) fell outside the map and were left out.`;
    }
  }

  /** Whether a brush picks at random, so that re-rolling makes sense. */
  function rolls(b: Brush | null): boolean {
    if (b?.kind === "random") return true;
    const g = shapeOf(b);
    return (
      !!g?.slots.some((p) => p && typeof p === "object") ||
      (!!g?.interior &&
        typeof g.interior === "object" &&
        "random" in g.interior)
    );
  }

  /** The tiles of a line or rectangle, as a shaped selection. */
  function shapeTilesRect(
    kind: "line" | "rect",
    a: { x: number; y: number },
    b: { x: number; y: number },
    filled: boolean,
  ): Rect {
    const tiles = new Set<string>();
    if (kind === "line") {
      tiles.add(`${a.x},${a.y}`);
      for (const t of lineTiles(a, b)) tiles.add(`${t.x},${t.y}`);
    } else {
      const r = rectFrom(a, b);
      for (let y = r.y0; y <= r.y1; y++)
        for (let x = r.x0; x <= r.x1; x++)
          if (filled || x === r.x0 || x === r.x1 || y === r.y0 || y === r.y1)
            tiles.add(`${x},${y}`);
    }
    return { ...rectFrom(a, b), tiles };
  }

  /** Draws the brush on each tile of a line or rectangle. */
  function drawTiles(r: Rect) {
    if (brush?.kind === "prefab") {
      notice = "Prefabs are stamped one at a time with the Paint tool.";
      return;
    }
    const all = r.tiles ?? new Set<string>();
    // A shape group with an interior draws walls on the edge of a filled
    // area and the interior inside: the tiles whose four neighbours are in
    // the area too.
    const inside = shapeOf(brush)?.interior;
    const inner: { x: number; y: number }[] = [];
    const edge: { x: number; y: number }[] = [];
    for (const t of all) {
      const [x, y] = t.split(",").map(Number) as [number, number];
      const surrounded =
        all.has(`${x},${y - 1}`) &&
        all.has(`${x + 1},${y}`) &&
        all.has(`${x},${y + 1}`) &&
        all.has(`${x - 1},${y}`);
      (inside && surrounded ? inner : edge).push({ x, y });
    }
    const run = () => {
      for (const t of edge) paintWithBrush(t.x, t.y, false);
      if (!inside || inner.length === 0 || !doc) return;
      if (typeof inside === "object" && "content" in inside) {
        overlay.paint(inner, inside.content);
        return;
      }
      for (const t of inner) {
        const a =
          typeof inside === "string"
            ? inside
            : (() => {
                const g = randomGroup(inside.random);
                return g && pickRandom(g, strokeRandom);
              })();
        if (a) doc = paint(doc, a, t.x, t.y, index, insertMode);
      }
    };
    if (!brush) {
      notice = "Choose an arch or a group in the panel first.";
      return;
    }
    run();
    if (rolls(brush)) pendingRoll = run;
  }

  function reroll() {
    const again = lastRoll;
    const before = history.peek();
    if (!again || !before || isPalette(before)) return;
    doc = before.doc;
    strokeRandom = rng((Math.random() * 2 ** 32) >>> 0);
    again();
    pendingRoll = null;
    history.dropRedo();
    emit();
  }

  /**
   * For a wall piece, the pieces a wall may continue with: its own group's
   * and every other wall style's (not benches or tables, which are shape
   * groups too). `null` when the arch is no wall piece.
   */
  function wallLine(arch: string): Set<string> | null {
    const own = wallArches(arch);
    if (!own) return null;
    const out = new Set<string>(own);
    for (const b of builtins)
      if (/wall/i.test(b.family))
        for (const p of b.group.slots) if (typeof p === "string") out.add(p);
    for (const o of library.objects)
      if (o.kind === "shape" && /wall/i.test(o.name))
        for (const a of shapeArches(o.data as ShapeGroup, randomGroup))
          out.add(a);
    return out;
  }

  /** The pieces of the shape group (a wall) an arch is part of. */
  function wallArches(arch: string): Set<string> | null {
    for (const b of builtins) {
      const s = shapeArches(b.group, randomGroup);
      if (s.has(arch)) return s;
    }
    for (const o of library.objects) {
      if (o.kind !== "shape") continue;
      const s = shapeArches(o.data as ShapeGroup, randomGroup);
      if (s.has(arch)) return s;
    }
    return null;
  }

  /** Doors, gates and windows: what sits in a wall's line. */
  function inWall(o: MapObject): boolean {
    const t = objectType(o.view, index);
    return (
      t === 20 || // locked door
      t === 23 || // door
      t === 26 || // timed gate
      t === 91 || // gate
      /window|door|gate|portcullis/i.test(o.arch)
    );
  }

  /** The groups an arch belongs to: its arches, for the wand. */
  function groupArches(arch: string): Set<string> | null {
    for (const b of builtins) {
      const s = shapeArches(b.group, randomGroup);
      if (s.has(arch)) return s;
    }
    for (const o of library.objects) {
      if (o.kind === "shape") {
        const s = shapeArches(o.data as ShapeGroup, randomGroup);
        if (s.has(arch)) return s;
      } else if (o.kind === "random") {
        const s = new Set((o.data as RandomGroup).entries.map((e) => e.arch));
        if (s.has(arch)) return s;
      }
    }
    return null;
  }

  function wand(x: number, y: number, op: "replace" | "add" | "subtract") {
    if (!doc || !view) return;
    const target = stackAt(doc, x, y, index).at(-1);
    if (!target) {
      // An empty tile selects the empty tiles around it (or all of them).
      selection = combine(
        selection,
        emptyTiles(doc, x, y, view.width, view.height, wandContiguous, index),
        op,
      );
      select(null);
      return;
    }
    let match: WandMatch = (o) => o.arch === target.arch;
    // A wall piece selects the whole wall: round its corners and T pieces,
    // across wall styles, and through the doors and windows set in it.
    const wall = wandMode === "arch" ? wallLine(target.arch) : null;
    if (wall) match = (o) => wall.has(o.arch) || inWall(o);
    else if (wandMode === "group") {
      const arches = groupArches(target.arch);
      if (arches) match = (o) => arches.has(o.arch);
      else notice = `${target.arch} is in no group; selecting by arch.`;
    } else if (wandMode === "type") {
      const t = objectType(target.view, index);
      if (t) match = (o) => objectType(o.view, index) === t;
      else notice = `${target.arch} has no type; selecting by arch.`;
    }
    const r = wandSelect(
      doc,
      x,
      y,
      view.width,
      view.height,
      match,
      wandContiguous,
      // Like a fill, the area ends at walls (unless walls are the match);
      // the black `blocked` squares do not end it.
      wall || !stopAtWalls
        ? undefined
        : wallsOn(doc, view.width, view.height, index),
    );
    selection = combine(selection, r, op);
    select(null);
  }

  /** Whether a selection has more than one tile. */
  function manyTiles(r: Rect): boolean {
    return r.tiles ? r.tiles.size > 1 : r.x0 !== r.x1 || r.y0 !== r.y1;
  }

  /**
   * Flood fills from (x, y), or, with `inside`, every area of that
   * selection (from each of its tiles, staying inside it).
   */
  function fillWithBrush(x: number, y: number, inside?: Rect) {
    if (!doc || !view) return;
    const b = brush;
    if (rolls(b)) pendingRoll = () => fillWithBrush(x, y, inside);
    if (!b) {
      notice = "Choose an arch or a group in the panel first.";
      return;
    }
    if (b.kind === "content") {
      fillTypes(x, y, b.id);
      return;
    }
    if (b.kind === "shape") {
      const g = shapeOf(b);
      if (!g) return;
      if (!selection) {
        notice =
          "Select the area first: filling with a shape group re-tiles the walls in the selection.";
        return;
      }
      const r = retile(
        doc,
        g,
        selection,
        allWalls,
        shapeContext(view.width, view.height),
      );
      if (r.tiles === 0)
        notice = "There are no walls in the selection to re-tile.";
      doc = r.doc;
      return;
    }
    if (b.kind === "prefab" || b.kind === "object") {
      notice =
        b.kind === "prefab"
          ? "Prefabs are stamped with the Paint tool."
          : "Presets are drawn with Paint, Line or Rect, not filled.";
      return;
    }
    const g = randomOf(b);
    const what =
      b.kind === "arch"
        ? b.arch
        : () => (g ? pickRandom(g, strokeRandom) : undefined);
    // Floors can only fill the floor layer and other arches the top one,
    // so the brush decides; the choice only matters for mixed groups.
    const arches =
      b.kind === "arch" ? [b.arch] : (g?.entries ?? []).map((e) => e.arch);
    const floors = arches.filter((a) => index?.arches[a]?.is_floor).length;
    if (arches.length && floors === arches.length) fillLayer = "floor";
    else if (arches.length && floors === 0) fillLayer = "top";
    // Density and keep apart pick only some of the area's tiles.
    const density = Number.isFinite(fillDensity)
      ? Math.min(100, Math.max(1, Math.round(fillDensity)))
      : 100;
    const scatter =
      density < 100 || fillApart
        ? { density: density / 100, apart: fillApart, random: rng(Date.now()) }
        : undefined;
    const r = floodFill(
      doc,
      what,
      x,
      y,
      view.width,
      view.height,
      index,
      fillLayer,
      stopAtWalls,
      inside,
      scatter,
    );
    // Filled under something that hides it, like the black `blocked`
    // squares round a map: say so, or it looks as if nothing happened.
    if (r.tiles > 0 && fillLayer === "floor" && index) {
      const here = objectsAt(doc, x, y);
      const cover = here.find(
        (o) => !isFloor(o.view, index) && index.arches[o.arch]?.blocksview,
      );
      if (cover && !here.some((o) => isFloor(o.view, index)))
        notice = `Filled ${r.tiles} tile${r.tiles === 1 ? "" : "s"} under the ${cover.arch} there, which still covers ${r.tiles === 1 ? "it" : "them"}. To show the floor, select them with the Wand (same arch) and delete them.`;
    }
    if (b.kind === "arch" && r.tiles === 0) {
      const floor = index?.arches[b.arch]?.is_floor === true;
      if (fillLayer === "floor" && !floor)
        notice = `${b.arch} is not a floor; fill the top layer to place it.`;
      else if (fillLayer === "top" && floor)
        notice = `${b.arch} is a floor; fill the floor layer to place it.`;
    }
    doc = r.doc;
  }

  async function savePrefab() {
    if (!doc || !selection) return;
    const clip = copyIn(doc, selection);
    if (clip.objects.length === 0) {
      notice = "The selection is empty.";
      return;
    }
    const name = prompt("Name for the prefab:");
    if (!name?.trim()) return;
    try {
      const saved = await saveObject({
        kind: "prefab",
        name: name.trim(),
        shared: false,
        data: clip,
      });
      notice = `Saved the prefab “${saved.name}”. Pick it in Prefabs and click with Paint to stamp it.`;
    } catch (e) {
      notice = (e as Error).message;
    }
  }

  /** A message that could not be saved, shown under its box. */
  let blockError = $state<{ id: number; key: string; message: string } | null>(
    null,
  );

  /** Sets or removes a message block on an object or the map header. */
  function setBlock(o: MapObject, key: string, text: string) {
    if ((o.block(key) ?? "") === text.replace(/\r?\n$/, "")) return;
    try {
      // Check the text before recording an edit.
      o.withBlock(key, text, "\n");
    } catch (e) {
      blockError = { id: o.id, key, message: (e as Error).message };
      return;
    }
    blockError = null;
    if (o === target) {
      updateTarget((t) => t.withBlock(key, text, doc!.newline));
      return;
    }
    edit(`Change ${key}`, (d) => {
      const current = d.object(o.id);
      return current ? d.replace(current.withBlock(key, text, d.newline)) : d;
    });
  }

  /** Sets several attributes of `o` in one edit, such as a tile's x and y. */
  function setAttrs(o: MapObject, pairs: [string, string | null][]) {
    const apply = (t: MapObject) =>
      pairs.reduce((a, [k, v]) => a.withAttr(k, v, doc!.newline), t);
    if (o === target) updateTarget(apply);
    else
      edit(`Set ${pairs.map(([k]) => k).join(" and ")}`, (d) =>
        d.replace(apply(o)),
      );
  }

  /** What a tile field's button does: select the tile here, or open the
   * map an exit leads to. */
  function locate(o: MapObject, keys: [string, string], t: Tile) {
    if (!view) return "The map is not loaded.";
    return locateTile(o.view, keys, t, {
      index,
      path,
      map: view,
      here: (t) => showProblem(t),
      open: onopen,
    });
  }

  let picker: TilePicker | undefined = $state();

  /** Picks a tile on this map, as it is being edited. */
  function pickHere(label: string, value: Tile | null, set: (t: Tile) => void) {
    if (!view || !path) return;
    picker?.open({ path, view, label, value, onpick: set });
  }

  /** What a coordinate field's pick button does: picks on this map, or on
   * the map an exit leads to. */
  function pickTile(
    o: MapObject,
    keys: [string, string],
    label: string,
    value: Tile | null,
    set: (t: Tile) => void,
  ): Locate {
    if (!view) return "The map is not loaded.";
    const on = pickMap(o.view, keys, { index, path, map: view });
    if (typeof on === "string") return on;
    const p = on.path;
    return p === null
      ? () => pickHere(label, value, set)
      : () => picker?.open({ path: p, label, value, onpick: set });
  }

  function setAttr(o: MapObject, key: string, value: string | null) {
    if (o === target) updateTarget((t) => t.withAttr(key, value, doc!.newline));
    else
      edit(value === null ? `Remove ${key}` : `Set ${key}`, (d) =>
        d.replace(o.withAttr(key, value, d.newline)),
      );
  }

  /** Sets an attribute of an item in the target's inventory, such as an event. */
  function setItemAttr(path: number[], key: string, value: string | null) {
    updateTarget((t) => {
      const item = t.at(path);
      return item
        ? t.withItem(path, item.withAttr(key, value, doc!.newline))
        : t;
    });
  }

  /** Adds an item to the end of the target's inventory. */
  function addItemTo(item: MapObject) {
    if (selectedId === null) return;
    const into = { id: selectedId, path: itemPath };
    edit("Add an event", (d) => addInto(d, into, item));
  }

  /** Removes the item at `path` from the target's inventory. */
  function removeItem(path: number[]) {
    updateTarget((t) => t.withItem(path, null));
  }

  /** Opens a file of the repository. */
  function openFile(path: string) {
    go({ kind: "file", path });
  }

  function select(id: number | null, p: number[] = []) {
    selectedId = id;
    selectedPath = p;
    pathFor = id;
    several = null;
    stackAnchor = id;
  }

  /**
   * Chooses objects in the tile list: a click chooses one, Ctrl+click adds
   * or takes one away, Shift+click chooses a run from the last one clicked.
   */
  function chooseInStack(
    id: number,
    e: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean },
  ) {
    const ids = stack.map((o) => o.id);
    let next: Set<number>;
    if (e.ctrlKey || e.metaKey) {
      next = new Set(chosen);
      if (next.has(id)) next.delete(id);
      else next.add(id);
    } else if (
      e.shiftKey &&
      stackAnchor !== null &&
      ids.includes(stackAnchor)
    ) {
      const [a, b] = [ids.indexOf(stackAnchor), ids.indexOf(id)].sort(
        (p, q) => p - q,
      );
      next = new Set(ids.slice(a!, b! + 1));
    } else return select(id);
    const anchor = e.shiftKey ? stackAnchor : id;
    chooseSet(next);
    stackAnchor = anchor;
  }

  function chooseSet(ids: Set<number>) {
    if (ids.size <= 1) return select(ids.values().next().value ?? null);
    select(null);
    several = ids;
  }

  /** Changes the object or inventory item the panel edits. */
  function updateTarget(change: (o: MapObject) => MapObject) {
    const id = selectedId;
    const p = itemPath;
    if (id === null) return;
    edit("Change the object", (d) => {
      const top = d.object(id);
      const item = top?.at(p);
      return top && item ? d.replace(top.withItem(p, change(item))) : d;
    });
  }

  // ── Inventories ───────────────────────────────────────────────────
  const SLOT_TYPE = "application/x-cfedit-slot";

  function dragStart(e: DragEvent, slot: Slot) {
    if (!e.dataTransfer) return;
    e.dataTransfer.setData(SLOT_TYPE, JSON.stringify(slot));
    // A brush too, to drop on a palette in the brush panel.
    const o = doc?.object(slot.id)?.at(slot.path);
    if (o) e.dataTransfer.setData(BRUSH_TYPE, JSON.stringify(brushOf(o)));
    e.dataTransfer.effectAllowed = "copyMove";
  }

  function dragOver(e: DragEvent) {
    if (!readonly && e.dataTransfer?.types.includes(SLOT_TYPE)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
    }
  }

  function dragged(e: DragEvent): Slot | null {
    e.preventDefault();
    try {
      return JSON.parse(e.dataTransfer?.getData(SLOT_TYPE) ?? "") as Slot;
    } catch {
      return null;
    }
  }

  /** Drops something into the inventory of `into`. */
  function dropInto(e: DragEvent, into: Slot) {
    const from = dragged(e);
    if (from) putInto(from, into);
  }

  /**
   * What "Pick up" holds, to put inside something else: the keyboard's way
   * to drag an object or an item. Any other edit lets go of it.
   */
  let held = $state.raw<{ slot: Slot; arch: string; doc: MapDocument } | null>(
    null,
  );
  $effect(() => {
    if (held && doc !== held.doc) held = null;
  });

  function pickUp() {
    if (!doc || selectedId === null || !target) return;
    held = { slot: { id: selectedId, path: itemPath }, arch: target.arch, doc };
    flash(`Holding ${target.arch}: choose where it goes, then Put inside.`);
  }

  function putHeldInside() {
    const h = held;
    if (!h || selectedId === null) return;
    held = null;
    putInto(h.slot, { id: selectedId, path: itemPath });
  }

  function putHeldOnTile() {
    const h = held;
    if (!h || !tile || h.slot.path.length === 0) return;
    held = null;
    const t = tile;
    edit("Put an item on the map", (d) => moveOut(d, h.slot, t.x, t.y, index));
    select(h.slot.id);
  }

  /** Moves `from` into the inventory of `into`. */
  function putInto(from: Slot, into: Slot) {
    if (!doc) return;
    const next = moveInto(doc, from, into);
    if (!next) {
      notice = "Something cannot go inside itself or what it holds.";
      return;
    }
    edit("Put an item into another", () => next);
    // The paths in one object shift when an item leaves it.
    select(into.id, from.id === into.id ? [] : into.path);
  }

  /** Drops an inventory item onto the selected tile, on top. */
  function dropOnTile(e: DragEvent) {
    const from = dragged(e);
    if (!doc || !from || !tile) return;
    if (from.path.length === 0) return;
    const t = tile;
    edit("Put an item on the map", (d) => moveOut(d, from, t.x, t.y, index));
    select(from.id);
  }

  /** The brush as one object to put into an inventory, if it is one. */
  function brushItem(): MapObject | null {
    const b = brush;
    const nl = doc?.newline ?? "\n";
    if (b?.kind === "arch") return MapObject.create(b.arch, 0, 0, nl);
    if (b?.kind === "object") return presetObject(b);
    if (b?.kind === "random") {
      const a = randomOf(b) && pickRandom(randomOf(b)!, rng(Date.now()));
      return a ? MapObject.create(a, 0, 0, nl) : null;
    }
    return null;
  }

  function addBrushItem() {
    const item = brushItem();
    if (!item || selectedId === null) {
      notice =
        "Choose an arch, a preset or a random group to add to the inventory.";
      return;
    }
    const into = { id: selectedId, path: itemPath };
    edit("Add an item", (d) => addInto(d, into, item));
    select(into.id, into.path);
  }

  function moveItem(delta: -1 | 1) {
    if (selectedId === null || itemPath.length === 0) return;
    const slot = { id: selectedId, path: itemPath };
    const before = doc;
    edit("Move an item", (d) => reorderItem(d, slot, delta));
    // Already first or last: nothing moved, so the item stays chosen.
    if (doc === before) return;
    select(slot.id, [...itemPath.slice(0, -1), itemPath.at(-1)! + delta]);
  }

  function takeOut() {
    if (selectedId === null || itemPath.length === 0 || !selectedObject) return;
    const slot = { id: selectedId, path: itemPath };
    const { x, y } = selectedObject.view;
    edit("Take an item out", (d) => moveOut(d, slot, x, y, index));
    select(slot.id);
  }

  /** Deletes the target: an inventory item, or the whole object. */
  function deleteTarget() {
    if (!selectedObject) return;
    if (itemPath.length === 0) return deleteObject(selectedObject);
    const id = selectedObject.id;
    const p = itemPath;
    edit("Delete an item", (d) => {
      const top = d.object(id);
      return top ? d.replace(top.withItem(p, null)) : d;
    });
    select(id, p.slice(0, -1));
  }

  function copySelection(cut: boolean) {
    if (!doc || !selection) return;
    const { rect: r, only, hidden } = editable(selection, movingOnly);
    clipboard = copyIn(doc, r, only);
    const n = clipboard.objects.length;
    flash(
      `${cut ? "Cut" : "Copied"} ${n} object${n === 1 ? "" : "s"}.` +
        (hidden ? " Hidden layers were left out." : ""),
    );
    if (cut) {
      edit("Cut", (d) => (only ? d.remove(new Set(only)) : deleteIn(d, r)));
      select(null);
    }
  }

  function pasteClip() {
    if (!doc || !view || !clipboard) return;
    // At the selection; with none, at the tile under the pointer.
    const at = selection
      ? { x: selection.x0, y: selection.y0 }
      : (hoverTile ?? { x: 0, y: 0 });
    const clip = clipboard;
    let result: ReturnType<typeof pasteAt> | null = null;
    edit("Paste", (d) => {
      result = pasteAt(d, clip, at.x, at.y, view.width, view.height, index);
      return result.doc;
    });
    if (result) {
      const r: ReturnType<typeof pasteAt> = result;
      selection = r.rect;
      select(null);
      if (r.skipped)
        notice = `Pasted; ${r.skipped} object(s) fell outside the map and were left out.`;
      else flash(`Pasted ${clip.objects.length} object(s).`);
    }
  }

  /** Pastes the clipboard over the selection, again and again. */
  function pasteTiledClip() {
    if (!doc || !view || !clipboard || !selection) return;
    const clip = clipboard;
    const sel = selection;
    const { width, height } = view;
    let pasted = 0;
    edit("Paste tiled", (d) => {
      const r = pasteTiled(d, clip, sel, width, height, index);
      pasted = r.pasted;
      return r.doc;
    });
    flash(
      pasted
        ? `Pasted ${pasted} object(s).`
        : "Nothing pasted: no copy lands on the selection.",
    );
  }

  /** Changes the selection only (grow, shrink or invert); not the map. */
  function changeSelection(
    change: (r: Rect | null, width: number, height: number) => Rect | null,
  ) {
    if (!view) return;
    selection = change(selection, view.width, view.height);
    select(null);
    if (!selection) flash("Nothing is selected now.");
  }

  function deleteSelection() {
    if (!selection) return;
    // One tile with a chosen object: delete just that object.
    if (tile && selectedObject) {
      if (drawn && !drawn(selectedObject))
        flash("Hidden layers were left out.");
      else deleteTarget();
      return;
    }
    // Several chosen in the tile list: delete those.
    const chosen = tile && several ? several : undefined;
    const { rect: r, only, hidden } = editable(selection, chosen);
    edit("Delete the selection", (d) =>
      only ? d.remove(new Set(only)) : deleteIn(d, r),
    );
    select(null);
    if (hidden) flash("Hidden layers were left out.");
  }

  /**
   * Objects being moved with the arrow keys. They are lifted off the map
   * (`base`) and put down again at each step, so passing over other
   * objects does not overwrite them; only where they stop counts.
   */
  let floating: {
    origin: MapDocument;
    base: MapDocument;
    objects: MapObject[];
    rect: Rect;
    /** The maps each step made, with how far the objects had moved. */
    steps: Map<MapDocument, [number, number]>;
  } | null = null;

  function nudge(dx: number, dy: number) {
    if (!doc || !view || !selection) return;
    // Carry on with the same objects while the map is one this move made
    // (also after undoing some of its steps) and the selection is where
    // the move left it; anything else (such as a new selection) starts
    // anew.
    let f = floating;
    const step = f?.steps.get(doc);
    if (!f || !step || !sameRect(selection, shiftRect(f.rect, ...step))) {
      const e = editable(selection, movingOnly);
      const only = e.only;
      const objects = only
        ? doc.objects().filter((o) => only.has(o.id))
        : objectsIn(doc, e.rect);
      if (objects.length === 0) return;
      f = floating = {
        origin: doc,
        base: doc.remove(new Set(objects.map((o) => o.id))),
        objects,
        rect: selection,
        steps: new Map([[doc, [0, 0]]]),
      };
    }
    const [mx, my] = f.steps.get(doc)!;
    const tx = mx + dx;
    const ty = my + dy;
    const r = shiftRect(f.rect, tx, ty);
    if (r.x0 < 0 || r.y0 < 0 || r.x1 >= view.width || r.y1 >= view.height)
      return;
    const nl = doc.newline;
    const next =
      tx === 0 && ty === 0
        ? f.origin
        : place(
            f.base,
            f.objects.map((o) => o.movedTo(o.view.x + tx, o.view.y + ty, nl)),
            index,
          );
    edit("Move the selection", () => next);
    f.steps.set(next, [tx, ty]);
    selection = r;
  }

  /** Moves the selection itself (not what is in it) by (dx, dy). */
  function shiftSelection(dx: number, dy: number) {
    if (!doc || !view || !selection) return;
    const r = selection;
    if (
      r.x0 + dx < 0 ||
      r.y0 + dy < 0 ||
      r.x1 + dx >= view.width ||
      r.y1 + dy >= view.height
    )
      return;
    const next = shiftRect(r, dx, dy);
    selection = next;
    // Like clicking the tile: its top object is chosen.
    select(
      next.x0 === next.x1 && next.y0 === next.y1 && !next.tiles
        ? (objectsCovering(doc, next.x0, next.y0, index).at(-1)?.id ?? null)
        : null,
    );
  }

  function deleteObject(o: MapObject) {
    edit(`Delete ${o.arch}`, (d) => d.remove(new Set([o.id])));
    if (chosen.has(o.id)) select(null);
  }

  /** Adds an attribute typed in the raw view; false when it is refused. */
  function addAttr(o: MapObject, key: string, value: string): boolean {
    if (!ATTR_NAME.test(key)) {
      notice = "Attribute names are letters, digits and _.";
      return false;
    }
    if (key === "x" || key === "y") {
      notice = "x and y are where the object is: move it with the Move tool.";
      return false;
    }
    setAttr(o, key, value);
    return true;
  }

  function setHeader(key: string, value: string) {
    const v = value.trim();
    if ((key === "width" || key === "height") && !/^[1-9][0-9]{0,3}$/.test(v)) {
      notice = `${key} must be a whole number from 1 to 9999.`;
      headerKey++;
      return;
    }
    const problem = headerValueProblem(key, v);
    if (problem) {
      notice = problem;
      headerKey++;
      return;
    }
    if ((key === "width" || key === "height") && doc && view) {
      const axis = key === "width" ? "x" : "y";
      const old = axis === "x" ? view.width : view.height;
      const size = Number(v);
      if (size < old) {
        // Take away empty columns (rows) at the right (bottom), then at the
        // left (top); ask where the map starts only when that is not enough.
        const used = usedLines(doc, axis, old, index);
        const start = trimStart(used, old - size);
        if (start !== null) return crop(axis, size, start);
        const losses = cropLosses(
          doc,
          axis,
          old,
          size,
          axis === "x" ? view.height : view.width,
          index,
        );
        shrinking = {
          axis,
          size,
          cut: old - size,
          // Start where the fewest objects go.
          start: losses.indexOf(Math.min(...losses)),
          losses,
        };
        return;
      }
    }
    edit(`Set the map's ${key}`, (d) =>
      d.withHeaderAttr(key, v === "" ? null : v),
    );
  }

  /** Sets both keys of a tile field, such as the entry point, in one edit. */
  function setTile(f: HeaderField, t: Tile | null) {
    edit(`Set the map's ${f.label.toLowerCase()}`, (d) =>
      d
        .withHeaderAttr(f.key, t ? String(t.x) : null)
        .withHeaderAttr(f.yKey!, t ? String(t.y) : null),
    );
  }

  // ── Shrinking the map ─────────────────────────────────────────────
  /** Re-renders the map property fields, to undo a value typed there. */
  let headerKey = $state(0);
  /** A shrink that needs to know where the new map starts. */
  let shrinking = $state<{
    axis: "x" | "y";
    size: number;
    cut: number;
    start: number;
    /** How many objects go, for each start. */
    losses: number[];
  } | null>(null);

  /** The part of the map that stays, shown on the map while asking. */
  const shrinkRect = $derived.by((): Rect | null => {
    if (!shrinking || !view) return null;
    const { axis, size, start } = shrinking;
    return axis === "x"
      ? { x0: start, y0: 0, x1: start + size - 1, y1: view.height - 1 }
      : { x0: 0, y0: start, x1: view.width - 1, y1: start + size - 1 };
  });
  /** How many objects the asked-for shrink would remove. */
  const shrinkLoss = $derived(
    shrinking ? (shrinking.losses[shrinking.start] ?? 0) : 0,
  );

  function crop(axis: "x" | "y", size: number, start: number) {
    if (!doc) return;
    const old = doc.view();
    reshape(
      {
        x0: axis === "x" ? start : 0,
        y0: axis === "y" ? start : 0,
        width: axis === "x" ? size : old.width,
        height: axis === "y" ? size : old.height,
      },
      start
        ? `Took away ${start} empty ${axis === "x" ? "column" : "row"}${start === 1 ? "" : "s"} at the ${axis === "x" ? "left" : "top"} too.`
        : "",
    );
  }

  /**
   * Moves the map's tiles: tile (x0, y0) becomes 0, 0 of a map of the
   * new size (a crop, a shift, or growing at the left or top). Objects
   * past the edges go; the entry point and the exits on the map that lead
   * within it follow their tiles, and exits on other maps into it are
   * offered a fix. `what` says what was done.
   */
  function reshape(move: TileMove, what: string) {
    if (!doc || readonly) return;
    const old = doc.view();
    let own: ExitFix[] = [];
    let removed = 0;
    edit("Change the map's size", (d) => {
      let next: MapDocument;
      ({ doc: next, removed } = cropMap(
        d,
        move.x0,
        move.y0,
        move.width,
        move.height,
        index,
      ));
      // Exits on the map that lead within it follow their tiles.
      if (path)
        ({ doc: next, fixed: own } = fixExitsInto(
          next,
          path,
          path,
          move,
          index,
        ));
      return next;
    });
    selection = null;
    select(null);
    const said = what ? [what] : [];
    if (own.length)
      said.push(
        `${own.length} exit${own.length === 1 ? "" : "s"} on the map now lead${own.length === 1 ? "s" : ""} where ${own.length === 1 ? "its tile" : "their tiles"} went.`,
      );
    if (removed) {
      // Worth more than a moment's look.
      said.push(
        `${removed} object${removed === 1 ? "" : "s"} went past the edge and ${removed === 1 ? "was" : "were"} removed; Undo brings ${removed === 1 ? "it" : "them"} back.`,
      );
      notice = said.join(" ");
    } else if (said.length) flash(said.join(" "));
    if (path && copyId !== undefined && movesTiles(move, old))
      void offerExitFixes(path, move);
  }

  // ── Exits on other maps into this one ─────────────────────────────
  /** Exits on other maps to fix after the map's tiles moved. */
  let exitFixing = $state<{
    path: string;
    move: TileMove;
    fixes: Map<string, ExitFix[]>;
  } | null>(null);

  /**
   * Looks for exits on other maps that lead to tiles of this one that
   * moved or went, and offers to fix them.
   */
  async function offerExitFixes(target: string, move: TileMove) {
    try {
      const fixes = fixesByFile(await exitsInto(target), move);
      if (fixes.size) exitFixing = { path: target, move, fixes };
    } catch (e) {
      notice = `Could not look for exits into the map: ${(e as Error).message}`;
    }
  }

  function closeExitFixes(report: string | null) {
    exitFixing = null;
    if (report) notice = report;
  }

  function closeShrink(apply: boolean) {
    const s = shrinking;
    shrinking = null;
    if (apply && s) crop(s.axis, s.size, s.start);
    else headerKey++;
    // The size field was drawn anew (or the map changed): give it focus
    // back, as the dialog would have.
    if (s)
      void tick().then(() =>
        document
          .querySelector<HTMLElement>(
            `input[aria-label="Map ${s.axis === "x" ? "width" : "height"}"]`,
          )
          ?.focus(),
      );
  }

  function thumb(a: string): string | null {
    if (!index) return null;
    const face = objectFace({ arch: a, x: 0, y: 0, attrs: [] }, index);
    return face ? faceUrl(face, index.commit) : null;
  }

  /**
   * Whether a key is for the map: pressed on the map itself or on nothing
   * in particular (a button keeps Space and Enter for itself).
   */
  function forMap(e: KeyboardEvent): boolean {
    const t = e.target;
    return (
      t === document.body ||
      t === null ||
      (t instanceof HTMLCanvasElement && !!mapPane?.contains(t))
    );
  }

  /** The keyboard cursor, placed first where the user is looking. */
  function cursorTile(): { x: number; y: number } {
    keyTile ??= selection
      ? { x: selection.x0, y: selection.y0 }
      : (hoverTile ?? { x: 0, y: 0 });
    return keyTile;
  }

  /** Sends the tool a press, drag or release at tile `t`. */
  function press(
    kind: TileEvent["kind"],
    t: { x: number; y: number },
    e: {
      shiftKey: boolean;
      ctrlKey: boolean;
      metaKey: boolean;
      altKey?: boolean;
    },
  ) {
    onpointer({
      kind,
      x: t.x,
      y: t.y,
      button: 0,
      shift: e.shiftKey,
      ctrl: e.ctrlKey || e.metaKey,
      alt: e.altKey ?? false,
    });
  }

  /**
   * An arrow key: moves the cursor. While Space is held it drags the tool
   * there. Otherwise Select moves the selection with it (Shift: grows it
   * from where it started), and Move moves what is selected; with the
   * other tools a one-tile selection follows, so the tile list shows what
   * is under the cursor. `edge` (Ctrl) takes the cursor to the map's edge
   * instead of one tile; `step` is how many tiles it moves (a screen for
   * Page Up and Down).
   */
  function arrow(
    dx: number,
    dy: number,
    shift: boolean,
    edge = false,
    step = 1,
  ) {
    if (!view || !doc) return;
    const first = keyTile === null;
    const from = cursorTile();
    const far = edge ? Math.max(view.width, view.height) : step;
    const to = {
      x: Math.max(0, Math.min(view.width - 1, from.x + dx * far)),
      y: Math.max(0, Math.min(view.height - 1, from.y + dy * far)),
    };
    if (spaceDown) {
      keyTile = to;
      if (to.x !== from.x || to.y !== from.y)
        press("drag", to, { shiftKey: shift, ctrlKey: false, metaKey: false });
      return;
    }
    const selecting = tool === "select" || readonly;
    if (first && selecting && !selection) {
      // The first key shows the cursor where it starts, and selects it.
      selection = rectFrom(from, from);
      select(objectsCovering(doc, from.x, from.y, index).at(-1)?.id ?? null);
      keyAnchor = from;
      return;
    }
    if (tool === "move" && !readonly && selection && !edge) {
      const before = doc;
      nudge(to.x - from.x, to.y - from.y);
      if (doc !== before) keyTile = to;
      return;
    }
    keyTile = to;
    if (!selecting) {
      keyAnchor = to;
      if (tool !== "move" && (!selection || !manyTiles(selection))) {
        selection = rectFrom(to, to);
        select(objectsCovering(doc, to.x, to.y, index).at(-1)?.id ?? null);
      }
      return;
    }
    if (shift) {
      keyAnchor ??= from;
      selection = rectFrom(keyAnchor, to);
      select(null);
    } else if (selection && manyTiles(selection) && !edge) {
      shiftSelection(dx, dy);
      keyAnchor = to;
    } else {
      keyAnchor = to;
      selection = rectFrom(to, to);
      select(objectsCovering(doc, to.x, to.y, index).at(-1)?.id ?? null);
    }
  }

  /**
   * The tile pointed out, such as where a followed exit leads, is
   * selected once the map is in, with its top object, as a click there
   * with Select would; the keyboard's cursor starts there too.
   */
  let focusDone: { x: number; y: number } | null = null;
  $effect(() => {
    const f = focus;
    const d = doc;
    if (!f || !d || f === focusDone) return;
    focusDone = f;
    const { width, height } = d.view();
    if (f.x < 0 || f.y < 0 || f.x >= width || f.y >= height) return;
    const to = { x: f.x, y: f.y };
    keyTile = to;
    keyAnchor = to;
    selection = rectFrom(to, to);
    select(objectsCovering(d, to.x, to.y, index).at(-1)?.id ?? null);
  });

  /** Whether the content types' keys and buttons are offered. */
  const typesInUse = $derived(
    overlay.painted + overlay.locked > 0 || brush?.kind === "content",
  );

  useShortcuts(() => (active ? mapShortcuts(readonly, typesInUse) : []));

  /**
   * Flood without the mouse: every area of a selection of several tiles,
   * else from the keyboard's cursor or the selected tile.
   */
  function fillFromKeys() {
    const many = selection && manyTiles(selection) ? selection : undefined;
    const from = many
      ? { x: many.x0, y: many.y0 }
      : (keyTile ?? (selection ? { x: selection.x0, y: selection.y0 } : null));
    if (!from) {
      notice = "Select the tile to fill from first.";
      return;
    }
    const before = doc;
    if (!before) return;
    fillWithBrush(from.x, from.y, many);
    commit(before, fillWhat());
  }

  /** Puts the keyboard's cursor on tile `t`, as the arrow keys would. */
  function goToTile(t: { x: number; y: number }) {
    if (!doc) return;
    keyTile = t;
    keyAnchor = t;
    if (tool !== "move" || readonly) {
      selection = rectFrom(t, t);
      select(objectsCovering(doc, t.x, t.y, index).at(-1)?.id ?? null);
    }
    canvasRef?.focusMap();
  }

  useCommands(
    () => {
      if (!active) return [];
      const g = "Map editor";
      const c = (label: string, run: () => void, keys?: string): Command => ({
        label,
        group: g,
        keys,
        run,
      });
      const out: Command[] = [
        c("Focus the map", () => canvasRef?.focusMap(), "G"),
        c("Go to the tile list", () => jump("t"), "T"),
        c("Go to the object's fields", () => jump("o"), "O"),
        c("Go to the map's fields", () => jump("p"), "P"),
        c("Find, replace and change objects", () => void openFind(), "Ctrl+F"),
        c("Go to the next object found", () => stepFound(1), "F3"),
        c("Go to the previous object found", () => stepFound(-1), "Shift+F3"),
        c("Go to the next problem", () => stepProblem(1), "F8"),
        c("Go to the next exit", () => stepExit(1), "X"),
        c("Go to the previous exit", () => stepExit(-1), "Shift+X"),
        c("Go to the previous problem", () => stepProblem(-1), "Shift+F8"),
      ];
      if (origin)
        out.push(
          c(
            viewSet.showChanges
              ? "Hide the changes since the copy started"
              : "Show the changes since the copy started",
            () => (viewSet.showChanges = !viewSet.showChanges),
          ),
          c("Go to the next change since the copy started", () =>
            stepChange(1),
          ),
          c("Go to the previous change since the copy started", () =>
            stepChange(-1),
          ),
        );
      if (path)
        out.push(
          c(
            "Copy the tile as a destination for exits",
            copyDestination,
            "Shift+D",
          ),
        );
      if (destination.value?.back)
        out.push(c("Go to where the way back goes", goToWayBack));
      if (selection)
        out.push(c("Copy the selection", () => copySelection(false), "Ctrl+C"));
      if (path && view)
        for (const [side, word] of SIDE_WORDS) {
          const to = tilePath(path, view, side);
          if (to)
            out.push(c(`Go to the map to the ${word}`, () => onopen?.(to)));
        }
      if (readonly) return out;
      if (selection)
        out.push(
          c("Grow the selection by a tile", () =>
            changeSelection((r, w, h) => (r ? growSelection(r, w, h) : r)),
          ),
          c("Shrink the selection by a tile", () =>
            changeSelection((r, w, h) => (r ? shrinkSelection(r, w, h) : r)),
          ),
        );
      out.push(
        c("Invert the selection", () =>
          changeSelection((r, w, h) => invertSelection(r, w, h)),
        ),
      );
      if (clipboard && selection)
        out.push(c("Paste tiled over the selection", pasteTiledClip));
      out.push(
        c("Go to the brushes", () => jump("a"), "A"),
        ...TOOLS.map((t) =>
          c(`Tool: ${t.label}`, () => (tool = t.id), t.key.toUpperCase()),
        ),
        c("Undo", undoStep, "Ctrl+Z"),
        c("Redo", redoStep, "Ctrl+Y"),
        c("Make the brush bigger", () => stepBrushSize(1), "]"),
        c("Make the brush smaller", () => stepBrushSize(-1), "["),
        ...ERASE_MODES.map(([m, label]) =>
          c(`Erase: ${label.toLowerCase()}`, () => {
            eraseMode = m;
            tool = "erase";
          }),
        ),
      );
      if (clipboard) out.push(c("Paste", pasteClip, "Ctrl+V"));
      if (destination.value && path)
        out.push(
          c(
            "Set the exit on the tile to the destination",
            setExitToDestination,
            "Shift+W",
          ),
          c(
            "Link the tile and the destination both ways",
            linkBothWays,
            "Shift+L",
          ),
        );
      if (selection)
        out.push(
          c("Cut the selection", () => copySelection(true), "Ctrl+X"),
          c("Delete what is selected", deleteSelection, "Delete"),
          c(
            "Select nothing",
            () => {
              selection = null;
              select(null);
            },
            "Escape",
          ),
          c(
            "Mirror the selection left to right",
            () => command("H"),
            "Shift+H",
          ),
          c(
            "Mirror the selection top to bottom",
            () => command("V"),
            "Shift+V",
          ),
          c("Rotate the selection clockwise", () => command("T"), "Shift+T"),
          c("Save the selection as a prefab", () => command("P"), "Shift+P"),
          c("Save the selection as an example", () => command("E"), "Shift+E"),
        );
      out.push(
        c("Fill from the cursor or the selection", fillFromKeys, "Shift+F"),
      );
      if (typesInUse)
        out.push(
          c("Generate", () => command("G"), "Shift+G"),
          c("Re-roll what was generated", () => command("R"), "Shift+R"),
          c("Clear the content types", () => command("C"), "Shift+C"),
          c("Show or hide the content types", () => command("S"), "Shift+S"),
        );
      // Brushes: found by typing their names.
      const brushOf = (label: string, group: string, b: Brush): Command => ({
        label,
        group,
        searchOnly: true,
        run: () => chooseBrush(b),
      });
      for (const o of library.objects) {
        if (o.kind === "random")
          out.push(
            brushOf(o.name, "Random group", { kind: "random", id: o.id }),
          );
        else if (o.kind === "shape")
          out.push(brushOf(o.name, "Shape group", { kind: "shape", id: o.id }));
        else if (o.kind === "prefab")
          out.push(brushOf(o.name, "Prefab", { kind: "prefab", id: o.id }));
      }
      for (const b of builtins)
        out.push(
          brushOf(b.family, "Wall group", { kind: "shape", family: b.family }),
        );
      for (const a of Object.keys(index?.arches ?? {}))
        out.push(brushOf(a, "Arch", { kind: "arch", arch: a }));
      return out;
    },
    (q) => {
      const t = typedTile(q);
      if (!active || !t || !view) return [];
      if (t.x >= view.width || t.y >= view.height) return [];
      return [
        {
          label: `Go to tile ${t.x}, ${t.y}`,
          group: "Map editor",
          run: () => goToTile(t),
        },
      ];
    },
  );

  /**
   * The commands of the selection and the content types on Shift+letter;
   * false when `key` is not one or cannot be used now.
   */
  function command(key: string): boolean {
    const sel = !!selection;
    const types = typesInUse;
    switch (key) {
      case "H":
        if (sel) turnSelection("flipX");
        return sel;
      case "V":
        if (sel) turnSelection("flipY");
        return sel;
      case "T":
        if (sel) turnSelection("rotate");
        return sel;
      case "P":
        if (sel) void savePrefab();
        return sel;
      case "E":
        if (sel) void saveExample();
        return sel;
      case "G":
        if (types && overlay.painted > 0) void generate();
        return types;
      case "R":
        if (generated && generated === doc) void regenerate();
        return types;
      case "C":
        if (types) clearOverlay();
        return types;
      case "S":
        if (types) overlay.show = !overlay.show;
        return types;
      case "W":
        setExitToDestination();
        return true;
      case "L":
        linkBothWays();
        return true;
    }
    return false;
  }

  function onkeyup(e: KeyboardEvent) {
    if (e.key === " " && spaceDown) {
      spaceDown = false;
      if (keyTile) press("up", keyTile, e);
    }
  }

  function onkeydown(e: KeyboardEvent) {
    if (!active || shrinking || exitFixing) return;
    const action = mapKeyAction(e, {
      readonly,
      inField: inField(e),
      inDialog: inDialog(e),
      forMap: forMap(e),
      onButton: onButton(e),
      spaceDown,
      hasPath: !!path,
      hasSelection: !!selection,
    });
    if (action && run(action, e)) e.preventDefault();
  }

  /** Does what a key asked; false when it did not apply after all. */
  function run(a: MapKeyAction, e: KeyboardEvent): boolean {
    switch (a.kind) {
      case "find":
        void openFind();
        return true;
      case "stepFound":
        stepFound(a.by);
        return true;
      case "undo":
        undoStep();
        return true;
      case "redo":
        redoStep();
        return true;
      case "copy":
        if (selection) copySelection(a.cut);
        else flash("Select something to copy first.");
        return true;
      case "paste":
        if (clipboard) pasteClip();
        else flash("Nothing copied yet.");
        return true;
      case "stepExit":
        stepExit(a.by);
        return true;
      case "stepProblem":
        stepProblem(a.by);
        return true;
      case "arrow":
        arrow(a.dx, a.dy, a.shift, a.edge);
        return true;
      case "page": {
        if (!canvasRef) return false;
        const sc = canvasRef.screenTiles();
        if (a.sideways) arrow(a.by, 0, a.shift, false, sc.w);
        else arrow(0, a.by, a.shift, false, sc.h);
        return true;
      }
      case "spaceDown": {
        // Space is the mouse button at the cursor: hold it and move to drag.
        const t = cursorTile();
        spaceDown = true;
        keyAnchor = t;
        press("down", t, e);
        return true;
      }
      case "swallow":
        return true;
      case "enter": {
        // A click at the cursor; with Select, an exit there is followed.
        // Alt+Enter picks the arch there, as Alt+click does.
        const t = cursorTile();
        const follows = (tool === "select" || readonly) && !e.shiftKey;
        if (follows && !e.altKey && canvasRef?.followAt(t)) return true;
        press("down", t, e);
        press("up", t, e);
        return true;
      }
      case "jump":
        return jump(a.to);
      case "brushSize":
        stepBrushSize(a.by);
        return true;
      case "copyDestination":
        copyDestination();
        return true;
      case "fill":
        fillFromKeys();
        return true;
      case "command":
        if (command(a.key)) return true;
        // Not a command now: the key does what it does without Shift. That
        // is not kept from the page, as before.
        if (a.otherwise) run(a.otherwise, e);
        return false;
      case "tool":
        tool = a.tool;
        return false;
      case "deleteSelection":
        deleteSelection();
        return false;
      case "selectNothing":
        selection = null;
        select(null);
        return false;
    }
  }
</script>

<svelte:window
  {onkeydown}
  {onkeyup}
  onblur={() => {
    // Let go of Space if the window loses focus while it is held.
    if (spaceDown) {
      spaceDown = false;
      if (keyTile)
        press("up", keyTile, {
          shiftKey: false,
          ctrlKey: false,
          metaKey: false,
        });
    }
  }}
/>

{#if shrinking && view}
  <ShrinkDialog
    axis={shrinking.axis}
    old={shrinking.axis === "x" ? view.width : view.height}
    size={shrinking.size}
    cut={shrinking.cut}
    bind:start={shrinking.start}
    loss={shrinkLoss}
    onclose={closeShrink}
  />
{/if}

<TilePicker bind:this={picker} {index} />

{#if exitFixing}
  <ExitFixDialog
    path={exitFixing.path}
    move={exitFixing.move}
    fixes={exitFixing.fixes}
    {index}
    onclose={closeExitFixes}
  />
{/if}

{#if parseError}
  <p class="error">
    The map does not parse, so it cannot be edited visually: {parseError}. Fix
    it in the Text tab.
  </p>
{:else if doc && view}
  {#if !readonly}
    <MapToolbar
      bind:tool
      bind:wandMode
      bind:wandContiguous
      bind:stopAtWalls
      bind:brushSize
      bind:eraseMode
      bind:fillLayer
      bind:insertMode
      bind:fillDensity
      bind:fillApart
      {brush}
      {brushName}
      brushThumb={arch ? thumb(arch) : null}
      canUndo={history.canUndo}
      canRedo={history.canRedo}
      neighbours={!!path && isTiled(view)}
      arches={!!index}
      changes={changeSummary}
      canReroll={!!lastRoll}
      {hoverTile}
      onundo={undoStep}
      onredo={redoStep}
      onreroll={reroll}
      onturnprefab={(t) => (prefabTurns = [...prefabTurns, t])}
      onmap={() => canvasRef?.focusMap(true)}
      extra={tools}
    />
  {/if}
  {#if !readonly && typesInUse}
    <ContentTypeBar
      painted={overlay.painted}
      locked={overlay.locked}
      {generating}
      canRegenerate={!!generated && generated === doc}
      bind:show={overlay.show}
      ongenerate={generate}
      onregenerate={regenerate}
      onclear={clearOverlay}
    />
  {/if}

  <div class="layout">
    <div class="canvas" bind:this={mapPane}>
      <!-- Messages float at the bottom of the window, so nothing moves. -->
      {#if notice}
        <div class="notice" role="status">
          <span>{notice}</span>
          <button
            class="glyph"
            title="Dismiss"
            aria-label="Dismiss"
            onclick={() => (notice = null)}
          >
            ✕
          </button>
        </div>
      {/if}
      {#if toast}
        {#key toast.key}
          <div class="toast" class:raised={notice} role="status">
            {toast.text}
          </div>
        {/key}
      {/if}
      <MapCanvas
        bind:this={canvasRef}
        map={view}
        {keyTile}
        label={`Map ${path}, ${view.width} by ${view.height}. Arrow keys move the cursor; Space is the mouse button, Enter a click; ? lists the shortcuts.`}
        {index}
        {onpointer}
        {selection}
        ghost={ghost ?? shrinkRect ?? stampGhost ?? sizeGhost ?? partsGhost}
        overlay={overlayTiles}
        marks={overlay.failed}
        problems={problemMarks}
        {changes}
        inspector={false}
        heading={false}
        controls={false}
        fill
        settings="edit"
        {path}
        {focus}
        onfollow={onopen &&
          ((exit) =>
            onopen(
              exit.path,
              exit.x !== undefined ? { x: exit.x, y: exit.y ?? 0 } : undefined,
            ))}
        followExits={tool === "select"}
        onexitnotfollowed={() => {
          // The drawing tools double-click to draw: no word about exits.
          if (tool === "move" || tool === "wand" || tool === "pick")
            flash("Exits are followed with the Select tool (S).");
        }}
        cursor={readonly || tool === "select"
          ? "default"
          : tool === "move"
            ? "move"
            : "crosshair"}
        onhover={(t) => {
          hoverTile = t;
          if (t) aim = t;
        }}
      />
    </div>
    <PaneTab
      side="right"
      id="find"
      label="Find"
      icon="search"
      order={0}
      {shown}
    >
      <FindPanel
        bind:this={findPanel}
        objects={view?.objects ?? null}
        {index}
        {selection}
        {readonly}
        {brushName}
        ongo={showProblem}
        onflash={flash}
        onclose={() => canvasRef?.focusMap()}
        onopen={revealFind}
        onreplace={replaceAll}
        onset={setOnFound}
      />
    </PaneTab>
    <PaneTab
      side="right"
      id="brushes"
      label="Brushes"
      icon="paint"
      order={1}
      shown={shown && !readonly}
    >
      {#if !readonly}
        <section class="brushes pane-fill">
          <BrushPanel
            {index}
            {brush}
            {recent}
            onchoose={chooseBrush}
            onpaletteedit={paletteEdited}
          />
        </section>
      {/if}
    </PaneTab>

    <PaneTab
      side="right"
      id="problems"
      label="Problems"
      icon="problems"
      tone={checks.checked ? toneOf(problems) : undefined}
      hint={problemSummary}
      order={3}
      {shown}
    >
      <ProblemList
        {problems}
        summary={problemSummary}
        onshow={(p, i) => {
          problemAt = i;
          showProblem(p);
        }}
      />
    </PaneTab>

    <PaneTab side="right" id="tile" label="Tile" icon="tile" order={2} {shown}>
      <section class="tiles">
        <h3
          ondragover={dragOver}
          ondrop={dropOnTile}
          title={tile && !readonly
            ? "Drop an inventory item here to put it on the map"
            : undefined}
        >
          {#if tile}Tile {tile.x}, {tile.y}
          {:else if selection}{selection.x1 - selection.x0 + 1} × {selection.y1 -
              selection.y0 +
              1} tiles
          {:else}Tile{/if}
        </h3>
        {#if selection && !readonly}
          <div class="selbar">
            <button onclick={() => copySelection(false)} title="Ctrl+C">
              Copy
            </button>
            <button onclick={() => copySelection(true)} title="Ctrl+X">
              Cut
            </button>
            <button
              onclick={pasteClip}
              disabled={!clipboard}
              title="Ctrl+V: at the selection, or at the tile under the pointer when nothing is selected"
            >
              Paste
            </button>
            <button
              onclick={pasteTiledClip}
              disabled={!clipboard}
              title="Paste the copy again and again to cover the selection"
            >
              Paste tiled
            </button>
            <button
              onclick={() =>
                changeSelection((r, w, h) => (r ? growSelection(r, w, h) : r))}
              title="Add the tiles next to the selection"
            >
              Grow
            </button>
            <button
              onclick={() =>
                changeSelection((r, w, h) =>
                  r ? shrinkSelection(r, w, h) : r,
                )}
              title="Drop the tiles at the edge of the selection"
            >
              Shrink
            </button>
            <button
              onclick={() =>
                changeSelection((r, w, h) => invertSelection(r, w, h))}
              title="Select the tiles that are not selected now"
            >
              Invert
            </button>
            <button onclick={deleteSelection} title="Delete">Delete</button>
            <button
              onclick={() => turnSelection("flipX")}
              title="Mirror left to right (Shift+H)"
              aria-label="Mirror the selection left to right"
            >
              ↔
            </button>
            <button
              onclick={() => turnSelection("flipY")}
              title="Mirror top to bottom (Shift+V)"
              aria-label="Mirror the selection top to bottom"
            >
              ↕
            </button>
            <button
              onclick={() => turnSelection("rotate")}
              title="Rotate a quarter turn clockwise (Shift+T)"
              aria-label="Rotate the selection clockwise"
            >
              ↻
            </button>
            <button
              onclick={savePrefab}
              title="Save what is in the selection as a prefab you can stamp elsewhere (Shift+P)"
            >
              Save as prefab
            </button>
            <button
              onclick={saveExample}
              title="Save the selection, with the content types painted on it, as an example to learn from (Shift+E)"
            >
              Save as example
            </button>
          </div>
        {/if}
        {#if !selection}
          <p class="muted">
            Select a tile to see what is on it, or drag to select an area.
          </p>
        {:else if !tile}
          <p class="muted">{selectedCount} object(s) selected.</p>
        {:else if stack.length === 0}
          <p class="muted">Empty</p>
        {:else}
          <TileStack
            {stack}
            {chosen}
            {several}
            {readonly}
            {thumb}
            drag={{ start: dragStart, over: dragOver, drop: dropInto }}
            onchoose={chooseInStack}
            onchooseall={() => chooseSet(new Set(stack.map((o) => o.id)))}
          />
        {/if}
        {#if tile && path}
          <div class="exitbar">
            <button
              onclick={copyDestination}
              title="Copy this tile as the destination of exits, here or on another map (Shift+D)"
            >
              Copy as destination
            </button>
            {#if destination.value && !readonly}
              <button
                onclick={setExitToDestination}
                title="The exit on this tile (a new one if it has none) leads to the destination (Shift+W)"
              >
                Set exit
              </button>
              <button
                onclick={linkBothWays}
                title="The exit on this tile leads to the destination, and the one there back here; exits are made where there are none (Shift+L)"
              >
                Link both ways
              </button>
            {/if}
          </div>
          {#if destination.value}
            {@const d = destination.value}
            <p class="muted small destination">
              {#if d.back}
                Way back to {d.back.path === path ? "" : `${d.back.path} `}{d
                  .back.x}, {d.back.y}: leads to {destinationLabel(d)}.
                <button class="minor" onclick={goToWayBack}>Go there</button>
              {:else}
                Destination: {destinationLabel(d)}{d.arch
                  ? ` (${d.arch})`
                  : ""}.
              {/if}
              <button class="minor" onclick={() => holdDestination(null)}>
                Forget it
              </button>
            </p>
          {/if}
        {/if}
      </section>
      {#if selectedObject && target}
        <ObjectPanel
          object={selectedObject}
          {target}
          {trail}
          {index}
          mapPath={path}
          {readonly}
          {blockError}
          onselect={(p) => select(selectedId, p)}
          onsetattr={setAttr}
          onsetattrs={setAttrs}
          {locate}
          pick={pickTile}
          onaddattr={addAttr}
          onsetblock={setBlock}
          ondelete={deleteTarget}
          problems={targetProblems}
          {follow}
          styles={randomStyles()}
          onsetitem={setItemAttr}
          onadditem={addItemTo}
          onremoveitem={removeItem}
          onopenfile={openFile}
        >
          <InventoryBox
            object={selectedObject}
            {itemPath}
            targetArch={target.arch}
            {held}
            tileSelected={!!tile}
            {readonly}
            {thumb}
            drag={{ start: dragStart, over: dragOver, drop: dropInto }}
            onselect={(p) => select(selectedId, p)}
            onadd={addBrushItem}
            onpickup={pickUp}
            onputinside={putHeldInside}
            onputontile={putHeldOnTile}
            oncancel={() => (held = null)}
            onmove={moveItem}
            ontakeout={takeOut}
          />
        </ObjectPanel>
      {/if}
    </PaneTab>

    <PaneTab
      side="right"
      id="overview"
      label="Overview"
      icon="overview"
      order={4}
      {shown}
    >
      {#if view}
        <section class="overview pane-fill">
          <MapOverview
            map={view}
            {index}
            {path}
            selected={selectedIndex}
            onshow={showProblem}
            onfollow={onopen &&
              ((exit) =>
                onopen(
                  exit.path,
                  exit.x !== undefined
                    ? { x: exit.x, y: exit.y ?? 0 }
                    : undefined,
                ))}
          />
        </section>
      {/if}
    </PaneTab>

    <PaneTab
      side="right"
      id="map"
      label="Map properties"
      icon="map"
      order={5}
      {shown}
    >
      <MapProperties
        {doc}
        {view}
        {index}
        {readonly}
        refresh={headerKey}
        {blockError}
        onsetheader={setHeader}
        onsettile={setTile}
        onerror={(m) => (notice = m)}
        onshowtile={(t) => showProblem(t)}
        onpicktile={pickHere}
        onreshape={reshape}
        onsetblock={setBlock}
        {path}
        onopenmap={(to) => onopen?.(to)}
        oncreateneighbour={createNeighbour}
        onattach={attachNeighbours}
      />
    </PaneTab>

    <PaneTab
      side="right"
      id="history"
      label="History"
      icon="history"
      order={6}
      shown={shown && !readonly}
    >
      {#if !readonly}
        <HistoryPanel
          undo={history.undoList}
          redo={history.redoList}
          ongo={travel}
        />
      {/if}
    </PaneTab>
  </div>
{/if}

<style>
  /* The map fills the place left under the toolbars. */
  .layout {
    flex: 1;
    min-height: 0;
    display: flex;
  }
  .canvas {
    flex: 1;
    min-width: 0;
    position: relative;
    display: flex;
    flex-direction: column;
  }
  /* Messages sit at the bottom of the window, over whatever is there, so
     they are seen wherever the page is scrolled and nothing moves. */
  .notice {
    position: fixed;
    left: 50%;
    transform: translateX(-50%);
    width: min(640px, calc(100vw - 32px));
    box-sizing: border-box;
    bottom: 16px;
    z-index: 30;
    display: flex;
    gap: 8px;
    align-items: flex-start;
    padding: 6px 10px;
    border-radius: 6px;
    border: 1px solid #b9770e;
    background: var(--panel);
    color: var(--text);
    font-size: 13px;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.3);
  }
  .notice span {
    flex: 1;
  }
  .toast.raised {
    bottom: 80px;
  }
  .toast {
    position: fixed;
    bottom: 16px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 31;
    padding: 6px 12px;
    border-radius: 6px;
    background: rgba(0, 0, 0, 0.75);
    color: white;
    font-size: 13px;
    pointer-events: none;
    white-space: nowrap;
    animation: toast-fade 1.6s ease-in forwards;
  }
  @keyframes toast-fade {
    0%,
    55% {
      opacity: 1;
    }
    100% {
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .toast {
      animation: none;
    }
  }
  section {
    margin-bottom: 12px;
  }
  h3 {
    margin: 0 0 6px;
    font-size: 13px;
  }
  .selbar,
  .exitbar {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
    margin-bottom: 6px;
  }
  .exitbar {
    margin: 6px 0 2px;
  }
  .destination {
    margin: 0;
  }
  .selbar button,
  .exitbar button {
    border: 1px solid var(--border);
    background: var(--panel);
    border-radius: 6px;
    padding: 2px 8px;
  }
  .small {
    font-size: 12px;
  }
  .muted {
    color: var(--muted);
  }
  .error {
    color: #c0392b;
  }
</style>
