<script lang="ts">
  import { faceUrl, type ArchIndex } from "./api";
  import { objectFace } from "./faces";
  import { archColour } from "./tiles";
  import { listKeys } from "./keys";
  import { tick } from "svelte";
  import {
    browse,
    crumbs,
    footprint,
    parentFolder,
    toggleFavourite,
  } from "./archbrowser";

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

  // ── Browsing by folder ────────────────────────────────────────────
  let folder = $state(loadString("cfedit.archFolder"));
  $effect(() => saveString("cfedit.archFolder", folder));
  const listing = $derived(
    index ? browse(index, folder) : { folders: [], arches: [] },
  );
  /** A folder that is gone (another arch repository): back to the top. */
  $effect(() => {
    if (index && folder && !listing.arches.length && !listing.folders.length)
      folder = "";
  });

  /** Opens a folder and puts focus on its first entry. */
  async function open(f: string) {
    const from = folder;
    folder = f;
    await tick();
    // Going up, focus goes to the folder just left.
    const prefix = f ? `${f}/` : "";
    const left =
      from !== f && from.startsWith(prefix)
        ? prefix + from.slice(prefix.length).split("/")[0]
        : null;
    const back =
      left &&
      root?.querySelector<HTMLElement>(
        `button.folder[data-path="${CSS.escape(left)}"]`,
      );
    (back || root?.querySelector<HTMLElement>(".browse button.pick"))?.focus();
  }

  // ── Favourites ────────────────────────────────────────────────────
  let favourites = $state<string[]>(loadList("cfedit.favouriteArches"));
  function toggle(arch: string) {
    favourites = toggleFavourite(favourites, arch);
    saveString("cfedit.favouriteArches", JSON.stringify(favourites));
  }

  function loadString(key: string): string {
    try {
      return localStorage.getItem(key) ?? "";
    } catch {
      return "";
    }
  }
  function loadList(key: string): string[] {
    try {
      const v = JSON.parse(loadString(key) || "[]");
      return Array.isArray(v) ? v.filter((a) => typeof a === "string") : [];
    } catch {
      return [];
    }
  }
  function saveString(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
    } catch {
      // Not remembered.
    }
  }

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
      const b = root?.querySelector<HTMLElement>("ul button.pick");
      if (b) {
        e.preventDefault();
        b.focus();
      }
    }
  }

  let root: HTMLElement | undefined = $state();

  /**
   * Keys on the lists: up from the first entry goes back to the search;
   * F marks or unmarks the arch in focus as a favourite; Backspace goes
   * up a folder.
   */
  function listKeysExtra(e: KeyboardEvent) {
    if (!root || e.ctrlKey || e.metaKey || e.altKey) return;
    const el = document.activeElement as HTMLElement | null;
    if (!el?.matches("ul button.pick")) return;
    if (e.key === "ArrowUp" && el === root.querySelector("ul button.pick")) {
      e.preventDefault();
      e.stopPropagation();
      root.querySelector<HTMLElement>("input")?.focus();
    } else if ((e.key === "f" || e.key === "F") && el.dataset.arch) {
      e.preventDefault();
      e.stopPropagation();
      toggle(el.dataset.arch);
    } else if (e.key === "Backspace" && folder && el.closest(".browse")) {
      e.preventDefault();
      e.stopPropagation();
      void open(parentFolder(folder));
    }
  }
</script>

