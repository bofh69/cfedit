<script lang="ts">
  import ArchPalette from "./ArchPalette.svelte";
  import MapCanvas from "./MapCanvas.svelte";
  import { faceUrl, type ArchIndex } from "./api";
  import { erase, floodFill, objectsAt, paint, pick } from "./editor";
  import { objectFace } from "./faces";
  import { MapDocument, type MapObject } from "./mapdoc";
  import type { TileEvent } from "./tiles";

  let {
    text,
    index,
    readonly = false,
    active = true,
    onchange,
  }: {
    text: string;
    index: ArchIndex | null;
    readonly?: boolean;
    /** Whether the editor is visible; keyboard shortcuts only work then. */
    active?: boolean;
    /** Called with the new file text after each edit. */
    onchange?: (text: string) => void;
  } = $props();

  type Tool = "paint" | "erase" | "fill" | "pick" | "select";
  const TOOLS: { id: Tool; label: string; key: string; hint: string }[] = [
    {
      id: "select",
      label: "Select",
      key: "s",
      hint: "Click a tile to inspect and edit what is on it",
    },
    {
      id: "paint",
      label: "Paint",
      key: "b",
      hint: "Click or drag to place the arch; a floor replaces the floor. Right-click erases",
    },
    {
      id: "erase",
      label: "Erase",
      key: "e",
      hint: "Click or drag to remove the top object; Shift removes everything on the tile",
    },
    {
      id: "fill",
      label: "Fill",
      key: "f",
      hint: "Replace the connected area of the same floor with the chosen floor arch",
    },
    {
      id: "pick",
      label: "Pick",
      key: "i",
      hint: "Click a tile to draw with its top arch (Alt+click works with any tool)",
    },
  ];

  let doc = $state.raw<MapDocument | null>(null);
  let parseError = $state<string | null>(null);
  let tool = $state<Tool>("select");
  let arch = $state<string | null>(null);
  let recent = $state<string[]>(loadRecent());
  let undo = $state.raw<MapDocument[]>([]);
  let redo = $state.raw<MapDocument[]>([]);
  let tile = $state<{ x: number; y: number } | null>(null);
  let selectedId = $state<number | null>(null);
  let hoverTile = $state<{ x: number; y: number } | null>(null);
  let notice = $state<string | null>(null);

  let lastEmitted: string | null = null;
  let strokeStart: MapDocument | null = null;

  const view = $derived(doc?.view() ?? null);
  const stack = $derived(
    doc && tile ? objectsAt(doc, tile.x, tile.y).reverse() : [],
  );
  const selectedObject = $derived(
    selectedId !== null ? (doc?.object(selectedId) ?? null) : null,
  );

  // Parse when the text changes from outside (loading, the text tab, a
  // restored version), but not for the text this editor just produced.
  $effect(() => {
    const t = text;
    if (t === lastEmitted) return;
    try {
      doc = MapDocument.parse(t);
      parseError = null;
    } catch (e) {
      doc = null;
      parseError = (e as Error).message;
    }
  });

  function loadRecent(): string[] {
    try {
      return JSON.parse(
        localStorage.getItem("cfedit.recentArches") ?? "[]",
      ) as string[];
    } catch {
      return [];
    }
  }

  function choose(a: string) {
    arch = a;
    recent = [a, ...recent.filter((r) => r !== a)].slice(0, 16);
    try {
      localStorage.setItem("cfedit.recentArches", JSON.stringify(recent));
    } catch {
      // Storage unavailable: the list just is not remembered.
    }
    if (tool === "pick" || tool === "select" || tool === "erase")
      tool = "paint";
  }

  function emit() {
    if (!doc) return;
    lastEmitted = doc.toText();
    onchange?.(lastEmitted);
  }

  /** Records `before` for undo after a finished edit. */
  function commit(before: MapDocument) {
    if (!doc || doc === before) return;
    undo = [...undo.slice(-199), before];
    redo = [];
    emit();
  }

  function edit(change: (d: MapDocument) => MapDocument) {
    if (!doc || readonly) return;
    const before = doc;
    doc = change(doc);
    commit(before);
  }

  function undoStep() {
    const prev = undo.at(-1);
    if (!prev || !doc) return;
    redo = [...redo, doc];
    undo = undo.slice(0, -1);
    doc = prev;
    emit();
  }

  function redoStep() {
    const next = redo.at(-1);
    if (!next || !doc) return;
    undo = [...undo, doc];
    redo = redo.slice(0, -1);
    doc = next;
    emit();
  }

  function onpointer(e: TileEvent) {
    if (!doc || !view) return;
    const { x, y } = e;
    if (e.kind === "down") {
      strokeStart = doc;
      notice = null;
    }
    const picking = e.alt || tool === "pick";
    if (picking || tool === "select" || readonly) {
      if (e.kind !== "down") return;
      tile = { x, y };
      selectedId = objectsAt(doc, x, y).at(-1)?.id ?? null;
      if (picking && !readonly) {
        const a = pick(doc, x, y);
        if (a) choose(a);
      }
      return;
    }
    if (e.kind !== "up") {
      if (e.button === 2 || tool === "erase") {
        doc = erase(doc, x, y, e.shift);
      } else if (tool === "paint") {
        if (!arch) {
          if (e.kind === "down")
            notice = "Choose an arch in the palette first.";
        } else {
          doc = paint(doc, arch, x, y, index);
        }
      } else if (tool === "fill" && e.kind === "down") {
        if (!arch) notice = "Choose a floor arch in the palette first.";
        else {
          const r = floodFill(doc, arch, x, y, view.width, view.height, index);
          if (r.tiles === 0 && !index?.arches[arch]?.is_floor) {
            notice = `Fill only works with floor arches; ${arch} is not one.`;
          }
          doc = r.doc;
        }
      }
    }
    if (e.kind === "up" && strokeStart) {
      commit(strokeStart);
      strokeStart = null;
    }
  }

  function setAttr(o: MapObject, key: string, value: string | null) {
    edit((d) => d.replace(o.withAttr(key, value, d.newline)));
  }

  function deleteObject(o: MapObject) {
    edit((d) => d.remove(new Set([o.id])));
    if (selectedId === o.id) selectedId = null;
  }

  let newKey = $state("");
  let newValue = $state("");
  function addAttr(o: MapObject) {
    const key = newKey.trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || key === "x" || key === "y") {
      notice =
        "Attribute names are letters, digits and _ (move objects by dragging is not supported yet; edit x/y in the text tab).";
      return;
    }
    setAttr(o, key, newValue.trim());
    newKey = newValue = "";
  }

  function setHeader(key: string, value: string) {
    const v = value.trim();
    if ((key === "width" || key === "height") && !/^[1-9][0-9]{0,3}$/.test(v)) {
      notice = `${key} must be a whole number from 1 to 9999.`;
      return;
    }
    edit((d) => d.withHeaderAttr(key, v === "" ? null : v));
  }

  function thumb(a: string): string | null {
    if (!index) return null;
    const face = objectFace({ arch: a, x: 0, y: 0, attrs: [] }, index);
    return face ? faceUrl(face, index.commit) : null;
  }

  function onkeydown(e: KeyboardEvent) {
    if (!active) return;
    const target = e.target as HTMLElement | null;
    if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
      return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) redoStep();
      else undoStep();
    } else if (mod && e.key.toLowerCase() === "y") {
      e.preventDefault();
      redoStep();
    } else if (!mod && !e.altKey && !readonly) {
      const t = TOOLS.find((t) => t.key === e.key.toLowerCase());
      if (t) tool = t.id;
      else if (
        (e.key === "Delete" || e.key === "Backspace") &&
        selectedObject
      ) {
        deleteObject(selectedObject);
      }
    }
  }

  const header = (key: string) =>
    view?.header.find(([k]) => k === key)?.[1] ?? "";
