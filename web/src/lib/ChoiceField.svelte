<script lang="ts">
  // A field whose value names something that must exist: a face, an
  // animation or an arch. A dropdown offers the ones in the same folder;
  // "Other…" types any name (with suggestions from all of them). A value
  // that names nothing known is marked.
  import { tick } from "svelte";
  import FacePreview from "./FacePreview.svelte";
  import { settle } from "./keys";
  import type { ArchIndex } from "./api";

  let {
    id,
    value,
    inherited,
    near,
    all,
    what,
    face,
    index,
    readonly = false,
    sheet = false,
    nearLabel = "In this folder",
    onchange,
  }: {
    id: string;
    /** The value set here, if any. */
    value: string | undefined;
    /** The value used when none is set here (from the arch). */
    inherited?: string;
    /** The choices in the same folder, offered in the dropdown. */
    near: string[];
    /** Every valid name, for checking and for typing another one. */
    all: ReadonlySet<string> | null;
    /** What the names are, for messages: "face", "animation", "arch". */
    what: string;
    /** The face to show beside the field, if any. */
    face?: string;
    index: ArchIndex | null;
    readonly?: boolean;
    /** The face is a wide sprite sheet: show it on a line of its own. */
    sheet?: boolean;
    /** What the offered choices are. */
    nearLabel?: string;
    /** The new value, or `null` to remove it. */
    onchange: (v: string | null) => void;
  } = $props();

  const OTHER = "\u0000other";
  /** Typing a name instead of choosing one. */
  let typing = $state(false);
  const listId = $derived(`${id}-all`);
  const shown = $derived(value ?? inherited);
  const unknown = $derived(
    shown !== undefined && shown !== "" && all !== null && !all.has(shown),
  );
  const offTheList = $derived(
    value !== undefined && value !== "" && !near.includes(value),
  );
  /** Too many to list: big sets are suggested as you type. */
  const suggestions = $derived(
    all && typing ? [...all].sort().slice(0, 5000) : [],
  );

  function choose(el: HTMLSelectElement) {
    const v = el.value;
    if (v === OTHER) {
      // Passed while stepping through with the keys, and then left: keep
      // the value there was.
      if (document.activeElement !== el) {
        el.value = value ?? "";
        return;
      }
      typing = true;
      // The dropdown is swapped for a text field: carry focus over to it.
      void tick().then(() => document.getElementById(id)?.focus());
      return;
    }
    onchange(v === "" ? null : v);
  }
</script>

<span class="choice">
  {#if typing || near.length === 0}
    <input
      {id}
      list={listId}
      value={value ?? ""}
      placeholder={inherited ?? ""}
      {readonly}
      class:invalid={unknown}
      aria-invalid={unknown}
      onfocus={() => (typing = true)}
      onchange={(e) => {
        const v = e.currentTarget.value.trim();
        onchange(v === "" ? null : v);
      }}
    />
    <datalist id={listId}>
      {#each suggestions as n (n)}<option value={n}></option>{/each}
    </datalist>
    {#if near.length && !readonly}
      <button
        type="button"
        class="link"
        title={`Choose from the ${what}s in this folder`}
        aria-label={`Choose from the ${what}s in this folder`}
        onclick={() => {
          typing = false;
          void tick().then(() => document.getElementById(id)?.focus());
        }}
      >
        ▾
      </button>
    {/if}
  {:else}
    <select
      {id}
      value={value ?? ""}
      disabled={readonly}
      class:invalid={unknown}
      aria-invalid={unknown}
      use:settle
      onchange={(e) => choose(e.currentTarget)}
    >
      <option value="">
        {inherited !== undefined ? `${inherited} (from the arch)` : "none"}
      </option>
      {#if offTheList}
        <option {value}>
          {value}{unknown ? " (not found)" : " (elsewhere)"}
        </option>
      {/if}
      <optgroup label={nearLabel}>
        {#each near as n (n)}<option value={n}>{n}</option>{/each}
      </optgroup>
      <option value={OTHER}>Other…</option>
    </select>
  {/if}
  {#if face && !unknown && !sheet}
    <FacePreview {face} {index} size={24} fit caption={false} />
  {/if}
</span>
{#if face && !unknown && sheet}
  <FacePreview {face} {index} size={24} width={160} fit caption={false} />
{/if}
{#if unknown}
  <span class="warn" role="note">No {what} is called “{shown}”.</span>
{/if}

<style>
  .choice {
    display: flex;
    gap: 4px;
    align-items: center;
    min-width: 0;
  }
  input,
  select {
    flex: 1;
    min-width: 0;
    box-sizing: border-box;
    padding: 2px 4px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: inherit;
    font: inherit;
  }
  .invalid {
    border-color: #c0392b;
    outline: 1px solid #c0392b;
  }
  .warn {
    display: block;
    font-size: 11px;
    color: #c0392b;
  }
  .link {
    border: 0;
    background: none;
    cursor: pointer;
    color: var(--accent);
    padding: 0 2px;
  }
</style>
