<script lang="ts">
  import { listKeys } from "./keys";
  import { listCopies, type CopyInfo } from "./api";
  import { go } from "./route";

  let { selected, refresh }: { selected: number | null; refresh: number } =
    $props();

  let copies = $state<CopyInfo[]>([]);
  let error = $state<string | null>(null);

  $effect(() => {
    void refresh;
    // A slower, older request must not overwrite a newer list.
    let live = true;
    listCopies()
      .then((c) => {
        if (!live) return;
        copies = c;
        error = null;
      })
      .catch((e: Error) => live && (error = e.message));
    return () => {
      live = false;
    };
  });
</script>

<div class="copies">
  {#if error}
    <p class="error">{error}</p>
  {:else if copies.length === 0}
    <p class="muted">
      No private copies yet. Open a file and choose “Edit (start a private
      copy)”.
    </p>
  {/if}
  <ul {@attach listKeys()}>
    {#each copies as c (c.id)}
      <li>
        <button
          class={{ selected: c.id === selected }}
          onclick={() => go({ kind: "copy", id: c.id })}
          title={c.can_edit
            ? undefined
            : "You no longer have edit access to this file"}
        >
          <span class="path">{c.path}</span>
          <span class="meta">
            version {c.current?.number ?? "?"} · {c.updated_at
              .slice(0, 16)
              .replace("T", " ")}
            {#if c.moved_from}· moved from {c.moved_from}{/if}
            {#if c.state !== "open"}· {c.state.replace("_", " ")}{/if}
            {#if !c.can_edit}· read-only{/if}
          </span>
        </button>
      </li>
    {/each}
  </ul>
</div>

<style>
  .copies {
    overflow: auto;
    height: 100%;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 8px 0;
  }
  button {
    display: block;
    width: 100%;
    text-align: left;
    border: 0;
    background: none;
    padding: 6px 12px;
    cursor: pointer;
  }
  button:hover {
    background: var(--border);
  }
  button.selected {
    background: var(--accent);
    color: var(--on-accent);
  }
  .path {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meta {
    font-size: 12px;
    opacity: 0.75;
  }
  .muted,
  .error {
    margin: 12px;
  }
  .muted {
    color: var(--muted);
  }
  .error {
    color: #c0392b;
  }
</style>
