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
