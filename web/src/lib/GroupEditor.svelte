<script lang="ts">
  // Edits a random group, a shape group or a content type, or the name and
  // sharing of a prefab, palette or example, in a dialog.
  import type { ArchIndex } from "./api";
  import IconButton from "./IconButton.svelte";
  import { inField, keepFocus, settle, tableKeys } from "./keys";
  import { archThumb } from "./brush";
  import {
    builtinShapes,
    emptySlots,
    percentages,
    SLOT_GLYPHS,
    SLOT_NAMES,
    type Piece,
    type RandomGroup,
    type ShapeGroup,
  } from "./groups";
  import {
    library,
    ofKind,
    randomGroup,
    removeObject,
    saveObject,
  } from "./library.svelte";
  import type { Editing } from "./brush";
  import {
    describeKey,
    descendants,
    learn,
    libraryTokens,
    tokenName,
    DIRECTIONS,
    type ContentType,
    type Example,
    type Types,
  } from "./contentfill";

  let {
    editing,
    index,
    onclose,
  }: {
    editing: Editing;
    index: ArchIndex | null;
    /** Called when done, with the saved object's id if one was saved. */
    onclose: (savedId?: number, deleted?: { id: number; name: string }) => void;
  } = $props();

  // A working copy; nothing changes until Save.
  // svelte-ignore state_referenced_locally
  let name = $state(editing.name);
  // svelte-ignore state_referenced_locally
  let shared = $state(editing.shared);
  // svelte-ignore state_referenced_locally
  let random = $state<RandomGroup>(
    editing.kind === "random"
      ? ($state.snapshot(editing.data) as RandomGroup)
      : { entries: [] },
  );
  // svelte-ignore state_referenced_locally
  let shape = $state<ShapeGroup>(
    editing.kind === "shape"
      ? normaliseShape($state.snapshot(editing.data) as ShapeGroup)
      : { slots: Array<Piece | null>(16).fill(null), joins: [] },
  );
  // svelte-ignore state_referenced_locally
  let joinsText = $state((shape.joins ?? []).join(" "));
  // svelte-ignore state_referenced_locally
  let content = $state<ContentType>({
    parent: null,
    layers: "floor",
    colour: "#3a9ad9",
    ...(editing.kind === "content"
      ? ($state.snapshot(editing.data) as Partial<ContentType>)
      : {}),
  });
  const contentTypes = $derived(ofKind<ContentType>("content"));
  /** Types this one may be a sub-type of: not itself or its own sub-types. */
  const parents = $derived.by(() => {
    const types: Types = new Map(
      contentTypes.map((o) => [o.id, { ...o.data, name: o.name }]),
    );
    const own =
      editing.id !== undefined ? descendants(types, editing.id) : new Set();
    return contentTypes.filter((o) => !own.has(o.id));
  });
  /**
   * What the examples teach about this type and its sub-types: the tiles
   * they use, how often, and what was seen next to each on every side.
   */
  const learned = $derived.by(() => {
    const id = editing.id;
    if (editing.kind !== "content" || id === undefined) return [];
    const types: Types = new Map(
      contentTypes.map((o) => [o.id, { ...o.data, name: o.name }]),
    );
    const tok = libraryTokens(library.objects, families, randomGroup);
    const rules = learn(
      ofKind<Example>("example").map((o) => o.data),
      types,
      tok,
    );
    const name = tokenName(library.objects);
    return [...descendants(types, id)].flatMap((t) => {
      const m = rules.counts.get(t);
      if (!m) return [];
      const total = [...m.values()].reduce((a, b) => a + b, 0);
      return [
        {
          type: types.get(t)?.name ?? "?",
          tiles: [...m]
            .sort((a, b) => b[1] - a[1])
            .map(([tile, k]) => ({
              key: describeKey(rules.keys[tile]!, name),
              share: k / total,
              sides: [0, 1, 2, 3].map((d) => {
                const seen = rules.adj[d]!.get(tile);
                return seen
                  ? [...seen]
                      .map((u) => describeKey(rules.keys[u]!, name))
                      .join("; ")
                  : null;
              }),
            })),
        },
      ];
    });
  });
  /** Examples that label tiles with this type or one of its sub-types. */
  const examplesOf = $derived.by(() => {
    const id = editing.id;
    if (id === undefined) return 0;
    const types: Types = new Map(
      contentTypes.map((o) => [o.id, { ...o.data, name: o.name }]),
    );
    const ids = descendants(types, id);
    return ofKind<Example>("example").filter((o) =>
      o.data.cells.some((c) => c.label !== null && ids.has(c.label)),
    ).length;
  });
  let error = $state<string | null>(null);
  let busy = $state(false);

  // ── Undo inside the dialog ──────────────────────────────────────────
  // Every change to the working copy is a step; quick changes in a row
  // (typing a name) make one step.
  const snapshot = () =>
    JSON.stringify({ name, shared, random, shape, joinsText, content });
  let past = $state.raw<string[]>([]);
  let future = $state.raw<string[]>([]);
  let current = "";
  let lastChange = 0;
  let restoring = false;

  $effect(() => {
    const now = snapshot();
    if (current === "") {
      current = now;
      return;
    }
    if (now === current) return;
    if (restoring) restoring = false;
    else {
      const t = Date.now();
      if (t - lastChange > 700 || past.length === 0)
        past = [...past.slice(-199), current];
      lastChange = t;
      future = [];
    }
    current = now;
  });

  function apply(state: string) {
    // The same state: no change for the effect to see, so nothing to mark.
    if (state === current) return;
    const v = JSON.parse(state) as {
      name: string;
      shared: boolean;
      random: RandomGroup;
      shape: ShapeGroup;
      joinsText: string;
      content: ContentType;
    };
    restoring = true;
    lastChange = 0;
    name = v.name;
    shared = v.shared;
    random = v.random;
    shape = v.shape;
    joinsText = v.joinsText;
    content = v.content;
  }

  /** Whether closing without saving may go ahead: no changes, or confirmed. */
  function mayDiscard(): boolean {
    return (
      past.length === 0 ||
      confirm(`Discard your changes to “${editing.name || "this"}”?`)
    );
  }

  function undoStep() {
    const prev = past.at(-1);
    if (prev === undefined) return;
    future = [...future, current];
    past = past.slice(0, -1);
    apply(prev);
  }

  function redoStep() {
    const next = future.at(-1);
    if (next === undefined) return;
    past = [...past, current];
    future = future.slice(0, -1);
    apply(next);
  }

  function onkeydown(e: KeyboardEvent) {
    if (!(e.ctrlKey || e.metaKey)) return;
    // Text fields keep their own undo while typing in them.
    if (inField(e)) return;
    const key = e.key.toLowerCase();
    if (key === "z" && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      undoStep();
    } else if ((key === "z" && e.shiftKey) || key === "y") {
      e.preventDefault();
      e.stopPropagation();
      redoStep();
    }
  }
  let dialog: HTMLDialogElement | undefined = $state();

  $effect(() => {
    dialog?.showModal();
  });

  function normaliseShape(g: ShapeGroup): ShapeGroup {
    const slots = Array.from({ length: 16 }, (_, i) => g.slots?.[i] ?? null);
    return { slots, joins: g.joins ?? [], interior: g.interior ?? null };
  }

  /** What kind of thing the shape's interior is. */
  function interiorKind(): "none" | "arch" | "random" | "content" {
    const i = shape.interior;
    if (!i) return "none";
    if (typeof i === "string") return "arch";
    return "random" in i ? "random" : "content";
  }
  function setInteriorKind(kind: string) {
    shape.interior =
      kind === "arch"
        ? ""
        : kind === "random"
          ? { random: randoms[0]?.id ?? 0 }
          : kind === "content"
            ? { content: contentTypes[0]?.id ?? 0 }
            : null;
  }

  const archNames = $derived(index ? Object.keys(index.arches).sort() : []);
  const randoms = $derived(
    ofKind<RandomGroup>("random").filter((o) => o.id !== editing.id),
  );
  const families = $derived(index ? builtinShapes(index) : []);
  const pct = $derived(percentages(random.entries));
  const canSave = $derived(editing.mine || editing.id === undefined);

  // Slots laid out like the design document's tables: ends and straights,
  // then corners and T pieces.
  const ORDER = [0, 1, 2, 4, 8, 5, 10, 15, 3, 6, 12, 9, 7, 11, 13, 14];

  function slotKind(p: Piece | null): "arch" | "random" {
    return p && typeof p === "object" ? "random" : "arch";
  }

  function fromFamily(family: string) {
    const f = families.find((x) => x.family === family);
    if (!f) return;
    shape.slots = [...f.group.slots];
    if (!name.trim()) name = family;
  }

  async function save(asCopy = false) {
    error = null;
    busy = true;
    try {
      let data: unknown = editing.data;
      if (editing.kind === "random") {
        data = {
          entries: random.entries
            .map((e) => ({ arch: e.arch.trim(), weight: Number(e.weight) }))
            .filter((e) => e.arch && e.weight > 0),
        };
      } else if (editing.kind === "content") {
        data = { ...content };
      } else if (editing.kind === "shape") {
        data = {
          slots: shape.slots.map((p) =>
            typeof p === "string" ? p.trim() || null : p,
          ),
          joins: joinsText.split(/[\s,]+/).filter(Boolean),
          interior:
            typeof shape.interior === "string"
              ? shape.interior.trim() || null
              : (shape.interior ?? null),
        };
      }
      const copy = asCopy || !canSave;
      const saved = await saveObject({
        id: copy ? undefined : editing.id,
        kind: editing.kind,
        name: copy && name === editing.name ? `${name} (copy)` : name,
        shared,
        data,
        version: editing.version,
      });
      dialog?.close();
      onclose(saved.id);
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = false;
    }
  }

  async function remove() {
    if (editing.id === undefined) return;
    // No question first: the panel offers to undo the deletion.
    const id = editing.id;
    busy = true;
    try {
      await removeObject(id);
      onclose(undefined, { id, name: editing.name });
      dialog?.close();
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = false;
    }
  }

  const title = $derived(
    {
      random: "Random group",
      shape: "Shape group",
      prefab: "Prefab",
      palette: "Palette",
      content: "Content type",
      example: "Example",
    }[editing.kind],
  );
