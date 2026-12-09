<script lang="ts">
  // A vertical bar between two panels that the user drags (or moves with
  // the arrow keys) to change the width of one of them. The width is kept
  // in the browser under `key`.
  import { clampWidth, dragWidth, keyWidth } from "./resize";
  import { loadNumber, saveString } from "./storage";

  let {
    key,
    width = $bindable(),
    initial,
    min,
    max,
    side = "left",
    label,
  }: {
    /** The localStorage key the width is kept under. */
    key: string;
    width?: number;
    initial: number;
    min: number;
    /** The largest width, in pixels (or a function of the window). */
    max: () => number;
    /** Which panel the width belongs to: the one left or right of the bar. */
    side?: "left" | "right";
    label: string;
  } = $props();

  let dragging = $state(false);
  const grow = $derived(side === "left" ? 1 : -1);

  // The width kept from last time, read once when the bar is made.
  const load = () => loadNumber(key, initial, min);
  if (width === undefined) width = load();

  function set(w: number) {
    width = clampWidth(w, min, max());
    saveString(key, String(width));
  }

  function start(e: PointerEvent) {
    const started = dragWidth(e, width ?? initial, grow, set, () => {
      dragging = false;
      document.body.classList.remove("col-resizing");
    });
    if (!started) return;
    dragging = true;
    document.body.classList.add("col-resizing");
  }

  function onkeydown(e: KeyboardEvent) {
    const w = keyWidth(e, width ?? initial, initial, grow);
    if (w === null) return;
    set(w);
    e.preventDefault();
    e.stopPropagation();
  }
</script>

<!-- A focusable separator is a control (it resizes a panel). -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  class="splitter"
  class:dragging
  role="separator"
  aria-orientation="vertical"
  aria-label={label}
  aria-valuenow={width}
  aria-valuemin={min}
  tabindex="0"
  title="Drag to resize; double-click to reset"
  onpointerdown={start}
  ondblclick={() => set(initial)}
  {onkeydown}
></div>

<style>
  .splitter {
    flex: none;
    align-self: stretch;
    width: 8px;
    margin: 0 -4px;
    cursor: col-resize;
    touch-action: none;
    border-radius: 4px;
    position: relative;
    z-index: 1;
  }
  .splitter:hover,
  .splitter:focus-visible,
  .splitter.dragging {
    background: var(--accent);
    opacity: 0.4;
    outline: none;
  }
  :global(body.col-resizing) {
    cursor: col-resize;
    user-select: none;
  }
</style>
