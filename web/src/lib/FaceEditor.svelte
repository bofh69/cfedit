<script lang="ts">
  import { settle } from "./keys";
  // A `.face` file as a form: each face with its image and how the server
  // shows it (magic map colour, visibility, floor, smoothing face), and each
  // animation with its frames, which can be reordered, added and removed.
  import { tick } from "svelte";
  import ChoiceField from "./ChoiceField.svelte";
  import FacePreview from "./FacePreview.svelte";
  import { faceIndex, type ArchIndex, type FaceIndex } from "./api";
  import {
    animationFrames,
    FACE_FIELDS,
    FaceFile,
    faceAttrs,
    MAGICMAP_COLOURS,
    MAGICMAP_CSS,
    renamed,
    withFaceAttr,
    withFrames,
    type AnimationBlock,
    type FaceBlock,
    type Frames,
  } from "./facefile";

  let {
    text,
    index,
    readonly = false,
    onchange,
  }: {
    text: string;
    index: ArchIndex | null;
    readonly?: boolean;
    onchange?: (text: string) => void;
  } = $props();

  let file = $state.raw<FaceFile | null>(null);
  let parseError = $state<string | null>(null);
  let error = $state<string | null>(null);
  let lastEmitted: string | null = null;
  let known = $state.raw<FaceIndex | null>(null);
  const knownFaces = $derived(
    known ? new Set([...Object.keys(known.faces)]) : null,
  );
  /** Smoothing sprite sheets (`name_S.111`), wherever they are. */
  const sheets = $derived(
    Object.keys(known?.faces ?? {})
      .filter((n) => /_S\.[^.]+$/.test(n))
      .sort(),
  );
  void faceIndex().then((f) => (known = f));
  const listId = `faces-${Math.random().toString(36).slice(2, 8)}`;

  $effect(() => {
    const t = text;
    if (t === lastEmitted) return;
    try {
      file = FaceFile.parse(t);
      parseError = null;
      // What is shown now; text coming back to an earlier emit (redo)
      // must still be parsed.
      lastEmitted = t;
    } catch (e) {
      file = null;
      parseError = (e as Error).message;
    }
  });

  /** The blocks with their positions in the file. */
  const blocks = $derived(
    (file?.items ?? []).flatMap((item, at) =>
      typeof item === "string" ? [] : [{ at, block: item }],
    ),
  );
  const faces = $derived(
    blocks.filter(
      (b): b is { at: number; block: FaceBlock } => b.block.kind === "face",
    ),
  );
  const animations = $derived(
    blocks.filter(
      (b): b is { at: number; block: AnimationBlock } =>
        b.block.kind === "animation",
    ),
  );
  /** Faces this file defines, offered first when adding frames. */
  const ownFaces = $derived(faces.map((f) => f.block.name));
  const allFaces = $derived([
    ...ownFaces,
    ...Object.keys(known?.faces ?? {}).filter((f) => !ownFaces.includes(f)),
  ]);

  function emit(next: FaceFile) {
    file = next;
    error = null;
    const t = next.toText();
    lastEmitted = t;
    onchange?.(t);
  }

  function replace(at: number, block: FaceBlock | AnimationBlock) {
    if (file && !readonly) emit(file.replace(at, block));
  }

  const NAME = /^[A-Za-z0-9_.+-]+$/;
  function validName(name: string, kind: string): boolean {
    if (!NAME.test(name)) {
      error = `A ${kind} name is letters, digits and . _ + - (no spaces).`;
      return false;
    }
    if (blocks.some((b) => b.block.kind === kind && b.block.name === name)) {
      error = `This file already has the ${kind} ${name}.`;
      return false;
    }
    return true;
  }

  function setAttr(at: number, f: FaceBlock, key: string, raw: string) {
    const v = raw.trim();
    if (key === "visibility" && v !== "" && !/^-?\d+$/.test(v)) {
      error = "Visibility must be a whole number.";
      return;
    }
    replace(at, withFaceAttr(f, key, v === "" ? null : v, file!.newline));
  }

  function rename(at: number, b: FaceBlock | AnimationBlock, raw: string) {
    const name = raw.trim();
    if (name === b.name) return;
    if (!validName(name, b.kind)) return;
    replace(at, renamed(b, name, file!.newline));
  }

  function setFrames(at: number, a: AnimationBlock, next: Frames) {
    replace(at, withFrames(a, next, file!.newline));
  }

  function remove(at: number) {
    if (!file || readonly) return;
    // Undo brings it back, so no question first.
    const blocks = file.items.filter((b) => typeof b !== "string");
    const gone = file.items[at];
    emit(file.remove(at));
    if (typeof gone !== "object") return;
    // Focus the next one's ✕ (or the one before, or the add field).
    const kind = gone.kind;
    const same = blocks.filter((b) => b.kind === kind);
    const k = same.indexOf(gone);
    const label = (b: (typeof blocks)[number]) =>
      b.kind === "face"
        ? `Remove the face ${b.name}`
        : `Remove the animation ${b.name}`;
    const near = [same[k + 1], same[k - 1]].filter((b) => b !== undefined);
    void refocus(
      ...near.map(label),
      kind === "face" ? "New face name" : "New animation name",
    );
  }

  let newFace = $state("");
  function addFace() {
    const name = newFace.trim();
    if (!file || !validName(name, "face")) return;
    emit(file.add(file.newFace(name)));
    newFace = "";
  }

  let newAnim = $state("");
  function addAnimation() {
    const name = newAnim.trim();
    if (!file || !validName(name, "animation")) return;
    emit(file.add(file.newAnimation(name, ownFaces.slice(0, 1))));
    newAnim = "";
  }

  /** The frame being typed for each animation, by file position. */
  let adding = $state<Record<number, string>>({});
  function addFrame(at: number, a: AnimationBlock) {
    const face = (adding[at] ?? "").trim();
    if (!face) return;
    if (!NAME.test(face)) {
      error = "A face name has no spaces.";
      return;
    }
    const cur = animationFrames(a);
    setFrames(at, a, { ...cur, frames: [...cur.frames, face] });
    adding = { ...adding, [at]: "" };
  }

  /**
   * After a change re-draws the list, focuses the first enabled element
   * labelled one of `labels`, so the keyboard stays with what moved.
   */
  async function refocus(...labels: string[]) {
    await tick();
    for (const l of labels) {
      const el = document.querySelector<HTMLElement>(
        `[aria-label="${CSS.escape(l)}"]`,
      );
      if (el && !(el as HTMLButtonElement).disabled) return el.focus();
    }
  }

  function moveFrame(at: number, a: AnimationBlock, i: number, by: number) {
    const cur = animationFrames(a);
    const frames = [...cur.frames];
    const j = i + by;
    if (j < 0 || j >= frames.length) return;
    [frames[i], frames[j]] = [frames[j]!, frames[i]!];
    setFrames(at, a, { ...cur, frames });
    // Stay with the frame, so it can be moved on.
    const dir = by < 0 ? "earlier" : "later";
    const back = by < 0 ? "later" : "earlier";
    void refocus(`Move frame ${j + 1} ${dir}`, `Move frame ${j + 1} ${back}`);
  }

  function removeFrame(at: number, a: AnimationBlock, i: number) {
    const cur = animationFrames(a);
    setFrames(at, a, { ...cur, frames: cur.frames.filter((_, k) => k !== i) });
    void refocus(
      `Remove frame ${i + 1}`,
      `Remove frame ${i}`,
      `Frame to add to ${a.name}`,
    );
  }

  function setFacings(at: number, a: AnimationBlock, raw: string) {
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 8) {
      error = "Facings is a whole number from 1 to 8.";
      return;
    }
    setFrames(at, a, { ...animationFrames(a), facings: n });
  }

  const has = (f: FaceBlock, key: string) =>
    faceAttrs(f).find(([k]) => k === key)?.[1];
