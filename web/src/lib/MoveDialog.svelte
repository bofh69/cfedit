<script lang="ts">
  // Moves (renames) a copy to another path in its repository. For a map,
  // its own paths to other maps are written anew from its new folder, and
  // the paths on other maps that lead to it are pointed at its new path
  // in the user's copies of those maps (started where there is none), as
  // after a shrink.
  import {
    copyDetail,
    copyText,
    linksInto,
    moveCopy,
    saveCopy,
    startCopy,
    type ArchIndex,
    type CopyDetail,
    type LinkInto,
  } from "./api";
  import { MapDocument } from "./mapdoc";
  import {
    keepLinksAfterMove,
    linkFixesByFile,
    movePathProblem,
    retargetLinks,
  } from "./move";

  let {
    copy,
    text,
    isMap,
    index,
    onclose,
  }: {
    copy: CopyDetail;
    /** The copy's saved text. */
    text: string;
    isMap: boolean;
    index: ArchIndex | null;
    /** Called when done, with what happened, or nothing when left alone. */
    onclose: (report: string | null) => void;
  } = $props();

  let dialog: HTMLDialogElement | undefined = $state();
  let input: HTMLInputElement | undefined = $state();
  // svelte-ignore state_referenced_locally
  let path = $state(copy.path);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let failures = $state<string[]>([]);
  /** Paths on maps in git that lead to the file it started from. */
  let links = $state.raw<LinkInto[] | null>(null);
  /** The maps whose paths are fixed (all, unless unticked). */
  let skipped = $state(new Set<string>());

  // svelte-ignore state_referenced_locally
  const origin = copy.moved_from ?? copy.path;
  // svelte-ignore state_referenced_locally
  const findLinks = isMap && copy.origin_commit !== null;
  const target = $derived(path.trim());
  const problem = $derived(movePathProblem(copy.path, target));
  /** This map's own paths, written anew for its new place. */
  const own = $derived.by(() => {
    if (!isMap || problem) return null;
    try {
      return keepLinksAfterMove(
        MapDocument.parse(text),
        copy.path,
        target,
        index,
      );
    } catch {
      return null;
    }
  });
  const fixes = $derived(
    links && !problem
      ? new Map(
          [...linkFixesByFile(links, target)]
            .map(([f, l]) => [f, l.filter((x) => x.from !== x.to)] as const)
            .filter(([, l]) => l.length),
        )
      : new Map(),
  );
  const chosen = $derived([...fixes.keys()].filter((f) => !skipped.has(f)));

  $effect(() => {
    if (dialog && !dialog.open) {
      dialog.showModal();
      input?.select();
    }
  });

  $effect(() => {
    if (!findLinks) return;
    linksInto(origin)
      .then((l) => (links = l))
      .catch((e: Error) => (error = `Finding paths to it: ${e.message}`));
  });

  function toggle(file: string, on: boolean) {
    const next = new Set(skipped);
    if (on) next.delete(file);
    else next.add(file);
    skipped = next;
  }

  /** Points the paths on map `file` at the new path; how many it fixed. */
  async function fixFile(file: string): Promise<number> {
    const { id } = await startCopy(file);
    const detail = await copyDetail(id);
    if (!detail.can_edit) throw new Error("you may not edit it");
    if (detail.state !== "open") throw new Error("its copy is in review");
    let doc = MapDocument.parse(await copyText(id));
    let count = 0;
    // A copy fixed after an earlier move names where it was then.
    for (const from of new Set([origin, copy.path])) {
      const done = retargetLinks(doc, file, from, target, index);
      doc = done.doc;
      count += done.fixed.length;
    }
    if (count === 0) return 0;
    await saveCopy(
      id,
      detail.current?.number ?? 0,
      doc.toText(),
      `Paths to ${origin} follow its move to ${target}`,
    );
    return count;
  }

  async function move(e: SubmitEvent) {
    e.preventDefault();
    if (problem || busy) return;
    busy = true;
    error = null;
    const from = copy.path;
    try {
      await moveCopy(copy.id, target);
    } catch (err) {
      error = (err as Error).message;
      busy = false;
      return;
    }
    const report = [`Moved from ${from} to ${target}.`];
    const problems: string[] = [];
    if (own?.fixed.length) {
      try {
        await saveCopy(
          copy.id,
          copy.current?.number ?? 0,
          own.doc.toText(),
          `Paths written anew after the move from ${from}`,
        );
        report.push(
          `Wrote ${own.fixed.length} of its own path${own.fixed.length === 1 ? "" : "s"} anew.`,
        );
      } catch (err) {
        problems.push(`Its own paths: ${(err as Error).message}`);
      }
    }
    let paths = 0;
    let maps = 0;
    for (const file of chosen) {
      try {
        const n = await fixFile(file);
        paths += n;
        if (n) maps++;
      } catch (err) {
        problems.push(`${file}: ${(err as Error).message}`);
      }
    }
    if (maps)
      report.push(
        `Pointed ${paths} path${paths === 1 ? "" : "s"} at it in your cop${maps === 1 ? "y" : "ies"} of ${maps} other map${maps === 1 ? "" : "s"}.`,
      );
    busy = false;
    // Stay open to show what failed.
    if (problems.length) failures = [report.join(" "), ...problems];
    else close(report.join(" "));
  }

  function close(report: string | null) {
    dialog?.close();
    onclose(report);
  }
