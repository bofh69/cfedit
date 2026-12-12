<script lang="ts">
  // A pane beside or under the editor, with a grip in the middle of its
  // inner border: drag the grip to make the pane bigger or smaller,
  // double-click it to shrink the pane to the grip and back. With the
  // keyboard, on the grip: the arrow keys resize, Enter shrinks or brings
  // it back, Home goes back to the first size. The size is kept in the
  // browser.
  import { untrack, type Snippet } from "svelte";
  import { panes, type Side } from "./panes.svelte";
  import { loadNumber, saveString } from "./storage";

  let {
    side,
    label,
    initial,
    min,
    empty = false,
    children,
  }: {
    side: Side;
    /** What the pane is, for the grip: "the file panel", say. */
    label: string;
    initial: number;
    min: number;
    /** Nothing to show: the pane is left out. */
    empty?: boolean;
    children: Snippet;
  } = $props();

  const key = $derived(`cfedit.pane.${side}.size`);
  // Read once, as the pane is made.
  let size = $state(untrack(() => loadNumber(key, initial, min)));
  let dragging = $state(false);
  const collapsed = $derived(panes.collapsed[side]);
  const vertical = $derived(side !== "bottom");
  /** Which way the pane grows as the pointer moves right or down. */
  const grow = $derived(side === "left" ? 1 : -1);

  function max(): number {
    return vertical ? window.innerWidth * 0.5 : window.innerHeight * 0.7;
  }

  function setSize(s: number) {
    size = Math.round(Math.max(min, Math.min(s, max())));
    saveString(key, String(size));
  }

  function toggle() {
    panes.setCollapsed(side, !collapsed);
  }

  function ondown(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget as HTMLElement;
    try {
      handle.setPointerCapture(e.pointerId);
    } catch {
      // A synthetic event; the drag works while over the handle.
    }
    const from = collapsed ? 0 : size;
    const start = vertical ? e.clientX : e.clientY;
    dragging = true;
    document.body.classList.add(vertical ? "col-resizing" : "row-resizing");
    const move = (ev: PointerEvent) => {
      const s = from + grow * ((vertical ? ev.clientX : ev.clientY) - start);
      // Dragged nearly shut: shrink it to the grip.
      if (s < min / 2) {
        if (!panes.collapsed[side]) panes.setCollapsed(side, true);
        return;
      }
      if (panes.collapsed[side]) panes.setCollapsed(side, false);
      setSize(s);
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      dragging = false;
      document.body.classList.remove("col-resizing", "row-resizing");
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      toggle();
      return;
    }
    const step = e.shiftKey ? 64 : 16;
    let by = 0;
    if (vertical && e.key === "ArrowLeft") by = -step * grow;
    else if (vertical && e.key === "ArrowRight") by = step * grow;
    else if (!vertical && e.key === "ArrowUp") by = step;
    else if (!vertical && e.key === "ArrowDown") by = -step;
    else if (e.key === "Home") {
      e.preventDefault();
      panes.setCollapsed(side, false);
      setSize(initial);
      return;
    } else return;
    e.preventDefault();
    e.stopPropagation();
    panes.setCollapsed(side, false);
    setSize((collapsed ? 0 : size) + by);
  }
</script>

<div
  class="pane {side}"
  class:collapsed
  class:empty
  style:--pane-size="{size}px"
>
  <!-- A focusable separator is a control (it resizes the pane). -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <div
    class="grip"
    class:dragging
    role="separator"
    aria-orientation={vertical ? "vertical" : "horizontal"}
    aria-label={`Resize ${label}`}
    aria-valuenow={collapsed ? 0 : size}
    aria-valuemin={0}
    tabindex="0"
    title={collapsed
      ? `Drag or double-click to bring back ${label}`
      : `Drag to resize ${label}; double-click to shrink it to this grip`}
    onpointerdown={ondown}
    ondblclick={toggle}
    {onkeydown}
  >
    <span class="handle" aria-hidden="true"></span>
  </div>
  <div class="body" hidden={collapsed}>
    {@render children()}
  </div>
</div>

<style>
  .pane {
    display: flex;
    min-width: 0;
    min-height: 0;
    background: var(--panel);
  }
  .pane.empty {
    display: none;
  }
  .left {
    flex-direction: row-reverse;
  }
  .right {
    flex-direction: row;
  }
  .bottom {
    flex-direction: column;
  }
  .body {
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .body[hidden] {
    display: none;
  }
  .left .body,
  .right .body {
    width: var(--pane-size);
  }
  .bottom .body {
    height: var(--pane-size);
  }
  .grip {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: center;
    touch-action: none;
    background: var(--bg);
  }
  .left .grip,
  .right .grip {
    width: 7px;
    cursor: col-resize;
  }
  .left .grip {
    border-left: 1px solid var(--border);
  }
  .right .grip {
    border-right: 1px solid var(--border);
  }
  .bottom .grip {
    height: 7px;
    cursor: row-resize;
    border-bottom: 1px solid var(--border);
  }
  .left.collapsed .grip {
    border-right: 1px solid var(--border);
  }
  .right.collapsed .grip {
    border-left: 1px solid var(--border);
  }
  .bottom.collapsed .grip {
    border-top: 1px solid var(--border);
  }
  /* The grip itself: a short bar of dots in the middle of the border. */
  .handle {
    border-radius: 2px;
    background-image: radial-gradient(var(--muted) 1px, transparent 1.3px);
    background-size: 4px 4px;
    opacity: 0.8;
  }
  .left .handle,
  .right .handle {
    width: 4px;
    height: 28px;
  }
  .bottom .handle {
    width: 28px;
    height: 4px;
  }
  .grip:hover,
  .grip:focus-visible,
  .grip.dragging {
    background: color-mix(in srgb, var(--accent) 35%, var(--bg));
    outline: none;
  }
  :global(body.row-resizing) {
    cursor: row-resize;
    user-select: none;
  }
  :global(body.col-resizing) {
    cursor: col-resize;
    user-select: none;
  }
</style>
