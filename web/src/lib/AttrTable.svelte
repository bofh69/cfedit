<script lang="ts">
  // An object's attributes as they are in the file, one row each, with a
  // row to add another.
  import { keepFocus, tableKeys } from "./keys";
  import type { MapObject } from "./mapdoc";
  import { loadSchema, valueNames, type TypeSchema } from "./typeschema";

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

  let schema = $state.raw<TypeSchema | null>(null);
  void loadSchema().then(
    (s) => (schema = s),
    () => {}, // Without it, values are shown without names.
  );

  /** What a bit field's value means, if `k` is one. */
  function meaning(k: string, v: string): string | null {
    const f = schema?.fields[k] ?? schema?.fields[k.toLowerCase()];
    if (!f || (f.kind === "move" && !/\d/.test(v))) return null;
    return valueNames(f, v);
  }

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
          {#if meaning(k, v) !== null}
            <div class="means">{meaning(k, v)}</div>
          {/if}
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
  .means {
    color: var(--muted);
    font-size: 11px;
    padding: 0 4px 2px;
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
