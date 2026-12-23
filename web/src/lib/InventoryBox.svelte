<script lang="ts" module>
  import type { Slot } from "./editor";

  /** Dragging objects and items between inventories and the tile list. */
  export interface SlotDrag {
    start: (e: DragEvent, slot: Slot) => void;
    over: (e: DragEvent) => void;
    drop: (e: DragEvent, into: Slot) => void;
  }
</script>

<script lang="ts">
  // The inventory of the selected map object, as a tree of items: choose
  // one to edit it, drag items between inventories, or pick one up and
  // put it somewhere else from the keyboard.
  import { listKeys } from "./keys";
  import type { MapObject } from "./mapdoc";

  let {
    object,
    itemPath,
    targetArch,
    held,
    tileSelected,
    readonly = false,
    thumb,
    drag,
    onselect,
    onadd,
    onpickup,
    onputinside,
    onputontile,
    oncancel,
    onmove,
    ontakeout,
  }: {
    /** The map object whose inventory is shown. */
    object: MapObject;
    /** The item being edited, as a path of indexes; empty for the object. */
    itemPath: number[];
    /** What is being edited: the object's or the item's arch. */
    targetArch: string;
    /** What was picked up to put somewhere else. */
    held: { slot: Slot; arch: string } | null;
    /** Whether a single tile is selected, to put an item on. */
    tileSelected: boolean;
    readonly?: boolean;
    thumb: (arch: string) => string | null;
    drag: SlotDrag;
    onselect: (path: number[]) => void;
    onadd: () => void;
    onpickup: () => void;
    onputinside: () => void;
    onputontile: () => void;
    oncancel: () => void;
    onmove: (delta: -1 | 1) => void;
    ontakeout: () => void;
  } = $props();

  const items = $derived(object.items());
  const samePath = (a: number[], b: number[]) => a.join() === b.join();
</script>

{#snippet tree(o: MapObject, base: number[])}
  <ul class="inv">
    {#each o.items() as it, i (i)}
      {const p = $derived([...base, i])}
      {const src = $derived(thumb(it.arch))}
      {const name = $derived(it.view.attrs.find(([k]) => k === "name")?.[1])}
      <li>
        <button
          class={["invrow", { selected: samePath(p, itemPath) }]}
          draggable={!readonly}
          ondragstart={(e) => drag.start(e, { id: object.id, path: p })}
          ondragover={drag.over}
          ondrop={(e) => drag.drop(e, { id: object.id, path: p })}
          onclick={() => onselect(p)}
        >
          {#if src}<img {src} alt="" />{/if}
          {it.arch}{#if name}<span class="muted"> “{name}”</span>{/if}
        </button>
        {#if it.items().length}{@render tree(it, p)}{/if}
      </li>
    {/each}
  </ul>
{/snippet}

<div class="invbox" {@attach listKeys({ items: ".invrow" })}>
  <h4
    ondragover={drag.over}
    ondrop={(e) => drag.drop(e, { id: object.id, path: [] })}
    title={readonly ? undefined : `Drop here to put it in ${object.arch}`}
  >
    Inventory of {object.arch}
    <span class="muted small">({items.length})</span>
  </h4>
  {#if items.length}
    {@render tree(object, [])}
  {:else}
    <p class="muted small">Empty.</p>
  {/if}
  {#if !readonly}
    <div class="selbar">
      <button
        onclick={onadd}
        title={`Put the brush (an arch, preset or random group) into ${targetArch}`}
      >
        Add the brush
      </button>
      {#if held}
        <button
          onclick={onputinside}
          disabled={held.slot.id === object.id &&
            samePath(held.slot.path, itemPath)}
          title={`Put the ${held.arch} you picked up into ${targetArch}`}
        >
          Put inside
        </button>
        {#if held.slot.path.length && tileSelected}
          <button
            onclick={onputontile}
            title={`Put the ${held.arch} you picked up on the selected tile`}
          >
            Put on the tile
          </button>
        {/if}
        <button onclick={oncancel}>Cancel</button>
      {:else}
        <button
          onclick={onpickup}
          title={`Pick up ${targetArch} to put it inside another object or item (the keyboard's drag)`}
        >
          Pick up
        </button>
      {/if}
      {#if itemPath.length}
        <button onclick={() => onmove(-1)} title="Move earlier">↑</button>
        <button onclick={() => onmove(1)} title="Move later">↓</button>
        <button
          onclick={ontakeout}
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

<style>
  h4 {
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
    color: var(--on-accent);
  }
  .invrow img {
    width: 20px;
    height: 20px;
    object-fit: contain;
    image-rendering: pixelated;
  }
  .selbar {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
    margin-bottom: 6px;
  }
  .selbar button {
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
</style>
