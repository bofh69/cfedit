<script lang="ts">
  // Offers to fix exits on other maps that lead to tiles of a map whose
  // tiles moved or went (it shrank): each map's exits are fixed in the
  // user's copy of it, started if there is none.
  import {
    copyDetail,
    copyText,
    saveCopy,
    startCopy,
    type ArchIndex,
  } from "./api";
  import { fixExitsInto, type ExitFix, type TileMove } from "./exitfix";
  import { MapDocument } from "./mapdoc";

  let {
    path,
    move,
    fixes,
    index,
    onclose,
  }: {
    /** The map whose tiles moved. */
    path: string;
    move: TileMove;
    /** The exits to fix, by the map they are on. */
    fixes: Map<string, ExitFix[]>;
    index: ArchIndex | null;
    /** Called when done, with what happened, or nothing when left alone. */
    onclose: (report: string | null) => void;
  } = $props();

  let dialog: HTMLDialogElement | undefined = $state();
  // svelte-ignore state_referenced_locally
  let chosen = $state(new Set(fixes.keys()));
  let busy = $state(false);
  let failures = $state<string[]>([]);
  const count = $derived(
    [...fixes.values()].reduce((n, list) => n + list.length, 0),
  );

  $effect(() => {
    if (dialog && !dialog.open) dialog.showModal();
  });

  function toggle(file: string, on: boolean) {
    const next = new Set(chosen);
    if (on) next.add(file);
    else next.delete(file);
    chosen = next;
  }

  /** Fixes the exits on map `file` in the user's copy; how many it fixed. */
  async function fixFile(file: string): Promise<number> {
    const { id } = await startCopy(file);
    const detail = await copyDetail(id);
    if (!detail.can_edit) throw new Error("you may not edit it");
    if (detail.state !== "open") throw new Error("its copy is in review");
    const doc = MapDocument.parse(await copyText(id));
    const { doc: next, fixed } = fixExitsInto(doc, file, path, move, index);
    if (fixed.length === 0) return 0;
    await saveCopy(
      id,
      detail.current?.number ?? 0,
      next.toText(),
      `Exits into ${path} follow its tiles`,
    );
    return fixed.length;
  }

  async function apply() {
    busy = true;
    failures = [];
    let exits = 0;
    let maps = 0;
    for (const file of fixes.keys()) {
      if (!chosen.has(file)) continue;
      try {
        const n = await fixFile(file);
        exits += n;
        if (n) maps++;
      } catch (e) {
        failures = [...failures, `${file}: ${(e as Error).message}`];
      }
    }
    busy = false;
    const report = `Fixed ${exits} exit${exits === 1 ? "" : "s"} in your cop${maps === 1 ? "y" : "ies"} of ${maps} map${maps === 1 ? "" : "s"}.`;
    // Stay open to show what failed.
    if (failures.length) failures = [report, ...failures];
    else close(report);
  }

  function close(report: string | null) {
    dialog?.close();
    onclose(report);
  }
</script>

<dialog
  class="exitfix"
  bind:this={dialog}
  oncancel={(e) => {
    e.preventDefault();
    if (!busy) close(null);
  }}
  aria-labelledby="exitfix-title"
>
  <h2 id="exitfix-title">Fix exits that lead here?</h2>
  <p>
    The map's tiles moved, so {count} exit{count === 1 ? "" : "s"} on
    {fixes.size} other map{fixes.size === 1 ? "" : "s"} now lead{count === 1
      ? "s"
      : ""} to the wrong tile. They can be fixed in your copies of those maps (started
    where you have none), saved now. Undoing the shrink here does not undo them.
  </p>
  <ul class="files">
    {#each [...fixes] as [file, list] (file)}
      <li>
        <label>
          <input
            type="checkbox"
            checked={chosen.has(file)}
            disabled={busy}
            onchange={(e) => toggle(file, e.currentTarget.checked)}
          />
          {file}
        </label>
        <ul>
          {#each list as f, i (i)}
            <li>
              {f.arch} at {f.x}, {f.y}: {f.from.x}, {f.from.y} → {f.to.x},
              {f.to.y}{#if f.clamped}
                <span class="cut">
                  (its tile was cut off; the nearest one kept)
                </span>{/if}
            </li>
          {/each}
        </ul>
      </li>
    {/each}
  </ul>
  {#if failures.length}
    <ul class="failures" role="alert">
      {#each failures as f, i (i)}<li>{f}</li>{/each}
    </ul>
  {/if}
  <div class="buttons">
    {#if failures.length}
      <button class="primary" onclick={() => close(failures[0] ?? null)}>
        Close
      </button>
    {:else}
      <button disabled={busy} onclick={() => close(null)}>Not now</button>
      <button
        class="primary"
        disabled={busy || chosen.size === 0}
        onclick={apply}
      >
        {busy ? "Fixing…" : "Fix them in my copies"}
      </button>
    {/if}
  </div>
</dialog>

<style>
  dialog.exitfix {
    max-width: 520px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--panel);
    color: inherit;
  }
  dialog.exitfix::backdrop {
    background: rgba(0, 0, 0, 0.2);
  }
  h2 {
    margin: 0 0 8px;
    font-size: 16px;
  }
  ul.files {
    max-height: 40vh;
    overflow: auto;
    padding-left: 0;
    list-style: none;
  }
  ul.files ul {
    margin: 2px 0 8px;
    padding-left: 28px;
    font-size: 13px;
  }
  .cut,
  .failures {
    color: var(--note-text);
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 12px;
  }
</style>
