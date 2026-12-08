<script lang="ts">
  // The keyboard shortcuts of the view on screen, opened with `?` anywhere
  // outside a field, or from the header. Closing it puts focus back where
  // it was.
  import { inDialog, inField } from "./keys";
  import {
    currentShortcuts,
    useShortcuts,
    type ShortcutGroup,
  } from "./shortcuts.svelte";

  let dialog: HTMLDialogElement | undefined = $state();
  let before: Element | null = null;

  export function open() {
    if (dialog?.open) return;
    before = document.activeElement;
    groups = currentShortcuts().filter((g) => g.keys.length > 0);
    dialog?.showModal();
  }

  function onclose() {
    // The close event comes a moment after the dialog closes; a key
    // pressed since may already have moved focus, which then stays.
    const now = document.activeElement;
    const lost = !now || now === document.body || dialog?.contains(now);
    if (lost && before instanceof HTMLElement && before.isConnected)
      before.focus();
    before = null;
  }

  /** A click beside the dialog, on its backdrop, closes it. */
  function onclick(e: MouseEvent) {
    if (!dialog || e.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    const inside =
      e.clientX >= r.left &&
      e.clientX <= r.right &&
      e.clientY >= r.top &&
      e.clientY <= r.bottom;
    if (!inside) dialog.close();
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key !== "?" || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.defaultPrevented || inField(e) || inDialog(e)) return;
    e.preventDefault();
    open();
  }

  /** Read when the dialog opens, so it shows the keys of the view then. */
  let groups = $state<ShortcutGroup[]>([]);

  useShortcuts(() => [
    {
      title: "Anywhere",
      keys: [
        ["?", "This list"],
        ["Ctrl+K", "Commands, files and arches: search and run"],
        ["/", "Search the files"],
        ["G", "Go to the map, or the page"],
        ["Escape", "Close a dialog or menu"],
      ],
    },
  ]);
</script>

<svelte:window {onkeydown} />

<!-- Escape closes it from the keyboard; a click beside it is for the mouse. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={dialog} aria-labelledby="keys-title" {onclose} {onclick}>
  <div class="body">
    <h2 id="keys-title">Keyboard shortcuts</h2>
    <div class="groups">
      {#each groups as g (g.title)}
        <section>
          <h3>{g.title}</h3>
          <dl>
            {#each g.keys as [k, what] (k)}
              <dt><kbd>{k}</kbd></dt>
              <dd>{what}</dd>
            {/each}
          </dl>
        </section>
      {/each}
    </div>
    <form method="dialog" class="buttons">
      <button>Close</button>
    </form>
  </div>
</dialog>

<style>
  dialog {
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--panel);
    color: var(--text);
    width: min(760px, calc(100vw - 32px));
    /* Never taller than the window: the list scrolls instead. */
    max-height: calc(100vh - 32px);
    overflow: auto;
  }
  .body {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  h2 {
    font-size: 16px;
    margin: 0;
  }
  h3 {
    font-size: 13px;
    margin: 0 0 6px;
  }
  /* Columns that fill independently, each group kept whole, so a long
     group does not leave a gap beside it as grid rows would. */
  .groups {
    columns: 300px 2;
    column-gap: 24px;
  }
  .groups section {
    break-inside: avoid;
    margin-bottom: 12px;
  }
  dl {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 4px 12px;
    margin: 0;
  }
  dt,
  dd {
    margin: 0;
  }
  kbd {
    font-family: inherit;
    font-size: 12px;
    padding: 1px 5px;
    border: 1px solid var(--border);
    border-radius: 3px;
    background: var(--bg);
    white-space: nowrap;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    margin: 0;
  }
</style>
