<script lang="ts">
  import type { MapView, ObjectView } from "./api";
  import { archColour, outOfBounds, tileStacks } from "./tiles";

  let { map }: { map: MapView } = $props();

  let zoom = $state(16);
  let hover = $state<{ x: number; y: number; stack: ObjectView[] } | null>(
    null,
  );
  let canvas: HTMLCanvasElement | undefined = $state();

  const stacks = $derived(tileStacks(map));
  const lost = $derived(outOfBounds(map));

  // Without arch images yet, each tile shows its bottom object as the
  // background and its top object as an inner square.
  $effect(() => {
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const s = zoom;
    canvas.width = map.width * s;
    canvas.height = map.height * s;
    const grid = getComputedStyle(canvas).getPropertyValue("--tile-grid");
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const stack = stacks[y * map.width + x] ?? [];
        const bottom = stack[0];
        const top = stack[stack.length - 1];
        if (bottom) {
          ctx.fillStyle = archColour(bottom.arch);
          ctx.fillRect(x * s, y * s, s, s);
        }
        if (top && top !== bottom) {
          const inset = Math.max(2, Math.floor(s / 5));
          ctx.fillStyle = archColour(top.arch);
          ctx.fillRect(
            x * s + inset,
            y * s + inset,
            s - 2 * inset,
            s - 2 * inset,
          );
        }
        if (s >= 8) {
          ctx.strokeStyle = grid;
          ctx.strokeRect(x * s + 0.5, y * s + 0.5, s - 1, s - 1);
        }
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
</script>

<div class="toolbar">
  <strong>{map.name ?? "(unnamed map)"}</strong>
  <span class="muted">
    {map.width} × {map.height}, {map.objects.length} objects
  </span>
  <label>
    Zoom
    <input type="range" min="4" max="48" bind:value={zoom} />
  </label>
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
          <li>
            <span class="swatch" style:background={archColour(o.arch)}></span>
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
    image-rendering: pixelated;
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
