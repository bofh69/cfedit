<script lang="ts">
  import { listKeys, tableKeys } from "./keys";
  // An arch file (`.arc`) as a form: the arches it defines, each with its
  // faces and its attributes laid out by object type, with descriptions.
  // Multi-part arches show their parts (`More`) under the head.
  import FacePreview from "./FacePreview.svelte";
  import ObjectForm from "./ObjectForm.svelte";
  import { faceIndex, type ArchIndex, type FaceIndex } from "./api";
  import { ATTR_NAME, MapDocument, type MapObject } from "./mapdoc";
  import { go } from "./route";

  let {
    text,
    index,
    readonly = false,
    path,
    onchange,
  }: {
    text: string;
    index: ArchIndex | null;
    readonly?: boolean;
    /** The file's path (`arch/…`), to offer what is in its folder. */
    path?: string;
    onchange?: (text: string) => void;
  } = $props();

  /** The folder in the arch repository (the path without its mount). */
  const folder = $derived(
    path ? path.split("/").slice(1, -1).join("/") : undefined,
  );
  let doc = $state.raw<MapDocument | null>(null);
  let parseError = $state<string | null>(null);
  let lastEmitted: string | null = null;
  let faces = $state.raw<FaceIndex | null>(null);
  void faceIndex().then((f) => (faces = f));

  // Parse text from outside, but not the text this editor just produced
  // (which would give every object a new id).
  $effect(() => {
    const t = text;
    if (t === lastEmitted) return;
    try {
      doc = MapDocument.parseArch(t);
      parseError = null;
      // What is shown now; text coming back to an earlier emit (redo)
      // must still be parsed.
      lastEmitted = t;
    } catch (e) {
      doc = null;
      parseError = (e as Error).message;
    }
  });

  interface Arch {
    head: MapObject;
    parts: MapObject[];
  }
  /** The arches in file order, each head with the parts joined by `More`. */
  const arches = $derived.by((): Arch[] => {
    const out: Arch[] = [];
    let more = false;
    for (const item of doc?.items ?? []) {
      if (typeof item === "string") {
        if (item.trim() === "More") more = true;
        continue;
      }
      const last = out.at(-1);
      if (more && last) last.parts.push(item);
      else out.push({ head: item, parts: [] });
      more = false;
    }
    return out;
  });

  /** The chosen arch and part (0: the head), by position. */
  let chosen = $state({ arch: 0, part: 0 });
  const arch = $derived(arches[Math.min(chosen.arch, arches.length - 1)]);
  const object = $derived(
    arch ? (chosen.part === 0 ? arch.head : arch.parts[chosen.part - 1]) : null,
  );
  let view = $state<"form" | "raw">("form");

  const attr = (o: MapObject, k: string) =>
    o.view.attrs.find(([key]) => key === k)?.[1]?.trim();

  function framesOf(o: MapObject): string[] | undefined {
    const a = attr(o, "animation");
    return a ? faces?.animations[a]?.frames : undefined;
  }

  function emit(next: MapDocument) {
    doc = next;
    const t = next.toText();
    lastEmitted = t;
    onchange?.(t);
  }

  function set(o: MapObject, key: string, value: string | null) {
    if (!doc || readonly) return;
    emit(doc.replace(o.withAttr(key, value, doc.newline)));
  }

  function setBlock(o: MapObject, key: string, value: string) {
    if (!doc || readonly) return;
    const v = value.replace(/\r?\n$/, "");
    try {
      emit(doc.replace(o.withBlock(key, v === "" ? null : v, doc.newline)));
      blockError = null;
    } catch (e) {
      // A line that would end the block early, say.
      blockError = { key, message: (e as Error).message };
    }
  }

  let blockError = $state<{ key: string; message: string } | null>(null);
  let newKey = $state("");
  let newValue = $state("");
  let rawError = $state<string | null>(null);
  function addAttr(o: MapObject) {
    const key = newKey.trim();
    if (!ATTR_NAME.test(key)) {
      rawError = "Attribute names are letters, digits and _.";
      return;
    }
    rawError = null;
    set(o, key, newValue.trim());
    newKey = newValue = "";
  }

  /** What an arch is, for the list: its name attribute or its type. */
  function subtitle(o: MapObject): string {
    const name = attr(o, "name");
    const type = attr(o, "type");
    return [name && `“${name}”`, type && `type ${type}`]
      .filter(Boolean)
      .join(" · ");
  }
</script>

