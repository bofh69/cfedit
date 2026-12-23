<script lang="ts">
  // The settings of a random map (the message of an exit to `/!`), as a
  // form. Saving writes them back as `key value` lines; lines that are not
  // settings are kept as they are.
  import { badValue, RANDOM_SETTINGS, randomMapProblems } from "./checks";
  import type { ArchIndex } from "./api";
  import { randomSettings } from "./exits";
  import {
    RANDOM_CHOICES,
    RANDOM_GROUPS,
    formatRandomSettings,
    styleChoices,
    updateSettings,
  } from "./randommap";

  let {
    msg,
    styles,
    readonly = false,
    path = "",
    index = null,
    onsave,
  }: {
    /** The random map's message, with its settings. */
    msg: string | undefined;
    /** The random map styles, relative to `maps/styles`; unknown when null. */
    styles: ReadonlySet<string> | null;
    readonly?: boolean;
    /** The map's own path, to resolve the map paths of settings. */
    path?: string;
    /** The arch repository, to check the final exit's archetype; optional. */
    index?: ArchIndex | null;
    /** Saves the message with the settings given. */
    onsave: (msg: string) => void;
  } = $props();

  let dialog: HTMLDialogElement | undefined = $state();
  let before: Element | null = null;
  /** Every `key value` line, in order, as the form has them. */
  let pairs = $state<[string, string][]>([]);

  const text = $derived(formatRandomSettings(pairs));
  const problems = $derived(
    randomMapProblems(text, {
      path,
      exists: () => undefined,
      styles,
      index,
    }).problems,
  );
  /** The lines that are not settings the server reads. */
  const others = $derived(pairs.filter(([k]) => !(k in RANDOM_SETTINGS)));

  /** The value of a setting: its first line, or "" when it has none. */
  function valueOf(key: string): string {
    return pairs.find(([k]) => k === key)?.[1] ?? "";
  }

  /** Why the value of a number setting is not a number, or null. */
  function errorOf(key: string): string | null {
    const kind = RANDOM_SETTINGS[key];
    const v = valueOf(key);
    if ((kind !== "int" && kind !== "float") || v === "") return null;
    return badValue(kind, v);
  }

  const anyError = $derived(
    RANDOM_GROUPS.some((g) => g.settings.some((s) => errorOf(s.key) !== null)),
  );

  function set(key: string, value: string) {
    pairs = updateSettings(pairs, key, value);
  }

  /** The styles a style setting can take: random, then the names found. */
  function styleOptions(key: string): string[] {
    const names = styles ? styleChoices(key, styles) : [];
    const v = valueOf(key);
    const all = v !== "" && !names.includes(v) ? [...names, v] : names;
    return ["", ...all];
  }

  export function open() {
    if (dialog?.open) return;
    before = document.activeElement;
    pairs = randomSettings(msg);
    dialog?.showModal();
  }

  function save() {
    if (readonly || anyError) return;
    onsave(text);
    dialog?.close();
  }

  function onclose() {
    const now = document.activeElement;
    const lost = !now || now === document.body || dialog?.contains(now);
    if (lost && before instanceof HTMLElement && before.isConnected)
      before.focus();
    before = null;
  }
</script>

<dialog
  class="random-map"
  bind:this={dialog}
  {onclose}
  aria-labelledby="random-map-title"
