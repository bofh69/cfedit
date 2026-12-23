<script lang="ts">
  // The map's own settings: every header key the server reads, grouped
  // (with the difficulty its monsters suggest), any other keys the header
  // has, its shape, and its notes and lore.
  import type { ArchIndex, MapView } from "./api";
  import BlockEditor from "./BlockEditor.svelte";
  import { suggestedDifficulty } from "./difficulty";
  import type { TileMove } from "./exitfix";
  import { tableKeys } from "./keys";
  import type { MapDocument, MapObject } from "./mapdoc";
  import {
    HEADER_GROUPS,
    OLD_KEYS,
    otherKeys,
    type HeaderField,
  } from "./mapheader";
  import MapShape from "./MapShape.svelte";
  import TileField from "./TileField.svelte";
  import { onMap, type Tile } from "./tilecoord";
  import { tilePath } from "./neighbours";
  import type { Side } from "./tiling";

  let {
    doc,
    view,
    index,
    readonly = false,
    refresh,
    blockError,
    onsetheader,
    onreshape,
    onsetblock,
    onsettile,
    onshowtile,
    onpicktile,
    onerror,
    path,
    onopenmap,
    oncreateneighbour,
    onattach,
  }: {
    doc: MapDocument;
    view: MapView;
    index: ArchIndex | null;
    readonly?: boolean;
    /** Changed to draw the fields anew, taking back a value typed there. */
    refresh: number;
    /** The last block text that could not be saved, and why. */
    blockError: { id: number; key: string; message: string } | null;
    onsetheader: (key: string, value: string) => void;
    /** Moves the map's tiles (crop, shift or grow). */
    onreshape: (move: TileMove, what: string) => void;
    onsetblock: (o: MapObject, key: string, text: string) => void;
    /** Sets (or with null removes) both keys of a tile field. */
    onsettile: (field: HeaderField, tile: Tile | null) => void;
    /** Selects (or, in the viewer, inspects) a tile on the map. */
    onshowtile?: (tile: Tile) => void;
    /** Picks a tile on the map, then calls `set`. */
    onpicktile?: (
      label: string,
      value: Tile | null,
      set: (t: Tile) => void,
    ) => void;
    /** Says why a typed value was refused. */
    onerror: (message: string) => void;
    /** The map's own path, for the tiled maps. */
    path?: string;
    /** Opens the map at a path, such as the one a tile path names. */
    onopenmap?: (path: string) => void;
    /** Creates the map at `newPath` on `side` of this one, tiled to it. */
    oncreateneighbour?: (side: Side, newPath: string) => void;
    /** Fills in the sides the neighbours can work out. */
    onattach?: () => void;
  } = $props();

  const SIDES: Side[] = ["n", "e", "s", "w"];
  const WORDS: Record<Side, string> = {
    n: "north",
    e: "east",
    s: "south",
    w: "west",
  };
  /** The side a `tile_path_N` field is for. */
  const sideOf = (f: HeaderField): Side => SIDES[Number(f.key.slice(-1)) - 1]!;

  /**
   * A path for a new map on `side` of the map at `from`: the next number
   * on the grid for names like `world_105_115`, else the name and the side.
   */
  function suggestPath(from: string, side: Side): string {
    const slash = from.lastIndexOf("/");
    const dir = from.slice(0, slash + 1);
    const name = from.slice(slash + 1);
    const m = /^(.*_)(-?\d+)_(-?\d+)$/.exec(name);
    if (!m) return `${dir}${name}_${WORDS[side]}`;
    let x = Number(m[2]);
    let y = Number(m[3]);
    if (side === "e") x++;
    else if (side === "w") x--;
    else if (side === "s") y++;
    else y--;
    return `${dir}${m[1]}${x}_${y}`;
  }

  /** The side whose new map is being named, and the name typed so far. */
  let makingSide = $state<Side | null>(null);
  let makingPath = $state("");

  function startMaking(side: Side) {
    if (!path) return;
    makingSide = side;
    makingPath = suggestPath(path, side);
  }

  function confirmMaking() {
    const to = makingPath.trim();
    if (!makingSide) return;
    if (!/^\S+\/\S+$/.test(to)) {
      onerror("Give the new map a path, such as maps/world/world_106_115.");
      return;
    }
    if (to === path) {
      onerror("That is this map.");
      return;
    }
    const side = makingSide;
    makingSide = null;
    oncreateneighbour?.(side, to);
  }

  /** Bumped after the suggested difficulty is used. */
  let used = $state(0);

  const header = (key: string) =>
    view.header.find(([k]) => k === key)?.[1] ?? "";
  const hint = $derived(suggestedDifficulty(doc, index));
  const given = $derived(Number(header("difficulty")) || 0);
  const head = $derived(doc.header());
  const has = (key: string) => header(key).trim() !== "";
  const hasField = (f: HeaderField) => has(f.key) || (!!f.yKey && has(f.yKey));
  const tileOf = (f: HeaderField) => ({
    x: Number(header(f.key)) || 0,
    y: Number(header(f.yKey!)) || 0,
  });
  /** Fields of a group to show: all when editing, the set ones when not
   * (and the difficulty, which the suggestion under it is about). */
  const shownOf = (fields: HeaderField[]) =>
    readonly
      ? fields.filter((f) => hasField(f) || f.key === "difficulty")
      : fields;
  const others = $derived(otherKeys(view.header));
  const uid = $props.id();
  const makeId = `make-${uid}`;
  const hintId = `diffhint-${uid}`;
  const isOn = (key: string) => has(key) && header(key).trim() !== "0";

  const errorFor = (o: MapObject, key: string) =>
    blockError?.id === o.id && blockError.key === key
      ? blockError.message
      : null;
