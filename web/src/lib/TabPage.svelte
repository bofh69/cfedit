<script lang="ts">
  // One tab's page: shown when its tab is in front, hidden (but kept, with
  // its edits) when not. The views in it learn which tab they are in from
  // `tabContext()`.
  import type { Snippet } from "svelte";
  import { provideTab, tabs } from "./tabs.svelte";

  let { key, children }: { key: string; children: Snippet } = $props();
  provideTab(() => key);
</script>

<div class="page" role="tabpanel" hidden={tabs.active !== key}>
  {@render children()}
</div>

<style>
  /* As tall as the place it is in, so an editor can fill it; what is
     taller goes past it, and the place scrolls. */
  .page {
    flex: 1 1 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .page[hidden] {
    display: none;
  }
</style>
