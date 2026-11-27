<script lang="ts">
  import { faceUrl, type ArchIndex } from "./api";
  import { objectFace } from "./faces";
  import { archColour } from "./tiles";
  import { listKeys } from "./keys";

  let {
    index,
    selected,
    recent,
    onselect,
  }: {
    index: ArchIndex | null;
    selected: string | null;
    recent: string[];
    onselect: (arch: string) => void;
  } = $props();

  let query = $state("");
  const LIMIT = 150;

  const names = $derived(index ? Object.keys(index.arches).sort() : []);
  const results = $derived.by(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    // Names starting with the query first, then other matches.
    const starts = names.filter((n) => n.toLowerCase().startsWith(q));
    const contains = names.filter(
      (n) => !n.toLowerCase().startsWith(q) && n.toLowerCase().includes(q),
    );
    return [...starts, ...contains].slice(0, LIMIT + 1);
  });

  function thumb(arch: string): string | null {
    if (!index) return null;
    const face = objectFace({ arch, x: 0, y: 0, attrs: [] }, index);
    return face ? faceUrl(face, index.commit) : null;
  }

  function onkeydown(e: KeyboardEvent) {
    // Without an arch index, Enter takes the typed name as is.
    if (e.key === "Enter" && query.trim()) {
      const exact = names.includes(query.trim()) || !index;
      const first = exact ? query.trim() : results[0];
      if (first) onselect(first);
    } else if (e.key === "ArrowDown") {
      // Into the results (or the recently used arches).
      const b = root?.querySelector<HTMLElement>("ul button");
      if (b) {
        e.preventDefault();
        b.focus();
      }
    }
  }

  let root: HTMLElement | undefined = $state();

  /** Up from the first result goes back to the search. */
  function upToSearch(e: KeyboardEvent) {
    if (e.key !== "ArrowUp" || !root) return;
    const first = root.querySelector("ul button");
    if (document.activeElement === first) {
      e.preventDefault();
      e.stopPropagation();
      root.querySelector<HTMLElement>("input")?.focus();
    }
  }
</script>

{#snippet item(arch: string)}
  {@const src = thumb(arch)}
  <li>
    <button
      class:selected={arch === selected}
      onclick={() => onselect(arch)}
      title={arch}
    >
      {#if src}
        <img {src} alt="" loading="lazy" />
      {:else}
        <span class="swatch" style:background={archColour(arch)}></span>
      {/if}
      <span class="name">{arch}</span>
    </button>
  </li>
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="palette"
  bind:this={root}
  onkeydowncapture={upToSearch}
  use:listKeys={{ items: "ul button" }}
>
  <input
    type="search"
    placeholder={index ? "Search arches" : "Arch name"}
    bind:value={query}
    {onkeydown}
    aria-label="Search arches"
  />
  {#if query.trim()}
    <ul>
      {#each results.slice(0, LIMIT) as arch (arch)}
        {@render item(arch)}
      {/each}
    </ul>
    {#if results.length > LIMIT}
      <p class="muted">More match; type more of the name.</p>
    {:else if results.length === 0 && index}
      <p class="muted">No arch matches.</p>
    {/if}
  {:else if recent.length}
    <h4>Recently used</h4>
    <ul>
      {#each recent as arch (arch)}
        {@render item(arch)}
      {/each}
    </ul>
  {:else}
    <p class="muted">
      Search for an arch to draw with, or Alt+click a tile to pick one.
    </p>
  {/if}
</div>

<style>
  .palette {
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  input {
    padding: 6px 8px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
  }
  h4 {
    margin: 8px 0 4px;
    font-size: 12px;
    color: var(--muted);
    font-weight: 600;
  }
  ul {
    list-style: none;
    margin: 4px 0 0;
    padding: 0;
    overflow: auto;
    max-height: 40vh;
  }
  button {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    border: 0;
    background: none;
    padding: 2px 4px;
    text-align: left;
    border-radius: 4px;
  }
  button:hover {
    background: var(--border);
  }
  button.selected {
    background: var(--accent);
    color: white;
  }
  img,
  .swatch {
    width: 24px;
    height: 24px;
    flex: none;
    object-fit: contain;
    image-rendering: pixelated;
  }
  .swatch {
    border-radius: 3px;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .muted {
    color: var(--muted);
    font-size: 12px;
  }
</style>