</script>

{#snippet table(fields: HeaderField[])}
  <table {@attach tableKeys} class="attrs">
    <tbody>
      {#each fields as f (f.key)}
        <tr>
          <th title={f.about}>
            {f.label}
            <code>{f.yKey ? `${f.key}, ${f.yKey}` : f.key}</code>
          </th>
          <td>
            {#if f.kind === "flag"}
              <input
                type="checkbox"
                checked={isOn(f.key)}
                disabled={readonly}
                aria-label={`Map ${f.key}`}
                title={f.about}
                onchange={(e) =>
                  onsetheader(f.key, e.currentTarget.checked ? "1" : "")}
              />
            {:else if f.kind === "tile"}
              <TileField
                value={hasField(f) ? tileOf(f) : null}
                label={`Map ${f.label.toLowerCase()}`}
                about={f.about}
                range={f.range}
                {readonly}
                locate={!onshowtile || !hasField(f)
                  ? undefined
                  : onMap(tileOf(f), view)
                    ? () => onshowtile(tileOf(f))
                    : "It is off the map."}
                pick={onpicktile &&
                  (() =>
                    onpicktile(
                      `Map ${f.label.toLowerCase()}`,
                      hasField(f) ? tileOf(f) : null,
                      (t) => onsettile(f, t),
                    ))}
                onset={(t) => onsettile(f, t)}
                {onerror}
              />
            {:else}
              <input
                value={header(f.key)}
                {readonly}
                aria-label={`Map ${f.key}`}
                aria-describedby={f.key === "difficulty" ? hintId : undefined}
                title={f.about}
                inputmode={f.kind === "text" ? undefined : "decimal"}
                onchange={(e) => onsetheader(f.key, e.currentTarget.value)}
              />
            {/if}
            {#if f.key.startsWith("tile_path_") && path}
              {const to = $derived(tilePath(path, view, sideOf(f)))}
              {#if has(f.key)}
                <button
                  class="minor"
                  disabled={!to || !onopenmap}
                  title={to ? `Open ${to}` : "It names no map."}
                  aria-label={`Open the map to the ${WORDS[sideOf(f)]}`}
                  onclick={() => to && onopenmap?.(to)}
                >
                  Open
                </button>
              {:else if !readonly && oncreateneighbour}
                <button
                  class="minor"
                  aria-label={`Create a map to the ${WORDS[sideOf(f)]}`}
                  onclick={() => startMaking(sideOf(f))}
                >
                  Create
                </button>
              {/if}
            {/if}
          </td>
        </tr>
        {#if f.key.startsWith("tile_path_") && makingSide === sideOf(f)}
          <tr>
            <td colspan="2">
              <form
                class="making"
                onsubmit={(e) => {
                  e.preventDefault();
                  confirmMaking();
                }}
              >
                <label for={makeId}>New map</label>
                <input
                  id={makeId}
                  bind:value={makingPath}
                  onkeydown={(e) => {
                    if (e.key !== "Escape") return;
                    e.preventDefault();
                    makingSide = null;
                  }}
                />
                <button class="minor" type="submit">Create</button>
                <button
                  class="minor"
                  type="button"
                  onclick={() => (makingSide = null)}
                >
                  Cancel
                </button>
              </form>
            </td>
          </tr>
        {/if}
        {#if f.key === "difficulty"}
          <!-- The suggestion is about the field, so it stays under it. -->
          <tr>
            <td colspan="2">{@render diffhint()}</td>
          </tr>
        {/if}
      {/each}
    </tbody>
  </table>
{/snippet}

{#snippet diffhint()}
  <p class="diffhint" id={hintId}>
    {#if hint.exp === 0}
      No monsters to suggest a difficulty from.
    {:else}
      From its monsters ({hint.exp} exp), the game would make it difficulty
      {hint.difficulty}{given ? "" : ", as it has none set"}.
      {#if given !== hint.difficulty && !readonly}
        <button
          class="minor"
          onclick={() => {
            onsetheader("difficulty", String(hint.difficulty));
            used++;
          }}
        >
          Use {hint.difficulty}
        </button>
      {/if}
    {/if}
  </p>
{/snippet}

<section class="mapprops">
  <h3>Map</h3>
  {#key `${refresh}/${used}`}
    {#each HEADER_GROUPS as group (group.title)}
      {const fields = $derived(shownOf(group.fields))}
      {#if fields.length}
        {#if group.foldable}
          <details open={group.fields.some(hasField)}>
            <summary>{group.title}</summary>
            {@render table(fields)}
            {#if group.title === "Tiled with" && onattach && !readonly && !group.fields.every(hasField)}
              <button class="minor" onclick={onattach}>Attach map</button>
            {/if}
          </details>
        {:else}
          {#if group.title !== "Map"}<h4>{group.title}</h4>{/if}
          {@render table(fields)}
        {/if}
      {/if}
    {/each}
    {#if others.length}
      <h4>Other keys</h4>
      <table {@attach tableKeys} class="attrs">
        <tbody>
          {#each others as key (key)}
            <tr>
              <th><code>{key}</code></th>
              <td>
                <input
                  value={header(key)}
                  {readonly}
                  aria-label={`Map ${key}`}
                  onchange={(e) => onsetheader(key, e.currentTarget.value)}
                />
                <span class="about">
                  {OLD_KEYS[key] ??
                    "The server does not read this key: it logs an error for it."}
                </span>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
  {/key}
  {#if !readonly}
    <MapShape width={view.width} height={view.height} onmove={onreshape} />
  {/if}
  {#if head}
    <BlockEditor
      object={head}
      block="msg"
      label="Notes"
      about="The map's own message: not shown to players; usually who made the map and when."
      {readonly}
      error={errorFor(head, "msg")}
      onset={onsetblock}
    />
    <BlockEditor
      object={head}
      block="maplore"
      label="Map lore"
      about="Lore about the map, which can turn up in books in the game."
      {readonly}
      error={errorFor(head, "maplore")}
      onset={onsetblock}
    />
  {/if}
</section>

<style>
  section {
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 8px;
  }
  h3 {
    margin: 0 0 6px;
    font-size: 13px;
  }
  .attrs {
    width: 100%;
    border-collapse: collapse;
  }
  th {
    text-align: left;
    font-weight: normal;
    color: var(--muted);
    font-size: 12px;
    padding-right: 6px;
    white-space: nowrap;
    width: 1%;
  }
  th code {
    display: block;
    font-size: 10px;
    opacity: 0.8;
  }
  h4,
  summary {
    margin: 8px 0 4px;
    font-size: 12px;
    font-weight: 600;
  }
  summary {
    cursor: pointer;
  }
  .about {
    display: block;
    font-size: 11px;
    color: var(--muted);
  }
  input[type="checkbox"] {
    width: auto;
  }
  input {
    width: 100%;
    box-sizing: border-box;
    padding: 2px 4px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    font-family: var(--font-mono);
    font-size: 12px;
  }
  .making {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin: 4px 0;
  }
  .making input {
    flex: 1;
    min-width: 12em;
  }
  .diffhint {
    margin: 4px 0;
    font-size: 12px;
    color: var(--muted);
  }
</style>
