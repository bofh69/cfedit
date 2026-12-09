<script lang="ts">
  // The arch impact check of a request that changes an `.arc` file: the
  // arches it removes or alters, and the files that use them, found in
  // batches. Uses of a removed arch break; others change behaviour.
  import { untrack } from "svelte";
  import {
    requestImpact,
    type AffectedArch,
    type ImpactRow,
    type Unnamed,
  } from "./api";
  import { formatRoute } from "./route";

  let {
    id,
    version,
    breaking = $bindable(0),
  }: {
    id: number;
    /** The version shown: the check runs again when it moves. */
    version: number | null;
    /** Files and copies that break, in all (an approval needs a reason). */
    breaking?: number;
  } = $props();

  let affected = $state.raw<AffectedArch[]>([]);
  let rows = $state.raw<ImpactRow[]>([]);
  let hidden = $state<Unnamed>({ breaks: 0, changes: 0 });
  let copies = $state<Unnamed>({ breaks: 0, changes: 0 });
  let scanned = $state(0);
  let total = $state(0);
  let next = $state<number | undefined>(undefined);
  let loaded = $state(false);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let only = $state<"all" | "breaks" | "changes">("all");

  async function more(cursor: number, all = false) {
    busy = true;
    error = null;
    try {
      const i = await requestImpact(id, cursor, all);
      if (cursor === 0) {
        affected = i.affected;
        rows = [];
        hidden = { breaks: 0, changes: 0 };
        copies = i.copies ?? { breaks: 0, changes: 0 };
        breaking = i.breaking ?? 0;
      }
      rows = [...rows, ...i.rows];
      hidden = {
        breaks: hidden.breaks + i.hidden.breaks,
        changes: hidden.changes + i.hidden.changes,
      };
      scanned = i.scanned;
      total = i.total;
      next = i.next;
      loaded = true;
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = false;
    }
  }

  $effect(() => {
    void id;
    void version;
    untrack(() => void more(0));
  });

  const shown = $derived(
    [...rows]
      .filter((r) =>
        only === "all" ? true : only === "breaks" ? r.breaks : !r.breaks,
      )
      .sort((a, b) =>
        a.breaks !== b.breaks
          ? a.breaks
            ? -1
            : 1
          : a.file.localeCompare(b.file),
      ),
  );
  const breaks = $derived(rows.filter((r) => r.breaks).length);

  function plural(n: number, one: string, many = `${one}s`) {
    return `${n} ${n === 1 ? one : many}`;
  }

  function places(r: ImpactRow): string {
    const list = r.tiles
      ? r.tiles.map(([x, y]) => `${x}, ${y}`)
      : (r.lines ?? []).map((l) => `line ${l}`);
    const more = r.count > list.length ? " …" : "";
    return list.slice(0, 8).join("; ") + (list.length > 8 ? " …" : more);
  }

  function link(r: ImpactRow): string {
    const t = r.tiles?.[0];
    return formatRoute({
      kind: "file",
      path: r.file,
      ...(t ? { tile: { x: t[0], y: t[1] } } : {}),
    });
  }
</script>

<section class="impact" aria-labelledby={`impact-${id}`}>
  <h3 id={`impact-${id}`}>Arch impact</h3>
  {#if !loaded && busy}
    <p class="muted">Looking for uses of the changed arches…</p>
  {:else if loaded && affected.length === 0}
    <p class="muted">
      No arch is removed or changed, so nothing else is affected.
    </p>
  {:else if loaded}
    <ul class="affected">
      {#each affected as a (a.name)}
        <li>
          <code>{a.name}</code>
          {#if a.removed}
            <span class="bad">removed or renamed</span>
          {:else}
            <span class="muted">changed: {a.attributes?.join(", ")}</span>
          {/if}
        </li>
      {/each}
    </ul>
    {#if breaking > 0}
      <p class="warn-box">
        {plural(breaking, "file or copy", "files or copies")}
        {breaking === 1 ? "uses" : "use"} arches it removes: they break. Approving
        needs a reason, which goes into the commit message.
      </p>
    {/if}
    <div class="row">
      <span>
        {plural(rows.length, "file")} found ({breaks} break{breaks === 1
          ? "s"
          : ""}), {scanned} of {total} files that mention them checked.
      </span>
      {#if rows.length}
        <label>
          Show
          <select bind:value={only}>
            <option value="all">all</option>
            <option value="breaks">breaks</option>
            <option value="changes">changes behaviour</option>
          </select>
        </label>
      {/if}
    </div>
    {#if shown.length}
      <table>
        <thead>
          <tr>
            <th>File</th><th></th><th>Arches</th><th>Uses</th><th>Where</th>
          </tr>
        </thead>
        <tbody>
          {#each shown as r (r.file)}
            <tr>
              <td><a href={link(r)}>{r.file}</a></td>
              <td>
                {#if r.breaks}<span class="bad">breaks</span>{:else}<span
                    class="muted"
                  >
                    changes behaviour
                  </span>{/if}
              </td>
              <td>{r.arches.join(", ")}</td>
              <td>{r.count}</td>
              <td class="muted">{places(r)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
    {#if hidden.breaks + hidden.changes > 0}
      <p class="muted">
        Also {plural(hidden.breaks + hidden.changes, "file")} you cannot read ({hidden.breaks}
        break{hidden.breaks === 1 ? "s" : ""}).
      </p>
    {/if}
    {#if copies.breaks + copies.changes > 0}
      <p class="muted">
        Also {plural(
          copies.breaks + copies.changes,
          "private copy",
          "private copies",
        )}
        ({copies.breaks} break{copies.breaks === 1 ? "s" : ""}).
      </p>
    {/if}
    {#if next !== undefined}
      <div class="row">
        <button onclick={() => more(next!)} disabled={busy}>Show more</button>
        <button onclick={() => more(next!, true)} disabled={busy}>
          Check all
        </button>
        {#if busy}<span class="muted">Checking…</span>{/if}
      </div>
    {/if}
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</section>

<style>
  .affected {
    margin: 0 0 8px;
    padding-left: 20px;
  }
  .bad {
    color: #cf222e;
    font-weight: 600;
  }
  .error {
    color: #cf222e;
  }
  .warn-box {
    border: 1px solid #d4a72c;
    background: color-mix(in srgb, #d4a72c 12%, transparent);
    border-radius: 6px;
    padding: 4px 12px;
    margin: 8px 0;
  }
  .row {
    display: flex;
    gap: 12px;
    align-items: center;
    flex-wrap: wrap;
    margin: 6px 0;
  }
  table {
    border-collapse: collapse;
    width: 100%;
  }
  th,
  td {
    text-align: left;
    padding: 2px 8px 2px 0;
    vertical-align: top;
  }
</style>