>
  <div class="body">
    <h2 id="random-map-title">Random map settings</h2>

    {#if problems.length > 0}
      <ul class="problems" aria-label="Problems with the settings">
        {#each problems as [level, message]}
          <li class={level}>
            <strong>{level === "error" ? "Error" : "Warning"}:</strong>
            {message}.
          </li>
        {/each}
      </ul>
    {/if}

    <div class="groups">
      {#each RANDOM_GROUPS as group}
        <fieldset>
          <legend>{group.label}</legend>
          <p class="muted small">{group.help}</p>
          {#each group.settings as s}
            {const id = $derived(`random-map-${s.key}`)}
            {const kind = $derived(RANDOM_SETTINGS[s.key])}
            {const err = $derived(errorOf(s.key))}
            <div class="field">
              <label for={id}>{s.label}</label>
              {#if RANDOM_CHOICES[s.key]}
                <select
                  {id}
                  disabled={readonly}
                  aria-describedby="{id}-help"
                  value={valueOf(s.key)}
                  onchange={(e) => set(s.key, e.currentTarget.value)}
                >
                  {#each RANDOM_CHOICES[s.key] as [v, label]}
                    <option value={v}>{label}</option>
                  {/each}
                </select>
              {:else if kind === "style" && styles}
                <select
                  {id}
                  disabled={readonly}
                  aria-describedby="{id}-help"
                  value={valueOf(s.key)}
                  onchange={(e) => set(s.key, e.currentTarget.value)}
                >
                  {#each styleOptions(s.key) as name}
                    <option value={name}>{name || "Random"}</option>
                  {/each}
                </select>
              {:else}
                <input
                  {id}
                  type="text"
                  inputmode={kind === "int" || kind === "float"
                    ? "decimal"
                    : undefined}
                  disabled={readonly}
                  value={valueOf(s.key)}
                  aria-describedby={err
                    ? `${id}-help ${id}-error`
                    : `${id}-help`}
                  aria-invalid={err ? "true" : undefined}
                  onchange={(e) => set(s.key, e.currentTarget.value)}
                />
              {/if}
              <span class="help small muted" id="{id}-help">{s.help}</span>
              {#if err}
                <span class="bad small" id="{id}-error">
                  {s.label}
                  {err}.
                </span>
              {/if}
            </div>
          {/each}
        </fieldset>
      {/each}

      {#if others.length > 0}
        <fieldset>
          <legend>Other lines</legend>
          <p class="muted small">
            These are not settings the server reads. They are kept as they are.
          </p>
          <ul class="others">
            {#each others as [k, v]}
              <li><code>{k} {v}</code></li>
            {/each}
          </ul>
        </fieldset>
      {/if}
    </div>

    <div class="buttons">
      {#if readonly}
        <button onclick={() => dialog?.close()}>Close</button>
      {:else}
        <button onclick={() => dialog?.close()}>Cancel</button>
        <button class="primary" disabled={anyError} onclick={save}>
          Save
        </button>
      {/if}
    </div>
  </div>
</dialog>

<style>
  dialog {
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--panel);
    color: var(--text);
    width: min(640px, calc(100vw - 32px));
    max-height: min(760px, calc(100vh - 32px));
  }
  .body {
    display: flex;
    flex-direction: column;
    gap: 8px;
    max-height: inherit;
  }
  h2 {
    font-size: 16px;
    margin: 0;
  }
  .groups {
    overflow: auto;
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-height: 0;
  }
  fieldset {
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 8px 12px;
  }
  legend {
    font-weight: 600;
    padding: 0 4px;
  }
  .field {
    display: grid;
    grid-template-columns: minmax(120px, 1fr) minmax(160px, 2fr);
    gap: 2px 8px;
    align-items: center;
    margin: 6px 0;
  }
  .field label {
    grid-column: 1;
  }
  .field input,
  .field select {
    grid-column: 2;
    min-width: 0;
  }
  .help,
  .bad {
    grid-column: 2;
  }
  .help {
    margin: 0;
  }
  .bad {
    color: var(--danger, #c33);
  }
  .problems {
    margin: 0;
    padding-left: 18px;
    max-height: 7em;
    overflow: auto;
  }
  .problems .error {
    color: var(--danger, #c33);
  }
  .problems .warning {
    color: var(--warning, #a60);
  }
  .others {
    margin: 0;
    padding-left: 18px;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  .muted {
    color: var(--muted);
  }
  .small {
    font-size: 12px;
  }
  dialog::backdrop {
    background: rgba(0, 0, 0, 0.2);
  }
</style>
