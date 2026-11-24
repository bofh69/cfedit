<script lang="ts">
  import CopyEditor from "./lib/CopyEditor.svelte";
  import CopyList from "./lib/CopyList.svelte";
  import FileList from "./lib/FileList.svelte";
  import FileView from "./lib/FileView.svelte";
  import { archIndex, type ArchIndex } from "./lib/api";
  import { go, parseHash, type Route } from "./lib/route";

  let route = $state<Route>(parseHash(location.hash));
  let tab = $state<"files" | "copies">(
    parseHash(location.hash).kind === "copy" ? "copies" : "files",
  );
  let index = $state<ArchIndex | null>(null);
  /** Bumped when copies change, so the list reloads. */
  let copiesChanged = $state(0);

  // The arch index is loaded once; maps fall back to coloured squares
  // until it arrives or when the server has no arch repository.
  archIndex()
    .then((i) => (index = i))
    .catch((e: Error) => console.warn("arch index:", e.message));

  $effect(() => {
    const onhash = () => {
      route = parseHash(location.hash);
      if (route.kind === "copy") tab = "copies";
    };
    window.addEventListener("hashchange", onhash);
    return () => window.removeEventListener("hashchange", onhash);
  });
</script>

<div class="app">
  <header>
    <h1>cfedit</h1>
    <span class="muted">single-user preview</span>
  </header>
  <nav>
    <div class="tabs" role="tablist">
      <button
        role="tab"
        aria-selected={tab === "files"}
        onclick={() => (tab = "files")}
      >
        Files
      </button>
      <button
        role="tab"
        aria-selected={tab === "copies"}
        onclick={() => (tab = "copies")}
      >
        My copies
      </button>
    </div>
    <div class="panel">
      {#if tab === "files"}
        <FileList
          selected={route.kind === "file" ? route.path : null}
          onselect={(path) => go({ kind: "file", path })}
        />
      {:else}
        <CopyList
          selected={route.kind === "copy" ? route.id : null}
          refresh={copiesChanged}
        />
      {/if}
    </div>
  </nav>
  <main>
    {#if route.kind === "file"}
      <FileView path={route.path} {index} />
    {:else if route.kind === "copy"}
      <CopyEditor id={route.id} {index} onchange={() => copiesChanged++} />
    {:else}
      <p class="muted">Pick a file on the left.</p>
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
    display: flex;
    flex-direction: column;
  }
  .tabs {
    display: flex;
    border-bottom: 1px solid var(--border);
  }
  .tabs button {
    flex: 1;
    border: 0;
    background: none;
    padding: 8px;
    cursor: pointer;
    border-bottom: 2px solid transparent;
  }
  .tabs button[aria-selected="true"] {
    border-bottom-color: var(--accent);
    font-weight: 600;
  }
  .panel {
    flex: 1;
    min-height: 0;
  }
  main {
    padding: 8px 24px 24px;
    overflow: auto;
    min-width: 0;
  }
  .muted {
    color: var(--muted);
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
