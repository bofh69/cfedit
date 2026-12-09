<script lang="ts">
  // The changes to a file between two commits.
  import DiffBody from "./DiffBody.svelte";
  import {
    contentUrl,
    fileDiff,
    type FileDiff,
    type HistoryEntry,
  } from "./api";
  import { formatRoute, type Diff } from "./route";

  let {
    path,
    diff,
    history,
    onshow,
  }: {
    path: string;
    diff: Diff;
    /** The file's history, to name the commits. */
    history: HistoryEntry[];
    /** Point out a map tile in the newer version. */
    onshow: (tile: { x: number; y: number }) => void;
  } = $props();

  let result = $state.raw<FileDiff | null>(null);
  let error = $state<string | null>(null);

  $effect(() => {
    const [p, from, to] = [path, diff.from, diff.to];
    result = null;
    error = null;
    let live = true;
    fileDiff(p, from, to)
      .then((d) => live && (result = d))
      .catch((e: Error) => live && (error = e.message));
    return () => {
      live = false;
    };
  });

  function named(commit: string | undefined) {
    if (!commit) return null;
    const h = history.find((h) => h.commit.startsWith(commit));
    return { short: commit.slice(0, 9), h };
  }
  const from = $derived(named(diff.from));
  const to = $derived(named(diff.to));
</script>

<section class="diff" aria-labelledby="diff-title">
  <h3 id="diff-title">
    Changes from
    {#if from}
      <code>{from.short}</code>{#if from.h}&nbsp;({from.h.date.slice(
          0,
          10,
        )}){/if}
    {:else}
      nothing (the file is new)
    {/if}
    to
    {#if to}
      <code>{to.short}</code>{#if to.h}&nbsp;({to.h.date.slice(0, 10)}){/if}
    {/if}
    <a class="close" href={formatRoute({ kind: "file", path })}>Close</a>
  </h3>

  {#if error}
    <p class="error">{error}</p>
  {:else if !result}
    <p class="muted" role="status">Loading the changes…</p>
  {:else}
    <DiffBody
      {result}
      {path}
      oldUrl={result.from ? contentUrl(path, result.from) : null}
      newUrl={contentUrl(path, result.to)}
      {onshow}
    />
  {/if}
</section>

<style>
  .diff {
    margin: 8px 0 16px;
    padding: 8px 12px;
    border: 1px solid var(--border);
    border-radius: 6px;
  }
  h3 {
    font-size: 14px;
    margin: 0 0 6px;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: baseline;
  }
  .close {
    margin-left: auto;
    font-weight: normal;
  }
</style>
