<script lang="ts" module>
  // Counts the tables, so each one's problem ids are unique.
  let tables = 0;
</script>

<script lang="ts">
  // An object's attributes as they are in the file, one row each, with a
  // row to add another. The arch's values the object does not change can
  // be listed too, and each value is checked against its type.
  import { badValue, outOfRange } from "./checks";
  import { keepFocus, tableKeys } from "./keys";
  import type { MapObject } from "./mapdoc";
  import { loadString, saveString } from "./storage";
  import {
    loadSchema,
    valueNames,
    type FieldInfo,
    type TypeSchema,
  } from "./typeschema";

  let {
    object,
    readonly = false,
    inherited,
    onset,
    onadd,
  }: {
    object: MapObject;
    readonly?: boolean;
    /** The arch's attributes, which the object inherits. */
    inherited?: [string, string][];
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

  // Ids for the problem texts, unique for each table on the page.
  const id = `attr-${++tables}`;

  /** What the type schema says about attribute `k`, if anything. */
  function fieldOf(k: string): FieldInfo | undefined {
    return schema?.fields[k] ?? schema?.fields[k.toLowerCase()];
  }

  /** What a bit field's value means, if `k` is one. */
  function meaning(k: string, v: string): string | null {
    const f = fieldOf(k);
    if (!f || (f.kind === "move" && !/\d/.test(v))) return null;
    return valueNames(f, v);
  }

  /** Why `v` is not right for attribute `k`, or null when it is. */
  function problemOf(k: string, v: string): string | null {
    const f = fieldOf(k);
    if (!f) return null;
    const why = badValue(f.kind, v, f.bits);
    if (why) return `“${v}” ${why}.`;
    const range = outOfRange(v, f.range);
    return range ? `“${v}” ${range}.` : null;
  }

  // The server reads keys without regard to case, so they are compared
  // in lower case.
  const archValue = $derived.by(() => {
    const m = new Map<string, string>();
    for (const [k, v] of inherited ?? []) {
      const key = k.toLowerCase();
      if (!m.has(key)) m.set(key, v);
    }
    return m;
  });
  /** The arch's attributes that the object does not override. */
  const inheritedRows = $derived.by(() => {
    const own = new Set(object.view.attrs.map(([k]) => k.toLowerCase()));
    return (inherited ?? []).filter(([k]) => !own.has(k.toLowerCase()));
  });
  let showInherited = $state(
    loadString("crossfire-creator.rawInherited") === "1",
  );
  $effect(() =>
    saveString("crossfire-creator.rawInherited", showInherited ? "1" : "0"),
  );

  let newKey = $state("");
  let newValue = $state("");

  function add() {
    if (onadd(newKey.trim(), newValue.trim())) newKey = newValue = "";
  }
</script>

<table
  {@attach tableKeys}
  class="attrs"
  {@attach keepFocus('button[aria-label^="Remove"]')}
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
            aria-invalid={problemOf(k, v) ? "true" : undefined}
            aria-describedby={problemOf(k, v) ? `${id}-${i}` : undefined}
            onchange={(e) => onset(k, e.currentTarget.value)}
          />
          {#if meaning(k, v) !== null}
            <div class="means">{meaning(k, v)}</div>
          {/if}
          {#if problemOf(k, v)}
            <div class="bad" id={`${id}-${i}`}>{problemOf(k, v)}</div>
          {/if}
          {#if archValue.has(k.toLowerCase()) && archValue.get(k.toLowerCase()) !== v}
            <div class="means">arch: {archValue.get(k.toLowerCase())}</div>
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
    {#if inherited && !readonly}
      <tr>
        <td colspan="3">
          <button
            class="minor"
            aria-expanded={showInherited}
            onclick={() => (showInherited = !showInherited)}
          >
            {showInherited
              ? "Hide the arch's values"
              : `Show the arch's values (${inheritedRows.length})`}
          </button>
        </td>
      </tr>
      {#if showInherited}
        {#each inheritedRows as [k, v], i (i)}
          <tr class="inherited">
            <th>{k}</th>
            <td class="arch-value">{v}</td>
            <td>
              <button
                class="glyph"
                onclick={() => onset(k, v)}
                title={`Override ${k}`}
                aria-label={`Override ${k}`}
              >
                ✎
              </button>
            </td>
          </tr>
        {/each}
      {/if}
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
    font-family: var(--font-mono);
    font-size: 12px;
    padding-right: 6px;
    white-space: nowrap;
  }
  .means {
    color: var(--muted);
    font-size: 11px;
    padding: 0 4px 2px;
  }
  .bad {
    color: var(--error, #cf222e);
    font-size: 11px;
    padding: 0 4px 2px;
  }
  .arch-value {
    color: var(--muted);
    font-family: var(--font-mono);
    font-size: 12px;
    word-break: break-all;
  }
  input {
    width: 100%;
    box-sizing: border-box;
    padding: 2px 4px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    font-family: var(--font-mono);
    font-size: 12px;
  }
  input[aria-invalid="true"] {
    border-color: var(--error, #cf222e);
  }
</style>
