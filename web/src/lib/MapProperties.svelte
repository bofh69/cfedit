<script lang="ts">
  // The map's own settings: its name, size, region and difficulty (with
  // the difficulty its monsters suggest), its shape, and its notes and
  // lore.
  import type { ArchIndex, MapView } from "./api";
  import BlockEditor from "./BlockEditor.svelte";
  import { suggestedDifficulty } from "./difficulty";
  import type { TileMove } from "./exitfix";
  import { tableKeys } from "./keys";
  import type { MapDocument, MapObject } from "./mapdoc";
  import MapShape from "./MapShape.svelte";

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
  } = $props();

  const FIELDS = ["name", "width", "height", "region", "difficulty"];
  /** Bumped after the suggested difficulty is used. */
  let used = $state(0);

  const header = (key: string) =>
    view.header.find(([k]) => k === key)?.[1] ?? "";
  const hint = $derived(suggestedDifficulty(doc, index));
  const given = $derived(Number(header("difficulty")) || 0);
  const head = $derived(doc.header());

  const errorFor = (o: MapObject, key: string) =>
    blockError?.id === o.id && blockError.key === key
      ? blockError.message
      : null;
</script>

<section class="mapprops">
  <h3>Map</h3>
  <table use:tableKeys class="attrs">
    <tbody>
      {#key `${refresh}/${used}`}
        {#each FIELDS as key (key)}
          <tr>
            <th>{key}</th>
            <td>
              <input
                value={header(key)}
                {readonly}
                aria-label={`Map ${key}`}
                onchange={(e) => onsetheader(key, e.currentTarget.value)}
              />
            </td>
          </tr>
        {/each}
      {/key}
    </tbody>
  </table>
  <p class="diffhint">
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
  <MapShape
    width={view.width}
    height={view.height}
    {readonly}
    onmove={onreshape}
  />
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
    font-family: ui-monospace, monospace;
    font-size: 12px;
    padding-right: 6px;
    white-space: nowrap;
  }
  input {
    width: 100%;
    box-sizing: border-box;
    padding: 2px 4px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    font-family: ui-monospace, monospace;
    font-size: 12px;
  }
  .diffhint {
    margin: 4px 0;
    font-size: 12px;
    color: var(--muted);
  }
</style>