{#snippet item(arch: string, showFolder = false)}
  {@const src = thumb(arch)}
  {@const info = index?.arches[arch]}
  {@const foot = footprint(info)}
  {@const fav = favourites.includes(arch)}
  <li>
    <button
      class="pick"
      class:selected={arch === selected}
      data-arch={arch}
      onclick={() => onselect(arch)}
      title={`${arch}${info?.folder ? ` (${info.folder})` : ""}. F: ${fav ? "unmark as" : "mark as a"} favourite`}
    >
      {#if src}
        <img {src} alt="" loading="lazy" />
      {:else}
        <span class="swatch" style:background={archColour(arch)}></span>
      {/if}
      <span class="name">{arch}</span>
      {#if showFolder && info?.folder}
        <span class="folder-of">{info.folder}</span>
      {/if}
      {#if foot}
        <span class="foot" title={`${foot.width} × ${foot.height} tiles`}>
          <span
            class="cells"
            aria-hidden="true"
            style:grid-template-columns={`repeat(${foot.width}, 5px)`}
          >
            {#each foot.cells as row, y (y)}
              {#each row as on, x (x)}
                <span class:on class:head={x === foot.headX && y === foot.headY}
                ></span>
              {/each}
            {/each}
          </span>
          {foot.width}×{foot.height}
        </span>
      {/if}
    </button>
    <button
      class="star"
      class:fav
      tabindex="-1"
      aria-pressed={fav}
      aria-label={`Favourite ${arch}`}
      title={fav
        ? "Take away from the favourites (F)"
        : "Add to the favourites (F)"}
      onclick={() => toggle(arch)}
    >
      {fav ? "★" : "☆"}
    </button>
  </li>
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="palette"
  bind:this={root}
  onkeydowncapture={listKeysExtra}
  use:listKeys={{ items: "ul button.pick" }}
>
  <input
    type="search"
    placeholder={index ? "Search arches" : "Arch name"}
    bind:value={query}
    {onkeydown}
    aria-label="Search arches"
  />
  <div class="lists">
    {#if query.trim()}
      <ul aria-label="Arches found">
        {#each results.slice(0, LIMIT) as arch (arch)}
          {@render item(arch, true)}
        {/each}
      </ul>
      {#if results.length > LIMIT}
        <p class="muted">More match; type more of the name.</p>
      {:else if results.length === 0 && index}
        <p class="muted">No arch matches.</p>
      {/if}
    {:else}
      {#if favourites.length}
        <h4 id="arch-favourites">Favourites</h4>
        <ul aria-labelledby="arch-favourites">
          {#each favourites as arch (arch)}
            {@render item(arch, true)}
          {/each}
        </ul>
      {/if}
      {#if recent.length}
        <h4 id="arch-recent">Recently used</h4>
        <ul aria-labelledby="arch-recent">
          {#each recent as arch (arch)}
            {@render item(arch, true)}
          {/each}
        </ul>
      {/if}
      {#if index}
        <nav class="crumbs" aria-label="Arch folder">
          <h4>
            <button
              class="crumb"
              aria-current={folder ? undefined : "location"}
              onclick={() => open("")}
            >
              All arches
            </button>{#each crumbs(folder) as c (c.path)}
              <span aria-hidden="true">›</span><button
                class="crumb"
                aria-current={c.path === folder ? "location" : undefined}
                onclick={() => open(c.path)}
              >
                {c.name}
              </button>{/each}
          </h4>
        </nav>
        <ul
          class="browse"
          aria-label={folder ? `Folder ${folder}` : "All arches"}
        >
          {#if folder}
            <li>
              <button
                class="pick folder up"
                title="Up a folder (Backspace)"
                onclick={() => open(parentFolder(folder))}
              >
                <span class="icon" aria-hidden="true">↑</span>
                <span class="name">
                  Up to {parentFolder(folder) || "all arches"}
                </span>
              </button>
            </li>
          {/if}
          {#each listing.folders as f (f.path)}
            <li>
              <button
                class="pick folder"
                data-path={f.path}
                onclick={() => open(f.path)}
              >
                <span class="icon" aria-hidden="true">📁</span>
                <span class="name">{f.name}</span>
                <span class="count">{f.count}</span>
              </button>
            </li>
          {/each}
          {#each listing.arches as arch (arch)}
            {@render item(arch)}
          {/each}
        </ul>
      {:else}
        <p class="muted">
          Type an arch's name to draw with it, or Alt+click a tile to pick one.
        </p>
      {/if}
    {/if}
  </div>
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
  .lists {
    overflow: auto;
    max-height: 50vh;
    min-height: 0;
  }
  ul {
    list-style: none;
    margin: 4px 0 0;
    padding: 0;
  }
  li {
    display: flex;
    align-items: center;
  }
  li .pick {
    flex: 1;
    min-width: 0;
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
  .star {
    width: auto;
    flex: none;
    padding: 2px 6px;
    color: var(--muted);
    opacity: 0.4;
  }
  li:hover .star,
  .star:focus-visible,
  .star.fav {
    opacity: 1;
  }
  .star.fav {
    color: #c90;
  }
  .folder-of,
  .count {
    margin-left: auto;
    color: var(--muted);
    font-size: 11px;
    white-space: nowrap;
  }
  .selected .folder-of {
    color: inherit;
  }
  .icon {
    width: 24px;
    text-align: center;
    flex: none;
  }
  .foot {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    margin-left: auto;
    flex: none;
    font-size: 11px;
    color: var(--muted);
  }
  .folder-of + .foot {
    margin-left: 6px;
  }
  .selected .foot {
    color: inherit;
  }
  .cells {
    display: inline-grid;
    gap: 1px;
  }
  .cells > span {
    width: 5px;
    height: 5px;
    border: 1px solid currentColor;
    box-sizing: border-box;
    opacity: 0.4;
  }
  .cells > span.on {
    background: currentColor;
    opacity: 0.7;
  }
  .cells > span.head {
    opacity: 1;
  }
  .crumbs h4 {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px;
  }
  .crumb {
    width: auto;
    padding: 0 2px;
    color: var(--accent);
    font: inherit;
  }
  .crumb[aria-current] {
    color: inherit;
  }
  .muted {
    color: var(--muted);
    font-size: 12px;
  }
</style>