</script>

<datalist id="cfedit-arch-names">
  {#each archNames as a (a)}<option value={a}></option>{/each}
</datalist>

<dialog
  bind:this={dialog}
  onclose={() => onclose()}
  oncancel={(e) => {
    // Escape: ask first when there are changes.
    if (!mayDiscard()) e.preventDefault();
  }}
  {onkeydown}
>
  <form method="dialog" onsubmit={(e) => e.preventDefault()}>
    <h2>{editing.id === undefined ? `New ${title.toLowerCase()}` : title}</h2>
    {#if !canSave}
      <p class="muted">
        This belongs to someone else, or is built in; saving makes your own
        copy.
      </p>
    {/if}
    <div class="meta">
      <label>
        Name <input bind:value={name} required maxlength="200" />
      </label>
      <label title="Shared objects can be used by everyone who edits maps">
        <input type="checkbox" bind:checked={shared} /> Shared
      </label>
    </div>

    {#if editing.kind === "random"}
      <p class="muted">
        Each tile gets one of these, picked by weight. Give an arch twice the
        weight to make it twice as likely.
      </p>
      <table
        use:tableKeys
        class="entries"
        use:keepFocus={'button[aria-label^="Remove"]'}
      >
        <thead>
          <tr><th></th><th>Arch</th><th>Weight</th><th>Share</th><th></th></tr>
        </thead>
        <tbody>
          {#each random.entries as e, i (i)}
            {@const src = archThumb(e.arch, index)}
            <tr>
              <td class="thumb">
                {#if src}<img {src} alt="" />{/if}
              </td>
              <td>
                <input
                  bind:value={e.arch}
                  list="cfedit-arch-names"
                  aria-label="Arch"
                />
              </td>
              <td>
                <input
                  type="number"
                  min="0"
                  step="1"
                  bind:value={e.weight}
                  aria-label="Weight"
                  class="num"
                />
              </td>
              <td class="pct">{pct[i]?.toFixed(1)}%</td>
              <td>
                <button
                  type="button"
                  class="link"
                  title="Remove"
                  aria-label={`Remove ${e.arch || `entry ${i + 1}`}`}
                  onclick={() =>
                    (random.entries = random.entries.filter((_, j) => j !== i))}
                >
                  ✕
                </button>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
      <button
        type="button"
        onclick={() =>
          (random.entries = [...random.entries, { arch: "", weight: 1 }])}
      >
        Add arch
      </button>
    {:else if editing.kind === "shape"}
      <p class="muted">
        Each slot is the piece for one way of joining the neighbours (lines show
        the joined sides, north up). Empty slots fall back to the nearest piece.
      </p>
      {#if families.length > 0}
        <label>
          Fill the slots from a wall family
          <select
            use:settle
            onchange={(e) => {
              fromFamily(e.currentTarget.value);
              e.currentTarget.value = "";
            }}
          >
            <option value="">Choose…</option>
            {#each families as f (f.family)}
              <option value={f.family}>{f.family}</option>
            {/each}
          </select>
        </label>
      {/if}
      <div class="slots">
        {#each ORDER as m (m)}
          {@const p = shape.slots[m] ?? null}
          {@const src = typeof p === "string" ? archThumb(p, index) : null}
          <div class="slot">
            <div class="head" title={SLOT_NAMES[m]}>
              <span class="glyph">{SLOT_GLYPHS[m]}</span>
              {SLOT_NAMES[m]}
              {#if src}<img {src} alt="" />{/if}
            </div>
            {#if slotKind(p) === "arch"}
              <input
                value={(p as string | null) ?? ""}
                list="cfedit-arch-names"
                aria-label={`${SLOT_NAMES[m]} arch`}
                oninput={(e) =>
                  (shape.slots[m] = e.currentTarget.value || null)}
              />
            {/if}
            {#if randoms.length > 0}
              <select
                use:settle
                aria-label={`${SLOT_NAMES[m]}: random group`}
                value={p && typeof p === "object" ? String(p.random) : ""}
                onchange={(e) => {
                  const v = e.currentTarget.value;
                  shape.slots[m] = v ? { random: Number(v) } : null;
                }}
              >
                <option value="">
                  {p && typeof p === "object"
                    ? "an arch"
                    : "or a random group…"}
                </option>
                {#each randoms as r (r.id)}
                  <option value={String(r.id)}>{r.name}</option>
                {/each}
              </select>
            {/if}
          </div>
        {/each}
      </div>
      <label class="joins">
        Also joins to (arch names, e.g. doors)
        <input bind:value={joinsText} placeholder="door_1 door_2" />
      </label>
      <div class="interior">
        <label
          title="A rectangle drawn with Shift (filled) gets the walls on its edge and this inside"
        >
          Inside filled rectangles
          <select
            use:settle
            value={interiorKind()}
            onchange={(e) => setInteriorKind(e.currentTarget.value)}
          >
            <option value="none">nothing (walls everywhere)</option>
            <option value="arch">an arch</option>
            <option value="random" disabled={randoms.length === 0}>
              a random group
            </option>
            <option value="content" disabled={contentTypes.length === 0}>
              a content type, to generate
            </option>
          </select>
        </label>
        {#if typeof shape.interior === "string"}
          <input
            value={shape.interior}
            list="cfedit-arch-names"
            aria-label="Interior arch"
            oninput={(e) => (shape.interior = e.currentTarget.value)}
          />
        {:else if shape.interior && "random" in shape.interior}
          <select
            use:settle
            aria-label="Interior random group"
            value={String(shape.interior.random)}
            onchange={(e) =>
              (shape.interior = { random: Number(e.currentTarget.value) })}
          >
            {#each randoms as r (r.id)}
              <option value={String(r.id)}>{r.name}</option>
            {/each}
          </select>
        {:else if shape.interior && "content" in shape.interior}
          <select
            use:settle
            aria-label="Interior content type"
            value={String(shape.interior.content)}
            onchange={(e) =>
              (shape.interior = { content: Number(e.currentTarget.value) })}
          >
            {#each contentTypes as t (t.id)}
              <option value={String(t.id)}>{t.name}</option>
            {/each}
          </select>
        {/if}
      </div>
      {#if emptySlots(shape).length > 0 && emptySlots(shape).length < 16}
        <p class="warn">
          Empty: {emptySlots(shape).join(", ")}.
        </p>
      {/if}
    {:else if editing.kind === "content"}
      <p class="muted">
        Paint this type on a map, and Generate fills it with tiles learned from
        the examples of this type and its sub-types.
      </p>
      <div class="content-form">
        <label>
          Sub-type of
          <select
            use:settle
            value={content.parent === null ? "" : String(content.parent)}
            onchange={(e) =>
              (content.parent = e.currentTarget.value
                ? Number(e.currentTarget.value)
                : null)}
          >
            <option value="">nothing (a top-level type)</option>
            {#each parents as p (p.id)}
              <option value={String(p.id)}>{p.name}</option>
            {/each}
          </select>
        </label>
        <label>
          Fills
          <select bind:value={content.layers}>
            <option value="floor">the floor (keeps what stands on it)</option>
            <option value="all">the floor and what stands on it</option>
          </select>
        </label>
        <label>
          Colour on the map <input type="color" bind:value={content.colour} />
        </label>
      </div>
      {#if editing.id !== undefined}
        <p class="muted">
          {examplesOf} example{examplesOf === 1 ? "" : "s"} label tiles with this
          type or its sub-types.
        </p>
      {/if}
      {#if learned.length > 0}
        <details class="learned">
          <summary>What the examples teach</summary>
          <p class="muted small">
            The tiles Generate may use, how often, and what the examples showed
            next to each. A side with nothing seen allows anything.
          </p>
          {#each learned as l (l.type)}
            {#if learned.length > 1}<h4>{l.type}</h4>{/if}
            <ul>
              {#each l.tiles as t, i (i)}
                <li>
                  <strong>{t.key}</strong>
                  <span class="muted">{Math.round(t.share * 100)}%</span>
                  <dl>
                    {#each DIRECTIONS as dir, d (dir)}
                      <dt>{dir}</dt>
                      <dd class:muted={!t.sides[d]}>
                        {t.sides[d] ?? "anything"}
                      </dd>
                    {/each}
                  </dl>
                </li>
              {/each}
            </ul>
          {/each}
        </details>
      {/if}
    {:else if editing.kind === "example"}
      {@const ex = editing.data as Example}
      <p class="muted">
        {ex.width} × {ex.height} tiles{ex.source ? ` from ${ex.source}` : ""}, {ex.cells.filter(
          (c) => c.label !== null,
        ).length} labelled.
      </p>
    {:else if editing.kind === "palette"}
      <p class="muted">
        {(editing.data as { items?: unknown[] }).items?.length ?? 0} items. Add and
        remove them in the Palettes tab.
      </p>
    {:else}
      <p class="muted">
        {(editing.data as { width?: number }).width} × {(
          editing.data as { height?: number }
        ).height} tiles, {(editing.data as { objects?: unknown[] }).objects
          ?.length ?? 0} objects.
      </p>
    {/if}

    {#if error}<p class="error">{error}</p>{/if}
    <div class="buttons">
      {#if editing.id !== undefined && editing.mine}
        <button type="button" class="danger" disabled={busy} onclick={remove}>
          Delete
        </button>
      {/if}
      <IconButton
        icon="undo"
        label="Undo"
        shortcut="Ctrl+Z"
        hint="Undo the last change in this dialog"
        disabled={past.length === 0}
        onclick={undoStep}
      />
      <IconButton
        icon="redo"
        label="Redo"
        shortcut="Ctrl+Y"
        hint="Redo what was undone"
        disabled={future.length === 0}
        onclick={redoStep}
      />
      <span class="grow"></span>
      <button
        type="button"
        onclick={() => {
          if (mayDiscard()) dialog?.close();
        }}
      >
        Cancel
      </button>
      {#if editing.id !== undefined && editing.mine}
        <button type="button" disabled={busy} onclick={() => save(true)}>
          Save as a copy
        </button>
      {/if}
      <button
        type="button"
        class="primary"
        disabled={busy || !name.trim()}
        onclick={() => save()}
      >
        {canSave ? "Save" : "Save my copy"}
      </button>
    </div>
  </form>
</dialog>

<style>
  dialog {
    max-width: min(860px, 94vw);
    width: 100%;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--bg);
    color: var(--text);
    padding: 16px 20px;
  }
  dialog::backdrop {
    background: rgba(0, 0, 0, 0.4);
  }
  h2 {
    margin: 0 0 12px;
    font-size: 16px;
  }
  .meta {
    display: flex;
    gap: 16px;
    align-items: center;
    flex-wrap: wrap;
    margin-bottom: 8px;
  }
  input:not([type="checkbox"]),
  select {
    padding: 4px 6px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: inherit;
    min-width: 0;
  }
  .num {
    width: 70px;
  }
  .entries td,
  .entries th {
    padding: 2px 6px 2px 0;
    text-align: left;
  }
  .thumb img,
  .head img {
    width: 24px;
    height: 24px;
    image-rendering: pixelated;
    object-fit: contain;
  }
  .thumb {
    width: 28px;
  }
  .pct {
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .slots {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
    gap: 8px;
    margin: 8px 0;
  }
  .slot {
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 6px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    color: var(--muted);
    min-height: 24px;
  }
  .glyph {
    font-family: ui-monospace, monospace;
    font-size: 16px;
    color: var(--text);
  }
  .joins {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .buttons {
    display: flex;
    gap: 8px;
    margin-top: 16px;
  }
  .grow {
    flex: 1;
  }
  .muted {
    color: var(--muted);
  }
  .warn {
    color: #b9770e;
  }
  .error {
    color: #c0392b;
  }
  .link {
    border: 0;
    background: none;
    cursor: pointer;
    color: var(--muted);
  }
  .content-form {
    display: grid;
    gap: 8px;
    margin: 8px 0;
  }
  .interior {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
    margin: 8px 0;
  }
  .learned {
    margin: 8px 0;
    max-height: 40vh;
    overflow: auto;
  }
  .learned ul {
    padding-left: 18px;
    margin: 4px 0;
  }
  .learned li {
    margin-bottom: 6px;
  }
  .learned h4 {
    margin: 8px 0 2px;
  }
  .learned dl {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 0 8px;
    margin: 2px 0 0;
    font-size: 12px;
  }
  .learned dt {
    color: var(--muted);
  }
  .learned dd {
    margin: 0;
  }
</style>
