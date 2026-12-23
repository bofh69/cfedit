<script lang="ts">
  // The objects on the selected tile, top first. Click one to edit it;
  // Ctrl and Shift choose more, for moving or deleting together. Objects
  // can be dragged into each other's inventories or onto a palette.
  import type { SlotDrag } from "./InventoryBox.svelte";
  import { listKeys } from "./keys";
  import type { MapObject } from "./mapdoc";

  let {
    stack,
    chosen,
    several,
    readonly = false,
    thumb,
    drag,
    onchoose,
    onchooseall,
    onaddtopalette,
  }: {
    /** The objects on the tile, top first. */
    stack: readonly MapObject[];
    /** The ids of the objects chosen. */
    chosen: ReadonlySet<number>;
    /** The ids chosen, when there is more than one. */
    several: ReadonlySet<number> | null;
    readonly?: boolean;
    thumb: (arch: string) => string | null;
    drag: SlotDrag;
    /** Chooses an object, with the keys held (Ctrl, Shift) saying how. */
    onchoose: (
      id: number,
      e: Pick<MouseEvent, "ctrlKey" | "metaKey" | "shiftKey">,
    ) => void;
    onchooseall: () => void;
    /** Adds the chosen objects to the palette open in the Brushes tab. */
    onaddtopalette: () => void;
  } = $props();
</script>

<ol
  class="stack"
  aria-label="Objects on the tile, top first"
  {@attach listKeys()}
>
  {#each stack as o (o.id)}
    {const src = $derived(thumb(o.arch))}
    <li>
      {#if !readonly && stack.length > 1}
        <input
          type="checkbox"
          aria-label={`Choose ${o.arch}`}
          checked={chosen.has(o.id)}
          onchange={() =>
            onchoose(o.id, { ctrlKey: true, metaKey: false, shiftKey: false })}
        />
      {/if}
      <button
        class={{ selected: chosen.has(o.id) }}
        aria-pressed={chosen.has(o.id)}
        onclick={(e) => onchoose(o.id, e)}
        onkeydown={(e) => {
          // Ctrl or Shift with Enter or Space, as with a click.
          if (
            (e.key === "Enter" || e.key === " ") &&
            (e.ctrlKey || e.metaKey || e.shiftKey)
          ) {
            e.preventDefault();
            e.stopPropagation();
            onchoose(o.id, e);
          }
        }}
        draggable={!readonly}
        ondragstart={(e) => drag.start(e, { id: o.id, path: [] })}
        ondragover={drag.over}
        ondrop={(e) => drag.drop(e, { id: o.id, path: [] })}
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
{#if !readonly}
  <p class="foot">
    <button
      class="minor"
      onclick={onaddtopalette}
      title="Add the chosen objects, with their attributes, to the palette open in the Brushes tab"
    >
      Add to palette
    </button>
  </p>
{/if}
<p class="muted small foot">
  <span>
    Top first. The boxes (or Ctrl+click, Ctrl+Enter) choose more, Shift+click
    (Shift+Enter) a run.
    {#if several}{several.size} chosen.{/if}
  </span>
  {#if stack.length > 1}
    <button
      class="minor"
      onclick={onchooseall}
      disabled={chosen.size === stack.length}
    >
      Choose all
    </button>
  {/if}
</p>

<style>
  .stack {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .stack li {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .stack button {
    flex: 1;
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
    color: var(--on-accent);
  }
  .stack img {
    width: 24px;
    height: 24px;
    object-fit: contain;
    image-rendering: pixelated;
  }
  .foot {
    display: flex;
    justify-content: space-between;
    gap: 8px;
  }
  .foot button {
    white-space: nowrap;
    align-self: flex-start;
  }
  .small {
    font-size: 12px;
  }
  .muted {
    color: var(--muted);
  }
</style>
