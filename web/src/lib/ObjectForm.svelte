<script lang="ts">
  // An object's attributes as a form, from the type schema: the attributes
  // its type uses, with labels, descriptions, and what the arch sets when
  // the object does not.
  import { archDetail, type ArchDetail, type ArchIndex } from "./api";
  import { objectType } from "./exits";
  import type { MapObject } from "./mapdoc";
  import {
    formatMoves,
    isSet,
    loadSchema,
    MOVES,
    parseMoves,
    typeFor,
    type FieldInfo,
    type TypeSchema,
  } from "./typeschema";

  let {
    object,
    index,
    readonly = false,
    definition = false,
    wide = false,
    onset,
  }: {
    object: MapObject;
    index: ArchIndex | null;
    readonly?: boolean;
    /**
     * The object is an arch's own definition (`Object NAME` in an `.arc`
     * file), which inherits nothing.
     */
    definition?: boolean;
    /** Room to show each attribute's description under its label. */
    wide?: boolean;
    /** Sets an attribute on the object, or removes it with `null`. */
    onset: (key: string, value: string | null) => void;
  } = $props();

  let schema = $state.raw<TypeSchema | null>(null);
  let arch = $state.raw<ArchDetail | null>(null);
  let query = $state("");
  let error = $state<string | null>(null);

  void loadSchema().then((s) => (schema = s));
  $effect(() => {
    const name = object.arch;
    arch = null;
    if (definition) return;
    let live = true;
    void archDetail(name).then((d) => {
      if (live) arch = d;
    });
    return () => {
      live = false;
    };
  });

  const own = $derived(new Map(object.view.attrs));
  const inherited = $derived(new Map(arch?.attrs ?? []));
  const value = (k: string) => own.get(k) ?? inherited.get(k);

  const typeNumber = $derived.by(() => {
    const t = own.get("type") ?? inherited.get("type");
    return t !== undefined && /^\d+$/.test(t.trim())
      ? Number(t)
      : objectType(object.view, index);
  });
  const def = $derived(
    schema ? typeFor(schema, typeNumber, (k) => isSet(value(k))) : undefined,
  );

  interface Row {
    key: string;
    label: string;
    text: string;
    field: FieldInfo;
  }
  const rows = $derived.by((): Row[] => {
    if (!schema || !def) return [];
    const q = query.trim().toLowerCase();
    return def.attrs
      .filter(
        ([k, label]) =>
          !q || k.toLowerCase().includes(q) || label.toLowerCase().includes(q),
      )
      .map(([key, label, t]) => ({
        key,
        label,
        text: schema!.texts[t] ?? "",
        field: schema!.fields[key] ?? { kind: "string" },
      }));
  });
  /** Set on this object, set by the arch, and the rest. */
  const setHere = $derived(rows.filter((r) => own.has(r.key)));
  const fromArch = $derived(
    rows.filter((r) => !own.has(r.key) && inherited.has(r.key)),
  );
  const others = $derived(
    rows.filter((r) => !own.has(r.key) && !inherited.has(r.key)),
  );
  /** Attributes on the object that the type's page does not list. */
  const unlisted = $derived(
    def
      ? object.view.attrs.filter(
          ([k]) => !def.attrs.some(([a]) => a === k) && k !== "type",
        )
      : [],
  );

  /** Sets a value; the arch's own value removes the override instead. */
  function set(key: string, v: string | null) {
    error = null;
    if (v !== null && inherited.get(key) === v) v = null;
    if (v === null && !own.has(key)) return;
    onset(key, v);
  }

  function setText(r: Row, raw: string) {
    const v = raw.trim();
    if (v === "") return set(r.key, null);
    if (r.field.kind === "int" && !/^-?\d+$/.test(v)) {
      error = `${r.label} must be a whole number.`;
      return;
    }
    if (
      r.field.kind === "float" &&
      !/^-?(\d+\.?\d*|\.\d+)(e-?\d+)?$/i.test(v)
    ) {
      error = `${r.label} must be a number.`;
      return;
    }
    set(r.key, v);
  }

  function bitsOf(v: string | undefined): number {
    return v && /^\d+$/.test(v.trim()) ? Number(v) : 0;
  }

  function bitNames(r: Row): string {
    const n = bitsOf(value(r.key));
    const names = (r.field.bits ?? []).filter(([b]) => n & b).map(([, s]) => s);
    return names.length ? names.join(", ") : "none";
  }
</script>

