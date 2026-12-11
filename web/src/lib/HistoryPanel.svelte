<script lang="ts">
  // The map editor's undo history as a list: the state the copy was
  // opened in, each edit since, and those undone that can be redone.
  // Choosing one goes back or forward to just after it. Closed until
  // opened (remembered), at the bottom of the side panel.
  import { tick } from "svelte";
  import { listKeys } from "./keys";
  import { loadString, saveString } from "./storage";

  let {
    undo,
    redo,
    ongo,
  }: {
    /** The edits that can be undone, the oldest first. */
    undo: readonly { what: string }[];
    /** The edits that can be redone, the next one last. */
    redo: readonly { what: string }[];
    /** Undoes (`by` < 0) or redoes `by` edits. */
    ongo: (by: number) => void;
  } = $props();

  let open = $state(loadString("cfedit.historyOpen") === "1");
  $effect(() => saveString("cfedit.historyOpen", open ? "1" : "0"));

  /** Every state, the first one before the oldest edit kept. */
  const entries = $derived([
    { what: "Start", done: true },
    ...undo.map((s) => ({ what: s.what, done: true })),
    ...[...redo].reverse().map((s) => ({ what: s.what, done: false })),
  ]);
  /** Where the map is now in `entries`. */
  const at = $derived(undo.length);

  let list: HTMLOListElement | undefined = $state();
  // The newest edit stays in view.
  $effect(() => {
    void at;
    void entries.length;
    if (!open || !list) return;
    // Scrolled within the list only, not the panel around it.
    void tick().then(() => {
      const el = list?.querySelector<HTMLElement>("[aria-current]");
      if (!list || !el) return;
      const top = el.offsetTop;
      const bottom = top + el.offsetHeight;
      if (top < list.scrollTop) list.scrollTop = top;
      else if (bottom > list.scrollTop + list.clientHeight)
        list.scrollTop = bottom - list.clientHeight;
    });
  });
</script>

<details class="history" bind:open>
  <summary>
    History
    <span class="muted small">
      {undo.length} to undo{redo.length ? `, ${redo.length} to redo` : ""}
    </span>
  </summary>
  <ol bind:this={list} use:listKeys aria-label="Edits">
    {#each entries as e, i (i)}
      <li>
        <button
          class:undone={!e.done}
          aria-current={i === at ? "step" : undefined}
          title={i === at
            ? "The map is as it was after this"
            : i < at
              ? "Undo back to just after this"
              : "Redo up to this"}
          onclick={() => ongo(i - at)}
        >
          {e.what}
        </button>
      </li>
    {/each}
  </ol>
</details>

<style>
  details {
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 8px;
  }
  summary {
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
  }
  ol {
    list-style: none;
    margin: 6px 0 0;
    padding: 0;
    max-height: 160px;
    overflow: auto;
    position: relative;
  }
  button {
    display: block;
    width: 100%;
    text-align: left;
    border: 0;
    border-left: 3px solid transparent;
    background: none;
    padding: 2px 6px;
    font-size: 12px;
    color: inherit;
  }
  button[aria-current] {
    border-left-color: var(--accent, #0a84ff);
    font-weight: 600;
  }
  button.undone {
    color: var(--muted);
    font-style: italic;
  }
  button:hover,
  button:focus-visible {
    background: var(--bg);
  }
  .small {
    font-size: 12px;
    font-weight: normal;
  }
  .muted {
    color: var(--muted);
  }
</style>