</script>

<svelte:window {onkeydown} />

{#if parseError}
  <p class="error">
    The map does not parse, so it cannot be edited visually: {parseError}. Fix
    it in the Text tab.
  </p>
{:else if doc && view}
  {#if !readonly}
    <div class="toolbar" role="toolbar" aria-label="Map tools">
      {#each TOOLS as t (t.id)}
        <button
          class:active={tool === t.id}
          onclick={() => (tool = t.id)}
          title={`${t.hint} (${t.key.toUpperCase()})`}
        >
          {t.label}
        </button>
      {/each}
      <span class="sep"></span>
      <button
        onclick={undoStep}
        disabled={undo.length === 0}
        title="Undo (Ctrl+Z)"
      >
        Undo
      </button>
      <button
        onclick={redoStep}
        disabled={redo.length === 0}
        title="Redo (Ctrl+Shift+Z)"
      >
        Redo
      </button>
      <span class="sep"></span>
      <span class="current">
        {#if arch}
          {@const src = thumb(arch)}
          {#if src}<img {src} alt="" />{/if}
          {arch}
        {:else}
          <span class="muted">no arch chosen</span>
        {/if}
      </span>
    </div>
    <p class="hint">
      {TOOLS.find((t) => t.id === tool)?.hint}.
      {#if hoverTile}<span class="muted">
          Tile {hoverTile.x}, {hoverTile.y}
        </span>{/if}
    </p>
  {/if}
  {#if notice}<p class="warn">{notice}</p>{/if}

  <div class="layout">
    <div class="canvas">
      <MapCanvas
        map={view}
        {index}
        {onpointer}
        selected={tile}
        inspector={false}
        cursor={readonly || tool === "select" ? "default" : "crosshair"}
        onhover={(t) => (hoverTile = t)}
      />
    </div>
    <aside>
      {#if !readonly}
        <section>
          <h3>Arches</h3>
          <ArchPalette {index} selected={arch} {recent} onselect={choose} />
        </section>
      {/if}

      <section>
        <h3>{tile ? `Tile ${tile.x}, ${tile.y}` : "Tile"}</h3>
        {#if !tile}
          <p class="muted">Select a tile to see what is on it.</p>
        {:else if stack.length === 0}
          <p class="muted">Empty</p>
        {:else}
          <ol class="stack">
            {#each stack as o (o.id)}
              {@const src = thumb(o.arch)}
              <li>
                <button
                  class:selected={o.id === selectedId}
                  onclick={() => (selectedId = o.id)}
                >
                  {#if src}<img {src} alt="" />{/if}
                  {o.arch}
                </button>
              </li>
            {/each}
          </ol>
          <p class="muted small">Top first.</p>
        {/if}
      </section>

      {#if selectedObject}
        <section>
          <h3>{selectedObject.arch}</h3>
          <table class="attrs">
            <tbody>
              {#each selectedObject.view.attrs as [k, v], i (i)}
                <tr>
                  <th>{k}</th>
                  <td>
                    <input
                      value={v}
                      {readonly}
                      aria-label={k}
                      onchange={(e) =>
                        setAttr(selectedObject, k, e.currentTarget.value)}
                    />
                  </td>
                  <td>
                    {#if !readonly}
                      <button
                        class="link"
                        onclick={() => setAttr(selectedObject, k, null)}
                        title="Remove"
                      >
                        ✕
                      </button>
                    {/if}
                  </td>
                </tr>
              {/each}
              {#if !readonly}
                <tr>
                  <td>
                    <input
                      placeholder="attribute"
                      bind:value={newKey}
                      aria-label="New attribute name"
                    />
                  </td>
                  <td>
                    <input
                      placeholder="value"
                      bind:value={newValue}
                      aria-label="New attribute value"
                    />
                  </td>
                  <td>
                    <button
                      class="link"
                      onclick={() => addAttr(selectedObject)}
                    >
                      Add
                    </button>
                  </td>
                </tr>
              {/if}
            </tbody>
          </table>
          {#if selectedObject.view.msg !== undefined}
            <p class="muted small">Has a message; edit it in the Text tab.</p>
          {/if}
          {#if selectedObject.view.inventory?.length}
            <p class="muted small">
              Inventory: {selectedObject.view.inventory
                .map((i) => i.arch)
                .join(", ")}
            </p>
          {/if}
          {#if !readonly}
            <button class="danger" onclick={() => deleteObject(selectedObject)}>
              Delete object
            </button>
          {/if}
        </section>
      {/if}

      <section>
        <h3>Map</h3>
        <table class="attrs">
          <tbody>
            {#each ["name", "width", "height", "region", "difficulty"] as key (key)}
              <tr>
                <th>{key}</th>
                <td>
                  <input
                    value={header(key)}
                    {readonly}
                    aria-label={`Map ${key}`}
                    onchange={(e) => setHeader(key, e.currentTarget.value)}
                  />
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </section>
    </aside>
  </div>
{/if}

<style>
  .toolbar {
    display: flex;
    gap: 4px;
    align-items: center;
    flex-wrap: wrap;
  }
  .toolbar button {
    border: 1px solid var(--border);
    background: var(--panel);
    border-radius: 6px;
    padding: 4px 10px;
  }
  .toolbar button.active {
    background: var(--accent);
    border-color: var(--accent);
    color: white;
  }
  .sep {
    width: 12px;
  }
  .current {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .current img,
  .stack img {
    width: 24px;
    height: 24px;
    object-fit: contain;
    image-rendering: pixelated;
  }
  .hint {
    margin: 6px 0;
    font-size: 12px;
    color: var(--muted);
  }
  .layout {
    display: flex;
    gap: 16px;
    align-items: flex-start;
  }
  .canvas {
    flex: 1;
    min-width: 0;
  }
  aside {
    width: 280px;
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  section {
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 8px;
  }
  h3 {
    margin: 0 0 6px;
    font-size: 13px;
  }
  .stack {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .stack button {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    border: 0;
    background: none;
    padding: 2px 4px;
    border-radius: 4px;
    text-align: left;
  }
  .stack button.selected {
    background: var(--accent);
    color: white;
  }
  .attrs {
    width: 100%;
    border-collapse: collapse;
  }
  .attrs th {
    text-align: left;
    font-weight: normal;
    color: var(--muted);
    font-family: ui-monospace, monospace;
    font-size: 12px;
    padding-right: 6px;
    white-space: nowrap;
  }
  .attrs input {
    width: 100%;
    box-sizing: border-box;
    padding: 2px 4px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    font-family: ui-monospace, monospace;
    font-size: 12px;
  }
  .small {
    font-size: 12px;
  }
  .muted {
    color: var(--muted);
  }
  .error {
    color: #c0392b;
  }
  .warn {
    color: #b9770e;
    margin: 4px 0;
  }
  @media (max-width: 900px) {
    .layout {
      flex-direction: column;
    }
    aside {
      width: 100%;
    }
  }
</style>