{#snippet row(r: Row)}
  {@const v = value(r.key)}
  {@const mine = own.has(r.key)}
  <tr class:mine>
    <th title={wide ? undefined : r.text}>
      <label for={`f-${r.key}`}>{r.label}</label>
      {#if wide && r.text}<span class="desc">{r.text}</span>{/if}
      {#if wide}<code class="key">{r.key}</code>{/if}
    </th>
    <td>
      {#if r.field.kind === "bool"}
        <input
          id={`f-${r.key}`}
          type="checkbox"
          checked={isSet(v)}
          disabled={readonly}
          onchange={(e) => set(r.key, e.currentTarget.checked ? "1" : "0")}
        />
      {:else if r.field.kind === "move"}
        {@const moves = parseMoves(v)}
        <span class="moves" id={`f-${r.key}`}>
          {#each MOVES as m (m)}
            <label>
              <input
                type="checkbox"
                checked={moves.has(m)}
                disabled={readonly}
                onchange={(e) => {
                  const next = new Set(moves);
                  if (e.currentTarget.checked) next.add(m);
                  else next.delete(m);
                  set(r.key, formatMoves(next));
                }}
              />{m.replace("_", " ")}
            </label>
          {/each}
        </span>
      {:else if r.field.kind === "bits"}
        <details class="bits" id={`f-${r.key}`}>
          <summary>{bitNames(r)}</summary>
          {#each r.field.bits ?? [] as [bit, name] (bit)}
            <label>
              <input
                type="checkbox"
                checked={(bitsOf(v) & bit) !== 0}
                disabled={readonly}
                onchange={(e) =>
                  set(
                    r.key,
                    String(
                      e.currentTarget.checked
                        ? bitsOf(v) | bit
                        : bitsOf(v) & ~bit,
                    ),
                  )}
              />{name}
            </label>
          {/each}
        </details>
      {:else}
        <input
          id={`f-${r.key}`}
          value={own.get(r.key) ?? ""}
          placeholder={inherited.get(r.key) ?? ""}
          inputmode={r.field.kind === "string" ? "text" : "decimal"}
          {readonly}
          onchange={(e) => setText(r, e.currentTarget.value)}
        />
      {/if}
    </td>
    <td>
      {#if mine && !readonly}
        <button
          class="link"
          title={inherited.has(r.key)
            ? `Use the arch's value (${inherited.get(r.key)})`
            : "Remove"}
          onclick={() => set(r.key, null)}
        >
          ✕
        </button>
      {/if}
    </td>
  </tr>
{/snippet}

<div class:wide>
  {#if !schema}
    <p class="muted small">Loading the attribute list…</p>
  {:else if def}
    <details class="about">
      <summary>
        <strong>{def.name}</strong>
        <span class="muted">
          type {typeNumber}{object.arch ? ` · ${object.arch}` : ""}
        </span>
      </summary>
      <p class="small">{def.desc}</p>
      {#if arch}<p class="muted small">Arch defined in {arch.source}.</p>{/if}
    </details>
    <input
      type="search"
      class="filter"
      placeholder="Find an attribute"
      aria-label="Find an attribute"
      bind:value={query}
    />
    {#if error}<p class="error small">{error}</p>{/if}
    <table class="form">
      <tbody>
        {#if setHere.length}
          <tr>
            <td colspan="3" class="group">
              {definition ? "Set on this arch" : "Set on this object"}
            </td>
          </tr>
          {#each setHere as r (r.key)}{@render row(r)}{/each}
        {/if}
        {#if fromArch.length}
          <tr><td colspan="3" class="group">From the arch</td></tr>
          {#each fromArch as r (r.key)}{@render row(r)}{/each}
        {/if}
      </tbody>
    </table>
    {#if others.length}
      <details open={query.trim() !== ""}>
        <summary class="group">Other attributes ({others.length})</summary>
        <table class="form">
          <tbody>
            {#each others as r (r.key)}{@render row(r)}{/each}
          </tbody>
        </table>
      </details>
    {/if}
    {#if unlisted.length}
      <p class="muted small">
        Also set, not listed for this type:
        {unlisted.map(([k, v]) => `${k} ${v}`).join(", ")}. Use Raw to change
        them.
      </p>
    {/if}
    <p class="muted tiny">
      {wide ? "" : "Hover over a label for what it does. "}From {schema.source}.
    </p>
  {/if}
</div>

<style>
  .about summary {
    cursor: pointer;
    display: flex;
    gap: 6px;
    align-items: baseline;
    flex-wrap: wrap;
  }
  .filter {
    width: 100%;
    box-sizing: border-box;
    margin: 6px 0;
    padding: 4px 6px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: inherit;
  }
  .form {
    width: 100%;
    border-collapse: collapse;
  }
  .form th {
    text-align: left;
    font-weight: normal;
    padding: 1px 6px 1px 0;
    vertical-align: top;
    width: 45%;
    cursor: help;
  }
  .form th label {
    cursor: help;
  }
  tr.mine th label {
    font-weight: 600;
  }
  .wide .form th {
    width: 50%;
    cursor: default;
    padding-bottom: 6px;
  }
  .wide .form th label {
    cursor: default;
  }
  .desc {
    display: block;
    font-size: 12px;
    color: var(--muted);
    white-space: pre-line;
  }
  .key {
    font-size: 11px;
    color: var(--muted);
  }
  .form td {
    padding: 1px 0;
    vertical-align: top;
  }
  .form input:not([type="checkbox"]) {
    width: 100%;
    box-sizing: border-box;
    padding: 2px 4px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: inherit;
  }
  .group {
    font-size: 12px;
    color: var(--muted);
    padding-top: 6px;
    cursor: pointer;
  }
  .moves,
  .bits {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 8px;
    font-size: 12px;
  }
  .bits {
    display: block;
  }
  .bits summary {
    cursor: pointer;
  }
  .bits label {
    display: inline-block;
    margin-right: 8px;
  }
  .link {
    border: 0;
    background: none;
    cursor: pointer;
    color: var(--muted);
  }
  .muted {
    color: var(--muted);
  }
  .small {
    font-size: 12px;
  }
  .tiny {
    font-size: 11px;
  }
  .error {
    color: #c0392b;
  }
</style>
