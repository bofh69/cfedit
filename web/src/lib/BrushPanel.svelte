<script lang="ts">
  // The editor's brush picker: arches, groups (random and shape, saved or
  // built in from the wall families) and prefabs.
  import ArchPalette from "./ArchPalette.svelte";
  import GroupEditor from "./GroupEditor.svelte";
  import type { ArchIndex, EditorObject } from "./api";
  import { archThumb, sameBrush, type Brush, type Editing } from "./brush";
  import { builtinShapes, type RandomGroup, type ShapeGroup } from "./groups";
  import { library, loadLibrary } from "./library.svelte";

  let {
    index,
    brush,
    recent,
    onchoose,
  }: {
    index: ArchIndex | null;
    brush: Brush | null;
    recent: string[];
    onchoose: (b: Brush) => void;
  } = $props();

  void loadLibrary();

  type Tab = "arches" | "groups" | "prefabs";
  let tab = $state<Tab>(loadTab());
  let query = $state("");
  let editing = $state<Editing | null>(null);

  function loadTab(): Tab {
    try {
      const t = localStorage.getItem("cfedit.brushTab");
      if (t === "arches" || t === "groups" || t === "prefabs") return t;
    } catch {
      // Storage blocked.
    }
    return "arches";
  }

  $effect(() => {
    try {
      localStorage.setItem("cfedit.brushTab", tab);
    } catch {
      // Not remembered.
    }
  });

  const builtins = $derived(index ? builtinShapes(index) : []);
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

  function closed(savedId?: number) {
    const was = editing;
    editing = null;
    // Draw with what was just made.
    if (
      savedId !== undefined &&
      was &&
      was.kind !== "prefab" &&
      was.id === undefined
    )
      onchoose(
        was.kind === "random"
          ? { kind: "random", id: savedId }
          : { kind: "shape", id: savedId },
      );
  }
</script>

{#snippet thumbs(arches: string[])}
  <span class="thumbs">
    {#each arches as a, i (i)}
      {@const src = archThumb(a, index)}
      {#if src}<img {src} alt="" loading="lazy" />{/if}
    {/each}
  </span>
{/snippet}

{#snippet row(o: EditorObject, b: Brush, detail: string)}
  <li class:selected={sameBrush(brush, b)}>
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
      onclick={() => edit(o)}
    >
      {o.mine ? "✎" : "⧉"}
    </button>
  </li>
{/snippet}

<div class="tabs" role="tablist">
  <button
    role="tab"
    aria-selected={tab === "arches"}
    onclick={() => (tab = "arches")}
  >
    Arches
  </button>
  <button
    role="tab"
    aria-selected={tab === "groups"}
    onclick={() => (tab = "groups")}
  >
    Groups
  </button>
  <button
    role="tab"
    aria-selected={tab === "prefabs"}
    onclick={() => (tab = "prefabs")}
  >
    Prefabs
  </button>
</div>

{#if tab === "arches"}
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
    <ul>
      {#each randoms as o (o.id)}
        {@const n = (o.data as RandomGroup).entries.length}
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
      <ul>
        {#each shownBuiltins as b (b.family)}
          {@const brushOf = familyBrush(b.family)}
          <li class:selected={sameBrush(brush, brushOf)}>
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
    <ul>
      {#each prefabs as o (o.id)}
        {@const c = o.data as { width: number; height: number }}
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
  .tabs {
    display: flex;
    gap: 2px;
    border-bottom: 1px solid var(--border);
    margin-bottom: 8px;
  }
  .tabs button {
    flex: 1;
    border: 0;
    background: none;
    padding: 4px 6px;
    border-bottom: 2px solid transparent;
    cursor: pointer;
    color: inherit;
  }
  .tabs button[aria-selected="true"] {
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
    color: white;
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
  .muted {
    color: var(--muted);
  }
  .small {
    font-size: 12px;
  }
  .error {
    color: #c0392b;
  }
</style>
