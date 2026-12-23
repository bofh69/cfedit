<script lang="ts">
  // The map editor's undo history as a list: the state the copy was
  // opened in, each edit since, and those undone that can be redone.
  // Choosing one goes back or forward to just after it. A tab of the
  // right pane.
  import { tick } from "svelte";
  import { listKeys } from "./keys";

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
    if (!list) return;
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

<section class="history pane-fill">
  <h3>
    History
    <span class="muted small">
      {undo.length} to undo{redo.length ? `, ${redo.length} to redo` : ""}
    </span>
  </h3>
  <ol
    class="pane-scroll"
    bind:this={list}
    {@attach listKeys()}
    aria-label="Edits"
  >
    {#each entries as e, i (i)}
      <li>
        <button
          class={{ undone: !e.done }}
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
</section>

<style>
  h3 {
    font-size: 13px;
    margin: 0;
  }
  ol {
    list-style: none;
    margin: 6px 0 0;
    padding: 0;
    max-height: calc(100vh - 200px);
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
