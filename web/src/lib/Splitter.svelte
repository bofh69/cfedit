<script lang="ts">
  // A vertical bar between two panels that the user drags (or moves with
  // the arrow keys) to change the width of one of them. The width is kept
  // in the browser under `key`.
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

  function load(): number {
    try {
      const w = Number(localStorage.getItem(key));
      if (w >= min) return w;
    } catch {
      // Storage can be blocked; use the default.
    }
    return initial;
  }
  if (width === undefined) width = load();

  function set(w: number) {
    width = Math.round(Math.max(min, Math.min(w, max())));
    try {
      localStorage.setItem(key, String(width));
    } catch {
      // Not kept; fine.
    }
  }

  function start(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget as HTMLElement;
    try {
      handle.setPointerCapture(e.pointerId);
    } catch {
      // Not a live pointer (synthetic events).
    }
    dragging = true;
    document.body.classList.add("col-resizing");
    const startX = e.clientX;
    const startW = width ?? initial;
    const sign = side === "left" ? 1 : -1;
    const move = (ev: PointerEvent) =>
      set(startW + sign * (ev.clientX - startX));
    const up = () => {
      dragging = false;
      document.body.classList.remove("col-resizing");
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  }

  function onkeydown(e: KeyboardEvent) {
    const step = (e.shiftKey ? 64 : 16) * (side === "left" ? 1 : -1);
    const w = width ?? initial;
    if (e.key === "ArrowLeft") set(w - step);
    else if (e.key === "ArrowRight") set(w + step);
    else if (e.key === "Home") set(initial);
    else return;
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
