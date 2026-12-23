<script lang="ts">
  // The review requests you may see: your own, and those you may review.
  import { listKeys } from "./keys";
  import { listRequests, type RequestListEntry } from "./api";
  import { go } from "./route";
  import { STATE_NAMES } from "./requests";

  let { selected, refresh }: { selected: number | null; refresh: number } =
    $props();

  let which = $state<"open" | "closed">("open");
  let requests = $state<RequestListEntry[]>([]);
  let error = $state<string | null>(null);
  let loaded = $state(false);

  $effect(() => {
    void refresh;
    const w = which;
    // A slower, older request must not overwrite a newer list.
    let live = true;
    listRequests(w)
      .then((r) => {
        if (!live) return;
        requests = r;
        error = null;
        loaded = true;
      })
      .catch((e: Error) => live && (error = e.message));
    return () => {
      live = false;
    };
  });

  const toReview = $derived(requests.filter((r) => r.can_review).length);
</script>

<div class="requests">
  <div class="which" role="group" aria-label="Which requests">
    <button aria-pressed={which === "open"} onclick={() => (which = "open")}>
      Open
    </button>
    <button
      aria-pressed={which === "closed"}
      onclick={() => (which = "closed")}
    >
      Closed
    </button>
    {#if which === "open" && toReview}
      <span class="muted">{toReview} to review</span>
    {/if}
  </div>
  {#if error}
    <p class="error">{error}</p>
  {:else if loaded && requests.length === 0}
    <p class="muted">
      {which === "open"
        ? "No open review requests. Submit a copy for review from its page."
        : "No closed review requests."}
    </p>
  {/if}
  <ul {@attach listKeys()}>
    {#each requests as r (r.id)}
      <li>
        <button
          class={{ selected: r.id === selected }}
          onclick={() => go({ kind: "request", id: r.id })}
        >
          <span class="title">
            {#if r.can_review}<span class="dot" title="You may review it"
              ></span>{/if}
            {r.title}
          </span>
          <span class="meta">
            <span class="path">{r.path}</span>
            {#if r.files > 1}
              <span>
                and {r.files - 1} other file{r.files === 2 ? "" : "s"}
              </span>
            {/if}
          </span>
          <span class="meta">
            #{r.id} · {r.mine ? "yours" : r.author} · {STATE_NAMES[r.state]}
            {#if r.comments}· {r.comments} comment{r.comments === 1
                ? ""
                : "s"}{/if}
            · {r.updated_at.slice(0, 16).replace("T", " ")}
          </span>
        </button>
      </li>
    {/each}
  </ul>
</div>

<style>
  .requests {
    height: 100%;
    overflow: auto;
  }
  .which {
    display: flex;
    gap: 4px;
    align-items: center;
    padding: 6px 8px;
  }
  .which button {
    border: 1px solid var(--border);
    background: none;
    border-radius: 12px;
    padding: 1px 10px;
    font-size: 12px;
  }
  .which button[aria-pressed="true"] {
    background: var(--accent);
    color: var(--on-accent);
    border-color: var(--accent);
  }
  .which .muted {
    margin-left: auto;
    font-size: 12px;
  }
  p {
    padding: 0 12px;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  li button {
    display: flex;
    flex-direction: column;
    width: 100%;
    text-align: left;
    border: 0;
    border-bottom: 1px solid var(--border);
    background: none;
    padding: 6px 12px;
    cursor: pointer;
    gap: 2px;
  }
  li button:hover {
    background: var(--border);
  }
  li button.selected {
    background: var(--accent);
    color: var(--on-accent);
  }
  li button.selected .meta {
    color: inherit;
    opacity: 0.85;
  }
  .title {
    font-weight: 600;
  }
  .meta {
    font-size: 12px;
    color: var(--muted);
  }
  .path {
    font-family: var(--font-mono);
    word-break: break-all;
  }
  .dot {
    display: inline-block;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--accent);
    margin-right: 4px;
  }
</style>
