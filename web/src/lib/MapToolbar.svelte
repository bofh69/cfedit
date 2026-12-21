<script lang="ts">
  // The map editor's toolbar: the tools and the settings of the one in
  // use, undo and redo, the view menu, and the brush drawn with. Under it,
  // one line with the tile pointed at and how to use the tool.
  import type { Snippet } from "svelte";
  import type { Brush } from "./brush";
  import type { EraseMode, FillLayer, InsertMode } from "./editor";
  import IconButton from "./IconButton.svelte";
  import {
    BRUSH_SIZES,
    ERASE_MODES,
    INSERT_MODES,
    TOOLS,
    type AreaMode,
    type Tool,
    type WandMode,
  } from "./maptools";
  import type { Turn } from "./transform";
  import ViewMenu from "./ViewMenu.svelte";

  let {
    tool = $bindable(),
    wandMode = $bindable(),
    wandContiguous = $bindable(),
    areaChoice = $bindable(),
    rectFilled = $bindable(),
    stopAtWalls = $bindable(),
    brushSize = $bindable(),
    eraseMode = $bindable(),
    fillLayer = $bindable(),
    insertMode = $bindable(),
    fillDensity = $bindable(),
    fillApart = $bindable(),
    brush,
    brushName,
    brushThumb,
    canUndo,
    canRedo,
    neighbours,
    arches,
    changes,
    canReroll,
    hoverTile,
    onundo,
    onredo,
    onreroll,
    onstepchange,
    onturnprefab,
    onmap,
    onsave,
    extra,
  }: {
    tool: Tool;
    wandMode: WandMode;
    /** The wand selects only tiles connected to the one clicked. */
    wandContiguous: boolean;
    /** Floor fills and the wand stop at walls. */
    stopAtWalls: boolean;
    /** How Select and the wand join the selection; Shift and Ctrl override. */
    areaChoice: AreaMode;
    /** Rect fills its inside; Shift flips it for one drag. */
    rectFilled: boolean;
    brushSize: number;
    eraseMode: EraseMode;
    fillLayer: FillLayer;
    /** Where Paint, Line and Rect put an arch that is not a floor. */
    insertMode: InsertMode;
    /** The share of the tiles a fill fills, from 1 to 100. */
    fillDensity: number;
    /** Whether a fill keeps its filled tiles apart, not even diagonally. */
    fillApart: boolean;
    brush: Brush | null;
    brushName: string | null;
    /** The picture of the brush's arch, when it is a single arch. */
    brushThumb: string | null;
    canUndo: boolean;
    canRedo: boolean;
    /** Whether the view menu offers the neighbouring maps. */
    neighbours: boolean;
    /** Whether the view menu offers what needs the arches. */
    arches: boolean;
    /** What changed since the copy started, for the view menu. */
    changes?: string;
    /** Whether the last fill, line or rectangle can be drawn again. */
    canReroll: boolean;
    hoverTile: { x: number; y: number } | null;
    onundo: () => void;
    onredo: () => void;
    onreroll: () => void;
    /** Goes to the next or previous change since the copy started. */
    onstepchange: (by: 1 | -1) => void;
    /** Mirrors or rotates the prefab brush before it is stamped. */
    onturnprefab: (turn: Turn) => void;
    /** Gives the keys back to the map. */
    onmap: () => void;
    /** Saves the map as a picture, with its neighbours or not. */
    onsave?: (withNeighbours: boolean) => void;
    /** More at the end of the bar, such as saving the copy. */
    extra?: Snippet;
  } = $props();

  const KINDS: Record<Exclude<Brush["kind"], "arch">, string> = {
    prefab: "prefab",
    shape: "shape group",
    random: "random group",
    object: "preset",
    content: "content type",
  };
  const hint = $derived(TOOLS.find((t) => t.id === tool)?.hint);

  /** Whether the toolbar was last used with the mouse, not the keyboard. */
  let pointer = false;
  /**
   * After a tool, a button, a checkbox or a choice in a dropdown on the
   * toolbar is used with the mouse, the map takes the keys again: Space,
   * Enter and the letters are then the map's, not the control's. From the
   * keyboard the focus stays on the toolbar. The View menu keeps it.
   */
  function backToMap(e: Event) {
    const t = e.target;
    if (!pointer || !(t instanceof Element) || t.closest(".menu, .extra"))
      return;
    pointer = false;
    onmap();
  }
</script>

<!-- The listeners only watch how its controls are used; the controls
     take the focus themselves, so the bar needs none. -->