{#if parseError}
  <p class="error">
    This arch file does not parse ({parseError}); use the Text tab.
  </p>
{:else if arches.length === 0}
  <p class="muted">No arches in this file.</p>
{:else}
  <div class="arches">
    <ul class="list" aria-label="Arches in this file" use:listKeys>
      {#each arches as a, i (i)}
        <li>
          <button
            class:selected={chosen.arch === i && chosen.part === 0}
            aria-pressed={chosen.arch === i && chosen.part === 0}
            onclick={() => (chosen = { arch: i, part: 0 })}
          >
            <FacePreview
              face={attr(a.head, "face")}
              frames={framesOf(a.head)}
              {index}
              size={32}
              fit
              caption={false}
            />
            <span class="names">
              <strong>{a.head.arch}</strong>
              <span class="muted small">{subtitle(a.head)}</span>
            </span>
          </button>
          {#if a.parts.length}
            <ul class="parts">
              {#each a.parts as p, j (j)}
                <li>
                  <button
                    class:selected={chosen.arch === i && chosen.part === j + 1}
                    aria-pressed={chosen.arch === i && chosen.part === j + 1}
                    onclick={() => (chosen = { arch: i, part: j + 1 })}
                  >
                    {p.arch}
                    <span class="muted small">
                      part at {p.view.x}, {p.view.y}
                    </span>
                  </button>
                </li>
              {/each}
            </ul>
          {/if}
        </li>
      {/each}
    </ul>

    {#if arch && object}
      <div class="detail">
        <h3>
          {object.arch}
          {#if chosen.part > 0}
            <span class="muted small">
              part {chosen.part + 1} of {arch.head.arch}, at {object.view.x},
              {object.view.y} from the head
            </span>
          {/if}
        </h3>

        <section class="faces" aria-label="Faces">
          {#if attr(object, "face")}
            <div>
              <h4>Face</h4>
              <FacePreview face={attr(object, "face")} {index} />
            </div>
          {/if}
          {#if attr(object, "animation")}
            {@const frames = framesOf(object)}
            <div>
              <h4>Animation <code>{attr(object, "animation")}</code></h4>
              {#if frames}
                <FacePreview {frames} {index} />
                <div class="frames">
                  {#each frames as f, i (i)}
                    <FacePreview face={f} {index} size={32} caption={false} />
                  {/each}
                </div>
                {#if (faces?.animations[attr(object, "animation")!]?.facings ?? 1) > 1}
                  <p class="muted small">
                    {faces?.animations[attr(object, "animation")!]?.facings}
                    facings.
                  </p>
                {/if}
              {:else}
                <p class="muted small">
                  Not in the arch repository yet (a new animation?).
                </p>
              {/if}
            </div>
          {/if}
          {#if chosen.part === 0 && arch.parts.length}
            <div>
              <h4>Parts</h4>
              <ul class="partfaces">
                {#each [arch.head, ...arch.parts] as p, i (i)}
                  <li>
                    <FacePreview
                      face={attr(p, "face")}
                      frames={framesOf(p)}
                      {index}
                      size={32}
                      caption={false}
                    />
                    <span class="small">{p.view.x}, {p.view.y}</span>
                  </li>
                {/each}
              </ul>
            </div>
          {/if}
          {#if !attr(object, "face") && !attr(object, "animation")}
            <p class="muted small">
              No face of its own{chosen.part > 0
                ? "; the head's face covers the whole arch"
                : ""}.
            </p>
          {/if}
        </section>

        <div
          class="seg"
          role="group"
          aria-label="Attribute view"
          use:listKeys={{ grid: true }}
        >
          <button
            aria-pressed={view === "form"}
            onclick={() => (view = "form")}
          >
            Form
          </button>
          <button aria-pressed={view === "raw"} onclick={() => (view = "raw")}>
            Raw
          </button>
        </div>

        {#if view === "form"}
          <ObjectForm
            {object}
            dir={folder}
            {index}
            {readonly}
            definition
            onset={(k, v) => set(object, k, v)}
            onopenfile={(p) => go({ kind: "file", path: p })}
          />
        {:else}
          <table use:tableKeys class="raw">
            <tbody>
              {#each object.view.attrs as [k, v], i (i)}
                <tr>
                  <th><code>{k}</code></th>
                  <td>
                    <input
                      value={v}
                      {readonly}
                      aria-label={k}
                      onchange={(e) => set(object, k, e.currentTarget.value)}
                    />
                  </td>
                  <td>
                    {#if !readonly}
                      <button
                        class="glyph"
                        title="Remove"
                        aria-label={`Remove ${k}`}
                        onclick={() => set(object, k, null)}
                      >
                        ✕
                      </button>
                    {/if}
                  </td>
                </tr>
              {/each}
              {#if !readonly}
                <tr>
                  <th>
                    <input
                      placeholder="attribute"
                      aria-label="New attribute name"
                      bind:value={newKey}
                    />
                  </th>
                  <td>
                    <input
                      placeholder="value"
                      aria-label="New attribute value"
                      bind:value={newValue}
                      onkeydown={(e) => e.key === "Enter" && addAttr(object)}
                    />
                  </td>
                  <td>
                    <button class="minor" onclick={() => addAttr(object)}>
                      Add
                    </button>
                  </td>
                </tr>
              {/if}
            </tbody>
          </table>
          {#if rawError}<p class="error small">{rawError}</p>{/if}
        {/if}

        {#each [["msg", "Message", "What the player reads when examining it"], ["lore", "Lore", "Background for the lore books"]] as [key, label, about] (key)}
          {@const block = object.block(key!)}
          {#if block !== undefined || !readonly}
            <details class="block" open={block !== undefined}>
              <summary>
                {label}
                <span class="muted small">
                  {block === undefined ? "none" : ""}
                </span>
              </summary>
              <textarea
                rows={Math.min(
                  12,
                  Math.max(3, (block ?? "").split("\n").length + 1),
                )}
                value={block ?? ""}
                {readonly}
                placeholder={about}
                aria-label={label}
                aria-invalid={blockError?.key === key}
                onchange={(e) => setBlock(object, key!, e.currentTarget.value)}
              ></textarea>
              {#if blockError?.key === key}
                <p class="error small" role="alert">
                  Not saved: {blockError?.message}
                </p>
              {/if}
            </details>
          {/if}
        {/each}
      </div>
    {/if}
  </div>
{/if}

<style>
  .arches {
    display: flex;
    gap: 16px;
    align-items: flex-start;
  }
  .list {
    list-style: none;
    margin: 0;
    padding: 0;
    width: 240px;
    flex: none;
    max-height: 75vh;
    overflow: auto;
    border: 1px solid var(--border);
    border-radius: 6px;
  }
  .list button {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    text-align: left;
    border: 0;
    background: none;
    color: inherit;
    padding: 4px 6px;
    cursor: pointer;
  }
  .list button:hover {
    background: var(--hover, rgba(127, 127, 127, 0.12));
  }
  .list button.selected {
    background: var(--accent);
    color: var(--on-accent);
  }
  .list button.selected .muted {
    color: inherit;
    opacity: 0.85;
  }
  .names {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .names strong {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .parts {
    list-style: none;
    margin: 0;
    padding: 0 0 0 20px;
  }
  .detail {
    flex: 1;
    min-width: 0;
  }
  h3 {
    margin: 0 0 8px;
    font-size: 15px;
    display: flex;
    gap: 8px;
    align-items: baseline;
    flex-wrap: wrap;
  }
  h4 {
    margin: 0 0 4px;
    font-size: 12px;
    font-weight: 600;
  }
  .faces {
    display: flex;
    gap: 24px;
    flex-wrap: wrap;
    align-items: flex-start;
    padding: 8px;
    margin-bottom: 8px;
    border: 1px solid var(--border);
    border-radius: 6px;
  }
  .frames {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
    margin-top: 6px;
    max-width: 420px;
  }
  .partfaces {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }
  .partfaces li {
    display: flex;
    flex-direction: column;
    align-items: center;
  }
  .seg {
    display: inline-flex;
    border: 1px solid var(--border);
    border-radius: 6px;
    overflow: hidden;
    margin-bottom: 6px;
  }
  .seg button {
    border: 0;
    background: none;
    color: inherit;
    padding: 2px 10px;
    cursor: pointer;
  }
  .seg button[aria-pressed="true"] {
    background: var(--accent);
    color: var(--on-accent);
  }
  .raw {
    width: 100%;
    border-collapse: collapse;
  }
  .raw th {
    text-align: left;
    font-weight: normal;
    width: 35%;
    padding: 1px 6px 1px 0;
  }
  .raw input,
  textarea {
    width: 100%;
    box-sizing: border-box;
    padding: 2px 4px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: inherit;
    font: inherit;
  }
  .block {
    margin-top: 8px;
  }
  .block summary {
    cursor: pointer;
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
