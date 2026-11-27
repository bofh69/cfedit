<script lang="ts">
  // Overviews of a whole map, beside the tile list: its connections, its
  // exits, its monsters and its locks and keys. Choosing an entry shows
  // its object on the map; an exit to another map can be followed.
  import type { ArchIndex, MapView } from "./api";
  import type { Exit } from "./exits";
  import { listKeys } from "./keys";
  import { connections, exits, locks, monsters, type Entry } from "./overview";

  let {
    map,
    index,
    path,
    selected = null,
    onshow,
    onfollow,
  }: {
    map: MapView;
    index: ArchIndex | null;
    path: string | undefined;
    /** The object selected on the map (its index), to mark in the lists. */
    selected?: number | null;
    onshow: (e: Entry) => void;
    /** Follows an exit to another map; no button without it. */
    onfollow?: (exit: Extract<Exit, { kind: "map" }>) => void;
  } = $props();

  type Tab = "connections" | "exits" | "monsters" | "locks";
  const TABS: [Tab, string][] = [
    ["connections", "Connections"],
    ["exits", "Exits"],
    ["monsters", "Monsters"],
    ["locks", "Locks and keys"],
  ];
  let tab = $state<Tab>(loadTab());

  function loadTab(): Tab {
    try {
      const t = localStorage.getItem("cfedit.overview");
      if (TABS.some(([k]) => k === t)) return t as Tab;
    } catch {
      // Storage blocked.
    }
    return "connections";
  }
  $effect(() => {
    try {
      localStorage.setItem("cfedit.overview", tab);
    } catch {
      // Not remembered.
    }
  });

  const wires = $derived(connections(map, index));
  const exitList = $derived(exits(map, index, path));
  const living = $derived(monsters(map, index));
  const lockList = $derived(locks(map, index));
  const counts = $derived({
    connections: wires.length,
    exits: exitList.length,
    monsters: living.length,
    locks: lockList.length,
  });
</script>

{#snippet row(e: Entry)}
  <button
    class="row"
    class:selected={e.object === selected}
    onclick={() => onshow(e)}
    title="Show it on the map"
  >
    <span class="where">{e.x}, {e.y}</span>
    <span class="label">{e.label}</span>
    {#if e.detail}<span class="detail">{e.detail}</span>{/if}
  </button>
{/snippet}

<div class="overview">
  <div
    class="tabs"
    role="group"
    aria-label="Map overview"
    use:listKeys={{ grid: true }}
  >
    {#each TABS as [k, label] (k)}
      <button aria-pressed={tab === k} onclick={() => (tab = k)}>
        {label} <span class="count">{counts[k]}</span>
      </button>
    {/each}
  </div>

  <div class="list" use:listKeys={{ items: ".row" }}>
    {#if tab === "connections"}
      {#each wires as w (w.value)}
        <h4>
          Connection {w.value}
          {#if w.broken}<span class="warn">
              {w.entries.some((e) => e.detail === "sets it off")
                ? "works nothing"
                : "nothing sets it off"}
            </span>{/if}
        </h4>
        <ul>
          {#each w.entries as e (e.object)}<li>{@render row(e)}</li>{/each}
        </ul>
      {:else}
        <p class="muted small">No connections on this map.</p>
      {/each}
    {:else if tab === "exits"}
      <ul>
        {#each exitList as e (e.object)}
          <li class="exit">
            {@render row(e)}
            {#if onfollow && e.exit.kind === "map"}
              {@const to = e.exit}
              <button
                class="link go"
                onclick={() => onfollow(to)}
                aria-label={`Go to ${to.path}`}
                title={`Go to ${to.path}`}
              >
                go
              </button>
            {/if}
          </li>
        {:else}
          <li class="muted small">No exits on this map.</li>
        {/each}
      </ul>
    {:else if tab === "monsters"}
      <ul>
        {#each living as e (e.object)}<li>{@render row(e)}</li>{:else}
          <li class="muted small">No monsters on this map.</li>
        {/each}
      </ul>
    {:else}
      <ul>
        {#each lockList as e, i (i)}<li>{@render row(e)}</li>{:else}
          <li class="muted small">
            No locked doors, keys, altars, markers, checkers or locked
            containers.
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</div>

<style>
  .tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-bottom: 6px;
  }
  .tabs button {
    font-size: 12px;
    padding: 2px 6px;
  }
  .tabs button[aria-pressed="true"] {
    background: var(--accent);
    color: var(--bg);
    border-color: var(--accent);
  }
  .count {
    opacity: 0.75;
  }
  .list {
    max-height: 220px;
    overflow: auto;
  }
  ul {
    list-style: none;
    margin: 0 0 6px;
    padding: 0;
  }
  h4 {
    font-size: 12px;
    margin: 6px 0 2px;
  }
  .warn {
    font-weight: normal;
    color: #c76a00;
  }
  li.exit {
    display: flex;
    align-items: baseline;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0 6px;
    flex: 1;
    min-width: 0;
    text-align: left;
    border: 0;
    background: none;
    padding: 2px 6px;
    font-size: 12px;
    color: inherit;
  }
  .row:hover,
  .row:focus-visible {
    background: var(--bg);
  }
  .row.selected {
    background: var(--bg);
    font-weight: 600;
  }
  .where {
    color: var(--muted);
    white-space: nowrap;
  }
  .detail {
    color: var(--muted);
  }
  .go {
    font-size: 12px;
    padding: 0 4px;
  }
</style>
