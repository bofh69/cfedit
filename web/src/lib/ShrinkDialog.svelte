<script lang="ts">
  // Asks which columns (or rows) stay when the map is made narrower (or
  // shorter) and there are not enough empty ones at its edges to take.
  // The editor outlines the part kept on the map while it asks.
  import { onMount } from "svelte";

  let {
    axis,
    old,
    size,
    cut,
    start = $bindable(),
    loss,
    onclose,
  }: {
    /** x: columns go; y: rows go. */
    axis: "x" | "y";
    /** The map's width (or height) now. */
    old: number;
    /** The width (or height) asked for. */
    size: number;
    /** How many columns (or rows) go. */
    cut: number;
    /** The first column (or row) kept. */
    start: number;
    /** How many objects the shrink would remove. */
    loss: number;
    /** Shrinks the map (`apply`) or leaves it as it is. */
    onclose: (apply: boolean) => void;
  } = $props();

  let dialog: HTMLDialogElement;
  /** Whether the dialog was answered, so its closing is not a cancel. */
  let answered = false;
  const what = $derived(axis === "x" ? "column" : "row");

  onMount(() => dialog.showModal());

  function answer(apply: boolean) {
    answered = true;
    dialog.close();
    onclose(apply);
  }
</script>

<dialog
  class="shrink"
  bind:this={dialog}
  onclose={() => answered || onclose(false)}
  aria-labelledby="shrink-title"
>
  <h2 id="shrink-title">
    Make the map {axis === "x" ? "narrower" : "shorter"}
  </h2>
  <p>
    The map has {old}
    {what}s and gets {size}. There are not {cut} empty
    {what}s at its edges, so some {what}s with objects on them go. Which
    {what}s should stay? They are outlined on the map.
  </p>
  <label class="pick">
    First {what} kept
    <input type="range" min="0" max={cut} bind:value={start} />
    <input
      type="number"
      min="0"
      max={cut}
      bind:value={start}
      aria-label={`First ${what} kept`}
    />
  </label>
  <p class="muted">
    Keeps {what}s {start} to {start + size - 1};
    {loss} object{loss === 1 ? "" : "s"} on the others will be removed. The objects
    kept move with the map, and so does its entry point. Undo brings everything back.
  </p>
  <div class="buttons">
    <button onclick={() => answer(false)}>Cancel</button>
    <button class="primary" onclick={() => answer(true)}>
      Shrink the map
    </button>
  </div>
</dialog>

<style>
  dialog {
    max-width: 440px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--panel);
    color: inherit;
  }
  dialog::backdrop {
    background: rgba(0, 0, 0, 0.2);
  }
  h2 {
    margin: 0 0 8px;
    font-size: 16px;
  }
  .pick {
    display: flex;
    gap: 8px;
    align-items: center;
  }
  .pick input[type="range"] {
    flex: 1;
  }
  .pick input[type="number"] {
    width: 5em;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 12px;
  }
  .muted {
    color: var(--muted);
  }
</style>
