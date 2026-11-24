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
  import {
    DEFAULT_SMOOTH_FACE,
    smoothOverlays,
    type SmoothGrid,
  } from "./smooth";
  import { archColour, outOfBounds, tileStacks } from "./tiles";

  let { map, index }: { map: MapView; index: ArchIndex | null } = $props();

  let zoom = $state(32);
  let hover = $state<{ x: number; y: number; stack: ObjectView[] } | null>(
    null,
  );
  let canvas: HTMLCanvasElement | undefined = $state();
  // Bumped when an image finishes loading, to redraw.
  let loaded = $state(0);

  const stacks = $derived(tileStacks(map));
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

  function onmove(e: MouseEvent) {
    const rect = (e.currentTarget as HTMLCanvasElement).getBoundingClientRect();
    const x = Math.floor((e.clientX - rect.left) / zoom);
    const y = Math.floor((e.clientY - rect.top) / zoom);
    if (x < 0 || y < 0 || x >= map.width || y >= map.height) {
      hover = null;
      return;
    }
    hover = { x, y, stack: stacks[y * map.width + x] ?? [] };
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
  <label>
    Zoom
    <input type="range" min="8" max="64" step="8" bind:value={zoom} />
    {Math.round((zoom / 32) * 100)}%
  </label>
  {#if index}
    <label>
      <input type="checkbox" bind:checked={smoothing} /> Smooth floors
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
  <div class="scroll">
    <canvas
      bind:this={canvas}
      onmousemove={onmove}
      onmouseleave={() => (hover = null)}
    ></canvas>
  </div>
  <aside>
    {#if hover}
      <h3>Tile {hover.x}, {hover.y}</h3>
      {#if hover.stack.length === 0}
        <p class="muted">Empty</p>
      {/if}
      <ol reversed>
        {#each [...hover.stack].reverse() as o, i (i)}
          {@const src = thumb(o)}
          <li>
            {#if src}
              <img class="thumb" {src} alt="" />
            {:else}
              <span class="swatch" style:background={archColour(o.arch)}></span>
            {/if}
            {o.arch}
            {#each o.attrs as [k, v], j (j)}
              <div class="attr">{k} {v}</div>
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
      <p class="muted">Point at a tile to see what is on it (top first).</p>
    {/if}
  </aside>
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
  .muted {
    color: var(--muted);
  }
  .warn {
    color: #b9770e;
  }
</style>
