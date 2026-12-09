<script lang="ts" module>
  import { tick } from "svelte";
  import type { Clip } from "./editor";
  import type { MapInfo } from "./api";
  /** Copied objects, shared by every map editor in the page. */
  let clipboard = $state.raw<Clip | null>(null);
</script>

<script lang="ts">
  import BrushPanel from "./BrushPanel.svelte";
  import IconButton from "./IconButton.svelte";
  import ObjectForm from "./ObjectForm.svelte";
  import MapCanvas from "./MapCanvas.svelte";
  import MapOverview from "./MapOverview.svelte";
  import { exits } from "./overview";
  import {
    FIND_FIELDS,
    find,
    replace as replaceFound,
    setAttribute,
    type FindField,
    type Replacement,
  } from "./find";
  import Splitter from "./Splitter.svelte";
  import {
    inDialog,
    inField,
    keepFocus,
    listKeys,
    onButton,
    tableKeys,
  } from "./keys";
  import { useShortcuts } from "./shortcuts.svelte";
  import { useCommands, type Command } from "./commands.svelte";
  import { typedTile } from "./palette";
  import ViewMenu from "./ViewMenu.svelte";
  import ExitFixDialog from "./ExitFixDialog.svelte";
  import MapShape from "./MapShape.svelte";
  import { suggestedDifficulty } from "./difficulty";
  import {
    fixesByFile,
    fixExitsInto,
    movesTiles,
    type ExitFix,
    type TileMove,
  } from "./exitfix";
  import { isTiled } from "./neighbours";
  import {
    copyOverlay,
    exitsInto,
    faceUrl,
    saveCopyOverlay,
    type ArchIndex,
  } from "./api";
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
    type Cell,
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
    addInto,
    moveInto,
    moveOut,
    reorderItem,
    type Slot,
    type Rect,
    type WandMatch,
  } from "./editor";
  import { objectType } from "./exits";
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
  import { isFloor, LAYERS, LAYER_NAMES, objectFace } from "./faces";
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
  import { marksOf, summaryOf, useChecks } from "./checks.svelte";
  import { tabContext } from "./tabs.svelte";

  let {
    text,
    index,
    readonly = false,
    active: shown = true,
    path,
    copyId,
    focus = null,
    onopen,
    onchange,
    onproblems,
    oninfo,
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
  } = $props();
  const tab = tabContext();
  /** Shown, and in the tab in front: only then do its keys work. */
  const active = $derived(shown && tab.active());

  type Tool =
    | "paint"
    | "erase"
    | "fill"
    | "pick"
    | "select"
    | "wand"
    | "move"
    | "line"
    | "rect";
  const TOOLS: { id: Tool; label: string; key: string; hint: string }[] = [
    {
      id: "select",
      label: "Select",
      key: "s",
      hint: "Click a tile to inspect it, or drag to select an area (Shift adds, Ctrl takes away). Ctrl+C/X/V copy, cut and paste; Delete removes. Double-click an exit to follow it. From the keyboard: the arrow keys move the selection, Shift+arrows grow it, Space held while moving selects an area, Enter follows an exit",
    },
    {
      id: "wand",
      label: "Wand",
      key: "w",
      hint: "Click to select the objects like the top one there: the same arch (or group, or type), up to the walls; a wall piece selects the whole wall. Only those objects are deleted, copied or moved. Shift adds to the selection, Ctrl takes away. From the keyboard: Space at the cursor (Shift+Space adds, Ctrl+Space takes away)",
    },
    {
      id: "move",
      label: "Move",
      key: "m",
      hint: "Drag the selection (or the tile under the pointer) to move what is on it, or use the arrow keys (or hold Space and move the cursor). On one tile, only the objects chosen in the tile list move",
    },
    {
      id: "paint",
      label: "Paint",
      key: "b",
      hint: "Click or drag to draw with the brush (an arch, a group, or a prefab to stamp); a floor replaces the floor. Size draws on a square of tiles at once ([ and ] change it). Right-click erases. From the keyboard: Space draws at the cursor; hold it and use the arrow keys to draw a stroke",
    },
    {
      id: "line",
      label: "Line",
      key: "l",
      hint: "Drag to draw a straight line with the brush. From the keyboard: hold Space at one end, move the cursor with the arrow keys and let go at the other",
    },
    {
      id: "rect",
      label: "Rect",
      key: "r",
      hint: "Drag to draw a rectangle with the brush; hold Shift to fill it (a shape group with an inside puts walls round the edge and its inside within). From the keyboard: hold Space at one corner, move the cursor with the arrow keys and let go at the other (Shift+Space fills)",
    },
    {
      id: "erase",
      label: "Erase",
      key: "e",
      hint: "Click or drag to remove what Removes says: the top object, everything on the tile, or one layer; Shift removes everything on the tile. Size erases a square of tiles at once ([ and ] change it). From the keyboard: Space at the cursor, held while moving to erase a stroke (Shift+Space for everything)",
    },
    {
      id: "fill",
      label: "Fill",
      key: "f",
      hint: "Fill the connected area that has the same object on the chosen layer: the floor, or the top object above it. Inside a selection of several tiles, every area in it is filled. From the keyboard: Space fills from the cursor; Shift+F fills from the cursor, or every area of the selection",
    },
    {
      id: "pick",
      label: "Pick",
      key: "i",
      hint: "Click a tile to draw with its top arch (Alt+click works with any tool). From the keyboard: Space at the cursor, or Alt+Enter with any tool",
    },
  ];

  let doc = $state.raw<MapDocument | null>(null);
  let parseError = $state<string | null>(null);
  let tool = $state<Tool>("select");
  let fillLayer = $state<FillLayer>("floor");
  /** How many tiles across Paint and Erase work on at once. */
  let brushSize = $state(1);
  const BRUSH_SIZES = [1, 2, 3, 4, 5, 7, 9];
  /** What Erase (and a right-click while painting) removes from a tile. */
  let eraseMode = $state<EraseMode>("top");
  const ERASE_MODES: [EraseMode, string][] = [
    ["top", "The top object"],
    ["tile", "Everything on the tile"],
    ...LAYERS.map((l): [EraseMode, string] => [l, `Only ${LAYER_NAMES[l]}`]),
  ];
  /**
   * Floor fills and the wand stop at walls; off, fills only look at the
   * floor layer and the wand only at what it matches.
   */
  let stopAtWalls = $state(true);
  let brush = $state<Brush | null>(null);
  /** How the selected object's attributes are shown; kept per browser. */
  let attrView = $state<"form" | "raw">(
    (() => {
      try {
        return localStorage.getItem("cfedit.attrView") === "raw"
          ? "raw"
          : "form";
      } catch {
        return "form";
      }
    })(),
  );
  $effect(() => {
    try {
      localStorage.setItem("cfedit.attrView", attrView);
    } catch {
      // Not remembered.
    }
  });
  let wandMode = $state<"arch" | "group" | "type">("arch");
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
    edit(() => placed);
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

  /** Whether the toolbar was last used with the mouse, not the keyboard. */
  let toolbarPointer = false;
  /**
   * After a tool, a button, a checkbox or a choice in a dropdown on the
   * toolbar is used with the mouse, the map takes the keys again: Space,
   * Enter and the letters are then the map's, not the control's. From the
   * keyboard the focus stays on the toolbar. The View menu keeps it.
   */
  function toolbarToMap(e: Event) {
    const t = e.target;
    if (!toolbarPointer || !(t instanceof Element) || t.closest(".menu"))
      return;
    toolbarPointer = false;
    canvasRef?.focusMap(true);
  }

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
  let recent = $state<string[]>(loadRecent());
  /** A state to go back to: the map and the content types painted on it. */
  interface MapStep {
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
  let undo = $state.raw<Step[]>([]);
  let redo = $state.raw<Step[]>([]);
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
  /** The panel beside the map; the splitter sets and keeps it. */
  let panelWidth = $state<number | undefined>(undefined);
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
  let panelEl: HTMLElement | undefined = $state();

  /**
   * Jumps from the map to a part of the panel: A the brushes (their
   * search), T the tile list, O the object's fields, P the map's.
   */
  function jump(key: string): boolean {
    const q = (sel: string) => panelEl?.querySelector<HTMLElement>(sel);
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
  let overlay = $state.raw<Overlay>({ cells: {} });
  let overlayLoaded = false;
  let showTypes = $state(true);
  /** Cells generation could not fill, marked on the map. */
  let failed = $state.raw<{ x: number; y: number }[]>([]);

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
    edit(() => r.doc);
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
    edit(() => r.doc);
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

  $effect(() => {
    const id = copyId;
    overlayLoaded = false;
    overlay = { cells: {} };
    if (id === undefined) return;
    let live = true;
    copyOverlay(id)
      .then((o) => {
        if (!live) return;
        const { cells, locked } = o as Partial<Overlay>;
        overlay = {
          cells: cells && typeof cells === "object" ? cells : {},
          locked: locked && typeof locked === "object" ? locked : {},
        };
        overlayLoaded = true;
      })
      .catch((e: Error) => {
        if (live) notice = `Could not load the content types: ${e.message}`;
      });
    return () => {
      live = false;
    };
  });

  // Save the overlay a moment after it stops changing.
  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  let pendingSave: (() => void) | null = null;
  function overlayChanged(next: Overlay) {
    overlay = next;
    failed = [];
    const id = copyId;
    if (id === undefined || readonly || !overlayLoaded) return;
    clearTimeout(saveTimer);
    pendingSave = () => {
      pendingSave = null;
      saveCopyOverlay(id, next).catch(
        (e: Error) =>
          (notice = `Could not save the content types: ${e.message}`),
      );
    };
    saveTimer = setTimeout(() => pendingSave?.(), 600);
  }
  $effect(() => () => {
    clearTimeout(saveTimer);
    pendingSave?.();
  });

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
  const paintedCount = $derived(Object.keys(overlay.cells).length);
  const lockedCount = $derived(Object.keys(overlay.locked ?? {}).length);
  const overlayTiles = $derived.by(() => {
    if (!showTypes) return [];
    const at = new Map<
      string,
      { x: number; y: number; colour?: string; locked?: boolean }
    >();
    const tile = (k: string) => {
      let t = at.get(k);
      if (!t) {
        const [x, y] = k.split(",").map(Number) as [number, number];
        at.set(k, (t = { x, y }));
      }
      return t;
    };
    for (const [k, id] of Object.entries(overlay.cells)) {
      const t = types.get(id);
      if (t) tile(k).colour = t.colour;
    }
    for (const k of Object.keys(overlay.locked ?? {})) tile(k).locked = true;
    return [...at.values()];
  });

  /**
   * Paints a content type on tiles; id 0 takes types and locks off, and
   * id -1 locks the tiles.
   */
  function paintTypes(tiles: { x: number; y: number }[], id: number) {
    const cells = { ...overlay.cells };
    const locked = { ...overlay.locked };
    let changed = false;
    for (const { x, y } of tiles) {
      const k = `${x},${y}`;
      if (id === 0) {
        if (k in cells || k in locked) {
          delete cells[k];
          delete locked[k];
          changed = true;
        }
      } else if (id === -1) {
        if (!(k in locked)) {
          locked[k] = 1;
          changed = true;
        }
      } else if (cells[k] !== id) {
        cells[k] = id;
        changed = true;
      }
    }
    if (changed) overlayChanged({ cells, locked });
  }

  /** Fills the area like the Fill tool would, on the overlay. */
  function fillTypes(x: number, y: number, id: number) {
    if (!doc || !view) return;
    const tiles = byTile(doc);
    const key = (tx: number, ty: number) => {
      const here = tiles.get(`${tx},${ty}`) ?? [];
      const c = cellOf(here, index);
      const what =
        fillLayer === "floor" ? c.floor.join("|") : (here.at(-1)?.arch ?? "");
      return `${what}#${overlay.cells[`${tx},${ty}`] ?? ""}`;
    };
    paintTypes(region(view.width, view.height, x, y, key), id);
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
    failed = [];
    const locked = overlay.locked ?? {};
    let cells: Cell[] = Object.entries(overlay.cells).flatMap(([k, type]) => {
      // Locked tiles stay as they are, and constrain their neighbours.
      if (!types.has(type) || k in locked) return [];
      const [x, y] = k.split(",").map(Number) as [number, number];
      if (x >= view.width || y >= view.height) return [];
      return [{ x, y, type }];
    });
    const sel = selection;
    if (sel && cells.some((c) => inRect(sel, c.x, c.y)))
      cells = cells.filter((c) => inRect(sel, c.x, c.y));
    if (cells.length === 0) {
      notice =
        lockedCount > 0 && paintedCount > 0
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
      failed = [{ x: built.x, y: built.y }];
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
      failed = [c];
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
    commit(before);
    generated = doc;
    notice = `Generated ${cells.length} tile${cells.length === 1 ? "" : "s"}.`;
  }

  /** Generates the last generated area again, with a new seed. */
  async function regenerate() {
    if (generated !== doc) return;
    undoStep();
    await generate();
  }

  function clearOverlay() {
    const sel = selection;
    if (sel) {
      const tiles = [
        ...new Set([
          ...Object.keys(overlay.cells),
          ...Object.keys(overlay.locked ?? {}),
        ]),
      ]
        .map((k) => k.split(",").map(Number) as [number, number])
        .filter(([x, y]) => inRect(sel, x, y))
        .map(([x, y]) => ({ x, y }));
      if (tiles.length > 0) {
        const was = overlay;
        paintTypes(tiles, 0);
        return commit(doc!, was);
      }
    }
    const was = overlay;
    overlayChanged({ cells: {}, locked: {} });
    commit(doc!, was);
  }

  /** Saves the selection, with the types painted on it, as an example. */
  async function saveExample() {
    if (!doc || !view || !selection) return;
    const sel = selection;
    const ex = snapshot(doc, sel, overlay, view.width, view.height, index);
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

  const view = $derived(doc?.view() ?? null);

  // ── Find, replace and mass change ─────────────────────────────────
  let findOpen = $state(false);
  let findField = $state<FindField>("arch");
  let findKey = $state("");
  let findPattern = $state("");
  let findInSelection = $state(false);
  let replaceWith = $state<"brush" | "clipboard" | "nothing">("brush");
  let replaceDensity = $state(100);
  let setKey = $state("");
  let setValue = $state("");
  let foundAt = -1;
  let findInput: HTMLInputElement | undefined = $state();

  const found = $derived(
    view && findOpen
      ? find(
          view.objects,
          { field: findField, key: findKey, pattern: findPattern },
          index,
          findInSelection ? selection : null,
        )
      : [],
  );
  /** The map objects found (not inventory items): what replace and set change. */
  const foundIds = $derived(
    new Set(
      found.filter((f) => !f.item && f.id !== undefined).map((f) => f.id!),
    ),
  );
  $effect(() => {
    void found;
    foundAt = -1;
  });

  /** Opens the Find panel and puts the cursor in its search box. */
  async function openFind() {
    findOpen = true;
    await tick();
    findInput?.focus();
    findInput?.select();
  }

  /** F3 and Shift+F3: the next or previous object found. */
  function stepFound(by: 1 | -1) {
    if (!findOpen || !findPattern.trim()) {
      void openFind();
      return;
    }
    if (found.length === 0) {
      flash("Nothing found.");
      return;
    }
    foundAt =
      (Math.max(-1, Math.min(foundAt, found.length)) + by + found.length) %
      found.length;
    const f = found[foundAt]!;
    showProblem(f);
    flash(`${foundAt + 1} of ${found.length}: ${f.arch} at ${f.x}, ${f.y}`);
  }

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

  function replaceAll() {
    if (!doc || !view || foundIds.size === 0) return;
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
    const density = Math.max(1, Math.min(100, replaceDensity || 100)) / 100;
    const random = rng(Date.now());
    const w = view.width;
    const h = view.height;
    const ids = foundIds;
    let n = 0;
    edit((d) => {
      const r = replaceFound(d, ids, by, density, random, w, h, index);
      n = r.replaced;
      return r.doc;
    });
    select(null);
    flash(n === 1 ? "Replaced 1 object." : `Replaced ${n} objects.`);
  }

  function setOnFound() {
    const key = setKey.trim();
    if (!doc || foundIds.size === 0) return;
    if (!ATTR_NAME.test(key)) {
      notice = "Attribute names are letters, digits and _.";
      return;
    }
    const value = setValue.trim() === "" ? null : setValue.trim();
    const ids = foundIds;
    let n = 0;
    edit((d) => {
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

  function loadRecent(): string[] {
    try {
      return JSON.parse(
        localStorage.getItem("cfedit.recentArches") ?? "[]",
      ) as string[];
    } catch {
      return [];
    }
  }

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
    try {
      localStorage.setItem("cfedit.recentArches", JSON.stringify(recent));
    } catch {
      // Storage unavailable: the list just is not remembered.
    }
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
    overlayBefore: Overlay = overlay,
    selectionBefore: Rect | null = selection,
  ) {
    lastRoll = pendingRoll;
    pendingRoll = null;
    if (!doc || (doc === before && overlay === overlayBefore)) {
      lastRoll = null;
      return;
    }
    undo = [
      ...undo.slice(-199),
      { doc: before, overlay: overlayBefore, selection: selectionBefore },
    ];
    redo = [];
    if (doc !== before) emit();
  }

  /** Records a palette change for undo (it is already saved). */
  function paletteEdited(e: PaletteEdit) {
    lastRoll = null;
    pendingRoll = null;
    undo = [...undo.slice(-199), e];
    redo = [];
  }

  /** Puts a palette's items back as they were before or after `e`. */
  function redoPalette(e: PaletteEdit, back: boolean) {
    setPaletteItems(e.palette, back ? e.before : e.after).then(
      () => flash(back ? `Undone: ${e.what}` : `Redone: ${e.what}`),
      (err: Error) => flash(`The palette could not be changed: ${err.message}`),
    );
  }

  /** Goes to a state from the undo or redo list. */
  function restore(step: MapStep) {
    const changed = step.doc !== doc;
    doc = step.doc;
    if (step.selection !== selection) {
      selection = step.selection;
      select(null);
    }
    if (step.overlay !== overlay) overlayChanged(step.overlay);
    if (changed) emit();
  }

  function edit(change: (d: MapDocument) => MapDocument) {
    if (!doc || readonly) return;
    const before = doc;
    doc = change(doc);
    commit(before);
  }

  function undoStep() {
    lastRoll = null;
    const prev = undo.at(-1);
    if (!prev || !doc) return;
    undo = undo.slice(0, -1);
    if (isPalette(prev)) {
      redo = [...redo, prev];
      redoPalette(prev, true);
      return;
    }
    redo = [...redo, { doc, overlay, selection }];
    restore(prev);
  }

  function redoStep() {
    lastRoll = null;
    const next = redo.at(-1);
    if (!next || !doc) return;
    redo = redo.slice(0, -1);
    if (isPalette(next)) {
      undo = [...undo, next];
      redoPalette(next, false);
      return;
    }
    undo = [...undo, { doc, overlay, selection }];
    restore(next);
  }

  /**
   * The message shown when the stroke began. It is taken away when the
   * stroke ends, not when it begins, so the map does not move under the
   * pointer in the middle of a drag.
   */
  let staleNotice: string | null = null;

  function onpointer(e: TileEvent) {
    if (!doc || !view) return;
    const { x, y } = e;
    if (e.kind === "down") {
      // A click moves the keyboard's cursor too, once it is shown.
      if (keyTile) keyTile = { x, y };
      strokeStart = doc;
      strokeOverlay = overlay;
      strokeSelection = selection;
      staleNotice = notice;
      strokeRandom = rng((Math.random() * 2 ** 32) >>> 0);
    }
    if (e.kind === "up") {
      if (notice === staleNotice) notice = null;
      staleNotice = null;
    }
    const picking = e.alt || tool === "pick";
    if (picking || tool === "select" || readonly) {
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
            ? (objectsCovering(doc, x, y, index).at(-1)?.id ?? null)
            : null,
        );
        if (picking && !readonly) {
          const a = pick(doc, x, y);
          if (a) choose(a);
        }
      } else if (e.kind === "drag" && anchor && !picking) {
        selection = combine(
          baseSelection,
          rectFrom(anchor, { x, y }),
          selectOp,
        );
        select(null);
      } else if (e.kind === "up") {
        anchor = null;
      }
      return;
    }
    if (tool === "wand") {
      if (e.kind === "down")
        wand(x, y, e.shift ? "add" : e.ctrl ? "subtract" : "replace");
      return;
    }
    if (tool === "line" || tool === "rect") {
      if (e.kind === "down") {
        anchor = { x, y };
        ghost = shapeTilesRect(tool, anchor, anchor, e.shift);
      } else if (anchor) {
        const tiles = shapeTilesRect(tool, anchor, { x, y }, e.shift);
        if (e.kind === "drag") ghost = tiles;
        else {
          ghost = null;
          anchor = null;
          drawTiles(tiles);
          if (strokeStart) commit(strokeStart, strokeOverlay, strokeSelection);
          strokeStart = null;
        }
      }
      return;
    }
    if (tool === "move") {
      if (e.kind === "down") {
        if (!selection || !inRect(selection, x, y)) {
          // A new tile: everything on it moves.
          selection = rectFrom({ x, y }, { x, y });
          select(null);
        }
        anchor = { x, y };
        ghost = selection;
      } else if (anchor && selection) {
        const dx = x - anchor.x;
        const dy = y - anchor.y;
        const moved = shiftRect(selection, dx, dy);
        if (e.kind === "drag") ghost = moved;
        else {
          const next = moveIn(
            doc,
            selection,
            dx,
            dy,
            view.width,
            view.height,
            index,
            movingOnly,
          );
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
      if (e.kind === "up" && strokeStart) {
        commit(strokeStart, strokeOverlay, strokeSelection);
        strokeStart = null;
      }
      return;
    }
    if (e.kind !== "up") {
      // Paint and Erase work on a square of tiles round the one pointed at.
      const tiles = brushTiles(x, y, brushSize, view.width, view.height);
      if (brush?.kind === "content" && (e.button === 2 || tool === "erase")) {
        // With a content type chosen, erasing takes types off tiles.
        paintTypes(tiles, 0);
      } else if (e.button === 2 || tool === "erase") {
        const mode = e.shift ? "tile" : eraseMode;
        const g = shapeOf(brush);
        for (const t of tiles) {
          doc = erase(doc, t.x, t.y, mode, index);
          // Erasing a wall piece re-joins the pieces around it.
          if (g)
            doc = rejoinAround(
              doc,
              g,
              t.x,
              t.y,
              shapeContext(view.width, view.height),
            );
        }
      } else if (tool === "paint") {
        if (brush?.kind === "prefab") paintWithBrush(x, y, e.kind === "down");
        else if (brush?.kind === "content") paintTypes(tiles, brush.id);
        else
          tiles.forEach((t, i) =>
            paintWithBrush(t.x, t.y, e.kind === "down" && i === 0),
          );
      } else if (tool === "fill" && e.kind === "down") {
        // Inside a selection of several tiles, fill every area in it.
        const sel = selection;
        fillWithBrush(
          x,
          y,
          sel && manyTiles(sel) && inRect(sel, x, y) ? sel : undefined,
        );
      }
    }
    if (e.kind === "up" && strokeStart) {
      commit(strokeStart, strokeOverlay, strokeSelection);
      strokeStart = null;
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
      paintTypes([{ x, y }], b.id);
    } else if (b.kind === "arch") {
      doc = paint(doc, b.arch, x, y, index);
    } else if (b.kind === "random") {
      const g = randomOf(b);
      const a = g && pickRandom(g, strokeRandom);
      if (a) doc = paint(doc, a, x, y, index);
      else if (first) notice = "That random group has no arches.";
    } else if (b.kind === "shape") {
      const g = shapeOf(b);
      if (g)
        doc = drawShape(doc, g, x, y, shapeContext(view.width, view.height));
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
        paintTypes(inner, inside.content);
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
        if (a) doc = paint(doc, a, t.x, t.y, index);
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
    const before = undo.at(-1);
    if (!again || !before || isPalette(before)) return;
    doc = before.doc;
    strokeRandom = rng((Math.random() * 2 ** 32) >>> 0);
    again();
    pendingRoll = null;
    redo = [];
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
    const target = objectsAt(doc, x, y).at(-1);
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
    edit((d) => {
      const current = d.object(o.id);
      return current ? d.replace(current.withBlock(key, text, d.newline)) : d;
    });
  }

  function setAttr(o: MapObject, key: string, value: string | null) {
    if (o === target) updateTarget((t) => t.withAttr(key, value, doc!.newline));
    else edit((d) => d.replace(o.withAttr(key, value, d.newline)));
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
    edit((d) => {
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
    edit((d) => moveOut(d, h.slot, t.x, t.y, index));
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
    edit(() => next);
    // The paths in one object shift when an item leaves it.
    select(into.id, from.id === into.id ? [] : into.path);
  }

  /** Drops an inventory item onto the selected tile, on top. */
  function dropOnTile(e: DragEvent) {
    const from = dragged(e);
    if (!doc || !from || !tile) return;
    if (from.path.length === 0) return;
    const t = tile;
    edit((d) => moveOut(d, from, t.x, t.y, index));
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
    edit((d) => addInto(d, into, item));
    select(into.id, into.path);
  }

  function moveItem(delta: -1 | 1) {
    if (selectedId === null || itemPath.length === 0) return;
    const slot = { id: selectedId, path: itemPath };
    const before = doc;
    edit((d) => reorderItem(d, slot, delta));
    // Already first or last: nothing moved, so the item stays chosen.
    if (doc === before) return;
    select(slot.id, [...itemPath.slice(0, -1), itemPath.at(-1)! + delta]);
  }

  function takeOut() {
    if (selectedId === null || itemPath.length === 0 || !selectedObject) return;
    const slot = { id: selectedId, path: itemPath };
    const { x, y } = selectedObject.view;
    edit((d) => moveOut(d, slot, x, y, index));
    select(slot.id);
  }

  /** Deletes the target: an inventory item, or the whole object. */
  function deleteTarget() {
    if (!selectedObject) return;
    if (itemPath.length === 0) return deleteObject(selectedObject);
    const id = selectedObject.id;
    const p = itemPath;
    edit((d) => {
      const top = d.object(id);
      return top ? d.replace(top.withItem(p, null)) : d;
    });
    select(id, p.slice(0, -1));
  }

  function copySelection(cut: boolean) {
    if (!doc || !selection) return;
    const only = movingOnly;
    clipboard = copyIn(doc, selection, only);
    const n = clipboard.objects.length;
    flash(`${cut ? "Cut" : "Copied"} ${n} object${n === 1 ? "" : "s"}.`);
    if (cut) {
      const r = selection;
      edit((d) => (only ? d.remove(new Set(only)) : deleteIn(d, r)));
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
    edit((d) => {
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

  function deleteSelection() {
    if (!selection) return;
    // One tile with a chosen object: delete just that object.
    if (tile && selectedObject) {
      deleteTarget();
      return;
    }
    // Several chosen in the tile list: delete those.
    if (tile && several) {
      const ids = several;
      edit((d) => d.remove(ids));
      select(null);
      return;
    }
    const r = selection;
    edit((d) => deleteIn(d, r));
    select(null);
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
      const only = movingOnly;
      const objects = only
        ? doc.objects().filter((o) => only.has(o.id))
        : objectsIn(doc, selection);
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
    edit(() => next);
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
    edit((d) => d.remove(new Set([o.id])));
    if (chosen.has(o.id)) select(null);
  }

  let newKey = $state("");
  let newValue = $state("");
  function addAttr(o: MapObject) {
    const key = newKey.trim();
    if (!ATTR_NAME.test(key)) {
      notice = "Attribute names are letters, digits and _.";
      return;
    }
    if (key === "x" || key === "y") {
      notice = "x and y are where the object is: move it with the Move tool.";
      return;
    }
    setAttr(o, key, newValue.trim());
    newKey = newValue = "";
  }

  function setHeader(key: string, value: string) {
    const v = value.trim();
    if ((key === "width" || key === "height") && !/^[1-9][0-9]{0,3}$/.test(v)) {
      notice = `${key} must be a whole number from 1 to 9999.`;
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
    edit((d) => d.withHeaderAttr(key, v === "" ? null : v));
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
  let shrinkDialog: HTMLDialogElement | undefined = $state();
  $effect(() => {
    if (shrinking && shrinkDialog && !shrinkDialog.open)
      shrinkDialog.showModal();
  });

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
    edit((d) => {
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
    shrinkDialog?.close();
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

  const ARROWS: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  };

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

  useShortcuts(() =>
    !active
      ? []
      : [
          {
            title: "Map editor: tools",
            keys: readonly
              ? []
              : TOOLS.map((t): [string, string] => [
                  t.key.toUpperCase(),
                  t.label,
                ]),
          },
          {
            title: "Map editor: the cursor",
            keys: [
              ["Tab, G", "Focus the map"],
              [
                "Arrows",
                readonly
                  ? "Move the cursor and the selection"
                  : "Move the cursor; with Select, the selection follows",
              ],
              [
                "Shift+arrows",
                "Grow the selection" + (readonly ? "" : " (Select)"),
              ],
              ["Ctrl+arrows", "Move the cursor to the map's edge"],
              ["Page Up, Page Down", "Move the cursor a screen up or down"],
              ["Alt+Page Up, Alt+Page Down", "A screen left or right"],
              ["Space", "The mouse button: hold it and use the arrows to drag"],
              ["Enter", "Click at the cursor; with Select, follow an exit"],
              ["Alt+Enter", "Draw with the arch at the cursor (as Alt+click)"],
              ["Shift+Space, Ctrl+Space", "Press with Shift or Ctrl held"],
              ["+  -", "Zoom in and out"],
            ],
          },
          {
            title: "Map editor: going to",
            keys: [
              [
                "A, T, O, P",
                "Go to the brushes, the tile list, the object's fields, the map's fields",
              ],
              ["Arrows (in a list)", "Move between the objects or items"],
              [
                "Ctrl+Enter, Shift+Enter",
                "In the tile list: choose more, or a run",
              ],
              ["F8, Shift+F8", "Go to the next or previous problem"],
              ["Ctrl+F", "Find, replace and change objects"],
              ["F3, Shift+F3", "Go to the next or previous object found"],
              ["X, Shift+X", "Go to the next or previous exit"],
            ],
          },
          {
            title: "Map editor: editing",
            keys: readonly
              ? [["Ctrl+C", "Copy what is selected"]]
              : [
                  ["Ctrl+Z", "Undo"],
                  ["Ctrl+Y, Ctrl+Shift+Z", "Redo"],
                  ["Ctrl+C, Ctrl+X, Ctrl+V", "Copy, cut and paste"],
                  ["Delete", "Remove what is selected"],
                  ["Arrows (Move)", "Move what is selected"],
                  ["[  ]", "Make the brush smaller or bigger (Paint, Erase)"],
                  [
                    "Shift+F",
                    "Fill from the cursor, or every area of the selection",
                  ],
                  [
                    "Shift+H, Shift+V",
                    "Mirror the selection left to right, top to bottom",
                  ],
                  ["Shift+T", "Rotate the selection clockwise"],
                  ["Shift+P", "Save the selection as a prefab"],
                  ["Shift+E", "Save the selection as an example"],
                  ["Escape", "Select nothing"],
                ],
          },
          {
            title: "Map editor: exits",
            keys: [
              ["Shift+D", "Copy the tile as a destination"],
              ...(readonly
                ? []
                : ([
                    ["Shift+W", "Set the exit on the tile to the destination"],
                    ["Shift+L", "Link the tile and the destination both ways"],
                  ] as [string, string][])),
            ],
          },
          {
            title: "Map editor: content types",
            keys:
              readonly ||
              !(paintedCount + lockedCount > 0 || brush?.kind === "content")
                ? []
                : [
                    ["Shift+G", "Generate"],
                    ["Shift+R", "Re-roll what was generated"],
                    ["Shift+C", "Clear the types off the selection or map"],
                    ["Shift+S", "Show or hide the types"],
                  ],
          },
        ],
  );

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
    commit(before);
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
      if (readonly) return out;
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
      if (paintedCount + lockedCount > 0 || brush?.kind === "content")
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
    const types = paintedCount + lockedCount > 0 || brush?.kind === "content";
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
        if (types && paintedCount > 0) void generate();
        return types;
      case "R":
        if (generated && generated === doc) void regenerate();
        return types;
      case "C":
        if (types) clearOverlay();
        return types;
      case "S":
        if (types) showTypes = !showTypes;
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
    if (
      (e.ctrlKey || e.metaKey) &&
      !e.altKey &&
      !e.shiftKey &&
      e.key.toLowerCase() === "f" &&
      !inDialog(e)
    ) {
      // Find in the map, not the browser's find in the page.
      e.preventDefault();
      void openFind();
      return;
    }
    if (
      e.key === "F3" &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !inDialog(e)
    ) {
      // From the search box too.
      e.preventDefault();
      stepFound(e.shiftKey ? -1 : 1);
      return;
    }
    // Keys in a field, or in a dialog over the map, are not for the map.
    if (e.defaultPrevented || inField(e) || inDialog(e)) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) redoStep();
      else undoStep();
    } else if (mod && e.key.toLowerCase() === "y") {
      e.preventDefault();
      redoStep();
    } else if (mod && ["c", "x", "v"].includes(e.key.toLowerCase())) {
      // Copying works on an old version too, to bring objects back.
      const k = e.key.toLowerCase();
      if (readonly && k !== "c") return;
      e.preventDefault();
      if (k === "v") {
        if (clipboard) pasteClip();
        else flash("Nothing copied yet.");
      } else if (selection) copySelection(k === "x");
      else flash("Select something to copy first.");
    } else if (
      (e.key === "x" || e.key === "X") &&
      !mod &&
      !e.altKey &&
      (forMap(e) || onButton(e))
    ) {
      e.preventDefault();
      stepExit(e.shiftKey ? -1 : 1);
    } else if (e.key === "F8" && !mod && !e.altKey) {
      e.preventDefault();
      stepProblem(e.shiftKey ? -1 : 1);
    } else if (!e.altKey && ARROWS[e.key]) {
      e.preventDefault();
      arrow(...ARROWS[e.key]!, e.shiftKey, mod);
    } else if (
      !mod &&
      (e.key === "PageUp" || e.key === "PageDown") &&
      canvasRef
    ) {
      // A screen up or down; with Alt, left or right.
      e.preventDefault();
      const sc = canvasRef.screenTiles();
      const sign = e.key === "PageUp" ? -1 : 1;
      if (e.altKey) arrow(sign, 0, e.shiftKey, false, sc.w);
      else arrow(0, sign, e.shiftKey, false, sc.h);
    } else if (
      e.key === " " &&
      !e.altKey &&
      forMap(e) &&
      !e.repeat &&
      !spaceDown
    ) {
      // Space is the mouse button at the cursor: hold it and move to drag.
      e.preventDefault();
      const t = cursorTile();
      spaceDown = true;
      keyAnchor = t;
      press("down", t, e);
    } else if (e.key === " " && forMap(e)) {
      e.preventDefault();
    } else if (e.key === "Enter" && !mod && forMap(e)) {
      // A click at the cursor; with Select, an exit there is followed.
      // Alt+Enter picks the arch there, as Alt+click does.
      e.preventDefault();
      const t = cursorTile();
      if (
        (tool === "select" || readonly) &&
        !e.shiftKey &&
        !e.altKey &&
        canvasRef?.followAt(t)
      )
        return;
      press("down", t, e);
      press("up", t, e);
    } else if (
      !mod &&
      !e.altKey &&
      !e.shiftKey &&
      ["a", "t", "o", "p"].includes(e.key) &&
      jump(e.key)
    ) {
      e.preventDefault();
    } else if (
      !mod &&
      !e.altKey &&
      !readonly &&
      (e.key === "[" || e.key === "]") &&
      (forMap(e) || onButton(e))
    ) {
      e.preventDefault();
      stepBrushSize(e.key === "]" ? 1 : -1);
    } else if (!mod && !e.altKey && e.shiftKey && e.key === "D" && path) {
      // Copying a destination works on an old version too.
      e.preventDefault();
      copyDestination();
    } else if (!mod && !e.altKey && !readonly && e.shiftKey && e.key === "F") {
      e.preventDefault();
      fillFromKeys();
    } else if (!mod && !e.altKey && !readonly && e.shiftKey && command(e.key)) {
      e.preventDefault();
    } else if (!mod && !e.altKey && !readonly) {
      const t = TOOLS.find((t) => t.key === e.key.toLowerCase());
      if (t) tool = t.id;
      else if ((e.key === "Delete" || e.key === "Backspace") && selection) {
        deleteSelection();
      } else if (e.key === "Escape") {
        selection = null;
        select(null);
      }
    }
  }

  const header = (key: string) =>
    view?.header.find(([k]) => k === key)?.[1] ?? "";
</script>

{#snippet blockEditor(o: MapObject, key: string, label: string, about: string)}
  {@const text = o.block(key)}
  {#if text !== undefined || !readonly}
    <details
      class="block"
      open={text !== undefined && key !== "lore" && key !== "maplore"}
    >
      <summary title={about}>
        {label}
        <span class="muted small">
          {text === undefined
            ? "none"
            : `${text.split("\n").length} line${text.includes("\n") ? "s" : ""}`}
        </span>
      </summary>
      <textarea
        rows={Math.min(12, Math.max(3, (text ?? "").split("\n").length + 1))}
        value={text ?? ""}
        {readonly}
        placeholder={about}
        spellcheck="true"
        aria-label={label}
        aria-invalid={blockError?.id === o.id && blockError.key === key}
        onchange={(e) => setBlock(o, key, e.currentTarget.value)}></textarea>
      {#if blockError?.id === o.id && blockError.key === key}
        <p class="error small">Not saved: {blockError.message}</p>
      {/if}
      <p class="muted small">
        Saved to the map when you leave the box; empty removes it.
      </p>
    </details>
  {/if}
{/snippet}

{#snippet invTree(o: MapObject, base: number[])}
  <ul class="inv">
    {#each o.items() as it, i (i)}
      {@const p = [...base, i]}
      {@const src = thumb(it.arch)}
      {@const name = it.view.attrs.find(([k]) => k === "name")?.[1]}
      <li>
        <button
          class="invrow"
          class:selected={p.join() === itemPath.join()}
          draggable={!readonly}
          ondragstart={(e) => dragStart(e, { id: selectedId!, path: p })}
          ondragover={dragOver}
          ondrop={(e) => dropInto(e, { id: selectedId!, path: p })}
          onclick={() => select(selectedId, p)}
        >
          {#if src}<img {src} alt="" />{/if}
          {it.arch}{#if name}<span class="muted"> “{name}”</span>{/if}
        </button>
        {#if it.items().length}{@render invTree(it, p)}{/if}
      </li>
    {/each}
  </ul>
{/snippet}

{#snippet inventory()}
  {#if selectedObject}
    {@const items = selectedObject.items()}
    <div class="invbox" use:listKeys={{ items: ".invrow" }}>
      <h4
        ondragover={dragOver}
        ondrop={(e) => dropInto(e, { id: selectedObject.id, path: [] })}
        title={readonly
          ? undefined
          : `Drop here to put it in ${selectedObject.arch}`}
      >
        Inventory of {selectedObject.arch}
        <span class="muted small">({items.length})</span>
      </h4>
      {#if items.length}
        {@render invTree(selectedObject, [])}
      {:else}
        <p class="muted small">Empty.</p>
      {/if}
      {#if !readonly}
        <div class="selbar">
          <button
            onclick={addBrushItem}
            title={`Put the brush (an arch, preset or random group) into ${target?.arch}`}
          >
            Add the brush
          </button>
          {#if held}
            <button
              onclick={putHeldInside}
              disabled={held.slot.id === selectedId &&
                held.slot.path.join() === itemPath.join()}
              title={`Put the ${held.arch} you picked up into ${target?.arch}`}
            >
              Put inside
            </button>
            {#if held.slot.path.length && tile}
              <button
                onclick={putHeldOnTile}
                title={`Put the ${held.arch} you picked up on the selected tile`}
              >
                Put on the tile
              </button>
            {/if}
            <button onclick={() => (held = null)}>Cancel</button>
          {:else}
            <button
              onclick={pickUp}
              title={`Pick up ${target?.arch} to put it inside another object or item (the keyboard's drag)`}
            >
              Pick up
            </button>
          {/if}
          {#if itemPath.length}
            <button onclick={() => moveItem(-1)} title="Move earlier">↑</button>
            <button onclick={() => moveItem(1)} title="Move later">↓</button>
            <button
              onclick={takeOut}
              title="Put this item on the map, on the same tile"
            >
              Take out
            </button>
          {/if}
        </div>
        <p class="muted small">
          Drag items onto another item or an object in the tile list to put them
          inside it, or onto the tile heading to put them on the map. From the
          keyboard: Pick up, choose where it goes, then Put inside.
        </p>
      {/if}
    </div>
  {/if}
{/snippet}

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
  {@const cols = shrinking.axis === "x"}
  {@const old = cols ? view.width : view.height}
  {@const what = cols ? "column" : "row"}
  <dialog
    class="shrink"
    bind:this={shrinkDialog}
    onclose={() => shrinking && closeShrink(false)}
    aria-labelledby="shrink-title"
  >
    <h2 id="shrink-title">
      Make the map {cols ? "narrower" : "shorter"}
    </h2>
    <p>
      The map has {old}
      {what}s and gets {shrinking.size}. There are not {shrinking.cut} empty
      {what}s at its edges, so some {what}s with objects on them go. Which
      {what}s should stay? They are outlined on the map.
    </p>
    <label class="shrinkpick">
      First {what} kept
      <input
        type="range"
        min="0"
        max={shrinking.cut}
        bind:value={shrinking.start}
      />
      <input
        type="number"
        min="0"
        max={shrinking.cut}
        bind:value={shrinking.start}
        aria-label={`First ${what} kept`}
      />
    </label>
    <p class="muted">
      Keeps {what}s {shrinking.start} to {shrinking.start + shrinking.size - 1};
      {shrinkLoss} object{shrinkLoss === 1 ? "" : "s"} on the others will be removed.
      The objects kept move with the map, and so does its entry point. Undo brings
      everything back.
    </p>
    <div class="shrinkbuttons">
      <button onclick={() => closeShrink(false)}>Cancel</button>
      <button class="primary" onclick={() => closeShrink(true)}>
        Shrink the map
      </button>
    </div>
  </dialog>
{/if}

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
    <!-- The listeners only watch how its controls are used; the controls
         take the focus themselves, so the bar needs none. -->
    <!-- svelte-ignore a11y_interactive_supports_focus -->
    <div
      class="toolbar"
      role="toolbar"
      aria-label="Map tools"
      onpointerdown={() => (toolbarPointer = true)}
      onkeydown={() => (toolbarPointer = false)}
      onclick={(e) => {
        // The target may be the icon inside a button.
        const t = e.target instanceof Element ? e.target : null;
        if (t?.closest('button, a, input[type="checkbox"]')) toolbarToMap(e);
      }}
      onchange={(e) => {
        if (e.target instanceof HTMLSelectElement) toolbarToMap(e);
      }}
    >
      {#each TOOLS as t (t.id)}
        <IconButton
          icon={t.id}
          label={t.label}
          shortcut={t.key.toUpperCase()}
          hint={`${t.hint}.`}
          active={tool === t.id}
          onclick={() => (tool = t.id)}
        />
      {/each}
      {#if tool === "wand"}
        <label title="What the wand compares">
          Match
          <select bind:value={wandMode}>
            <option value="arch">Same arch</option>
            <option value="group">Same group</option>
            <option value="type">Same type</option>
          </select>
        </label>
        <label
          title="Only tiles connected to the clicked one, or the whole map"
        >
          <input type="checkbox" bind:checked={wandContiguous} /> Connected
        </label>
        {#if wandContiguous}
          <label
            title="Walls bound the area, as for a fill. The black blocked squares never do."
          >
            <input type="checkbox" bind:checked={stopAtWalls} /> Stop at walls
          </label>
        {/if}
      {/if}
      {#if tool === "paint" || tool === "erase"}
        <label
          title="How many tiles across the brush is: a square round the tile pointed at ([ and ] change it). A prefab is always stamped once."
        >
          Size
          <select bind:value={brushSize}>
            {#each BRUSH_SIZES as n (n)}
              <option value={n}>{n}×{n}</option>
            {/each}
          </select>
        </label>
      {/if}
      {#if tool === "erase"}
        <label
          title="What the eraser takes off each tile; Shift takes everything"
        >
          Removes
          <select bind:value={eraseMode}>
            {#each ERASE_MODES as [m, label] (m)}
              <option value={m}>{label}</option>
            {/each}
          </select>
        </label>
      {/if}
      {#if tool === "fill"}
        <label title="Which objects the fill replaces">
          Layer
          <select bind:value={fillLayer}>
            <option value="floor">Floor</option>
            <option value="top">Top object</option>
          </select>
        </label>
        {#if fillLayer === "floor"}
          <label
            title="Walls bound the area, even where the floor goes on under them. Off: only the floor layer counts. The black blocked squares never stop a fill."
          >
            <input type="checkbox" bind:checked={stopAtWalls} /> Stop at walls
          </label>
        {/if}
      {/if}
      <span class="sep"></span>
      <IconButton
        icon="undo"
        label="Undo"
        shortcut="Ctrl+Z"
        disabled={undo.length === 0}
        onclick={undoStep}
      />
      <IconButton
        icon="redo"
        label="Redo"
        shortcut="Ctrl+Shift+Z"
        disabled={redo.length === 0}
        onclick={redoStep}
      />
      {#if view}
        <ViewMenu
          kind="edit"
          neighbours={!!path && isTiled(view)}
          arches={!!index}
        />
      {/if}
      {#if lastRoll}
        <button
          onclick={reroll}
          title="Draw the last fill, line or rectangle again with new random picks"
        >
          Re-roll
        </button>
      {/if}
      <span class="sep"></span>
      <span class="current">
        {#if brushName}
          {@const src = arch ? thumb(arch) : null}
          {#if src}<img {src} alt="" />{/if}
          {#if brush && brush.kind !== "arch"}
            <span class="muted">
              {{
                prefab: "prefab",
                shape: "shape group",
                random: "random group",
                object: "preset",
                content: "content type",
              }[brush.kind]}
            </span>
          {/if}
          {brushName}
          {#if brush?.kind === "prefab"}
            <button
              class="mini"
              title="Mirror the prefab left to right before stamping"
              aria-label="Mirror the prefab left to right"
              onclick={() => (prefabTurns = [...prefabTurns, "flipX"])}
            >
              ↔
            </button>
            <button
              class="mini"
              title="Mirror the prefab top to bottom before stamping"
              aria-label="Mirror the prefab top to bottom"
              onclick={() => (prefabTurns = [...prefabTurns, "flipY"])}
            >
              ↕
            </button>
            <button
              class="mini"
              title="Rotate the prefab a quarter turn clockwise before stamping"
              aria-label="Rotate the prefab clockwise"
              onclick={() => (prefabTurns = [...prefabTurns, "rotate"])}
            >
              ↻
            </button>
          {/if}
        {:else}
          <span class="muted">nothing chosen</span>
        {/if}
      </span>
    </div>
    <!-- One line of fixed height, so the map does not jump as the pointer moves. -->
    <p class="hint" title={TOOLS.find((t) => t.id === tool)?.hint}>
      <span class="coords">
        {hoverTile ? `${hoverTile.x}, ${hoverTile.y}` : ""}
      </span>
      {TOOLS.find((t) => t.id === tool)?.hint}.
    </p>
  {/if}
  {#if !readonly && (paintedCount + lockedCount > 0 || brush?.kind === "content")}
    <div class="genbar" role="toolbar" aria-label="Content types">
      <span class="muted">
        {paintedCount} tile{paintedCount === 1 ? "" : "s"} painted with content types{lockedCount
          ? `, ${lockedCount} locked`
          : ""}
      </span>
      <button
        onclick={generate}
        disabled={generating || paintedCount === 0}
        title="Fill the painted tiles (those in the selection, if any) with arches learned from the examples (Shift+G)"
      >
        {generating ? "Generating…" : "Generate"}
      </button>
      {#if generated && generated === doc}
        <button
          onclick={regenerate}
          disabled={generating}
          title="Generate the same tiles again with a new seed (Shift+R)"
        >
          Re-roll
        </button>
      {/if}
      <button
        onclick={clearOverlay}
        disabled={paintedCount + lockedCount === 0}
        title="Take content types and locks off the selection, or off the whole map (Shift+C)"
      >
        Clear types
      </button>
      <label title="Show the content types painted on the map (Shift+S)">
        <input type="checkbox" bind:checked={showTypes} /> Show types
      </label>
    </div>
  {/if}

  <div class="layout">
    <div class="canvas" bind:this={mapPane}>
      <!-- Messages float at the bottom of the window, so nothing moves. -->
      {#if notice}
        <div class="notice" role="status">
          <span>{notice}</span>
          <button
            class="link"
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
        marks={failed}
        problems={problemMarks}
        inspector={false}
        heading={false}
        controls={false}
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
    <Splitter
      key="cfedit.editorPanelWidth"
      bind:width={panelWidth}
      initial={300}
      min={220}
      max={() => Math.max(220, window.innerWidth * 0.6)}
      side="right"
      label="Resize the panel beside the map"
    />
    <aside style:width="{panelWidth}px" bind:this={panelEl}>
      {#if findOpen}
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
        <section
          class="find"
          aria-label="Find"
          onkeydown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              findOpen = false;
              canvasRef?.focusMap();
            }
          }}
        >
          <h3>
            Find
            <button
              class="link close"
              onclick={() => {
                findOpen = false;
                canvasRef?.focusMap();
              }}
              aria-label="Close Find"
            >
              ✕
            </button>
          </h3>
          <div class="findrow">
            <select bind:value={findField} aria-label="Find in">
              {#each FIND_FIELDS as [k, label] (k)}
                <option value={k}>{label}</option>
              {/each}
            </select>
            {#if findField === "attribute"}
              <input
                class="key"
                bind:value={findKey}
                placeholder="key"
                aria-label="Attribute to look in"
              />
            {/if}
            <input
              type="search"
              bind:this={findInput}
              bind:value={findPattern}
              placeholder="text, or a pattern with * and ?"
              aria-label="Find"
              onkeydown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  stepFound(e.shiftKey ? -1 : 1);
                }
              }}
            />
          </div>
          <label class="small">
            <input
              type="checkbox"
              bind:checked={findInSelection}
              disabled={!selection}
            />
            Only in the selection
          </label>
          <p class="small findcount" aria-live="polite">
            {found.length === 0
              ? findPattern.trim() || findKey.trim()
                ? "Nothing found."
                : "Type what to find."
              : `${found.length} found${found.length > foundIds.size ? `, ${found.length - foundIds.size} of them inside other objects` : ""}.`}
            {#if found.length}
              <button onclick={() => stepFound(-1)} title="Shift+F3">
                Previous
              </button>
              <button onclick={() => stepFound(1)} title="F3 or Enter">
                Next
              </button>
            {/if}
          </p>
          {#if found.length}
            <ul class="found" use:listKeys>
              {#each found.slice(0, 500) as f, i (i)}
                <li>
                  <button
                    onclick={() => {
                      foundAt = i;
                      showProblem(f);
                    }}
                  >
                    <span class="where">{f.x}, {f.y}</span>
                    {f.arch}{#if f.item}<span class="muted">
                        (inside {view?.objects[f.object]?.arch})
                      </span>{/if}
                  </button>
                </li>
              {/each}
            </ul>
          {/if}
          {#if !readonly && foundIds.size}
            <h4>Replace the {foundIds.size} on the map</h4>
            <div class="findrow">
              <select bind:value={replaceWith} aria-label="Replace with">
                <option value="brush">
                  with the brush{brushName ? ` (${brushName})` : ""}
                </option>
                <option value="clipboard">with the clipboard</option>
                <option value="nothing">with nothing (delete)</option>
              </select>
              <label class="small">
                <input
                  type="number"
                  min="1"
                  max="100"
                  bind:value={replaceDensity}
                  aria-label="Density in percent"
                />%
              </label>
              <button onclick={replaceAll}>Replace</button>
            </div>
            <h4>Set an attribute on the {foundIds.size}</h4>
            <div class="findrow">
              <input
                class="key"
                bind:value={setKey}
                placeholder="key"
                aria-label="Attribute to set"
              />
              <input
                bind:value={setValue}
                placeholder="value (empty: take it away)"
                aria-label="Value to set"
                onkeydown={(e) => e.key === "Enter" && setOnFound()}
              />
              <button onclick={setOnFound}>Set</button>
            </div>
          {/if}
        </section>
      {/if}
      {#if !readonly}
        <section class="brushes">
          <BrushPanel
            {index}
            {brush}
            {recent}
            onchoose={chooseBrush}
            onpaletteedit={paletteEdited}
          />
        </section>
      {/if}

      <section class="problems">
        <h3>
          Problems
          <span class="muted small">
            {problemSummary}
          </span>
        </h3>
        {#if problems.length}
          <ul use:listKeys>
            {#each problems as p, i (i)}
              <li>
                <button
                  class:error={p.level === "error"}
                  onclick={() => {
                    problemAt = i;
                    showProblem(p);
                  }}
                  title="Select its tile and object (F8 goes to the next)"
                >
                  <span class="where">{p.x}, {p.y}</span>
                  <span class="visually-hidden">
                    {p.level === "error" ? "Error:" : "Warning:"}
                  </span>
                  {p.message}
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      </section>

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
          <ol
            class="stack"
            aria-label="Objects on the tile, top first"
            use:listKeys
          >
            {#each stack as o (o.id)}
              {@const src = thumb(o.arch)}
              <li>
                <button
                  class:selected={chosen.has(o.id)}
                  aria-pressed={chosen.has(o.id)}
                  onclick={(e) => chooseInStack(o.id, e)}
                  onkeydown={(e) => {
                    // Ctrl or Shift with Enter or Space, as with a click.
                    if (
                      (e.key === "Enter" || e.key === " ") &&
                      (e.ctrlKey || e.metaKey || e.shiftKey)
                    ) {
                      e.preventDefault();
                      e.stopPropagation();
                      chooseInStack(o.id, e);
                    }
                  }}
                  draggable={!readonly}
                  ondragstart={(e) => dragStart(e, { id: o.id, path: [] })}
                  ondragover={dragOver}
                  ondrop={(e) => dropInto(e, { id: o.id, path: [] })}
                  title={readonly
                    ? undefined
                    : "Drag onto another object here to put it inside, or onto a palette to add it"}
                >
                  {#if src}<img {src} alt="" />{/if}
                  {o.arch}
                </button>
              </li>
            {/each}
          </ol>
          <p class="muted small stackfoot">
            <span>
              Top first. Ctrl+click (or Ctrl+Enter) chooses more, Shift+click
              (Shift+Enter) a run.
              {#if several}{several.size} chosen.{/if}
            </span>
            {#if stack.length > 1}
              <button
                class="link"
                onclick={() => chooseSet(new Set(stack.map((o) => o.id)))}
                disabled={chosen.size === stack.length}
              >
                Choose all
              </button>
            {/if}
          </p>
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
                <button class="link" onclick={goToWayBack}>Go there</button>
              {:else}
                Destination: {destinationLabel(d)}{d.arch
                  ? ` (${d.arch})`
                  : ""}.
              {/if}
              <button class="link" onclick={() => holdDestination(null)}>
                Forget it
              </button>
            </p>
          {/if}
        {/if}
      </section>

      {#if view}
        <section class="overview">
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

      {#if selectedObject && target}
        <section class="object">
          <div class="objhead">
            <h3 class="trail">
              {#if trail.length}
                <button class="link" onclick={() => select(selectedId)}>
                  {selectedObject.arch}
                </button>
                {#each trail as t, i (i)}
                  ›
                  {#if i < trail.length - 1}
                    <button
                      class="link"
                      onclick={() => select(selectedId, t.path)}
                    >
                      {t.arch}
                    </button>
                  {:else}{t.arch}{/if}
                {/each}
              {:else}{target.arch}{/if}
            </h3>
            <div
              class="seg"
              role="group"
              aria-label="Attribute view"
              use:listKeys={{ grid: true }}
            >
              <button
                aria-pressed={attrView === "form"}
                onclick={() => (attrView = "form")}
              >
                Form
              </button>
              <button
                aria-pressed={attrView === "raw"}
                onclick={() => (attrView = "raw")}
              >
                Raw
              </button>
            </div>
          </div>
          {#if attrView === "form"}
            <ObjectForm
              object={target}
              {index}
              {readonly}
              onset={(k, v) => setAttr(target, k, v)}
            />
          {:else}
            <table
              use:tableKeys
              class="attrs"
              use:keepFocus={'button[aria-label^="Remove"]'}
            >
              <tbody>
                {#each target.view.attrs as [k, v], i (i)}
                  <tr>
                    <th>{k}</th>
                    <td>
                      <input
                        value={v}
                        {readonly}
                        aria-label={k}
                        onchange={(e) =>
                          setAttr(target, k, e.currentTarget.value)}
                      />
                    </td>
                    <td>
                      {#if !readonly}
                        <button
                          class="link"
                          onclick={() => setAttr(target, k, null)}
                          title="Remove"
                          aria-label={`Remove ${k}`}
                        >
                          ✕
                        </button>
                      {/if}
                    </td>
                  </tr>
                {/each}
                {#if !readonly}
                  <tr>
                    <td>
                      <input
                        placeholder="attribute"
                        bind:value={newKey}
                        aria-label="New attribute name"
                      />
                    </td>
                    <td>
                      <input
                        placeholder="value"
                        bind:value={newValue}
                        aria-label="New attribute value"
                        onkeydown={(e) => e.key === "Enter" && addAttr(target)}
                      />
                    </td>
                    <td>
                      <button class="link" onclick={() => addAttr(target)}>
                        Add
                      </button>
                    </td>
                  </tr>
                {/if}
              </tbody>
            </table>
          {/if}
          {@render blockEditor(
            target,
            "msg",
            "Message",
            "What the object says or shows: a sign's text, a book's contents, or an NPC's replies (@match lines).",
          )}
          {@render blockEditor(
            target,
            "lore",
            "Lore",
            "Background text that players learn about the item.",
          )}
          {@render inventory()}
          {#if !readonly}
            <button class="danger" onclick={deleteTarget}>
              {itemPath.length ? "Delete item" : "Delete object"}
            </button>
          {/if}
        </section>
      {/if}

      <section class="mapprops">
        <h3>Map</h3>
        <table use:tableKeys class="attrs">
          <tbody>
            {#key headerKey}
              {#each ["name", "width", "height", "region", "difficulty"] as key (key)}
                <tr>
                  <th>{key}</th>
                  <td>
                    <input
                      value={header(key)}
                      {readonly}
                      aria-label={`Map ${key}`}
                      onchange={(e) => setHeader(key, e.currentTarget.value)}
                    />
                  </td>
                </tr>
              {/each}
            {/key}
          </tbody>
        </table>
        {#if view}
          {@const hint = suggestedDifficulty(doc, index)}
          {@const given = Number(header("difficulty") ?? 0) || 0}
          <p class="diffhint">
            {#if hint.exp === 0}
              No monsters to suggest a difficulty from.
            {:else}
              From its monsters ({hint.exp} exp), the game would make it difficulty
              {hint.difficulty}{given ? "" : ", as it has none set"}.
              {#if given !== hint.difficulty && !readonly}
                <button
                  class="link"
                  onclick={() => {
                    setHeader("difficulty", String(hint.difficulty));
                    headerKey++;
                  }}
                >
                  Use {hint.difficulty}
                </button>
              {/if}
            {/if}
          </p>
          <MapShape
            width={view.width}
            height={view.height}
            {readonly}
            onmove={reshape}
          />
        {/if}
        {#if doc.header()}
          {@render blockEditor(
            doc.header()!,
            "msg",
            "Notes",
            "The map's own message: not shown to players; usually who made the map and when.",
          )}
          {@render blockEditor(
            doc.header()!,
            "maplore",
            "Map lore",
            "Lore about the map, which can turn up in books in the game.",
          )}
        {/if}
      </section>
    </aside>
  </div>
{/if}

<style>
  .toolbar {
    display: flex;
    gap: 4px;
    align-items: center;
    flex-wrap: wrap;
  }
  .toolbar button {
    border: 1px solid var(--border);
    background: var(--panel);
    border-radius: 6px;
    padding: 4px 10px;
  }
  .sep {
    width: 12px;
  }
  .current {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .current img,
  .stack img {
    width: 24px;
    height: 24px;
    object-fit: contain;
    image-rendering: pixelated;
  }
  .hint {
    margin: 6px 0;
    height: 18px;
    line-height: 18px;
    font-size: 12px;
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* An empty inline block sits differently on the line, so it keeps a
     fixed place whether or not it shows coordinates. */
  .coords {
    display: inline-block;
    vertical-align: top;
    height: 18px;
    min-width: 4.5em;
    font-family: ui-monospace, monospace;
    color: var(--text);
  }
  .layout {
    display: flex;
    gap: 8px;
    align-items: flex-start;
  }
  .canvas {
    flex: 1;
    min-width: 0;
    position: relative;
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
  aside {
    flex: none;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .find h3 {
    display: flex;
    justify-content: space-between;
  }
  .findrow {
    display: flex;
    gap: 4px;
    align-items: center;
    margin: 4px 0;
  }
  .findrow input:not([type="number"]):not([type="checkbox"]) {
    flex: 1;
    min-width: 0;
  }
  .findrow input.key {
    flex: 0 1 90px;
  }
  .findrow input[type="number"] {
    width: 4em;
  }
  .find h4 {
    font-size: 12px;
    margin: 8px 0 2px;
  }
  .findcount {
    margin: 4px 0;
    display: flex;
    gap: 6px;
    align-items: center;
    flex-wrap: wrap;
  }
  .found {
    list-style: none;
    margin: 0;
    padding: 0;
    max-height: 160px;
    overflow: auto;
  }
  .found button {
    display: flex;
    gap: 6px;
    width: 100%;
    text-align: left;
    border: 0;
    background: none;
    padding: 2px 6px;
    font-size: 12px;
    color: inherit;
  }
  .found button:hover,
  .found button:focus-visible {
    background: var(--bg);
  }
  .found .where {
    color: var(--muted);
  }
  .problems ul {
    list-style: none;
    margin: 0;
    padding: 0;
    max-height: 160px;
    overflow: auto;
  }
  .problems button {
    display: flex;
    gap: 6px;
    width: 100%;
    text-align: left;
    border: 0;
    border-left: 3px solid #ff9f0a;
    background: none;
    padding: 2px 6px;
    font-size: 12px;
    color: inherit;
  }
  .problems button.error {
    border-left-color: #ff3b30;
  }
  .problems button:hover,
  .problems button:focus-visible {
    background: var(--bg);
  }
  .problems .where {
    white-space: nowrap;
    color: var(--muted);
  }
  section {
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 8px;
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
  dialog.shrink {
    max-width: 440px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--panel);
    color: inherit;
  }
  dialog.shrink::backdrop {
    background: rgba(0, 0, 0, 0.2);
  }
  dialog.shrink h2 {
    margin: 0 0 8px;
    font-size: 16px;
  }
  .shrinkpick {
    display: flex;
    gap: 8px;
    align-items: center;
  }
  .shrinkpick input[type="range"] {
    flex: 1;
  }
  .shrinkpick input[type="number"] {
    width: 5em;
  }
  .shrinkbuttons {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 12px;
  }
  .diffhint {
    margin: 4px 0;
    font-size: 12px;
    color: var(--muted);
  }
  .stackfoot {
    display: flex;
    justify-content: space-between;
    gap: 8px;
  }
  .stackfoot button {
    white-space: nowrap;
    align-self: flex-start;
  }
  .stack {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .stack button {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    border: 0;
    background: none;
    padding: 2px 4px;
    border-radius: 4px;
    text-align: left;
  }
  .stack button.selected {
    background: var(--accent);
    color: white;
  }
  .attrs {
    width: 100%;
    border-collapse: collapse;
  }
  .attrs th {
    text-align: left;
    font-weight: normal;
    color: var(--muted);
    font-family: ui-monospace, monospace;
    font-size: 12px;
    padding-right: 6px;
    white-space: nowrap;
  }
  .attrs input {
    width: 100%;
    box-sizing: border-box;
    padding: 2px 4px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    font-family: ui-monospace, monospace;
    font-size: 12px;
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
  @media (max-width: 900px) {
    .layout {
      flex-direction: column;
    }
    aside {
      width: 100%;
    }
  }
  .objhead {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .seg {
    display: flex;
    border: 1px solid var(--border);
    border-radius: 6px;
    overflow: hidden;
  }
  .seg button {
    border: 0;
    background: none;
    padding: 2px 10px;
    color: inherit;
    cursor: pointer;
  }
  .seg button[aria-pressed="true"] {
    background: var(--accent);
    color: white;
  }
  .mini {
    padding: 0 6px;
    margin-left: 2px;
  }
  .block {
    margin-top: 8px;
  }
  .block summary {
    cursor: pointer;
    font-weight: 600;
  }
  .block textarea[aria-invalid="true"] {
    border-color: #c0392b;
  }
  .block textarea {
    width: 100%;
    box-sizing: border-box;
    margin-top: 4px;
    font-family: ui-monospace, monospace;
    font-size: 12px;
    padding: 4px 6px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: inherit;
    resize: vertical;
  }
  .invbox h4 {
    margin: 10px 0 4px;
    font-size: 13px;
  }
  ul.inv {
    list-style: none;
    margin: 0;
    padding-left: 12px;
  }
  .invbox > ul.inv {
    padding-left: 0;
  }
  .invrow {
    display: flex;
    align-items: center;
    gap: 4px;
    width: 100%;
    border: 0;
    background: none;
    color: inherit;
    padding: 1px 4px;
    border-radius: 4px;
    text-align: left;
    cursor: pointer;
  }
  .invrow:hover {
    background: var(--border);
  }
  .invrow.selected {
    background: var(--accent);
    color: white;
  }
  .invrow img {
    width: 20px;
    height: 20px;
    object-fit: contain;
    image-rendering: pixelated;
  }
  .trail {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    align-items: baseline;
  }
  .genbar {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
    margin: 4px 0;
  }
</style>
