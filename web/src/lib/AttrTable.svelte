<script lang="ts">
  // An object's attributes as they are in the file, one row each, with a
  // row to add another.
  import { keepFocus, tableKeys } from "./keys";
  import type { MapObject } from "./mapdoc";

  let {
    object,
    readonly = false,
    onset,
    onadd,
  }: {
    object: MapObject;
    readonly?: boolean;
    /** Changes an attribute; null removes it. */
    onset: (key: string, value: string | null) => void;
    /** Adds an attribute; false when it was refused (the row is kept). */
    onadd: (key: string, value: string) => boolean;
  } = $props();

  let newKey = $state("");
  let newValue = $state("");

  function add() {
    if (onadd(newKey.trim(), newValue.trim())) newKey = newValue = "";
  }
</script>

<table
  use:tableKeys
  class="attrs"
  use:keepFocus={'button[aria-label^="Remove"]'}
>
  <tbody>
    {#each object.view.attrs as [k, v], i (i)}
      <tr>
        <th>{k}</th>
        <td>
          <input
            value={v}
            {readonly}
            aria-label={k}
            onchange={(e) => onset(k, e.currentTarget.value)}
          />
        </td>
        <td>
          {#if !readonly}
            <button
              class="glyph"
              onclick={() => onset(k, null)}
              title="Remove"
              aria-label={`Remove ${k}`}
            >
              ✕
            </button>
          {/if}
        </td>
      </tr>
    {/each}
    {#if !readonly}
      <tr>
        <td>
          <input
            placeholder="attribute"
            bind:value={newKey}
            aria-label="New attribute name"
          />
        </td>
        <td>
          <input
            placeholder="value"
            bind:value={newValue}
            aria-label="New attribute value"
            onkeydown={(e) => e.key === "Enter" && add()}
          />
        </td>
        <td>
          <button class="minor" onclick={add}>Add</button>
        </td>
      </tr>
    {/if}
  </tbody>
</table>

<style>
  .attrs {
    width: 100%;
    border-collapse: collapse;
  }
  th {
    text-align: left;
    font-weight: normal;
    color: var(--muted);
    font-family: ui-monospace, monospace;
    font-size: 12px;
    padding-right: 6px;
    white-space: nowrap;
  }
  input {
    width: 100%;
    box-sizing: border-box;
    padding: 2px 4px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    font-family: ui-monospace, monospace;
    font-size: 12px;
  }
</style>
