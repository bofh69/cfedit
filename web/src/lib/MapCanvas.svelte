<script lang="ts">
  import {
    faceUrl,
    type ArchIndex,
    type MapView,
    type ObjectView,
  } from "./api";
  import {
    FaceCache,
    imageOffset,
    isFloor,
    isMultiPart,
    objectFace,
    smoothLevel,
  } from "./faces";
  import type { Rect } from "./editor";
  import { exitsOn, type Exit, type Link } from "./exits";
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
    type TileEvent,
  } from "./tiles";

  let {
    map,
    index,
    onpointer,
    selection = null,
    ghost = null,
    inspector = true,
    cursor = "default",
    onhover,
    path,
    focus = null,
    onfollow,
    settings = "view",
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
    cursor?: string;
    /** Called with the tile under the pointer, or `null`. */
    onhover?: (tile: { x: number; y: number } | null) => void;
    /** The map's path, to work out where exits lead. */
    path?: string;
    /** A tile to point out and scroll to, such as an exit's destination. */
    focus?: { x: number; y: number } | null;
    /** Called to follow an exit to another map. */
    onfollow?: (exit: Extract<Exit, { kind: "map" }>) => void;
    /**
     * Which saved view settings to use, so the viewer and the editor
     * each remember their own.
     */
    settings?: "view" | "edit";
  } = $props();

  const ZOOM_MIN = 8;
  const ZOOM_MAX = 64;
  let zoom = $state(32);
  let scroller: HTMLDivElement | undefined = $state();
  /**
   * The tile clicked in a read-only view; the tile list keeps showing it
   * while the pointer moves away, so its links can be clicked.
   */
  let pinned = $state<{ x: number; y: number } | null>(null);
  // Remembered per browser, separately for the viewer and the editor.
  // svelte-ignore state_referenced_locally
  const exitsKey = `cfedit.${settings}.showExits`;
  let showExits = $state(loadFlag(exitsKey));
  $effect(() => saveFlag(exitsKey, showExits));

  function loadFlag(key: string): boolean {
    try {
      return localStorage.getItem(key) === "1";
    } catch {
      return false; // Storage can be blocked.
    }
  }

  function saveFlag(key: string, value: boolean) {
    try {
      localStorage.setItem(key, value ? "1" : "0");
    } catch {
      // Not remembered; fine.
    }
  }
  let hover = $state<{ x: number; y: number; stack: ObjectView[] } | null>(
    null,
  );
  let canvas: HTMLCanvasElement | undefined = $state();
  // Bumped when an image finishes loading, to redraw.
  let loaded = $state(0);

  const stacks = $derived(tileStacks(map));
  const stackAt = (t: { x: number; y: number }) =>
    stacks[t.y * map.width + t.x] ?? [];
  const exitsAt = (t: { x: number; y: number }) =>
    exitsOn(stackAt(t), index, path, map);

  /** The tile whose exits are drawn: the pinned one, else the hovered one. */
  const active = $derived(
    pinned ?? (hover ? { x: hover.x, y: hover.y } : null),
  );
  const shown = $derived(active ? { ...active, stack: stackAt(active) } : null);

  /**
   * Same-map links to draw, and tiles with exits to other maps, as JSON:
   * a string only changes when the links do, so moving the pointer over
   * tiles without exits does not redraw the map.
   */
  const linksJson = $derived.by(() => {
    const here: Link[] = [];
    const away: { x: number; y: number }[] = [];
    const add = (t: { x: number; y: number }) => {
      for (const { exit } of exitsAt(t)) {
        if (exit.kind === "here") here.push({ from: t, to: exit });
        else away.push(t);
      }
    };
    if (showExits) {
      for (let y = 0; y < map.height; y++)
        for (let x = 0; x < map.width; x++) add({ x, y });
    } else if (active) add(active);
    return JSON.stringify({ here, away });
  });

  // Point out the focused tile: pin it and scroll it into the middle.
  $effect(() => {
    const f = focus;
    if (!f) return;
    pinned = { x: f.x, y: f.y };
    requestAnimationFrame(() => centreOn(f));
  });

  function centreOn(t: { x: number; y: number }) {
    if (!scroller) return;
    scroller.scrollLeft = (t.x + 0.5) * zoom - scroller.clientWidth / 2;
    scroller.scrollTop = (t.y + 0.5) * zoom - scroller.clientHeight / 2;
  }

  /** Follows an exit: on this map, points out where it leads. */
  function follow(exit: Exit) {
    if (exit.kind === "here") {
      pinned = { x: exit.x, y: exit.y };
      centreOn(exit);
    } else if (exit.kind === "map") onfollow?.(exit);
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
      const step = e.deltaY < 0 ? 8 : -8;
      const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom + step));
      if (next === zoom) return;
      const box = el.getBoundingClientRect();
      const px = e.clientX - box.left;
      const py = e.clientY - box.top;
      const mx = (el.scrollLeft + px) / zoom;
      const my = (el.scrollTop + py) / zoom;
      zoom = next;
      // The canvas is resized when the drawing effect runs.
      requestAnimationFrame(() => {
        el.scrollLeft = mx * next - px;
        el.scrollTop = my * next - py;
      });
    };
    el.addEventListener("wheel", onwheel, { passive: false });
    return () => el.removeEventListener("wheel", onwheel);
  });
  const lost = $derived(outOfBounds(map));
  let smoothing = $state(true);

  // Each tile's floor is the topmost floor object on it.
  const smoothGrid = $derived.by((): SmoothGrid | null => {
    if (!index) return null;
    const levels: number[] = [];
    const faces: (string | undefined)[] = [];
    for (const stack of stacks) {
      const floor = stack.findLast((o) => isFloor(o, index));
      const face = floor ? objectFace(floor, index) : undefined;
      levels.push(floor ? smoothLevel(floor, index) : 0);
      faces.push(
        face ? (index.smooth_faces[face] ?? DEFAULT_SMOOTH_FACE) : undefined,
      );
    }
    return { width: map.width, height: map.height, levels, faces };
  });

  let frame = 0;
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

  function draw(ctx: CanvasRenderingContext2D, o: ObjectView, s: number) {
    const face = index ? objectFace(o, index) : undefined;
    if (!index || !cache || !face) {
      // No image for this arch: a coloured square, smaller for non-floors.
      drawFallback(ctx, o, s, !(index && isFloor(o, index)));
      return;
    }
    const img = cache.get(face);
    if (!img) {
      if (cache.failed(face)) drawFallback(ctx, o, s, !isFloor(o, index));
      return;
    }
    const [dx, dy] = imageOffset(o, index);
    const scale = s / index.tile_size;
    ctx.drawImage(
      img,
      (o.x + dx) * s,
      (o.y + dy) * s,
      img.naturalWidth * scale,
      img.naturalHeight * scale,
    );
  }

  $effect(() => {
    void loaded;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const s = zoom;
    canvas.width = map.width * s;
    canvas.height = map.height * s;
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Floors first, then other single-tile objects in tile order (bottom of
    // each stack first), then multi-part objects, whose big images would
    // otherwise be painted over by the tiles to their right and below.
    const multi: ObjectView[] = [];
    for (const stack of stacks) {
      for (const o of stack) if (index && isFloor(o, index)) draw(ctx, o, s);
    }
    if (smoothing && index && cache && smoothGrid) {
      const ts = index.tile_size;
      for (let y = 0; y < map.height; y++) {
        for (let x = 0; x < map.width; x++) {
          for (const ov of smoothOverlays(smoothGrid, x, y)) {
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
    for (const stack of stacks) {
      for (const o of stack) {
        if (index && isFloor(o, index)) continue;
        if (index && isMultiPart(o, index)) multi.push(o);
        else draw(ctx, o, s);
      }
    }
    for (const o of multi) draw(ctx, o, s);

    const outline = (r: Rect, dashed: boolean) => {
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#ffd54a";
      ctx.setLineDash(dashed ? [6, 4] : []);
      ctx.strokeRect(
        r.x0 * s + 1,
        r.y0 * s + 1,
        (r.x1 - r.x0 + 1) * s - 2,
        (r.y1 - r.y0 + 1) * s - 2,
      );
      ctx.setLineDash([]);
      ctx.lineWidth = 1;
    };
    const links = JSON.parse(linksJson) as {
      here: Link[];
      away: { x: number; y: number }[];
    };
    // Exits: an arrow from each exit to where it leads on this map, and a
    // ring on exits that lead to other maps.
    ctx.strokeStyle = "#4ad7ff";
    ctx.fillStyle = "#4ad7ff";
    ctx.lineWidth = 2;
    for (const t of links.away) {
      ctx.beginPath();
      ctx.arc((t.x + 0.5) * s, (t.y + 0.5) * s, s * 0.35, 0, 2 * Math.PI);
      ctx.stroke();
    }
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

    if (s >= 16) {
      ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
      for (let x = 0; x <= map.width; x++) {
        ctx.beginPath();
        ctx.moveTo(x * s + 0.5, 0);
        ctx.lineTo(x * s + 0.5, canvas.height);
        ctx.stroke();
      }
      for (let y = 0; y <= map.height; y++) {
        ctx.beginPath();
        ctx.moveTo(0, y * s + 0.5);
        ctx.lineTo(canvas.width, y * s + 0.5);
        ctx.stroke();
      }
    }
  });

  let pressed: { x: number; y: number; button: number } | null = null;

  function tileAt(e: MouseEvent): { x: number; y: number } | null {
    const rect = (e.currentTarget as HTMLCanvasElement).getBoundingClientRect();
    const x = Math.floor((e.clientX - rect.left) / zoom);
    const y = Math.floor((e.clientY - rect.top) / zoom);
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
    onpointer?.({ ...t, kind, button, shift: e.shiftKey, alt: e.altKey });
  }

  function ondown(e: PointerEvent) {
    if (!onpointer) {
      // Read-only: clicking pins a tile, clicking it again lets go.
      const t = tileAt(e);
      if (e.button === 0 && t)
        pinned = pinned?.x === t.x && pinned?.y === t.y ? null : t;
      return;
    }
    const t = tileAt(e);
    if (!t) return;
    e.preventDefault();
    (e.currentTarget as HTMLCanvasElement).setPointerCapture(e.pointerId);
    pressed = { ...t, button: e.button };
    emit(t, "down", e, e.button);
  }

  function onup(e: PointerEvent) {
    if (!pressed) return;
    const t = tileAt(e) ?? pressed;
    const button = pressed.button;
    pressed = null;
    emit(t, "up", e, button);
  }

  function onmove(e: PointerEvent) {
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
    const rect = (e.currentTarget as HTMLCanvasElement).getBoundingClientRect();
    const x = Math.floor((e.clientX - rect.left) / zoom);
    const y = Math.floor((e.clientY - rect.top) / zoom);
    if (x < 0 || y < 0 || x >= map.width || y >= map.height) {
      if (hover) onhover?.(null);
      hover = null;
      return;
    }
    if (hover?.x !== x || hover?.y !== y) {
      onhover?.({ x, y });
      hover = { x, y, stack: stacks[y * map.width + x] ?? [] };
    }
  }

  function thumb(o: ObjectView): string | null {
    const face = index ? objectFace(o, index) : undefined;
    return index && face ? faceUrl(face, index.commit) : null;
  }
</script>

<div class="toolbar">
  <strong>{map.name ?? "(unnamed map)"}</strong>
  <span class="muted">
    {map.width} × {map.height}, {map.objects.length} objects
  </span>
  <label title="Ctrl+wheel over the map also zooms">
    Zoom
    <input
      type="range"
      min={ZOOM_MIN}
      max={ZOOM_MAX}
      step="8"
      bind:value={zoom}
    />
    {Math.round((zoom / 32) * 100)}%
  </label>
  {#if index}
    <label>
      <input type="checkbox" bind:checked={smoothing} /> Smooth floors
    </label>
    <label
      title="Arrows show where exits lead on this map; rings mark exits to other maps"
    >
      <input type="checkbox" bind:checked={showExits} /> Show exits
    </label>
  {/if}
  {#if !index}
    <span class="muted">
      No arch repository configured: showing coloured squares.
    </span>
  {/if}
</div>
{#if lost.length > 0}
  <p class="warn">{lost.length} object(s) lie outside the map.</p>
{/if}
<div class="layout">
  <div class="scroll" bind:this={scroller}>
    <canvas
      bind:this={canvas}
      style:cursor
      onpointerdown={ondown}
      onpointermove={onmove}
      onpointerup={onup}
      onpointercancel={onup}
      onpointerleave={() => {
        if (!pressed) {
          hover = null;
          onhover?.(null);
        }
      }}
      ondblclick={(e) => {
        // Double-clicking an exit follows it.
        if (onpointer) return;
        const t = tileAt(e);
        const exits = t ? exitsAt(t) : [];
        if (exits.length > 0) follow(exits.at(-1)!.exit);
      }}
      oncontextmenu={(e) => onpointer && e.preventDefault()}
    ></canvas>
  </div>
  {#if inspector}
    <aside>
      {#if shown}
        <h3>
          Tile {shown.x}, {shown.y}
          {#if pinned}
            <button class="link" onclick={() => (pinned = null)}>unpin</button>
          {/if}
        </h3>
        {#if shown.stack.length === 0}
          <p class="muted">Empty</p>
        {/if}
        <ol reversed>
          {#each [...shown.stack].reverse() as o, i (i)}
            {@const src = thumb(o)}
            <li>
              {#if src}
                <img class="thumb" {src} alt="" />
              {:else}
                <span class="swatch" style:background={archColour(o.arch)}
                ></span>
              {/if}
              {o.arch}
              {#each o.attrs as [k, v], j (j)}
                <div class="attr">{k} {v}</div>
              {/each}
              {#each exitsOn([o], index, path, map) as { exit }, j (j)}
                <div class="exit">
                  {#if exit.kind === "here"}
                    leads to
                    <button class="link" onclick={() => follow(exit)}>
                      {exit.x}, {exit.y} on this map
                    </button>
                  {:else if exit.kind === "map"}
                    leads to
                    {#if onfollow}
                      <button class="link" onclick={() => follow(exit)}>
                        {exit.path}{exit.x !== undefined
                          ? ` (${exit.x}, ${exit.y})`
                          : ""}
                      </button>
                    {:else}
                      {exit.path}
                    {/if}
                  {:else}
                    leads to {exit.target} (not a map in the repository)
                  {/if}
                </div>
              {/each}
              {#if o.inventory?.length}
                <div class="attr">
                  inventory: {o.inventory.map((i) => i.arch).join(", ")}
                </div>
              {/if}
            </li>
          {/each}
        </ol>
      {:else}
        <p class="muted">
          Point at a tile to see what is on it (top first){onpointer
            ? ""
            : "; click to keep it shown. Double-click an exit to follow it"}.
        </p>
      {/if}
    </aside>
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
  .scroll {
    overflow: auto;
    max-height: 75vh;
    max-width: 100%;
    border: 1px solid var(--border);
  }
  canvas {
    display: block;
    touch-action: none;
  }
  aside {
    width: 260px;
    flex: none;
  }
  h3 {
    margin: 0 0 8px;
    font-size: 14px;
  }
  ol {
    padding-left: 20px;
    margin: 0;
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
    font-family: ui-monospace, monospace;
    font-size: 12px;
  }
  .exit {
    color: #1b8fb5;
    font-size: 12px;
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
  h3 .link {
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
