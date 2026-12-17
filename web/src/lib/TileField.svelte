<script lang="ts">
  // A tile coordinate as one field, `x, y`, with a button that shows the
  // tile: selects it on the map, or opens the map it is on. Another button
  // can pick the tile by pointing at it on a map.
  import IconButton from "./IconButton.svelte";
  import {
    formatTile,
    INT16,
    parseTile,
    type Locate,
    type Tile,
  } from "./tilecoord";

  let {
    value,
    label,
    about,
    readonly = false,
    range = INT16,
    placeholder = "x, y",
    locate,
    pick,
    onset,
    onerror,
  }: {
    value: Tile | null;
    /** Names the field in its label and its messages, e.g. "Entry point". */
    label: string;
    about?: string;
    readonly?: boolean;
    range?: [number, number];
    /** Shown while empty, such as the arch's own value. */
    placeholder?: string;
    /** What the button does, or why it does nothing; no button without it. */
    locate?: Locate;
    /** Picks the tile on a map, or why it cannot; no button without it. */
    pick?: Locate;
    /** The typed tile, or null when the field was emptied. */
    onset: (t: Tile | null) => void;
    /** Why the typed text was refused. */
    onerror: (message: string) => void;
  } = $props();

  const name = $derived(label.toLowerCase());
</script>

<span class="tilefield">
  <input
    value={formatTile(value)}
    {readonly}
    {placeholder}
    aria-label={label}
    title={about}
    onchange={(e) => {
      const input = e.currentTarget;
      const t = parseTile(input.value, label, range);
      if (typeof t === "string") {
        onerror(t);
        input.value = formatTile(value);
      } else onset(t);
    }}
  />
  {#if locate !== undefined}
    <IconButton
      icon="locate"
      label={`Show the ${name}`}
      hint={typeof locate === "string" ? locate : undefined}
      disabled={typeof locate === "string"}
      tip="end"
      flat
      onclick={() => typeof locate === "function" && locate()}
    />
  {/if}
  {#if pick !== undefined && !readonly}
    <IconButton
      icon="pick"
      label={`Pick the ${name} on the map`}
      hint={typeof pick === "string" ? pick : undefined}
      disabled={typeof pick === "string"}
      tip="end"
      flat
      onclick={() => typeof pick === "function" && pick()}
    />
  {/if}
</span>

<style>
  .tilefield {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  input {
    /* No width of its own, so a table cell can be as narrow as it needs. */
    flex: 1;
    width: 0;
    min-width: 4em;
  }
</style>