<!-- svelte-ignore a11y_interactive_supports_focus -->
<div
  class="toolbar"
  role="toolbar"
  aria-label="Map tools"
  onpointerdown={() => (pointer = true)}
  onkeydown={() => (pointer = false)}
  onclick={(e) => {
    // The target may be the icon inside a button.
    const t = e.target instanceof Element ? e.target : null;
    if (t?.closest('button, a, input[type="checkbox"]')) backToMap(e);
  }}
  onchange={(e) => {
    if (e.target instanceof HTMLSelectElement) backToMap(e);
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
  {#if tool === "select" || tool === "wand"}
    <label
      title="What a new area does to the selection: replace it, add to it or take away from it. Shift adds and Ctrl takes away, whatever this says."
    >
      Area
      <select bind:value={areaChoice}>
        <option value="replace">Replace</option>
        <option value="add">Add</option>
        <option value="subtract">Subtract</option>
      </select>
    </label>
  {/if}
  {#if tool === "wand"}
    <label title="What the wand compares">
      Match
      <select bind:value={wandMode}>
        <option value="arch">Same arch</option>
        <option value="group">Same group</option>
        <option value="type">Same type</option>
      </select>
    </label>
    <label title="Only tiles connected to the clicked one, or the whole map">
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
  {#if tool === "rect"}
    <label
      title="Fill the inside of the rectangle; Shift flips this for one drag"
    >
      <input type="checkbox" bind:checked={rectFilled} /> Filled
    </label>
  {/if}
  {#if tool === "paint" || tool === "line" || tool === "rect"}
    <label
      title="Where an arch goes on its tile. A floor always replaces the floor; in Auto a wall replaces the wall on top, but never a black blocked square."
    >
      Insert
      <select bind:value={insertMode}>
        {#each INSERT_MODES as [m, label] (m)}
          <option value={m}>{label}</option>
        {/each}
      </select>
    </label>
  {/if}
  {#if tool === "erase"}
    <label title="What the eraser takes off each tile; Shift takes everything">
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
    <label
      title="The share of the area's tiles that are filled, picked at random: 100 fills them all"
    >
      Density
      <input
        type="number"
        min="1"
        max="100"
        step="1"
        class="density"
        bind:value={fillDensity}
      />%
    </label>
    <label title="No two filled tiles may touch, not even diagonally">
      <input type="checkbox" bind:checked={fillApart} /> Keep apart
    </label>
  {/if}
  <span class="sep"></span>
  <IconButton
    icon="undo"
    label="Undo"
    shortcut="Ctrl+Z"
    disabled={!canUndo}
    onclick={onundo}
  />
  <IconButton
    icon="redo"
    label="Redo"
    shortcut="Ctrl+Shift+Z"
    disabled={!canRedo}
    onclick={onredo}
  />
  <ViewMenu
    kind="edit"
    {neighbours}
    {arches}
    {changes}
    {onstepchange}
    {onsave}
  />
  {#if canReroll}
    <button
      onclick={onreroll}
      title="Draw the last fill, line or rectangle again with new random picks"
    >
      Re-roll
    </button>
  {/if}
  <span class="sep"></span>
  <span class="current">
    {#if brushName}
      {#if brushThumb}<img src={brushThumb} alt="" />{/if}
      {#if brush && brush.kind !== "arch"}
        <span class="muted">{KINDS[brush.kind]}</span>
      {/if}
      {brushName}
      {#if brush?.kind === "prefab"}
        <button
          class="mini"
          title="Mirror the prefab left to right before stamping"
          aria-label="Mirror the prefab left to right"
          onclick={() => onturnprefab("flipX")}
        >
          ↔
        </button>
        <button
          class="mini"
          title="Mirror the prefab top to bottom before stamping"
          aria-label="Mirror the prefab top to bottom"
          onclick={() => onturnprefab("flipY")}
        >
          ↕
        </button>
        <button
          class="mini"
          title="Rotate the prefab a quarter turn clockwise before stamping"
          aria-label="Rotate the prefab clockwise"
          onclick={() => onturnprefab("rotate")}
        >
          ↻
        </button>
      {/if}
    {:else}
      <span class="muted">nothing chosen</span>
    {/if}
  </span>
  {#if extra}
    <span class="extra">{@render extra()}</span>
  {/if}
</div>
<!-- One line of fixed height, so the map does not jump as the pointer moves. -->
<p class="hint" title={hint}>
  <span class="coords">
    {hoverTile ? `${hoverTile.x}, ${hoverTile.y}` : ""}
  </span>
  {hint}.
</p>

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
  .extra {
    margin-left: auto;
    display: inline-flex;
    align-items: center;
  }
  .current {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .current img {
    width: 24px;
    height: 24px;
    object-fit: contain;
    image-rendering: pixelated;
  }
  .density {
    width: 4.5em;
  }
  .mini {
    padding: 0 6px;
    margin-left: 2px;
  }
  .muted {
    color: var(--muted);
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
    font-family: var(--font-mono);
    color: var(--text);
  }
</style>
