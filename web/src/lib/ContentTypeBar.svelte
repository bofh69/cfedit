<script lang="ts">
  // The bar over the map for the content types painted on it: how many
  // tiles have them, Generate (and Re-roll), Clear and Show.
  let {
    painted,
    locked,
    generating,
    canRegenerate,
    show = $bindable(),
    ongenerate,
    onregenerate,
    onclear,
  }: {
    /** How many tiles have a content type painted on them. */
    painted: number;
    /** How many tiles are locked. */
    locked: number;
    generating: boolean;
    /** Whether the last edit was a Generate, which Re-roll redoes. */
    canRegenerate: boolean;
    /** Whether the types are shown on the map. */
    show: boolean;
    ongenerate: () => void;
    onregenerate: () => void;
    onclear: () => void;
  } = $props();
</script>

<div class="genbar" role="toolbar" aria-label="Content types">
  <span class="muted">
    {painted} tile{painted === 1 ? "" : "s"} painted with content types{locked
      ? `, ${locked} locked`
      : ""}
  </span>
  <button
    onclick={ongenerate}
    disabled={generating || painted === 0}
    title="Fill the painted tiles (those in the selection, if any) with arches learned from the examples (Shift+G)"
  >
    {generating ? "Generating…" : "Generate"}
  </button>
  {#if canRegenerate}
    <button
      onclick={onregenerate}
      disabled={generating}
      title="Generate the same tiles again with a new seed (Shift+R)"
    >
      Re-roll
    </button>
  {/if}
  <button
    onclick={onclear}
    disabled={painted + locked === 0}
    title="Take content types and locks off the selection, or off the whole map (Shift+C)"
  >
    Clear types
  </button>
  <label title="Show the content types painted on the map (Shift+S)">
    <input type="checkbox" bind:checked={show} /> Show types
  </label>
</div>

<style>
  .genbar {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
    margin: 4px 0;
  }
  .muted {
    color: var(--muted);
  }
</style>