</script>

<datalist id={listId}>
  {#each allFaces as f (f)}<option value={f}></option>{/each}
</datalist>

{#if parseError}
  <p class="error">
    This face file does not parse ({parseError}); use the Text tab.
  </p>
{:else if file}
  {#if error}<p class="error" role="alert">{error}</p>{/if}

  <h3>Faces <span class="muted small">({faces.length})</span></h3>
  <p class="muted small">
    A face is one image (<code>name.base.111.png</code> is the face
    <code>name.111</code>). Its block says how the server shows it.
  </p>
  <ul class="cards">
    {#each faces as { at, block: f } (at)}
      {@const colour = has(f, "magicmap")}
      <li class="card">
        <FacePreview face={f.name} {index} caption={false} />
        <div class="fields">
          <label class="name">
            <span class="label">Face</span>
            <input
              value={f.name}
              {readonly}
              aria-label="Face name"
              onchange={(e) => rename(at, f, e.currentTarget.value)}
            />
          </label>
          {#each FACE_FIELDS as field (field.key)}
            <div class="field">
              <label
                class="label help"
                title={field.about}
                for={`${listId}-${at}-${field.key}`}
              >
                {field.label}
              </label>
              {#if field.key === "magicmap"}
                <span class="colour">
                  <span
                    class="swatch"
                    style:background={colour
                      ? (MAGICMAP_CSS[colour] ?? "transparent")
                      : "transparent"}
                  ></span>
                  <select
                    use:settle
                    id={`${listId}-${at}-${field.key}`}
                    value={colour ?? ""}
                    disabled={readonly}
                    onchange={(e) =>
                      setAttr(at, f, "magicmap", e.currentTarget.value)}
                  >
                    <option value="">none</option>
                    {#each MAGICMAP_COLOURS as c (c)}
                      <option value={c}>{c.replace("_", " ")}</option>
                    {/each}
                    {#if colour && !(MAGICMAP_COLOURS as readonly string[]).includes(colour)}
                      <option value={colour}>{colour} (unknown)</option>
                    {/if}
                  </select>
                </span>
              {:else if field.key === "is_floor"}
                <input
                  id={`${listId}-${at}-${field.key}`}
                  type="checkbox"
                  checked={has(f, "is_floor") === "1"}
                  disabled={readonly}
                  onchange={(e) =>
                    setAttr(
                      at,
                      f,
                      "is_floor",
                      e.currentTarget.checked ? "1" : "",
                    )}
                />
              {:else if field.key === "visibility"}
                <input
                  id={`${listId}-${at}-${field.key}`}
                  class="num"
                  inputmode="numeric"
                  value={has(f, "visibility") ?? ""}
                  placeholder="0"
                  {readonly}
                  onchange={(e) =>
                    setAttr(at, f, "visibility", e.currentTarget.value)}
                />
              {:else}
                <span class="smooth">
                  <ChoiceField
                    id={`${listId}-${at}-${field.key}`}
                    value={has(f, field.key)}
                    near={sheets}
                    nearLabel="Smoothing sheets"
                    all={knownFaces}
                    what="face"
                    sheet
                    face={has(f, field.key)}
                    {index}
                    {readonly}
                    onchange={(v) => setAttr(at, f, field.key, v ?? "")}
                  />
                </span>
              {/if}
            </div>
          {/each}
          {#each faceAttrs(f).filter(([k]) => !FACE_FIELDS.some((d) => d.key === k)) as [k, v], i (i)}
            <p class="muted small">Also: <code>{k} {v}</code> (Text tab).</p>
          {/each}
        </div>
        {#if !readonly}
          <button
            class="link remove"
            title="Remove this face"
            aria-label={`Remove the face ${f.name}`}
            onclick={() => remove(at)}
          >
            ✕
          </button>
        {/if}
      </li>
    {/each}
  </ul>
  {#if !readonly}
    <div class="add">
      <input
        list={listId}
        placeholder="name.111"
        aria-label="New face name"
        bind:value={newFace}
        onkeydown={(e) => e.key === "Enter" && addFace()}
      />
      <button onclick={addFace} disabled={!newFace.trim()}>Add face</button>
    </div>
  {/if}

  <h3>Animations <span class="muted small">({animations.length})</span></h3>
  <p class="muted small">
    An animation shows its frames in turn. With more than one facing, the frames
    are split evenly between the directions the object can face.
  </p>
  <ul class="cards">
    {#each animations as { at, block: a } (at)}
      {@const fr = animationFrames(a)}
      <li class="card anim">
        <FacePreview frames={fr.frames} {index} caption={false} />
        <div class="fields">
          <label class="name">
            <span class="label">Animation</span>
            <input
              value={a.name}
              {readonly}
              aria-label="Animation name"
              onchange={(e) => rename(at, a, e.currentTarget.value)}
            />
          </label>
          <div class="field">
            <label
              class="label help"
              title="How many directions the frames are split into"
              for={`${listId}-${at}-facings`}
            >
              Facings
            </label>
            <input
              id={`${listId}-${at}-facings`}
              class="num"
              type="number"
              min="1"
              max="8"
              value={fr.facings}
              {readonly}
              onchange={(e) => setFacings(at, a, e.currentTarget.value)}
            />
            {#if fr.frames.length % fr.facings}
              <span class="warn small">
                {fr.frames.length} frames do not split into {fr.facings}.
              </span>
            {/if}
          </div>
          <ol class="frames" aria-label={`Frames of ${a.name}`}>
            {#each fr.frames as face, i (i)}
              <li>
                <FacePreview {face} {index} size={32} caption={false} />
                <code class="small">{face}</code>
                {#if !readonly}
                  <span class="frame-actions">
                    <button
                      class="link"
                      title="Earlier"
                      aria-label={`Move frame ${i + 1} earlier`}
                      disabled={i === 0}
                      onclick={() => moveFrame(at, a, i, -1)}
                    >
                      ←
                    </button>
                    <button
                      class="link"
                      title="Later"
                      aria-label={`Move frame ${i + 1} later`}
                      disabled={i === fr.frames.length - 1}
                      onclick={() => moveFrame(at, a, i, 1)}
                    >
                      →
                    </button>
                    <button
                      class="link"
                      title="Remove"
                      aria-label={`Remove frame ${i + 1}`}
                      onclick={() => removeFrame(at, a, i)}
                    >
                      ✕
                    </button>
                  </span>
                {/if}
              </li>
            {/each}
          </ol>
          {#if !readonly}
            <div class="add">
              <input
                list={listId}
                placeholder="face name"
                aria-label={`Frame to add to ${a.name}`}
                value={adding[at] ?? ""}
                oninput={(e) =>
                  (adding = { ...adding, [at]: e.currentTarget.value })}
                onkeydown={(e) => e.key === "Enter" && addFrame(at, a)}
              />
              <button
                onclick={() => addFrame(at, a)}
                disabled={!(adding[at] ?? "").trim()}
              >
                Add frame
              </button>
            </div>
          {/if}
        </div>
        {#if !readonly}
          <button
            class="link remove"
            title="Remove this animation"
            aria-label={`Remove the animation ${a.name}`}
            onclick={() => remove(at)}
          >
            ✕
          </button>
        {/if}
      </li>
    {/each}
  </ul>
  {#if !readonly}
    <div class="add">
      <input
        placeholder="animation name"
        aria-label="New animation name"
        bind:value={newAnim}
        onkeydown={(e) => e.key === "Enter" && addAnimation()}
      />
      <button onclick={addAnimation} disabled={!newAnim.trim()}>
        Add animation
      </button>
    </div>
  {/if}
{/if}

<style>
  h3 {
    margin: 16px 0 4px;
    font-size: 15px;
  }
  .cards {
    list-style: none;
    margin: 8px 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
    gap: 8px;
  }
  .card {
    position: relative;
    display: flex;
    gap: 12px;
    align-items: flex-start;
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 8px 28px 8px 8px;
  }
  .card.anim {
    grid-column: 1 / -1;
  }
  .fields {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .name,
  .field {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
  }
  .label {
    width: 120px;
    flex: none;
    font-size: 12px;
    color: var(--muted);
  }
  /* The whole label box shows the help cursor and its tooltip. */
  .help {
    cursor: help;
  }
  input:not([type="checkbox"]),
  select {
    padding: 2px 4px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: inherit;
    font: inherit;
    min-width: 0;
  }
  .name input {
    flex: 1;
    font-family: ui-monospace, monospace;
  }
  .num {
    width: 5em;
  }
  .colour {
    display: inline-flex;
    gap: 6px;
    align-items: center;
  }
  .smooth {
    flex: 1;
    min-width: 0;
  }
  .swatch {
    width: 14px;
    height: 14px;
    border: 1px solid var(--border);
    border-radius: 3px;
  }
  .frames {
    list-style: none;
    margin: 4px 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .frames li {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 4px;
    min-width: 72px;
  }
  .frame-actions {
    display: flex;
    gap: 2px;
  }
  .add {
    display: flex;
    gap: 6px;
    align-items: center;
    margin: 4px 0;
  }
  .remove {
    position: absolute;
    top: 4px;
    right: 4px;
  }
  .link {
    border: 0;
    background: none;
    cursor: pointer;
    color: var(--accent);
    padding: 0 3px;
  }
  .link:disabled {
    color: var(--muted);
    cursor: default;
  }
  .muted {
    color: var(--muted);
  }
  .warn {
    color: #b9770e;
  }
  .small {
    font-size: 12px;
  }
  .error {
    color: #c0392b;
  }
</style>
