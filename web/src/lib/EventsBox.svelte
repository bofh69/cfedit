<script lang="ts">
  // An object's events: the scripts in its inventory that run when
  // something happens to it, with a row to add another.
  import type { ArchIndex } from "./api";
  import { eventKinds, eventsOf, newEvent, scriptFile } from "./events";
  import type { MapObject } from "./mapdoc";

  let {
    object,
    index,
    mapPath,
    readonly = false,
    onset,
    onadd,
    onremove,
    onopenfile,
  }: {
    object: MapObject;
    index: ArchIndex | null;
    /** The map's own path, for relative script paths. */
    mapPath?: string;
    readonly?: boolean;
    /** Sets an attribute of the inventory item at `path`; null removes it. */
    onset: (path: number[], key: string, value: string | null) => void;
    /** Adds an item to the object's inventory. */
    onadd: (item: MapObject) => void;
    onremove: (path: number[]) => void;
    onopenfile?: (path: string) => void;
  } = $props();

  const events = $derived(eventsOf(object));
  const kinds = $derived(eventKinds(index));

  let chosen = $state("");
  let script = $state("");

  // The kind to add: the one picked, or the first one that exists.
  const shownKind = $derived(
    kinds.includes(chosen) ? chosen : (kinds[0] ?? ""),
  );

  function add() {
    if (!shownKind) return;
    onadd(newEvent(shownKind, script, "", "\n"));
    script = "";
  }
</script>

{#if events.length || !readonly}
  <section class="events">
    <h4>Events</h4>
    {#if events.length}
      <table>
        <thead>
          <tr>
            <th scope="col">Event</th>
            <th scope="col">Plugin</th>
            <th scope="col">Script</th>
            <th scope="col">Options</th>
            <th scope="col"><span class="visually-hidden">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {#each events as ev (ev.path[0])}
            {const file = $derived(scriptFile(ev.script, mapPath))}
            <tr>
              <td class="kind">{ev.kind}</td>
              <td>
                <input
                  value={ev.plugin}
                  placeholder="Python"
                  {readonly}
                  aria-label="Plugin of the {ev.kind} event"
                  onchange={(e) =>
                    onset(
                      ev.path,
                      "title",
                      e.currentTarget.value.trim() || null,
                    )}
                />
              </td>
              <td>
                <input
                  value={ev.script}
                  {readonly}
                  aria-label="Script of the {ev.kind} event"
                  onchange={(e) =>
                    onset(
                      ev.path,
                      "slaying",
                      e.currentTarget.value.trim() || null,
                    )}
                />
                {#if onopenfile && file}
                  <button
                    class="minor"
                    onclick={() => onopenfile(file)}
                    title="Open {file}"
                  >
                    Open script
                  </button>
                {/if}
              </td>
              <td>
                <input
                  value={ev.options}
                  {readonly}
                  aria-label="Options of the {ev.kind} event"
                  onchange={(e) =>
                    onset(
                      ev.path,
                      "name",
                      e.currentTarget.value.trim() || null,
                    )}
                />
              </td>
              <td>
                {#if !readonly}
                  <button
                    class="glyph"
                    title="Remove the {ev.kind} event"
                    aria-label="Remove the {ev.kind} event"
                    onclick={() => onremove(ev.path)}
                  >
                    ✕
                  </button>
                {/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    {:else}
      <p class="muted small">No events.</p>
    {/if}
    {#if !readonly && kinds.length}
      <div class="add">
        <select
          value={shownKind}
          aria-label="Kind of the new event"
          onchange={(e) => (chosen = e.currentTarget.value)}
        >
          {#each kinds as k (k)}
            <option value={k}>{k}</option>
          {/each}
        </select>
        <input
          bind:value={script}
          placeholder="script"
          aria-label="Script of the new event"
          onkeydown={(e) => e.key === "Enter" && add()}
        />
        <button class="minor" onclick={add}>Add event</button>
      </div>
    {/if}
  </section>
{/if}

<style>
  h4 {
    margin: 10px 0 4px;
    font-size: 13px;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12px;
  }
  th {
    text-align: left;
    font-weight: normal;
    color: var(--muted);
    padding-right: 6px;
    white-space: nowrap;
  }
  td {
    padding: 2px 4px 2px 0;
    vertical-align: middle;
  }
  .kind {
    font-family: var(--font-mono);
    white-space: nowrap;
  }
  input,
  select {
    box-sizing: border-box;
    padding: 2px 4px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    font-size: 12px;
  }
  td input {
    width: 100%;
  }
  .add {
    display: flex;
    gap: 6px;
    align-items: center;
    margin-top: 6px;
  }
  .add input {
    flex: 1;
    min-width: 0;
  }
  .small {
    font-size: 12px;
  }
  .muted {
    color: var(--muted);
  }
</style>
