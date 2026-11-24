<script lang="ts">
  import FileList from "./lib/FileList.svelte";
  import MapCanvas from "./lib/MapCanvas.svelte";
  import {
    archIndex,
    contentUrl,
    fileHistory,
    fileText,
    mapView,
    type ArchIndex,
    type HistoryEntry,
    type MapView,
  } from "./lib/api";

  type Shown =
    | { kind: "map"; map: MapView; text: string }
    | { kind: "text"; text: string }
    | { kind: "image" };

  // The selected file lives in the URL hash so links and reloads work.
  let selected = $state<string | null>(
    decodeURIComponent(location.hash.slice(1)) || null,
  );
  let shown = $state<Shown | null>(null);
  let history = $state<HistoryEntry[]>([]);
  let error = $state<string | null>(null);
  let showSource = $state(false);
  let index = $state<ArchIndex | null>(null);

  // The arch index is loaded once; maps fall back to coloured squares
  // until it arrives or when the server has no arch repository.
  archIndex()
    .then((i) => (index = i))
    .catch((e: Error) => console.warn("arch index:", e.message));

  $effect(() => {
    const onhash = () =>
      (selected = decodeURIComponent(location.hash.slice(1)) || null);
    window.addEventListener("hashchange", onhash);
    return () => window.removeEventListener("hashchange", onhash);
  });

  $effect(() => {
    const path = selected;
    shown = null;
    error = null;
    history = [];
    showSource = false;
    if (!path) return;
    let cancelled = false;
    (async () => {
      try {
        fileHistory(path)
          .then((h) => !cancelled && (history = h))
          .catch(() => {});
        if (path.endsWith(".png")) {
          if (!cancelled) shown = { kind: "image" };
          return;
        }
        const text = await fileText(path);
        const next: Shown = text.startsWith("arch map")
          ? { kind: "map", map: await mapView(path), text }
          : { kind: "text", text };
        if (!cancelled) shown = next;
      } catch (e) {
        if (!cancelled) error = (e as Error).message;
      }
    })();
    return () => {
      cancelled = true;
    };
  });

  function select(path: string) {
    location.hash = encodeURIComponent(path);
  }
</script>

<div class="app">
  <header>
    <h1>cfedit</h1>
    <span class="muted">read-only preview</span>
  </header>
  <nav>
    <FileList {selected} onselect={select} />
  </nav>
  <main>
    {#if !selected}
      <p class="muted">Pick a file on the left.</p>
    {:else}
      <h2>{selected}</h2>
      {#if error}
        <p class="error">{error}</p>
      {:else if !shown}
        <p class="muted">Loading…</p>
      {:else if shown.kind === "image"}
        <img src={contentUrl(selected)} alt={selected} />
      {:else if shown.kind === "map"}
        <MapCanvas map={shown.map} {index} />
        <label class="source-toggle">
          <input type="checkbox" bind:checked={showSource} /> Show source
        </label>
        {#if showSource}
          <pre>{shown.text}</pre>
        {/if}
      {:else}
        <pre>{shown.text}</pre>
      {/if}
      {#if history.length > 0}
        <h3>History</h3>
        <table>
          <tbody>
            {#each history as h (h.commit)}
              <tr>
                <td><code>{h.commit.slice(0, 9)}</code></td>
                <td>{h.date.slice(0, 10)}</td>
                <td>{h.author}</td>
                <td>{h.subject}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      {/if}
    {/if}
  </main>
</div>

<style>
  .app {
    display: grid;
    grid-template-columns: 320px 1fr;
    grid-template-rows: auto 1fr;
    height: 100vh;
  }
  header {
    grid-column: 1 / -1;
    display: flex;
    align-items: baseline;
    gap: 12px;
    padding: 8px 16px;
    border-bottom: 1px solid var(--border);
    background: var(--panel);
  }
  h1 {
    font-size: 18px;
    margin: 0;
  }
  nav {
    border-right: 1px solid var(--border);
    min-height: 0;
    background: var(--panel);
  }
  main {
    padding: 8px 24px 24px;
    overflow: auto;
    min-width: 0;
  }
  h2 {
    font-size: 16px;
    font-family: ui-monospace, monospace;
  }
  h3 {
    font-size: 14px;
    margin-top: 24px;
  }
  pre {
    background: var(--panel);
    padding: 12px;
    border-radius: 6px;
    overflow: auto;
    max-height: 70vh;
  }
  img {
    image-rendering: pixelated;
    min-width: 64px;
  }
  table {
    border-collapse: collapse;
  }
  td {
    padding: 2px 12px 2px 0;
    vertical-align: top;
  }
  .source-toggle {
    display: block;
    margin-top: 12px;
  }
  .muted {
    color: var(--muted);
  }
  .error {
    color: #c0392b;
  }
  @media (max-width: 700px) {
    .app {
      grid-template-columns: 1fr;
      grid-template-rows: auto 40vh 1fr;
      height: auto;
    }
    nav {
      border-right: 0;
      border-bottom: 1px solid var(--border);
    }
    main {
      padding: 8px 16px 24px;
    }
  }
</style>
