<script lang="ts">
  // Find objects on the map by arch, name, type or an attribute, step
  // through them, and replace them or set an attribute on all of them.
  // The editor makes the changes; this panel says what to change. What was
  // searched for is kept while the panel is closed.
  import { tick } from "svelte";
  import type { ArchIndex, ObjectView } from "./api";
  import type { Rect } from "./editor";
  import { FIND_FIELDS, find, type FindField, type Found } from "./find";
  import { listKeys } from "./keys";

  /** What found objects are replaced with. */
  export type ReplaceWith = "brush" | "clipboard" | "nothing";

  let {
    objects,
    index,
    selection,
    readonly = false,
    brushName,
    ongo,
    onflash,
    onclose,
    onopen,
    onreplace,
    onset,
  }: {
    /** The map's objects, or null while there is no map. */
    objects: readonly ObjectView[] | null;
    index: ArchIndex | null;
    /** The map's selection, to find only inside it. */
    selection: Rect | null;
    readonly?: boolean;
    /** What the brush is called, for "replace with the brush". */
    brushName: string | null;
    /** Shows an object found on the map. */
    ongo: (f: Found) => void;
    /** A short message over the map. */
    onflash: (text: string) => void;
    /** Called when the panel is closed, to give the map the keys back. */
    onclose: () => void;
    /** Called as it opens, before it takes the focus. */
    onopen?: () => void;
    /** Replaces the map objects `ids`, with `density` percent of them. */
    onreplace: (ids: Set<number>, by: ReplaceWith, density: number) => void;
    /** Sets (or, for an empty value, takes away) `key` on the objects. */
    onset: (ids: Set<number>, key: string, value: string) => void;
  } = $props();

  let shown = $state(false);
  let field = $state<FindField>("arch");
  let key = $state("");
  let pattern = $state("");
  let inSelection = $state(false);
  let replaceWith = $state<ReplaceWith>("brush");
  let density = $state(100);
  let setKey = $state("");
  let setValue = $state("");
  /** The object found last stepped to; -1 before the first step. */
  let at = -1;
  let input: HTMLInputElement | undefined = $state();

  const found = $derived(
    objects && shown
      ? find(
          objects,
          { field, key, pattern },
          index,
          inSelection ? selection : null,
        )
      : [],
  );
  /** The map objects found (not inventory items): what replace and set change. */
  const foundIds = $derived(
    new Set(
      found.filter((f) => !f.item && f.id !== undefined).map((f) => f.id!),
    ),
  );
  $effect(() => {
    void found;
    at = -1;
  });

  /** Opens the panel and puts the cursor in its search box. */
  export async function open() {
    onopen?.();
    shown = true;
    await tick();
    input?.focus();
    input?.select();
  }

  function close() {
    shown = false;
    onclose();
  }

  /** The next (1) or previous (-1) object found; opens the panel if need be. */
  export function step(by: 1 | -1) {
    if (!shown || !pattern.trim()) {
      void open();
      return;
    }
    if (found.length === 0) {
      onflash("Nothing found.");
      return;
    }
    at =
      (Math.max(-1, Math.min(at, found.length)) + by + found.length) %
      found.length;
    const f = found[at]!;
    ongo(f);
    onflash(`${at + 1} of ${found.length}: ${f.arch} at ${f.x}, ${f.y}`);
  }

  const set = () => onset(foundIds, setKey, setValue);
</script>

