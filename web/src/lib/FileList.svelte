<script lang="ts">
  import { listFiles, type FileEntry } from "./api";

  let {
    selected,
    onselect,
  }: { selected: string | null; onselect: (path: string) => void } = $props();

  let query = $state("");
  let files = $state<FileEntry[]>([]);
  let truncated = $state(false);
  let error = $state<string | null>(null);

  // Reload the list shortly after the search text stops changing.
  $effect(() => {
    const q = query;
    const timer = setTimeout(async () => {
      try {
        const list = await listFiles(q);
        files = list.files;
        truncated = list.truncated;
        error = null;
      } catch (e) {
        error = (e as Error).message;
      }
    }, 200);
    return () => clearTimeout(timer);
  });
</script>

<div class="files">
  <input
    type="search"
    placeholder="Search files"
    bind:value={query}
    aria-label="Search files"
  />
  {#if error}
    <p class="error">{error}</p>
  {/if}
  <ul>
    {#each files as f (f.path)}
      <li>
        <button
          class:selected={f.path === selected}
          onclick={() => onselect(f.path)}
          title={f.path}
        >
          {f.path}
        </button>
      </li>
    {/each}
  </ul>
  {#if truncated}
    <p class="muted">More files match; refine the search.</p>
  {/if}
</div>

<style>
  .files {
    display: flex;
    flex-direction: column;
    min-height: 0;
    height: 100%;
  }
  input {
    margin: 8px;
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
  button {
    display: block;
    width: 100%;
    text-align: left;
    border: 0;
    background: none;
    padding: 3px 12px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    cursor: pointer;
  }
  button:hover {
    background: var(--border);
  }
  button.selected {
    background: var(--accent);
    color: white;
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