</script>

<dialog
  class="move"
  bind:this={dialog}
  oncancel={(e) => {
    e.preventDefault();
    if (!busy) close(null);
  }}
  aria-labelledby="move-title"
>
  <h2 id="move-title">Move or rename {copy.path}</h2>
  <form onsubmit={move}>
    <label class="path">
      New path
      <input
        id="move-path"
        bind:this={input}
        bind:value={path}
        disabled={busy || failures.length > 0}
        spellcheck="false"
        autocomplete="off"
      />
    </label>
    {#if problem && target !== copy.path}
      <p class="note">{problem}</p>
    {/if}
    <p class="muted small">
      {#if copy.origin_commit}
        When it is committed, the file is added at the new path and
        <code>{origin}</code> is deleted.
      {:else}
        A new file: it is added at the new path when it is committed.
      {/if}
    </p>
    {#if own?.fixed.length}
      <p>
        {own.fixed.length === 1
          ? "A path on this map is written anew, so it leads where it did:"
          : `${own.fixed.length} paths on this map are written anew, so they lead where they did:`}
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
    {#if findLinks}
      {#if links === null && !error}
        <p class="muted">Looking for paths on other maps that lead here…</p>
      {:else if fixes.size}
        <p>
          Paths on {fixes.size} other map{fixes.size === 1 ? "" : "s"} lead here.
          They are pointed at the new path in your copies of those maps (started where
          you have none):
        </p>
        <ul class="files">
          {#each [...fixes] as [file, list] (file)}
            <li>
              <label>
                <input
                  type="checkbox"
                  checked={!skipped.has(file)}
                  disabled={busy}
                  onchange={(e) => toggle(file, e.currentTarget.checked)}
                />
                {file}
              </label>
              <ul>
                {#each list as f, i (i)}
                  <li>
                    {f.arch === "map" ? f.attr : `${f.arch} at ${f.x}, ${f.y}`}:
                    <code>{f.from}</code> → <code>{f.to}</code>
                  </li>
                {/each}
              </ul>
            </li>
          {/each}
        </ul>
      {:else if links && !problem}
        <p class="muted">No other map in git leads here.</p>
      {/if}
    {/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    {#if failures.length}
      <ul class="failures" role="alert">
        {#each failures as f, i (i)}<li>{f}</li>{/each}
      </ul>
    {/if}
    <div class="buttons">
      {#if failures.length}
        <button
          type="button"
          class="primary"
          onclick={() => close(failures[0] ?? null)}
        >
          Close
        </button>
      {:else}
        <button type="button" disabled={busy} onclick={() => close(null)}>
          Cancel
        </button>
        <button
          class="primary"
          type="submit"
          disabled={busy || problem !== null || (findLinks && links === null)}
        >
          {busy ? "Moving…" : "Move"}
        </button>
      {/if}
    </div>
  </form>
</dialog>

<style>
  dialog.move {
    width: min(560px, 90vw);
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--panel);
    color: inherit;
  }
  dialog.move::backdrop {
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
  #move-path {
    font-family: ui-monospace, monospace;
  }
  ul.files,
  ul.paths {
    max-height: 30vh;
    overflow: auto;
    font-size: 13px;
  }
  ul.files {
    padding-left: 0;
    list-style: none;
  }
  ul.files ul {
    margin: 2px 0 8px;
    padding-left: 28px;
  }
  .note,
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
