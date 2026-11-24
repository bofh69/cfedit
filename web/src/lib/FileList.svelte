<script lang="ts">
  import { untrack } from "svelte";
  import { listFiles } from "./api";
  import { ancestors, buildTree, visibleRows, type TreeNode } from "./filetree";

  let {
    selected,
    onselect,
  }: { selected: string | null; onselect: (path: string) => void } = $props();

  /** Rows drawn at most, so a broad search stays responsive. */
  const MAX_ROWS = 2000;

  let query = $state("");
  let tree = $state.raw<TreeNode | null>(null);
  let truncated = $state(false);
  let error = $state<string | null>(null);
  // Every folder starts collapsed.
  let expanded = $state.raw<ReadonlySet<string>>(new Set());

  listFiles("", 200_000)
    .then((list) => {
      tree = buildTree(list.files.map((f) => f.path));
      truncated = list.truncated;
    })
    .catch((e: Error) => (error = e.message));

  // Open the folders of the file being shown, so it is visible in the tree.
  // Only a new selection does this; collapsing its folder afterwards stays
  // collapsed.
  $effect(() => {
    if (!selected) return;
    const dirs = ancestors(selected);
    untrack(() => {
      const missing = dirs.filter((d) => !expanded.has(d));
      if (missing.length) expanded = new Set([...expanded, ...missing]);
    });
  });

  const rows = $derived(tree ? visibleRows(tree, expanded, query) : []);

  function toggle(path: string) {
    const next = new Set(expanded);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    expanded = next;
  }

  function collapseAll() {
    expanded = new Set();
  }
</script>

<div class="files">
  <div class="search">
    <input
      type="search"
      placeholder="Search files"
      bind:value={query}
      aria-label="Search files"
    />
    <button
      class="link"
      onclick={collapseAll}
      disabled={expanded.size === 0 || query !== ""}
      title="Collapse all folders"
    >
      Collapse
    </button>
  </div>
  {#if error}
    <p class="error">{error}</p>
  {:else if !tree}
    <p class="muted">Loading…</p>
  {:else if rows.length === 0}
    <p class="muted">{query ? "No file matches." : "No files."}</p>
  {/if}
  <ul role="tree" aria-label="Files">
    {#each rows.slice(0, MAX_ROWS) as row (row.node.path)}
      <li
        role="treeitem"
        aria-expanded={row.node.isDir ? row.open : undefined}
        aria-selected={row.node.path === selected}
      >
        <button
          class:selected={row.node.path === selected}
          class:dir={row.node.isDir}
          style:padding-left={`${8 + row.depth * 14}px`}
          title={row.node.path}
          onclick={() =>
            row.node.isDir
              ? query === "" && toggle(row.node.path)
              : onselect(row.node.path)}
        >
          <span class="twisty" aria-hidden="true">
            {row.node.isDir ? (row.open ? "▾" : "▸") : ""}
          </span>
          {row.node.name}
        </button>
      </li>
    {/each}
  </ul>
  {#if rows.length > MAX_ROWS}
    <p class="muted">Showing the first {MAX_ROWS} rows; refine the search.</p>
  {/if}
  {#if truncated}
    <p class="muted">The server listed only part of the files.</p>
  {/if}
</div>

<style>
  .files {
    display: flex;
    flex-direction: column;
    min-height: 0;
    height: 100%;
  }
  .search {
    display: flex;
    gap: 4px;
    align-items: center;
    margin: 8px;
  }
  input {
    flex: 1;
    min-width: 0;
    padding: 6px 8px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0 0 8px;
    overflow: auto;
    flex: 1;
  }
  li button {
    display: flex;
    align-items: center;
    gap: 4px;
    width: 100%;
    text-align: left;
    border: 0;
    background: none;
    padding-top: 2px;
    padding-bottom: 2px;
    padding-right: 8px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    cursor: pointer;
  }
  li button:hover {
    background: var(--border);
  }
  li button.selected {
    background: var(--accent);
    color: white;
  }
  .twisty {
    display: inline-block;
    width: 12px;
    flex: none;
    color: var(--muted);
  }
  .selected .twisty {
    color: inherit;
  }
  .error {
    color: #c0392b;
    margin: 0 12px;
  }
  .muted {
    color: var(--muted);
    margin: 4px 12px;
  }
</style>
