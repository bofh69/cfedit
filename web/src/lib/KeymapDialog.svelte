<script lang="ts">
  // The user's own keys for the map editor: a preset (such as Gridarta's
  // keys), and keys bound to each action one by one. They are kept with
  // the user's settings, so they follow them to any browser.
  import {
    BINDABLE,
    PRESETS,
    chordOf,
    chordsByAction,
    presetOf,
    type Keymap,
  } from "./keymap";
  import { mapKeymap, setMapKeymap } from "./usersettings.svelte";

  let dialog: HTMLDialogElement | undefined = $state();
  /** The action waiting for a key to be pressed, if any. */
  let capturing = $state<string | null>(null);

  const keys = $derived(mapKeymap());
  const byAction = $derived(chordsByAction(keys));
  const preset = $derived(presetOf(keys) ?? "custom");

  export function open() {
    capturing = null;
    dialog?.showModal();
  }

  function usePreset(id: string) {
    const p = PRESETS.find((p) => p.id === id);
    if (p) setMapKeymap({ ...p.keys });
  }

  function unbind(chord: string) {
    const next: Keymap = { ...keys };
    delete next[chord];
    setMapKeymap(next);
  }

  /**
   * While waiting for a key, the next one pressed is bound, wherever the
   * focus is (the button pressed to add it is gone by then).
   */
  function onkeydown(e: KeyboardEvent) {
    if (!capturing || !dialog?.open) return;
    // Tab keeps moving the focus, so the dialog can still be left.
    if (e.key === "Tab") return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") {
      capturing = null;
      return;
    }
    const chord = chordOf(e);
    if (!chord) return; // a modifier alone: wait for the key
    setMapKeymap({ ...keys, [chord]: capturing });
    capturing = null;
  }
</script>

<svelte:window onkeydowncapture={onkeydown} />

<!-- Escape while waiting for a key stops waiting rather than closing. -->
<dialog
  bind:this={dialog}
  aria-labelledby="keymap-title"
  oncancel={(e) => {
    if (capturing) {
      e.preventDefault();
      capturing = null;
    }
  }}
>
  <div class="body">
    <h2 id="keymap-title">Map editor keys</h2>
    <p class="muted">
      Keys you bind here do what you choose in the map editor, before what they
      do built in; all other keys keep working as the <kbd>?</kbd> list shows.
    </p>
    <label class="preset">
      Preset
      <select
        value={preset}
        onchange={(e) => usePreset((e.target as HTMLSelectElement).value)}
      >
        {#each PRESETS as p (p.id)}
          <option value={p.id}>{p.label}</option>
        {/each}
        {#if preset === "custom"}
          <option value="custom">Your own</option>
        {/if}
      </select>
    </label>
    <table>
      <thead>
        <tr><th>Action</th><th>Your keys</th><th></th></tr>
      </thead>
      <tbody>
        {#each BINDABLE as b (b.id)}
          <tr>
            <td>{b.label}</td>
            <td class="chords">
              {#each byAction.get(b.id) ?? [] as chord (chord)}
                <span class="chord">
                  <kbd>{chord}</kbd>
                  <button
                    class="flat"
                    aria-label={`Remove ${chord} from ${b.label}`}
                    onclick={() => unbind(chord)}
                  >
                    ×
                  </button>
                </span>
              {/each}
            </td>
            <td>
              {#if capturing === b.id}
                <button class="waiting" onclick={() => (capturing = null)}>
                  Press a key…
                </button>
              {:else}
                <button
                  aria-label={`Add a key for ${b.label}`}
                  onclick={() => (capturing = b.id)}
                >
                  Add key
                </button>
              {/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
    <form method="dialog" class="buttons">
      <button class="primary">Close</button>
    </form>
  </div>
</dialog>

<style>
  dialog {
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--panel);
    color: var(--text);
    width: min(620px, calc(100vw - 32px));
    max-height: calc(100vh - 32px);
    overflow: auto;
  }
  .body {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  h2 {
    font-size: 16px;
    margin: 0;
  }
  p {
    margin: 0;
  }
  .muted {
    color: var(--muted);
  }
  .preset {
    display: flex;
    gap: 8px;
    align-items: center;
  }
  table {
    border-collapse: collapse;
    width: 100%;
  }
  th {
    text-align: left;
    font-weight: 600;
    font-size: 12px;
    color: var(--muted);
  }
  td,
  th {
    padding: 3px 6px;
    border-bottom: 1px solid var(--border);
  }
  .chords {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .chord {
    white-space: nowrap;
  }
  kbd {
    font-family: inherit;
    font-size: 12px;
    padding: 1px 5px;
    border: 1px solid var(--border);
    border-radius: 3px;
    background: var(--bg);
  }
  .flat {
    border: none;
    background: none;
    padding: 0 3px;
    cursor: pointer;
    color: var(--muted);
  }
  .waiting {
    font-style: italic;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    margin: 0;
  }
</style>
