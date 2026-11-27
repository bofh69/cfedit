<script lang="ts">
  // The keyboard shortcuts, opened with `?` anywhere outside a field, or
  // from the header. Closing it puts focus back where it was.
  import { inDialog, inField } from "./keys";

  let dialog: HTMLDialogElement | undefined = $state();
  let before: Element | null = null;

  export function open() {
    if (dialog?.open) return;
    before = document.activeElement;
    dialog?.showModal();
  }

  function onclose() {
    if (before instanceof HTMLElement && before.isConnected) before.focus();
    before = null;
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key !== "?" || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.defaultPrevented || inField(e) || inDialog(e)) return;
    e.preventDefault();
    open();
  }

  const GROUPS: { title: string; keys: [string, string][] }[] = [
    {
      title: "Anywhere",
      keys: [
        ["?", "This list"],
        ["Ctrl+S", "Save the copy"],
        ["Escape", "Close a dialog or menu"],
      ],
    },
    {
      title: "Map editor: tools",
      keys: [
        ["S", "Select"],
        ["W", "Wand"],
        ["M", "Move"],
        ["B", "Paint"],
        ["L", "Line"],
        ["R", "Rectangle"],
        ["E", "Erase"],
        ["F", "Fill"],
        ["I", "Pick"],
      ],
    },
    {
      title: "Map editor: the cursor",
      keys: [
        ["Tab", "Focus the map"],
        ["Arrows", "Move the cursor; with Select, the selection follows"],
        ["Shift+arrows", "Grow the selection (Select)"],
        ["Ctrl+arrows", "Move the cursor to the map's edge"],
        ["Space", "The mouse button: hold it and use the arrows to drag"],
        ["Enter", "Click at the cursor; with Select, follow an exit"],
        ["Shift+Space, Ctrl+Space", "Press with Shift or Ctrl held"],
        ["+  -", "Zoom in and out"],
      ],
    },
    {
      title: "Map editor: editing",
      keys: [
        ["Ctrl+Z", "Undo"],
        ["Ctrl+Y, Ctrl+Shift+Z", "Redo"],
        ["Ctrl+C, Ctrl+X, Ctrl+V", "Copy, cut and paste"],
        ["Delete", "Remove what is selected"],
        ["Arrows (Move)", "Move what is selected"],
        ["Shift+F", "Fill from the cursor, or every area of the selection"],
        ["Escape", "Select nothing"],
      ],
    },
    {
      title: "Map viewer",
      keys: [
        ["Arrows", "Scroll (Shift: faster)"],
        ["+  -", "Zoom in and out"],
      ],
    },
  ];
</script>

<svelte:window {onkeydown} />

<dialog bind:this={dialog} aria-labelledby="keys-title" {onclose}>
  <div class="body">
    <h2 id="keys-title">Keyboard shortcuts</h2>
    <div class="groups">
      {#each GROUPS as g (g.title)}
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
    width: min(720px, calc(100vw - 32px));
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
  .groups {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
    gap: 12px 24px;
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
