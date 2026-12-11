<script lang="ts">
  // Copies a file (from git, or from one of the user's copies) to a new
  // file elsewhere in its repository: a private copy of the new file is
  // started with the same content. For a map, its own relative paths to
  // other maps are written anew from the new folder, and its paths to
  // itself point at the new map. Nothing else changes: the old file stays.
  import { createFile, request, type ArchIndex } from "./api";
  import { MapDocument } from "./mapdoc";
  import { keepLinksAfterMove, movePathProblem } from "./move";
  import { go } from "./route";

  let {
    path,
    text,
    imageUrl,
    index,
    onclose,
  }: {
    /** The file copied. */
    path: string;
    /** Its text; `null` for an image, read from `imageUrl`. */
    text: string | null;
    imageUrl?: string;
    index: ArchIndex | null;
    onclose: () => void;
  } = $props();

  let dialog: HTMLDialogElement | undefined = $state();
  let input: HTMLInputElement | undefined = $state();
  // svelte-ignore state_referenced_locally
  let target = $state(path);
  let busy = $state(false);
  let error = $state<string | null>(null);

  const to = $derived(target.trim());
  const problem = $derived(movePathProblem(path, to));
  const isMap = $derived(text?.startsWith("arch map") === true);
  /** The map's own paths, written anew for the new file. */
  const own = $derived.by(() => {
    if (!isMap || problem || text === null) return null;
    try {
      return keepLinksAfterMove(MapDocument.parse(text), path, to, index);
    } catch {
      return null;
    }
  });

  $effect(() => {
    if (dialog && !dialog.open) {
      dialog.showModal();
      // The new name is what is changed: pick it out.
      const slash = path.lastIndexOf("/") + 1;
      input?.setSelectionRange(slash, path.length);
      input?.focus();
    }
  });

  async function base64Of(url: string): Promise<string> {
    const bytes = new Uint8Array(await (await request(url)).arrayBuffer());
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin);
  }

  async function make(e: SubmitEvent) {
    e.preventDefault();
    if (problem || busy) return;
    busy = true;
    error = null;
    try {
      const id =
        text === null
          ? await createFile(to, { base64: await base64Of(imageUrl!) })
          : await createFile(to, { text: own ? own.doc.toText() : text });
      close();
      go({ kind: "copy", id });
    } catch (err) {
      error = (err as Error).message;
    } finally {
      busy = false;
    }
  }

  function close() {
    dialog?.close();
    onclose();
  }
</script>

<dialog
  class="duplicate"
  bind:this={dialog}
  oncancel={(e) => {
    e.preventDefault();
    if (!busy) close();
  }}
  aria-labelledby="duplicate-title"
>
  <h2 id="duplicate-title">Copy {path} to a new file</h2>
  <form onsubmit={make}>
    <label class="path">
      New path
      <input
        id="duplicate-path"
        bind:this={input}
        bind:value={target}
        disabled={busy}
        spellcheck="false"
        autocomplete="off"
      />
    </label>
    {#if problem && to !== path}
      <p class="note">{problem}</p>
    {/if}
    <p class="muted small">
      A private copy of the new file is started with the same content, for you
      to change and submit. <code>{path}</code> stays as it is.
    </p>
    {#if own?.fixed.length}
      <p>
        {own.fixed.length === 1
          ? "A path on this map is written anew for the new map's folder:"
          : `${own.fixed.length} paths on this map are written anew for the new map's folder:`}
      </p>
      <ul class="paths">
        {#each own.fixed as f, i (i)}
          <li>
            {f.arch === "map" ? f.attr : `${f.arch} at ${f.x}, ${f.y}`}:
            <code>{f.from}</code> → <code>{f.to}</code>
          </li>
        {/each}
      </ul>
    {/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    <div class="buttons">
      <button type="button" disabled={busy} onclick={close}>Cancel</button>
      <button class="primary" type="submit" disabled={busy || problem !== null}>
        {busy ? "Copying…" : "Make the new file"}
      </button>
    </div>
  </form>
</dialog>

<style>
  dialog.duplicate {
    width: min(560px, 90vw);
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--panel);
    color: inherit;
  }
  dialog.duplicate::backdrop {
    background: rgba(0, 0, 0, 0.2);
  }
  h2 {
    margin: 0 0 8px;
    font-size: 16px;
    overflow-wrap: anywhere;
  }
  label.path {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  #duplicate-path {
    font-family: ui-monospace, monospace;
  }
  ul.paths {
    max-height: 30vh;
    overflow: auto;
    font-size: 13px;
  }
  .note {
    color: var(--note-text);
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 12px;
  }
</style>
