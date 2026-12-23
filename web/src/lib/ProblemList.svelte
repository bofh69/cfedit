<script lang="ts">
  // The problems the checks found on the map, each a button that shows
  // its tile and object.
  import type { Problem } from "./checks";
  import { listKeys } from "./keys";

  let {
    problems,
    summary,
    onshow,
  }: {
    problems: readonly Problem[];
    /** How many errors and warnings there are, in words. */
    summary: string;
    /** Shows problem `i` on the map. */
    onshow: (p: Problem, i: number) => void;
  } = $props();
</script>

<section class="problems pane-fill">
  <h3>
    Problems
    <span class="muted small">{summary}</span>
  </h3>
  {#if problems.length}
    <ul class="pane-scroll" {@attach listKeys()}>
      {#each problems as p, i (i)}
        <li>
          <button
            class={{ error: p.level === "error" }}
            onclick={() => onshow(p, i)}
            title="Select its tile and object (F8 goes to the next)"
          >
            <span class="where">{p.x}, {p.y}</span>
            <span class="visually-hidden">
              {p.level === "error" ? "Error:" : "Warning:"}
            </span>
            {p.message}
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  section {
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 8px;
  }
  h3 {
    margin: 0 0 6px;
    font-size: 13px;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    max-height: 160px;
    overflow: auto;
  }
  button {
    display: flex;
    gap: 6px;
    width: 100%;
    text-align: left;
    border: 0;
    border-left: 3px solid #ff9f0a;
    background: none;
    padding: 2px 6px;
    font-size: 12px;
    color: inherit;
  }
  button.error {
    border-left-color: #ff3b30;
  }
  button:hover,
  button:focus-visible {
    background: var(--bg);
  }
  .where {
    white-space: nowrap;
    color: var(--muted);
  }
  .small {
    font-size: 12px;
  }
  .muted {
    color: var(--muted);
  }
</style>
