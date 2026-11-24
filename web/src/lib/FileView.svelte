<script lang="ts">
  import MapCanvas from "./MapCanvas.svelte";
  import {
    contentUrl,
    fileHistory,
    fileText,
    mapView,
    startCopy,
    type ArchIndex,
    type HistoryEntry,
    type MapView,
  } from "./api";
  import { go } from "./route";

  let { path, index }: { path: string; index: ArchIndex | null } = $props();

  type Shown =
    | { kind: "map"; map: MapView; text: string }
    | { kind: "text"; text: string }
    | { kind: "image" };

  let shown = $state<Shown | null>(null);
  let history = $state<HistoryEntry[]>([]);
  let error = $state<string | null>(null);
  let showSource = $state(false);
  let starting = $state(false);

  $effect(() => {
    const p = path;
    shown = null;
    error = null;
    history = [];
    showSource = false;
    let cancelled = false;
    (async () => {
      try {
        fileHistory(p)
          .then((h) => !cancelled && (history = h))
          .catch(() => {});
        if (p.endsWith(".png")) {
          if (!cancelled) shown = { kind: "image" };
          return;
        }
        const text = await fileText(p);
        const next: Shown = text.startsWith("arch map")
          ? { kind: "map", map: await mapView(p), text }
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

  /** Starts (or reopens) a private copy, at `commit` or the branch head. */
  async function edit(commit?: string) {
    starting = true;
    try {
      const { id, existing } = await startCopy(path, commit);
      if (existing && commit) {
        alert(
          "You already have a copy of this file. Finish or discard it before starting another.",
        );
      }
      go({ kind: "copy", id });
    } catch (e) {
      error = (e as Error).message;
    } finally {
      starting = false;
    }
  }
</script>

<div class="title">
  <h2>{path}</h2>
  {#if shown && shown.kind !== "image"}
    <button class="primary" disabled={starting} onclick={() => edit()}>
      Edit (start a private copy)
    </button>
  {/if}
</div>

{#if error}
  <p class="error">{error}</p>
{:else if !shown}
  <p class="muted">Loading…</p>
{:else if shown.kind === "image"}
  <img src={contentUrl(path)} alt={path} />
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
      {#each history as h, i (h.commit)}
        <tr>
          <td><code>{h.commit.slice(0, 9)}</code></td>
          <td>{h.date.slice(0, 10)}</td>
          <td>{h.author}</td>
          <td>{h.subject}</td>
          <td>
            {#if i > 0 && shown && shown.kind !== "image"}
              <button
                class="link"
                disabled={starting}
                onclick={() => edit(h.commit)}
              >
                Edit this version
              </button>
            {/if}
          </td>
        </tr>
      {/each}
    </tbody>
  </table>
{/if}

<style>
  .title {
    display: flex;
    align-items: center;
    gap: 16px;
    flex-wrap: wrap;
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
</style>
