<script lang="ts">
  import { tick, untrack } from "svelte";
  import { useShortcuts } from "./shortcuts.svelte";
  import { listFiles } from "./api";
  import { ancestors, buildTree, visibleRows, type TreeNode } from "./filetree";
  import {
    bookmarks,
    clearRecent,
    recentMaps,
    toggleBookmark,
  } from "./bookmarks.svelte";
  import { listKeys } from "./keys";
  import { goToFile } from "./route";
  import { loadString, saveString } from "./storage";

  const marks = $derived(bookmarks());
  const recent = $derived(recentMaps());
  /** Which of the two lists are open, kept in this browser. */
  let marksOpen = $state(
    loadString("crossfire-creator.files.bookmarks.open") !== "0",
  );
  let recentOpen = $state(
    loadString("crossfire-creator.files.recent.open") !== "0",
  );

  /** A path as its name, then its folder. */
  function split(path: string): [string, string] {
    const i = path.lastIndexOf("/");
    return [path.slice(i + 1), path.slice(0, Math.max(i, 0))];
  }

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

  let list: HTMLUListElement | undefined = $state();
  /**
   * The row the keyboard is on: the one Tab stops at in the tree (the
   * others are skipped), moved with the arrow keys.
   */
  let current = $state<string | null>(null);
  const shownRows = $derived(rows.slice(0, MAX_ROWS));
  /** The row Tab enters the tree at: the current one, else the open file. */
  const tabStop = $derived(
    shownRows.find((r) => r.node.path === current)?.node.path ??
      shownRows.find((r) => r.node.path === selected)?.node.path ??
      shownRows[0]?.node.path ??
      null,
  );

  /** Moves the keyboard to row `path` and focuses it. */
  async function moveTo(path: string) {
    current = path;
    await tick();
    list
      ?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`)
      ?.focus();
  }

  /** Opens a file, or opens or closes a folder. */
  function activate(row: (typeof rows)[number]) {
    current = row.node.path;
    if (row.node.isDir) {
      if (query === "") toggle(row.node.path);
    } else onselect(row.node.path);
  }

  /** Letters typed in a row, to find the next row starting with them. */
  let typed = "";
  let typedAt = 0;

  function onkeydown(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const i = shownRows.findIndex((r) => r.node.path === current);
    const row = shownRows[i];
    if (!row) return;
    const at = (j: number) =>
      shownRows[Math.max(0, Math.min(shownRows.length - 1, j))]!;
    const parent = () => {
      for (let j = i - 1; j >= 0; j--)
        if (shownRows[j]!.depth < row.depth) return shownRows[j]!;
      return null;
    };
    let to: string | null = null;
    // Any other key ends a word being typed to find a row.
    if (e.key.length !== 1 || e.key === " " || e.key === "*") typed = "";
    switch (e.key) {
      case "ArrowDown":
        to = at(i + 1).node.path;
        break;
      case "ArrowUp":
        if (i === 0) {
          e.preventDefault();
          list?.parentElement
            ?.querySelector<HTMLElement>('input[type="search"]')
            ?.focus();
          return;
        }
        to = at(i - 1).node.path;
        break;
      case "Home":
        to = at(0).node.path;
        break;
      case "End":
        to = at(shownRows.length - 1).node.path;
        break;
      case "PageDown":
        to = at(i + 20).node.path;
        break;
      case "PageUp":
        to = at(i - 20).node.path;
        break;
      case "ArrowRight":
        if (row.node.isDir && !row.open && query === "") toggle(row.node.path);
        else if (row.node.isDir && row.open) to = at(i + 1).node.path;
        break;
      case "ArrowLeft":
        if (row.node.isDir && row.open && query === "") toggle(row.node.path);
        else to = parent()?.node.path ?? null;
        break;
      case "Enter":
      case " ":
        activate(row);
        break;
      case "*": {
        // Opens every folder beside this one: the rows at its depth
        // between its parent and the parent's next sibling.
        if (query !== "") break;
        const p = parent();
        const from = p ? shownRows.indexOf(p) + 1 : 0;
        const dirs: string[] = [];
        for (let j = from; j < shownRows.length; j++) {
          const r = shownRows[j]!;
          if (r.depth < row.depth) break;
          if (r.depth === row.depth && r.node.isDir) dirs.push(r.node.path);
        }
        expanded = new Set([...expanded, ...dirs]);
        break;
      }
      default:
        if (e.key.length !== 1 || e.key === " ") return;
        {
          // Type to find: the next row whose name starts with what was
          // typed in the last second.
          const now = Date.now();
          typed =
            now - typedAt < 1000
              ? typed + e.key.toLowerCase()
              : e.key.toLowerCase();
          typedAt = now;
          const start = typed.length > 1 ? i : i + 1;
          for (let k = 0; k < shownRows.length; k++) {
            const r = shownRows[(start + k) % shownRows.length]!;
            if (r.node.name.toLowerCase().startsWith(typed)) {
              to = r.node.path;
              break;
            }
          }
          if (!to) return;
        }
    }
    e.preventDefault();
    e.stopPropagation();
    if (to) void moveTo(to);
  }

  /** From the search field, the down arrow goes into the tree. */
  function searchKey(e: KeyboardEvent) {
    if (e.key === "ArrowDown" && tabStop) {
      e.preventDefault();
      void moveTo(tabStop);
    } else if (e.key === "Enter" && query.trim() !== "") {
      // Opens the first file found.
      const first = shownRows.find((r) => !r.node.isDir);
      if (first) {
        e.preventDefault();
        onselect(first.node.path);
        void moveTo(first.node.path);
      }
    }
  }

  useShortcuts(() => [
    {
      title: "File panel",
      keys: [
        ["Down (in the search)", "Go into the tree"],
        ["Enter (in the search)", "Open the first file found"],
        ["Up, Down", "Move between files and folders"],
        ["Right, Left", "Open or close a folder; go in or out"],
        ["Home, End, Page Up/Down", "First, last, or 20 rows on"],
        ["Enter, Space", "Open the file, or open or close the folder"],
        ["Letters", "Go to the next name starting with them"],
        ["*", "Open every folder beside this one"],
      ],
    },
  ]);
</script>

<div class="files">
  <div class="search">
    <input
      type="search"
      placeholder="Search files"
      bind:value={query}
      aria-label="Search files"
      onkeydown={searchKey}
    />
    <button
      class="minor"
      onclick={collapseAll}
      disabled={expanded.size === 0 || query !== ""}
      title="Collapse all folders"
    >
      Collapse
    </button>
  </div>
  {#snippet quickList(
    paths: string[],
    label: string,
    remove: ((path: string) => void) | null,
  )}
    <ul class="quicklist" aria-label={label} {@attach listKeys()}>
      {#each paths as p (p)}
        {const [name, dir] = $derived(split(p))}
        <li>
          <button
            class="open"
            title={p}
            aria-current={p === selected ? "page" : undefined}
            onclick={() => void goToFile(p)}
          >
            {name} <span class="muted">{dir}</span>
          </button>
          {#if remove}
            <button
              class="remove"
              aria-label={`Remove the bookmark of ${p}`}
              title="Remove the bookmark"
              onclick={() => remove(p)}
            >
              ×
            </button>
          {/if}
        </li>
      {/each}
    </ul>
  {/snippet}
  {#if !query && (marks.length || recent.length)}
    <div class="quick">
      {#if marks.length}
        <details
          open={marksOpen}
          ontoggle={(e) => {
            marksOpen = (e.currentTarget as HTMLDetailsElement).open;
            saveString(
              "crossfire-creator.files.bookmarks.open",
              marksOpen ? "1" : "0",
            );
          }}
        >
          <summary>Bookmarks</summary>
          {@render quickList(marks, "Bookmarks", toggleBookmark)}
        </details>
      {/if}
      {#if recent.length}
        <details
          open={recentOpen}
          ontoggle={(e) => {
            recentOpen = (e.currentTarget as HTMLDetailsElement).open;
            saveString(
              "crossfire-creator.files.recent.open",
              recentOpen ? "1" : "0",
            );
          }}
        >
          <summary>Recent maps</summary>
          {@render quickList(recent, "Recent maps", null)}
          <button class="minor forget" onclick={clearRecent}>
            Forget these
          </button>
        </details>
      {/if}
    </div>
  {/if}
  {#if error}
    <p class="error">{error}</p>
  {:else if !tree}
    <p class="muted">Loading…</p>
  {:else if rows.length === 0}
    <p class="muted">{query ? "No file matches." : "No files."}</p>
  {/if}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <ul role="tree" aria-label="Files" bind:this={list} {onkeydown}>
    {#each shownRows as row (row.node.path)}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <li
        role="treeitem"
        aria-expanded={row.node.isDir ? row.open : undefined}
        aria-selected={row.node.path === selected}
        aria-level={row.depth + 1}
        data-path={row.node.path}
        tabindex={row.node.path === tabStop ? 0 : -1}
        class={{ selected: row.node.path === selected, dir: row.node.isDir }}
        style:padding-left={`${8 + row.depth * 14}px`}
        title={row.node.path}
        onfocus={() => (current = row.node.path)}
        onclick={() => activate(row)}
      >
        <span class="twisty" aria-hidden="true">
          {row.node.isDir ? (row.open ? "▾" : "▸") : ""}
        </span>
        {row.node.name}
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
  /* Never more than about half the panel: the tree keeps the rest. */
  .quick {
    max-height: 45%;
    overflow: auto;
    flex: none;
    margin: 0 8px 6px;
    border-bottom: 1px solid var(--border);
    padding-bottom: 4px;
  }
  summary {
    cursor: pointer;
    font-weight: 600;
    font-size: 12px;
    color: var(--muted);
    padding: 2px 0;
  }
  .quick ul {
    flex: none;
    overflow: visible;
    padding: 0;
  }
  .quick li {
    padding: 0;
    cursor: default;
  }
  .quick li:hover {
    background: none;
  }
  .quick button {
    border: 0;
    background: none;
    padding: 2px 4px;
    cursor: pointer;
    text-align: left;
  }
  .quick .open {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .quick .open:hover,
  .quick .remove:hover {
    background: var(--border);
  }
  .quick .open[aria-current] {
    font-weight: 600;
  }
  .quick .open .muted {
    margin: 0;
    font-size: 11px;
  }
  .quick .remove {
    color: var(--muted);
    flex: none;
  }
  .quick .forget {
    font-size: 11px;
    color: var(--muted);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0 0 8px;
    overflow: auto;
    flex: 1;
  }
  li {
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
    user-select: none;
  }
  li:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
  li:hover {
    background: var(--border);
  }
  li.selected {
    background: var(--accent);
    color: var(--on-accent);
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
