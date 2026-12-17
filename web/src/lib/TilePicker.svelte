<script lang="ts">
  // A dialog that shows a map and gives back the tile pointed at: clicked,
  // or chosen with the arrow keys and Enter.
  import { tick } from "svelte";
  import MapCanvas from "./MapCanvas.svelte";
  import { mapView, type ArchIndex, type MapView } from "./api";
  import type { TileEvent } from "./tiles";
  import { formatTile, type Tile } from "./tilecoord";

  let { index }: { index: ArchIndex | null } = $props();

  /** What is being picked: on which map, from which tile, and for what. */
  interface Request {
    /** The map, in the repository (`maps/…`). */
    path: string;
    /** The map as it is being edited; without it, it is read from `path`. */
    view?: MapView;
    /** The tile it is now, shown and started from. */
    value: Tile | null;
    /** What the tile is for, e.g. "Destination of row 2". */
    label: string;
    onpick: (t: Tile) => void;
  }

  let dialog: HTMLDialogElement | undefined = $state();
  let req = $state.raw<Request | null>(null);
  let map = $state.raw<MapView | null>(null);
  let error = $state<string | null>(null);
  let hover = $state<Tile | null>(null);
  let cursor = $state<Tile | null>(null);
  let canvas: MapCanvas | undefined = $state();
  /** What had the focus, such as a tile field's pick button. */
  let opener: Element | null = null;

  /** Opens the dialog on `r.path`. */
  export function open(r: Request) {
    req = r;
    opener = document.activeElement;
    map = null;
    error = null;
    hover = null;
    cursor = r.value;
    dialog?.showModal();
    (r.view ? Promise.resolve(r.view) : mapView(r.path))
      .then((m) => {
        if (req !== r) return;
        map = m;
        if (cursor && !inside(cursor)) cursor = null;
        setTimeout(() => canvas?.focusMap(true));
      })
      .catch((e: Error) => req === r && (error = e.message));
  }

  const inside = (t: Tile) =>
    !!map && t.x >= 0 && t.y >= 0 && t.x < map.width && t.y < map.height;

  function choose(t: Tile) {
    const r = req;
    dialog?.close();
    r?.onpick({ x: t.x, y: t.y });
    // The field picked for takes the focus, to show what it now holds.
    const from = opener;
    void tick().then(() => {
      if (from?.isConnected)
        from.closest(".tilefield")?.querySelector("input")?.focus();
    });
  }

  function onpointer(e: TileEvent) {
    if (e.button !== 0) return;
    cursor = { x: e.x, y: e.y };
    if (e.kind === "up" && inside(cursor)) choose(cursor);
  }

  const STEP: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  };

  // The map leaves the arrow keys and Enter to the page while it has
  // `onpointer`: here they move the cursor and pick its tile.
  function onkeydown(e: KeyboardEvent) {
    if (!map || e.altKey || e.metaKey) return;
    const d = STEP[e.key];
    if (d) {
      e.preventDefault();
      const far = e.ctrlKey ? Math.max(map.width, map.height) : 1;
      const from = cursor ?? hover ?? { x: 0, y: 0 };
      cursor = {
        x: Math.max(0, Math.min(map.width - 1, from.x + d[0] * far)),
        y: Math.max(0, Math.min(map.height - 1, from.y + d[1] * far)),
      };
    } else if ((e.key === "Enter" || e.key === " ") && cursor) {
      e.preventDefault();
      choose(cursor);
    }
  }

  const shown = $derived(hover ?? cursor);
</script>

<dialog
  bind:this={dialog}
  class="picker"
  aria-label={`Pick the ${req?.label.toLowerCase() ?? "tile"} on ${req?.path ?? "the map"}`}
  onclose={() => {
    req = null;
    map = null;
  }}
>
  <div class="body">
    <h2>Pick the {req?.label.toLowerCase() ?? "tile"}</h2>
    <p class="small muted">
      On {req?.path ?? ""}: click a tile, or move with the arrow keys and press
      Enter.
      <span class="at">
        {shown ? `Tile ${formatTile(shown)}` : ""}
      </span>
    </p>
    {#if error}
      <p class="error" role="alert">{req?.path}: {error}</p>
    {:else if map && req}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="map" {onkeydown}>
        <MapCanvas
          bind:this={canvas}
          {map}
          {index}
          path={req.path}
          heading={false}
          inspector={false}
          controls={false}
          fill
          cursor="crosshair"
          {onpointer}
          onhover={(t) => (hover = t)}
          overlay={req.value && inside(req.value)
            ? [{ ...req.value, colour: "#ffd24a" }]
            : []}
          keyTile={cursor}
          label={`Map ${req.path}, to pick the ${req.label.toLowerCase()}`}
        />
      </div>
    {:else}
      <p class="muted">Loading {req?.path ?? "the map"}…</p>
    {/if}
    <form method="dialog" class="closing">
      <button>Cancel</button>
    </form>
  </div>
</dialog>

<style>
  dialog.picker {
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--panel);
    color: var(--text);
    width: min(1000px, calc(100vw - 32px));
    height: calc(100vh - 64px);
  }
  .body {
    height: 100%;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .map {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  h2 {
    font-size: 16px;
    margin: 0;
  }
  p {
    margin: 0;
  }
  .at {
    margin-left: 8px;
    font-variant-numeric: tabular-nums;
  }
  .closing {
    display: flex;
    justify-content: flex-end;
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
