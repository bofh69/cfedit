<script lang="ts">
  import { tick } from "svelte";
  import { keepFocus, listKeys } from "./keys";
  // The editor's brush picker: arches, groups (random and shape, saved or
  // built in from the wall families), prefabs, palettes and content types.
  import ArchPalette from "./ArchPalette.svelte";
  import GroupEditor from "./GroupEditor.svelte";
  import { faceUrl, type ArchIndex, type EditorObject } from "./api";
  import {
    archThumb,
    BRUSH_TYPE,
    presetObject,
    sameBrush,
    type Brush,
    type Editing,
    type Palette,
    type PaletteEdit,
  } from "./brush";
  import { objectFace } from "./faces";
  import { loadPickmaps, type BuiltinPalette } from "./pickmaps";
  import { builtinShapes, type RandomGroup, type ShapeGroup } from "./groups";
  import type { ContentType, Example } from "./contentfill";
  import {
    library,
    loadLibrary,
    randomGroup,
    restoreObject,
    saveObject,
    setPaletteItems,
  } from "./library.svelte";
  import { loadChoice, loadString, saveString } from "./storage";

  let {
    index,
    brush,
    recent,
    onchoose,
    onpaletteedit,
  }: {
    index: ArchIndex | null;
    brush: Brush | null;
    recent: string[];
    onchoose: (b: Brush) => void;
    /** Called after a palette's items were changed and saved. */
    onpaletteedit?: (e: PaletteEdit) => void;
  } = $props();

  void loadLibrary();

  const TABS = ["arches", "groups", "prefabs", "palettes", "types"] as const;
  type Tab = (typeof TABS)[number];
  let tab = $state<Tab>(
    loadChoice("crossfire-creator.brushTab", TABS, "arches"),
  );
  let query = $state("");
  let editing = $state<Editing | null>(null);

  $effect(() => saveString("crossfire-creator.brushTab", tab));

  const builtins = $derived(index ? builtinShapes(index) : []);

  // ── Palettes ──────────────────────────────────────────────────────
  let pickmaps = $state<BuiltinPalette[]>([]);
  let pickmapError = $state<string | null>(null);
  let pickmapsAsked = false;
  $effect(() => {
    if (tab !== "palettes" || pickmapsAsked) return;
    pickmapsAsked = true;
    loadPickmaps()
      .then((p) => (pickmaps = p))
      .catch((e: Error) => (pickmapError = e.message));
  });
  /** The palette shown: `obj:<id>` for a saved one, `pick:<name>` for a pickmap. */
  let paletteKey = $state(loadString("crossfire-creator.palette") ?? "");
  $effect(() => saveString("crossfire-creator.palette", paletteKey));
  let removing = $state(false);
  let busy = $state(false);
  let paletteError = $state<string | null>(null);
  /** Where a brush dragged over the palette would go, while it is. */
  let dropAt = $state<number | null>(null);
  const palettes = $derived(
    library.objects.filter((o) => o.kind === "palette"),
  );
  const current = $derived.by(() => {
    if (paletteKey.startsWith("obj:")) {
      const o = palettes.find((p) => `obj:${p.id}` === paletteKey);
      if (o)
        return { name: o.name, items: (o.data as Palette).items ?? [], own: o };
    }
    const b = pickmaps.find((p) => `pick:${p.name}` === paletteKey);
    return b ? { name: b.name, items: b.items, own: null } : null;
  });

  function itemThumb(b: Brush): string | null {
    switch (b.kind) {
      case "arch":
        return archThumb(b.arch, index);
      case "object": {
        const face = index
          ? objectFace(presetObject(b).view, index)
          : undefined;
        return index && face ? faceUrl(face, index.commit) : null;
      }
      case "random": {
        const a = randomGroup(b.id)?.entries[0]?.arch;
        return a ? archThumb(a, index) : null;
      }
      case "shape": {
        const g =
          "family" in b
            ? builtins.find((f) => f.family === b.family)?.group
            : (library.objects.find((o) => o.id === b.id)?.data as
                ShapeGroup | undefined);
        const a = g ? shapePreview(g)[0] : undefined;
        return a ? archThumb(a, index) : null;
      }
      case "content":
        return null;
      case "prefab": {
        const clip = library.objects.find((o) => o.id === b.id)?.data as
          { objects: { lines: string[] }[] } | undefined;
        const first = clip?.objects.at(-1);
        return first ? archThumb(presetObject(first).arch, index) : null;
      }
    }
  }

  function itemTitle(b: Brush): string {
    switch (b.kind) {
      case "arch":
        return b.arch;
      case "object": {
        const o = presetObject(b);
        return `${o.arch} (preset): ${o.view.attrs.map(([k, v]) => `${k} ${v}`).join(", ")}`;
      }
      case "shape":
        if ("family" in b) return `${b.family} (shape group)`;
        return savedTitle(b.id);
      case "random":
      case "prefab":
        return savedTitle(b.id);
      case "content":
        return b.id === 0
          ? "Clear the overlay"
          : b.id === -1
            ? "Lock tiles"
            : savedTitle(b.id);
    }
  }

  function savedTitle(id: number): string {
    const o = library.objects.find((x) => x.id === id);
    if (!o) return "(deleted)";
    const kind =
      o.kind === "prefab"
        ? "prefab"
        : o.kind === "content"
          ? "content type"
          : `${o.kind} group`;
    return `${o.name} (${kind})`;
  }

  /** Saves the palette's new items, as one step to undo. */
  async function setItems(items: Brush[], what: string) {
    const own = current?.own;
    if (!own || !current) return;
    const before = [...current.items];
    busy = true;
    paletteError = null;
    try {
      await setPaletteItems(own.id, items);
      onpaletteedit?.({
        palette: own.id,
        before,
        after: items,
        what: `${what} ${own.name}`,
      });
    } catch (e) {
      paletteError = (e as Error).message;
    } finally {
      busy = false;
    }
  }

  /** Adds brushes at the end of the palette shown, as a drop does. */
  export function addToPalette(brushes: Brush[]): string | null {
    if (!current?.own?.mine)
      return "Choose one of your own palettes in the Brushes tab first";
    if (busy) return "Wait for the palette to be saved";
    const have = current.items;
    const fresh = brushes.filter(
      (b, i) =>
        !have.some((x) => sameBrush(x, b)) &&
        brushes.findIndex((x) => sameBrush(x, b)) === i,
    );
    if (fresh.length === 0) return `Already in ${current.name}`;
    void setItems(
      [...have, ...fresh],
      `Added ${fresh.map(itemTitle).join(", ")} to`,
    );
    return null;
  }

  /** Moves item `i` of the palette one place earlier or later. */
  async function moveItem(i: number, delta: -1 | 1, focus = false) {
    if (!current?.own?.mine || busy) return;
    const to = i + delta;
    if (to < 0 || to >= current.items.length) return;
    const items = [...current.items];
    const [it] = items.splice(i, 1);
    items.splice(to, 0, it!);
    await setItems(items, `Moved ${itemTitle(it!)} in`);
    if (!focus) return;
    // The cells are keyed by place, so focus follows the item by hand.
    await tick();
    gridEl?.querySelectorAll<HTMLElement>(".cell")[to]?.focus();
  }

  /** Where the chosen brush is in the palette shown, if it is. */
  const chosenAt = $derived(
    current?.own?.mine && brush
      ? current.items.findIndex((i) => sameBrush(i, brush))
      : -1,
  );
  let gridEl = $state<HTMLElement>();

  // ── Dropping objects from the tile list ─────────────────────────────
  /** Takes a dragged brush over the palette, before item `at` or last. */
  function dragOver(e: DragEvent, at: number | null) {
    if (!current?.own?.mine || busy) return;
    if (!e.dataTransfer?.types.includes(BRUSH_TYPE)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "copy";
    dropAt = at ?? current.items.length;
  }

  /**
   * Adds the dropped brush before item `before` (or last), or moves it
   * there when the palette has it already.
   */
  function drop(e: DragEvent, before: number | null) {
    dropAt = null;
    if (!current?.own?.mine || busy) return;
    e.stopPropagation();
    const at = before ?? current.items.length;
    let b: Brush;
    try {
      b = JSON.parse(e.dataTransfer?.getData(BRUSH_TYPE) ?? "") as Brush;
    } catch {
      return;
    }
    e.preventDefault();
    const was = current.items.findIndex((i) => sameBrush(i, b));
    const items = current.items.filter((_, j) => j !== was);
    // Moving one further on: the gap it leaves shifts the place.
    const to = was >= 0 && was < at ? at - 1 : at;
    if (was === to) return;
    items.splice(to, 0, was >= 0 ? current.items[was]! : b);
    void setItems(
      items,
      was >= 0 ? `Moved ${itemTitle(b)} in` : `Added ${itemTitle(b)} to`,
    );
  }

  async function newPalette(items: Brush[], suggested = "") {
    const name = prompt("Name for the palette:", suggested);
    if (!name?.trim()) return;
    busy = true;
    paletteError = null;
    try {
      const saved = await saveObject({
        kind: "palette",
        name: name.trim(),
        shared: false,
        data: { items },
      });
      paletteKey = `obj:${saved.id}`;
    } catch (e) {
      paletteError = (e as Error).message;
    } finally {
      busy = false;
    }
  }
  const matches = (name: string) =>
    name.toLowerCase().includes(query.trim().toLowerCase());
  const randoms = $derived(
    library.objects.filter((o) => o.kind === "random" && matches(o.name)),
  );
  const shapes = $derived(
    library.objects.filter((o) => o.kind === "shape" && matches(o.name)),
  );
  const prefabs = $derived(
    library.objects.filter((o) => o.kind === "prefab" && matches(o.name)),
  );
  const shownBuiltins = $derived(builtins.filter((b) => matches(b.family)));

  // ── Content types ─────────────────────────────────────────────────
  /** Content types in tree order, each with its depth. */
  const typeTree = $derived.by(() => {
    const all = library.objects.filter((o) => o.kind === "content");
    const ids = new Set(all.map((o) => o.id));
    const children = (parent: number | null) =>
      all.filter((o) => {
        const p = (o.data as ContentType).parent;
        // Types whose parent is gone are shown at the top.
        return parent === null ? p === null || !ids.has(p) : p === parent;
      });
    const out: { o: EditorObject; depth: number }[] = [];
    const seen = new Set<number>();
    const walk = (parent: number | null, depth: number) => {
      for (const o of children(parent)) {
        if (seen.has(o.id)) continue;
        seen.add(o.id);
        out.push({ o, depth });
        walk(o.id, depth + 1);
      }
    };
    walk(null, 0);
    return out;
  });
  const examples = $derived(
    library.objects.filter((o) => o.kind === "example"),
  );
  function typeName(id: number): string {
    return library.objects.find((o) => o.id === id)?.name ?? "(deleted)";
  }
  /** The types an example labels tiles with, by name. */
  function exampleTypes(o: EditorObject): string {
    const ids = new Set(
      (o.data as Example).cells.flatMap((c) =>
        c.label === null ? [] : [c.label],
      ),
    );
    return [...ids].map(typeName).join(", ");
  }
  function newType() {
    const parent =
      brush?.kind === "content" && brush.id !== 0 ? brush.id : null;
    editing = {
      kind: "content",
      name: "",
      shared: false,
      data: { parent, layers: "floor", colour: randomColour() },
      mine: true,
    };
  }
  function randomColour(): string {
    const h = Math.floor(Math.random() * 360);
    // A saturated colour that shows on dark and light maps.
    const f = (n: number) => {
      const k = (n + h / 30) % 12;
      const v = 0.55 - 0.45 * Math.max(-1, Math.min(k - 3, 9 - k, 1));
      return Math.round(v * 255)
        .toString(16)
        .padStart(2, "0");
    };
    return `#${f(0)}${f(8)}${f(4)}`;
  }

  function contentBrush(id: number): Brush {
    return { kind: "content", id };
  }

  function familyBrush(family: string): Brush {
    return { kind: "shape", family };
  }

  /** A few arches to show for a group. */
  function previewArches(o: EditorObject): string[] {
    if (o.kind === "random")
      return (o.data as RandomGroup).entries.map((e) => e.arch).slice(0, 4);
    if (o.kind === "shape") return shapePreview(o.data as ShapeGroup);
    return [];
  }

  function shapePreview(g: ShapeGroup): string[] {
    return [6, 10, 5, 15]
      .map((m) => g.slots[m])
      .filter((p): p is string => typeof p === "string");
  }

  function edit(o: EditorObject) {
    editing = {
      id: o.id,
      kind: o.kind,
      name: o.name,
      shared: o.shared,
      data: o.data,
      version: o.version,
      mine: o.mine,
    };
  }

  function newGroup(kind: "random" | "shape") {
    editing = {
      kind,
      name: "",
      shared: false,
      data:
        kind === "random"
          ? {
              entries:
                brush?.kind === "arch" ? [{ arch: brush.arch, weight: 1 }] : [],
            }
          : { slots: Array(16).fill(null), joins: [] },
      mine: true,
    };
  }

  /** Objects deleted here, most recent last, so the deletion can be undone. */
  let deleted = $state<{ id: number; name: string }[]>([]);
  let undoError = $state<string | null>(null);

  async function undoDelete() {
    const last = deleted.at(-1);
    if (!last) return;
    undoError = null;
    try {
      await restoreObject(last.id);
      deleted = deleted.slice(0, -1);
    } catch (e) {
      undoError = (e as Error).message;
      deleted = deleted.slice(0, -1);
    }
  }

  function closed(savedId?: number, gone?: { id: number; name: string }) {
    if (gone) deleted = [...deleted.slice(-19), gone];
    const was = editing;
    editing = null;
    // Draw with what was just made.
    if (savedId === undefined || !was || was.id !== undefined) return;
    if (was.kind === "random") onchoose({ kind: "random", id: savedId });
    else if (was.kind === "shape") onchoose({ kind: "shape", id: savedId });
    else if (was.kind === "content") onchoose({ kind: "content", id: savedId });
  }
</script>

{#snippet thumbs(arches: string[])}
  <span class="thumbs">
    {#each arches as a, i (i)}
      {const src = $derived(archThumb(a, index))}
      {#if src}<img {src} alt="" loading="lazy" />{/if}
    {/each}
  </span>
{/snippet}

{#snippet row(o: EditorObject, b: Brush, detail: string)}
  <li class={{ selected: sameBrush(brush, b) }}>
    <button class="pick" onclick={() => onchoose(b)} title={o.name}>
      {@render thumbs(previewArches(o))}
      <span class="name">{o.name}</span>
      <span class="badge">
        {detail}{o.shared ? " · shared" : ""}{o.mine ? "" : ` · ${o.owner}`}
      </span>
    </button>
    <button
      class="edit"
      title={o.mine ? "Edit" : "Make your own copy"}
      aria-label={o.mine ? `Edit ${o.name}` : `Make your own copy of ${o.name}`}
      onclick={() => edit(o)}
    >
      {o.mine ? "✎" : "⧉"}
    </button>
  </li>
{/snippet}

{#if deleted.length || undoError}
  <p class="undone" role="status">
    {#if deleted.length}
      Deleted “{deleted.at(-1)?.name}”.
      <button class="minor" onclick={undoDelete}>Undo</button>
      <button
        class="glyph"
        title="Dismiss"
        aria-label="Dismiss"
        onclick={() => (deleted = [])}
      >
        ✕
      </button>
    {:else}
      Could not undo: {undoError}
      <button
        class="glyph"
        title="Dismiss"
        aria-label="Dismiss"
        onclick={() => (undoError = null)}
      >
        ✕
      </button>
    {/if}
  </p>
{/if}

<div
  class="tabs"
  role="group"
  aria-label="Brushes"
  {@attach listKeys({ grid: true })}
>
  <button aria-pressed={tab === "arches"} onclick={() => (tab = "arches")}>
    Arches
  </button>
  <button aria-pressed={tab === "groups"} onclick={() => (tab = "groups")}>
    Groups
  </button>
  <button aria-pressed={tab === "prefabs"} onclick={() => (tab = "prefabs")}>
    Prefabs
  </button>
  <button aria-pressed={tab === "palettes"} onclick={() => (tab = "palettes")}>
    Palettes
  </button>
  <button
    aria-pressed={tab === "types"}
    onclick={() => (tab = "types")}
    title="Content types, to paint on the map and generate"
  >
    Types
  </button>
</div>

{#if tab === "types"}
  <p class="muted small">
    Paint a content type on the map, then Generate fills it with arches learned
    from examples. Label tiles of a finished area, select it and “Save as
    example” to teach a type.
  </p>
  <div class="new">
    <button onclick={newType}>New content type</button>
  </div>
  {#if library.error}<p class="error">{library.error}</p>{/if}
  <ul
    class="pane-scroll"
    {@attach listKeys({ items: "li > button:first-child" })}
  >
    {#each typeTree as { o, depth } (o.id)}
      {const b = $derived(contentBrush(o.id))}
      <li class={{ selected: sameBrush(brush, b) }}>
        <button
          class="pick"
          onclick={() => onchoose(b)}
          title={`Paint “${o.name}” on the map`}
          style:padding-left="{4 + depth * 14}px"
        >
          <span class="swatch" style:background={(o.data as ContentType).colour}
          ></span>
          <span class="name">{o.name}</span>
          <span class="badge">
            {(o.data as ContentType).layers === "all"
              ? "all layers"
              : "floor"}{o.shared ? " · shared" : ""}{o.mine
              ? ""
              : ` · ${o.owner}`}
          </span>
        </button>
        <button
          class="edit"
          title={o.mine ? "Edit" : "Make your own copy"}
          aria-label={o.mine
            ? `Edit ${o.name}`
            : `Make your own copy of ${o.name}`}
          onclick={() => edit(o)}
        >
          {o.mine ? "✎" : "⧉"}
        </button>
      </li>
    {/each}
    {#if typeTree.length > 0}
      {const clear = $derived(contentBrush(0))}
      <li class={{ selected: sameBrush(brush, clear) }}>
        <button
          class="pick"
          onclick={() => onchoose(clear)}
          title="Take content types and locks off the tiles you paint"
        >
          <span class="swatch clear"></span>
          <span class="name">Clear</span>
        </button>
      </li>
      {const lock = $derived(contentBrush(-1))}
      <li class={{ selected: sameBrush(brush, lock) }}>
        <button
          class="pick"
          onclick={() => onchoose(lock)}
          title="Lock the tiles you paint: Generate leaves them as they are"
        >
          <span class="swatch lock" aria-hidden="true">🔒</span>
          <span class="name">Lock</span>
        </button>
      </li>
    {/if}
  </ul>
  {#if typeTree.length === 0 && library.loaded}
    <p class="muted small">
      No content types yet. Make one for each kind of area, e.g. “floor”, with
      sub-types “wood floor” and “stone floor”.
    </p>
  {/if}
  {#if examples.length > 0}
    <h4>Examples</h4>
    <ul
      class="pane-scroll"
      {@attach listKeys({ items: "li > button:first-child" })}
    >
      {#each examples as o (o.id)}
        {const ex = $derived(o.data as Example)}
        <li>
          <span class="pick static" title={ex.source ?? ""}>
            <span class="name">{o.name}</span>
            <span class="badge">
              {ex.width - 2} × {ex.height - 2}: {exampleTypes(o)}{o.shared
                ? " · shared"
                : ""}{o.mine ? "" : ` · ${o.owner}`}
            </span>
          </span>
          <button
            class="edit"
            title={o.mine ? "Rename, share or delete" : "Make your own copy"}
            aria-label={o.mine
              ? `Edit ${o.name}`
              : `Make your own copy of ${o.name}`}
            onclick={() => edit(o)}
          >
            {o.mine ? "✎" : "⧉"}
          </button>
        </li>
      {/each}
    </ul>
  {/if}
{:else if tab === "palettes"}
  <div class="palette-bar">
    <select bind:value={paletteKey} aria-label="Palette">
      <option value="">Choose a palette…</option>
      {#if palettes.length > 0}
        <optgroup label="Mine and shared">
          {#each palettes as p (p.id)}
            <option value={`obj:${p.id}`}>
              {p.name}{p.mine ? "" : ` (${p.owner})`}
            </option>
          {/each}
        </optgroup>
      {/if}
      {#if pickmaps.length > 0}
        <optgroup label="Pickmaps">
          {#each pickmaps as p (p.name)}
            <option value={`pick:${p.name}`}>{p.name}</option>
          {/each}
        </optgroup>
      {/if}
    </select>
    {#if current?.own}
      <button
        class="edit"
        title={current.own.mine
          ? "Rename, share or delete"
          : "Make your own copy"}
        aria-label={current.own.mine
          ? `Edit ${current.own.name}`
          : `Make your own copy of ${current.own.name}`}
        onclick={() => current?.own && edit(current.own)}
      >
        {current.own.mine ? "✎" : "⧉"}
      </button>
    {:else if current}
      <button
        class="edit"
        title="Copy to your palettes, to change it"
        disabled={busy}
        onclick={() => current && newPalette([...current.items], current.name)}
      >
        ⧉
      </button>
    {/if}
  </div>
  <div class="new">
    <button disabled={busy} onclick={() => newPalette(brush ? [brush] : [])}>
      New palette
    </button>
    {#if current?.own?.mine}
      <button
        disabled={busy ||
          !brush ||
          current.items.some((i) => sameBrush(i, brush))}
        title="Add what you draw with now"
        onclick={() =>
          brush &&
          current &&
          setItems([...current.items, brush], `Added ${itemTitle(brush)} to`)}
      >
        Add the brush
      </button>
      <button
        disabled={busy || chosenAt < 1}
        title="Move the chosen item one place earlier (Alt+Left on it)"
        onclick={() => void moveItem(chosenAt, -1)}
      >
        ← Earlier
      </button>
      <button
        disabled={busy || chosenAt < 0 || chosenAt >= current.items.length - 1}
        title="Move the chosen item one place later (Alt+Right on it)"
        onclick={() => void moveItem(chosenAt, 1)}
      >
        Later →
      </button>
      <label class="small">
        <input type="checkbox" bind:checked={removing} /> Remove items
      </label>
    {/if}
  </div>
  {#if pickmapError}<p class="error">Pickmaps: {pickmapError}</p>{/if}
  {#if paletteError}<p class="error">{paletteError}</p>{/if}
  {#if current}
    {#if current.items.length === 0}
      <p class="muted small">
        Empty. Choose something to draw with, then “Add the brush”{current.own
          ?.mine
          ? ", or add objects from the tile list"
          : ""}.
      </p>
    {/if}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class={["grid pane-scroll", { dropping: dropAt !== null }]}
      bind:this={gridEl}
      {@attach keepFocus(".cell")}
      {@attach listKeys({ items: ".cell", grid: true })}
      ondragover={(e) => dragOver(e, null)}
      ondragleave={(e) => {
        if (!(e.currentTarget as Node).contains(e.relatedTarget as Node))
          dropAt = null;
      }}
      ondrop={(e) => drop(e, null)}
    >
      {#each current.items as item, i (i)}
        {const src = $derived(itemThumb(item))}
        <button
          class={[
            "cell",
            {
              "drop-before": dropAt === i,
              selected: sameBrush(brush, item),
              removing: removing && current.own?.mine,
            },
          ]}
          ondragover={(e) => dragOver(e, i)}
          ondrop={(e) => drop(e, i)}
          onkeydown={(e) => {
            if (!e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight"))
              return;
            e.preventDefault();
            void moveItem(i, e.key === "ArrowLeft" ? -1 : 1, true);
          }}
          title={removing && current.own?.mine
            ? `Remove ${itemTitle(item)}`
            : itemTitle(item)}
          aria-label={removing && current.own?.mine
            ? `Remove ${itemTitle(item)}`
            : itemTitle(item)}
          onclick={() => {
            if (removing && current?.own?.mine)
              void setItems(
                current.items.filter((_, j) => j !== i),
                `Removed ${itemTitle(item)} from`,
              );
            else onchoose(item);
          }}
        >
          {#if src}<img {src} alt="" loading="lazy" />{:else}<span
              class="noimg"
            >
              ?
            </span>{/if}
          {#if item.kind !== "arch"}<span class="kind">
              {item.kind === "object" ? "•" : item.kind[0]}
            </span>{/if}
        </button>
      {/each}
    </div>
  {:else if !paletteKey}
    <p class="muted small">
      Palettes collect arches, presets, groups and prefabs. The pickmaps from
      crossfire-maps are built in.
    </p>
  {/if}
{:else if tab === "arches"}
  <ArchPalette
    {index}
    selected={brush?.kind === "arch" ? brush.arch : null}
    {recent}
    onselect={(arch) => onchoose({ kind: "arch", arch })}
  />
{:else}
  <input
    type="search"
    placeholder={tab === "groups" ? "Search groups" : "Search prefabs"}
    aria-label="Search"
    bind:value={query}
  />
  {#if library.error}<p class="error">{library.error}</p>{/if}
  {#if tab === "groups"}
    <div class="new">
      <button onclick={() => newGroup("random")}>New random group</button>
      <button onclick={() => newGroup("shape")}>New shape group</button>
    </div>
    <ul
      class="pane-scroll"
      {@attach listKeys({ items: "li > button:first-child" })}
    >
      {#each randoms as o (o.id)}
        {const n = $derived((o.data as RandomGroup).entries.length)}
        {@render row(
          o,
          { kind: "random", id: o.id },
          `random, ${n} arch${n === 1 ? "" : "es"}`,
        )}
      {/each}
      {#each shapes as o (o.id)}
        {@render row(o, { kind: "shape", id: o.id }, "shape")}
      {/each}
    </ul>
    {#if randoms.length + shapes.length === 0 && library.loaded}
      <p class="muted small">
        No groups yet. A random group picks arches by weight; a shape group
        joins walls and roads.
      </p>
    {/if}
    {#if shownBuiltins.length > 0}
      <h4>Built-in shape groups</h4>
      <ul
        class="pane-scroll"
        {@attach listKeys({ items: "li > button:first-child" })}
      >
        {#each shownBuiltins as b (b.family)}
          {const brushOf = $derived(familyBrush(b.family))}
          <li class={{ selected: sameBrush(brush, brushOf) }}>
            <button
              class="pick"
              onclick={() => onchoose(brushOf)}
              title={b.family}
            >
              {@render thumbs(shapePreview(b.group))}
              <span class="name">{b.family}</span>
            </button>
            <button
              class="edit"
              title="Make your own copy to change"
              onclick={() =>
                (editing = {
                  kind: "shape",
                  name: b.family,
                  shared: false,
                  data: b.group,
                  mine: true,
                })}
            >
              ⧉
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  {:else}
    <ul
      class="pane-scroll"
      {@attach listKeys({ items: "li > button:first-child" })}
    >
      {#each prefabs as o (o.id)}
        {const c = $derived(o.data as { width: number; height: number })}
        {@render row(
          o,
          { kind: "prefab", id: o.id },
          `${c.width} × ${c.height}`,
        )}
      {/each}
    </ul>
    {#if prefabs.length === 0 && library.loaded}
      <p class="muted small">
        No prefabs yet. Select an area on the map and choose “Save as prefab”.
      </p>
    {/if}
  {/if}
{/if}

{#if editing}
  <GroupEditor {editing} {index} onclose={closed} />
{/if}

<style>
  .undone {
    margin: 0 0 6px;
    padding: 4px 8px;
    border-radius: 4px;
    background: var(--note-bg);
    color: var(--note-text);
    font-size: 12px;
  }
  /* The tabs wrap onto a second row when the panel is too narrow. */
  .tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 2px;
    border-bottom: 1px solid var(--border);
    margin-bottom: 8px;
  }
  .tabs button {
    flex: 1 1 auto;
    white-space: nowrap;
    border: 0;
    background: none;
    padding: 4px 6px;
    border-bottom: 2px solid transparent;
    cursor: pointer;
    color: inherit;
  }
  .tabs button[aria-pressed="true"] {
    border-bottom-color: var(--accent);
    font-weight: 600;
  }
  input[type="search"] {
    width: 100%;
    box-sizing: border-box;
    padding: 6px 8px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
    color: inherit;
  }
  .new {
    display: flex;
    gap: 6px;
    margin: 6px 0;
    flex-wrap: wrap;
  }
  ul {
    list-style: none;
    margin: 4px 0 0;
    padding: 0;
    overflow: auto;
    max-height: 40vh;
  }
  li {
    display: flex;
    align-items: center;
    border-radius: 4px;
  }
  li:hover {
    background: var(--border);
  }
  li.selected {
    background: var(--accent);
    color: var(--on-accent);
  }
  .pick {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    border: 0;
    background: none;
    color: inherit;
    padding: 2px 4px;
    text-align: left;
    cursor: pointer;
  }
  .edit {
    border: 0;
    background: none;
    color: inherit;
    cursor: pointer;
    padding: 2px 6px;
  }
  .thumbs {
    display: flex;
    flex: none;
  }
  .thumbs img {
    width: 20px;
    height: 20px;
    image-rendering: pixelated;
    object-fit: contain;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .badge {
    margin-left: auto;
    font-size: 11px;
    opacity: 0.75;
    white-space: nowrap;
  }
  h4 {
    margin: 10px 0 4px;
    font-size: 12px;
    color: var(--muted);
  }
  .palette-bar {
    display: flex;
    gap: 4px;
    align-items: center;
  }
  .palette-bar select {
    flex: 1;
    min-width: 0;
    padding: 4px 6px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
    color: inherit;
  }
  .grid {
    min-height: 36px;
    display: grid;
    grid-template-columns: repeat(auto-fill, 36px);
    gap: 2px;
    align-content: start;
    max-height: 40vh;
    overflow: auto;
    margin-top: 6px;
  }
  .cell {
    position: relative;
    width: 36px;
    height: 36px;
    padding: 2px;
    border: 1px solid transparent;
    border-radius: 4px;
    background: none;
    cursor: pointer;
    color: inherit;
  }
  .cell:hover {
    border-color: var(--border);
  }
  .cell.selected {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 25%, transparent);
  }
  .grid.dropping {
    outline: 2px dashed var(--accent);
    outline-offset: 2px;
    min-height: 36px;
  }
  .cell.drop-before {
    box-shadow: -3px 0 0 var(--accent);
  }
  .cell.removing:hover {
    border-color: #c0392b;
    background: color-mix(in srgb, #c0392b 20%, transparent);
  }
  .cell img {
    width: 30px;
    height: 30px;
    object-fit: contain;
    image-rendering: pixelated;
  }
  .kind {
    position: absolute;
    right: 1px;
    bottom: 0;
    font-size: 10px;
    font-weight: 700;
    color: var(--accent);
  }
  .noimg {
    color: var(--muted);
  }
  .muted {
    color: var(--muted);
  }
  .small {
    font-size: 12px;
  }
  .error {
    color: #c0392b;
  }
  .swatch {
    display: inline-block;
    width: 14px;
    height: 14px;
    border-radius: 3px;
    flex: none;
    border: 1px solid var(--border);
  }
  .swatch.clear {
    background: repeating-linear-gradient(
      45deg,
      transparent 0 3px,
      var(--muted) 3px 4px
    );
  }
  .static {
    cursor: default;
  }
  .swatch.lock {
    border: 0;
    font-size: 11px;
    line-height: 14px;
    text-align: center;
  }
</style>