{#if shown}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <section
    class="find pane-fill"
    aria-label="Find"
    onkeydown={(e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    }}
  >
    <h3>
      Find
      <button class="glyph close" onclick={close} aria-label="Close Find">
        ✕
      </button>
    </h3>
    <div class="findrow">
      <select bind:value={field} aria-label="Find in">
        {#each FIND_FIELDS as [k, label] (k)}
          <option value={k}>{label}</option>
        {/each}
      </select>
      {#if field === "attribute"}
        <input
          class="key"
          bind:value={key}
          placeholder="key"
          aria-label="Attribute to look in"
        />
      {/if}
      <input
        type="search"
        bind:this={input}
        bind:value={pattern}
        placeholder="text, or a pattern with * and ?"
        aria-label="Find"
        onkeydown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            step(e.shiftKey ? -1 : 1);
          }
        }}
      />
    </div>
    <label class="small">
      <input type="checkbox" bind:checked={inSelection} disabled={!selection} />
      Only in the selection
    </label>
    <p class="small findcount" aria-live="polite">
      {found.length === 0
        ? pattern.trim() || key.trim()
          ? "Nothing found."
          : "Type what to find."
        : `${found.length} found${found.length > foundIds.size ? `, ${found.length - foundIds.size} of them inside other objects` : ""}.`}
      {#if found.length}
        <button onclick={() => step(-1)} title="Shift+F3">Previous</button>
        <button onclick={() => step(1)} title="F3 or Enter">Next</button>
      {/if}
    </p>
    {#if found.length}
      <ul class="found pane-scroll" {@attach listKeys()}>
        {#each found.slice(0, 500) as f, i (i)}
          <li>
            <button
              onclick={() => {
                at = i;
                ongo(f);
              }}
            >
              <span class="where">{f.x}, {f.y}</span>
              {f.arch}{#if f.item}<span class="muted">
                  (inside {objects?.[f.object]?.arch})
                </span>{/if}
            </button>
          </li>
        {/each}
      </ul>
    {/if}
    {#if !readonly && foundIds.size}
      <h4>Replace the {foundIds.size} on the map</h4>
      <div class="findrow">
        <select bind:value={replaceWith} aria-label="Replace with">
          <option value="brush">
            with the brush{brushName ? ` (${brushName})` : ""}
          </option>
          <option value="clipboard">with the clipboard</option>
          <option value="nothing">with nothing (delete)</option>
        </select>
        <label class="small">
          <input
            type="number"
            min="1"
            max="100"
            bind:value={density}
            aria-label="Density in percent"
          />%
        </label>
        <button onclick={() => onreplace(foundIds, replaceWith, density)}>
          Replace
        </button>
      </div>
      <h4>Set an attribute on the {foundIds.size}</h4>
      <div class="findrow">
        <input
          class="key"
          bind:value={setKey}
          placeholder="key"
          aria-label="Attribute to set"
        />
        <input
          bind:value={setValue}
          placeholder="value (empty: take it away)"
          aria-label="Value to set"
          onkeydown={(e) => e.key === "Enter" && set()}
        />
        <button onclick={set}>Set</button>
      </div>
    {/if}
  </section>
{:else}
  <p class="closed">
    <button class="minor" onclick={open}>Find on this map</button>
    <span class="muted">
      (Ctrl+F), by arch, name or any attribute, and replace or set what is
      found.
    </span>
  </p>
{/if}

<style>
  section {
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 8px;
  }
  h3 {
    margin: 0 0 6px;
    font-size: 13px;
    display: flex;
    justify-content: space-between;
  }
  h4 {
    font-size: 12px;
    margin: 8px 0 2px;
  }
  .findrow {
    display: flex;
    gap: 4px;
    align-items: center;
    margin: 4px 0;
  }
  .findrow input:not([type="number"]):not([type="checkbox"]) {
    flex: 1;
    min-width: 0;
  }
  .findrow input.key {
    flex: 0 1 90px;
  }
  .findrow input[type="number"] {
    width: 4em;
  }
  .findcount {
    margin: 4px 0;
    display: flex;
    gap: 6px;
    align-items: center;
    flex-wrap: wrap;
  }
  .found {
    list-style: none;
    margin: 0;
    padding: 0;
    max-height: 160px;
    overflow: auto;
  }
  .found button {
    display: flex;
    gap: 6px;
    width: 100%;
    text-align: left;
    border: 0;
    background: none;
    padding: 2px 6px;
    font-size: 12px;
    color: inherit;
  }
  .found button:hover,
  .found button:focus-visible {
    background: var(--bg);
  }
  .where,
  .muted {
    color: var(--muted);
  }
  .small {
    font-size: 12px;
  }
  .closed {
    margin: 0;
  }
</style>
