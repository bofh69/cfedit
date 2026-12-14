<script lang="ts">
  // Talking to an NPC on a map: its dialogue, from the `.msg` file its
  // `event_say` names or from its message, in the dialogue tester.
  import DialogueTester from "./DialogueTester.svelte";
  import { fileText } from "./api";
  import { formatRoute } from "./route";
  import type { DialogueOf, TalkSource } from "./talk";

  let { dialogue, npc }: { dialogue: DialogueOf; npc: string } = $props();

  let dialog: HTMLDialogElement | undefined = $state();
  let before: Element | null = null;
  let source = $state.raw<TalkSource | null>(null);
  let error = $state<string | null>(null);

  export async function open() {
    if (dialog?.open) return;
    before = document.activeElement;
    error = null;
    source = null;
    dialog?.showModal();
    const d = dialogue;
    if (d.kind === "file") {
      try {
        source = { kind: "json", text: await fileText(d.path), path: d.path };
      } catch (e) {
        error = `${d.path} cannot be read: ${(e as Error).message}`;
      }
    } else source = d;
  }

  function onclose() {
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
</script>

<dialog bind:this={dialog} aria-label={`Talk to ${npc}`} {onclose} {onclick}>
  <div class="body">
    <h2>Talk to {npc}</h2>
    <p class="small muted">
      {#if dialogue.kind === "file"}
        Its dialogue is
        <a href={formatRoute({ kind: "file", path: dialogue.path })}>
          {dialogue.path}
        </a>.
      {:else if dialogue.kind === "json"}
        Its dialogue is in its message.
      {:else}
        It answers with the @match lines of its message.
      {/if}
    </p>
    {#if error}
      <p class="error" role="alert">{error}</p>
    {:else if source}
      <DialogueTester {source} {npc} />
    {/if}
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
    width: min(560px, calc(100vw - 32px));
    height: min(720px, calc(100vh - 32px));
  }
  .body {
    height: 100%;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .body :global(.pane-fill) {
    flex: 1 1 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .body :global(.pane-scroll) {
    flex: 1 1 0;
    min-height: 6em;
    overflow: auto;
  }
  h2 {
    font-size: 16px;
    margin: 0;
  }
  p {
    margin: 0;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
  }
</style>
