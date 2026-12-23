<script lang="ts">
  // The command palette, opened with Ctrl+K: one search over the commands
  // of the view on screen (useCommands), the files, and in the map editor
  // its arches, groups and prefabs; "x, y" goes to a tile. The arrow keys
  // choose, Enter runs, Escape closes and puts focus back.
  // Not modal: a click anywhere else on the page closes it and does what
  // it does there (another of the header's buttons, say), and its own
  // button opens and closes it.
  import { tick } from "svelte";
  import { listFiles } from "./api";
  import { currentCommands, type Command } from "./commands.svelte";
  import { matchScore } from "./palette";
  import { go } from "./route";

  /** Results listed at most, so typing stays quick. */
  const MAX = 100;

  let dialog: HTMLDialogElement | undefined = $state();
  let input: HTMLInputElement | undefined = $state();
  let list: HTMLUListElement | undefined = $state();
  let before: Element | null = null;
  let query = $state("");
  let active = $state(0);
  /** Whether it is open: closed, it reads no commands. */
  let shown = $state(false);
  let files = $state.raw<string[] | null>(null);
  let filesAsked = $state(false);

  /** Opens the palette, or closes it if it is open (its button). */
  export function toggle() {
    if (dialog?.open) dialog.close();
    else open();
  }

  export function open() {
    if (dialog?.open) return;
    before = document.activeElement;
    query = "";
    active = 0;
    shown = true;
    if (!filesAsked) {
      filesAsked = true;
      listFiles("", 200_000)
        .then((l) => (files = l.files.map((f) => f.path)))
        .catch(() => (filesAsked = false));
    }
    dialog?.show();
    void tick().then(() => input?.focus());
  }

  const results = $derived.by(() => {
    if (!shown) return { list: [] as Command[], more: 0 };
    const q = query.trim();
    const all: Command[] = currentCommands(q);
    if (q && files) {
      for (const path of files)
        all.push({
          label: path,
          group: path.startsWith("maps/") ? "Map" : "File",
          searchOnly: true,
          run: () => go({ kind: "file", path }),
        });
    }
    const scored: { c: Command; s: number; i: number }[] = [];
    all.forEach((c, i) => {
      if (c.searchOnly && !q) return;
      const s = c.typed ? -100 : matchScore(`${c.label} ${c.group}`, q);
      if (s === null) return;
      // Commands of the view before files, arches and the like.
      scored.push({ c, s: s + (c.searchOnly ? 1 : 0), i });
    });
    if (q) scored.sort((a, b) => a.s - b.s || a.i - b.i);
    return { list: scored.slice(0, MAX).map((r) => r.c), more: scored.length };
  });

  $effect(() => {
    void query;
    active = 0;
  });

  // Keep the chosen result in view.
  $effect(() => {
    const i = active;
    void tick().then(() =>
      list?.children[i]?.scrollIntoView({ block: "nearest" }),
    );
  });

  async function run(c: Command | undefined) {
    if (!c) return;
    // Closed first, so focus is back on the page for the command to move
    // (one that moves none leaves it where it was).
    dialog?.close();
    await tick();
    c.run();
  }

  function onkeydown(e: KeyboardEvent) {
    const n = results.list.length;
    if (e.key === "ArrowDown") active = Math.min(n - 1, active + 1);
    else if (e.key === "ArrowUp") active = Math.max(0, active - 1);
    else if (e.key === "PageDown") active = Math.min(n - 1, active + 10);
    else if (e.key === "PageUp") active = Math.max(0, active - 10);
    else if (e.key === "Enter") void run(results.list[active]);
    else if (e.key === "Escape") dialog?.close();
    else return;
    e.preventDefault();
  }

  function onclose() {
    shown = false;
    const now = document.activeElement;
    const lost = !now || now === document.body || dialog?.contains(now);
    if (lost && before instanceof HTMLElement && before.isConnected)
      before.focus();
    before = null;
  }

  // A press outside closes it; one on its own button is left to the
  // button, which toggles it.
  function onwindowdown(e: PointerEvent) {
    if (!dialog?.open) return;
    const t = e.target;
    if (!(t instanceof Element) || dialog.contains(t)) return;
    if (t.closest("[data-palette-toggle]")) return;
    dialog.close();
  }

  // Tabbing out of it closes it too; not to its own button, whose click
  // (which focuses it first) closes it.
  function onfocusout(e: FocusEvent) {
    const to = e.relatedTarget;
    if (
      dialog?.open &&
      to instanceof Element &&
      !dialog.contains(to) &&
      !to.closest("[data-palette-toggle]")
    )
      dialog.close();
  }

  function onwindowkey(e: KeyboardEvent) {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
    if (e.key.toLowerCase() !== "k" || e.defaultPrevented) return;
    e.preventDefault();
    if (dialog?.open) dialog.close();
    else open();
  }
</script>

<svelte:window onkeydown={onwindowkey} onpointerdowncapture={onwindowdown} />

<dialog bind:this={dialog} aria-label="Command palette" {onclose} {onfocusout}>
  <input
    bind:this={input}
    bind:value={query}
    type="text"
    role="combobox"
    aria-label="Search commands, files and arches"
    aria-expanded="true"
    aria-controls="palette-results"
    aria-activedescendant={results.list.length
      ? `palette-${active}`
      : undefined}
    autocomplete="off"
    spellcheck="false"
    placeholder="A command, a file, an arch, or x, y for a tile"
    {onkeydown}
  />
  <ul id="palette-results" role="listbox" bind:this={list}>
    {#each results.list as c, i (i)}
      <!-- The input keeps focus; a click runs the result. -->
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <li
        id={`palette-${i}`}
        role="option"
        aria-selected={i === active}
        class={{ active: i === active }}
        onclick={() => run(c)}
        onpointermove={() => (active = i)}
      >
        <span class="label">{c.label}</span>
        {#if c.keys}<kbd>{c.keys}</kbd>{/if}
        <span class="group">{c.group}</span>
      </li>
    {/each}
  </ul>
  <p class="muted small" aria-live="polite">
    {#if results.list.length === 0}
      Nothing matches.
    {:else if results.more > results.list.length}
      {results.more} match; the first {results.list.length} are shown.
    {:else if query.trim() && files === null && filesAsked}
      Loading the files…
    {/if}
  </p>
</dialog>

<style>
  /* Not modal, so placed as a modal one would be, over the page. */
  dialog {
    position: fixed;
    inset: 0 0 auto;
    z-index: 100;
    box-shadow: 0 8px 32px rgba(0, 0, 0, 0.45);
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--panel);
    color: var(--text);
    width: min(640px, calc(100vw - 32px));
    margin-top: 10vh;
    padding: 8px;
  }
  input {
    width: 100%;
    box-sizing: border-box;
    font-size: 15px;
    padding: 6px 8px;
  }
  ul {
    list-style: none;
    margin: 8px 0 0;
    padding: 0;
    max-height: 50vh;
    overflow: auto;
  }
  li {
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 4px 8px;
    border-radius: 4px;
    cursor: pointer;
  }
  li.active {
    background: var(--accent);
    color: var(--on-accent);
  }
  .label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .group {
    font-size: 12px;
    opacity: 0.75;
  }
  kbd {
    font-family: inherit;
    font-size: 12px;
    padding: 0 4px;
    border: 1px solid currentColor;
    border-radius: 3px;
    opacity: 0.8;
  }
  p {
    margin: 6px 0 0;
  }
  p:empty {
    display: none;
  }
</style>
