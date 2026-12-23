<script lang="ts">
  // Under the map editor's tile list: copy the tile as a destination for
  // exits, set the exit here to the destination held, or link both ways;
  // and the destination held, or the way back, with a link to it.
  import { destination, holdDestination } from "./destination.svelte";
  import { destinationLabel } from "./exitlink";

  let {
    path,
    readonly,
    oncopy,
    onsetexit,
    onlink,
    onwayback,
  }: {
    /** The map's path, to leave it out of the way back on this map. */
    path: string;
    readonly: boolean;
    oncopy: () => void;
    onsetexit: () => void;
    onlink: () => void;
    onwayback: () => void;
  } = $props();
</script>

<div class="exitbar">
  <button
    onclick={oncopy}
    title="Copy this tile as the destination of exits, here or on another map (Shift+D)"
  >
    Copy as destination
  </button>
  {#if destination.value && !readonly}
    <button
      onclick={onsetexit}
      title="The exit on this tile (a new one if it has none) leads to the destination (Shift+W)"
    >
      Set exit
    </button>
    <button
      onclick={onlink}
      title="The exit on this tile leads to the destination, and the one there back here; exits are made where there are none (Shift+L)"
    >
      Link both ways
    </button>
  {/if}
</div>
{#if destination.value}
  {const d = $derived(destination.value)}
  <p class="destination">
    {#if d.back}
      Way back to {d.back.path === path ? "" : `${d.back.path} `}{d.back.x}, {d
        .back.y}: leads to {destinationLabel(d)}.
      <button class="minor" onclick={onwayback}>Go there</button>
    {:else}
      Destination: {destinationLabel(d)}{d.arch ? ` (${d.arch})` : ""}.
    {/if}
    <button class="minor" onclick={() => holdDestination(null)}>
      Forget it
    </button>
  </p>
{/if}

<style>
  .exitbar {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
    margin: 6px 0 2px;
  }
  .exitbar button {
    border: 1px solid var(--border);
    background: var(--panel);
    border-radius: 6px;
    padding: 2px 8px;
  }
  .destination {
    margin: 0;
    font-size: 12px;
    color: var(--muted);
  }
</style>
