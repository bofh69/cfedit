<script lang="ts">
  // The map editor's buttons for what is selected: copy, cut, paste, grow,
  // shrink, invert, delete, mirror and rotate, and save as a prefab or an
  // example. The editor does the work.
  import type { Turn } from "./transform";

  let {
    canPaste,
    oncopy,
    onpaste,
    onpastetiled,
    onreselect,
    ondelete,
    onturn,
    onsaveprefab,
    onsaveexample,
    ondeselect,
  }: {
    /** Whether there is a copy to paste. */
    canPaste: boolean;
    oncopy: (cut: boolean) => void;
    onpaste: () => void;
    onpastetiled: () => void;
    /** Grows, shrinks or inverts the selection. */
    onreselect: (how: "grow" | "shrink" | "invert") => void;
    ondelete: () => void;
    onturn: (turn: Turn) => void;
    onsaveprefab: () => void;
    onsaveexample: () => void;
    ondeselect: () => void;
  } = $props();
</script>

<div class="selbar">
  <button onclick={ondeselect} title="Select nothing (Escape)">
    Select nothing
  </button>
  <button onclick={() => oncopy(false)} title="Ctrl+C">Copy</button>
  <button onclick={() => oncopy(true)} title="Ctrl+X">Cut</button>
  <button
    onclick={onpaste}
    disabled={!canPaste}
    title="Ctrl+V: at the selection, or at the tile under the pointer when nothing is selected"
  >
    Paste
  </button>
  <button
    onclick={onpastetiled}
    disabled={!canPaste}
    title="Paste the copy again and again to cover the selection"
  >
    Paste tiled
  </button>
  <button
    onclick={() => onreselect("grow")}
    title="Add the tiles next to the selection"
  >
    Grow
  </button>
  <button
    onclick={() => onreselect("shrink")}
    title="Drop the tiles at the edge of the selection"
  >
    Shrink
  </button>
  <button
    onclick={() => onreselect("invert")}
    title="Select the tiles that are not selected now"
  >
    Invert
  </button>
  <button onclick={ondelete} title="Delete">Delete</button>
  <button
    onclick={() => onturn("flipX")}
    title="Mirror left to right (Shift+H)"
    aria-label="Mirror the selection left to right"
  >
    ↔
  </button>
  <button
    onclick={() => onturn("flipY")}
    title="Mirror top to bottom (Shift+V)"
    aria-label="Mirror the selection top to bottom"
  >
    ↕
  </button>
  <button
    onclick={() => onturn("rotate")}
    title="Rotate a quarter turn clockwise (Shift+T)"
    aria-label="Rotate the selection clockwise"
  >
    ↻
  </button>
  <button
    onclick={onsaveprefab}
    title="Save what is in the selection as a prefab you can stamp elsewhere (Shift+P)"
  >
    Save as prefab
  </button>
  <button
    onclick={onsaveexample}
    title="Save the selection, with the content types painted on it, as an example to learn from (Shift+E)"
  >
    Save as example
  </button>
</div>

<style>
  .selbar {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
    margin-bottom: 6px;
  }
  button {
    border: 1px solid var(--border);
    background: var(--panel);
    border-radius: 6px;
    padding: 2px 8px;
  }
</style>
