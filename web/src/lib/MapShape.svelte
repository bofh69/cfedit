<script lang="ts">
  // Shifting what is on a map, and growing it at the left or top, in the
  // map editor's Map panel. (Width and height grow or shrink it at the
  // right and bottom.) Both move every tile, so exits into the map are
  // offered a fix afterwards, as for a shrink.
  import type { TileMove } from "./exitfix";

  let {
    width,
    height,
    readonly = false,
    onmove,
  }: {
    width: number;
    height: number;
    readonly?: boolean;
    /** Called with the move to make; `what` says it in words. */
    onmove: (move: TileMove, what: string) => void;
  } = $props();

  const MAX = 9999;
  let left = $state(1);
  let top = $state(1);
  let dx = $state(0);
  let dy = $state(0);

  const whole = (n: number) => Number.isInteger(n);
  const canGrowLeft = $derived(whole(left) && left >= 1 && width + left <= MAX);
  const canGrowTop = $derived(whole(top) && top >= 1 && height + top <= MAX);
  const canShift = $derived(
    whole(dx) &&
      whole(dy) &&
      (dx !== 0 || dy !== 0) &&
      Math.abs(dx) < width &&
      Math.abs(dy) < height,
  );
  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

  function growLeft() {
    if (!canGrowLeft) return;
    onmove(
      { x0: -left, y0: 0, width: width + left, height },
      `Added ${plural(left, "column")} at the left.`,
    );
  }
  function growTop() {
    if (!canGrowTop) return;
    onmove(
      { x0: 0, y0: -top, width, height: height + top },
      `Added ${plural(top, "row")} at the top.`,
    );
  }
  function shift() {
    if (!canShift) return;
    const how = [
      dx ? `${plural(Math.abs(dx), "tile")} ${dx > 0 ? "right" : "left"}` : "",
      dy ? `${plural(Math.abs(dy), "tile")} ${dy > 0 ? "down" : "up"}` : "",
    ]
      .filter(Boolean)
      .join(" and ");
    onmove({ x0: -dx, y0: -dy, width, height }, `Moved everything ${how}.`);
    dx = dy = 0;
  }

  /** Enter in a field presses its button. */
  function enter(e: KeyboardEvent, act: () => void) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    act();
  }
</script>

<details class="shape">
  <summary>Shift or grow the map</summary>
  <div class="row">
    <label>
      Add
      <input
        type="number"
        min="1"
        max={MAX - width}
        bind:value={left}
        disabled={readonly}
        aria-label="Columns to add at the left"
        onkeydown={(e) => enter(e, growLeft)}
      />
      columns at the left
    </label>
    <button
      disabled={readonly || !canGrowLeft}
      onclick={growLeft}
      aria-label="Add the columns at the left"
    >
      Add
    </button>
  </div>
  <div class="row">
    <label>
      Add
      <input
        type="number"
        min="1"
        max={MAX - height}
        bind:value={top}
        disabled={readonly}
        aria-label="Rows to add at the top"
        onkeydown={(e) => enter(e, growTop)}
      />
      rows at the top
    </label>
    <button
      disabled={readonly || !canGrowTop}
      onclick={growTop}
      aria-label="Add the rows at the top"
    >
      Add
    </button>
  </div>
  <div class="row">
    <span>Move everything</span>
    <label>
      x
      <input
        type="number"
        bind:value={dx}
        disabled={readonly}
        aria-label="Tiles to move everything right (left when below 0)"
        onkeydown={(e) => enter(e, shift)}
      />
    </label>
    <label>
      y
      <input
        type="number"
        bind:value={dy}
        disabled={readonly}
        aria-label="Tiles to move everything down (up when below 0)"
        onkeydown={(e) => enter(e, shift)}
      />
    </label>
    <button
      disabled={readonly || !canShift}
      onclick={shift}
      aria-label="Move everything"
    >
      Move
    </button>
  </div>
  <p class="muted">
    The map keeps its size when everything moves: what goes past an edge is
    removed. The entry point and exits that lead into the map move too.
  </p>
</details>

<style>
  .shape {
    margin: 6px 0;
    font-size: 13px;
  }
  .shape summary {
    cursor: pointer;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 4px 0;
    flex-wrap: wrap;
  }
  .row label {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  input[type="number"] {
    width: 4.5em;
  }
  .muted {
    color: var(--muted);
    font-size: 12px;
    margin: 4px 0;
  }
</style>
