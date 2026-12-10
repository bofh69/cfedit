<script lang="ts">
  // The arch impact check of a request (or, before a direct commit, of
  // copies) that changes an `.arc`, `.trs` or `.face` file: the arches, treasure lists, faces or animations it
  // removes or alters, and the files that use them, found in batches. Uses
  // of something removed break; others change behaviour. A map's row opens
  // the map with the affected tiles marked.
  import { untrack } from "svelte";
  import MapCanvas from "./MapCanvas.svelte";
  import {
    copyImpact,
    mapView,
    requestImpact,
    type ArchIndex,
    type MapView,
    type AffectedArch,
    type ImpactRow,
    type Unnamed,
  } from "./api";
  import { formatRoute } from "./route";

  let {
    id,
    copies: withCopies,
    version,
    index,
    breaking = $bindable(0),
  }: {
    /** The request; or, with `copies`, the copy committed directly … */
    id: number;
    /** … and the user's other copies going with it. */
    copies?: number[];
    index: ArchIndex | null;
    /** The versions shown: the check runs again when they move. */
    version: string;
    /** Files and copies that break, in all (an approval needs a reason). */
    breaking?: number;
  } = $props();

  let affected = $state.raw<AffectedArch[]>([]);
  let rows = $state.raw<ImpactRow[]>([]);
  /** The scan `rows` are of: going on with it, only new rows are sent. */
  let scanId: string | undefined;
  let hidden = $state<Unnamed>({ breaks: 0, changes: 0 });
  let copies = $state<Unnamed>({ breaks: 0, changes: 0 });
  let scanned = $state(0);
  let total = $state(0);
  let next = $state<number | undefined>(undefined);
  let loaded = $state(false);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let only = $state<"all" | "breaks" | "changes">("all");
  /** A region to show alone ("" for all; "-" for maps without one). */
  let region = $state("");
  let sort = $state<"file" | "region" | "uses">("file");
  /** The map shown with its affected tiles, and the row it is for. */
  let open = $state<{ row: ImpactRow; map: MapView | null } | null>(null);

  const KINDS: Record<AffectedArch["kind"], string> = {
    arch: "arch",
    treasure: "treasure list",
    face: "face",
    animation: "animation",
  };

  async function toggleMap(r: ImpactRow) {
    if (open?.row.file === r.file) {
      open = null;
      return;
    }
    open = { row: r, map: null };
    try {
      const map = await mapView(r.file);
      if (open?.row.file === r.file) open = { row: r, map };
    } catch (e) {
      error = (e as Error).message;
      open = null;
    }
  }

  /** Reads the check so far (the server keeps it), or goes on with it. */
  async function more(step: "" | "more" | "all" | "restart" = "") {
    busy = true;
    error = null;
    try {
      const have =
        step && scanId ? { scan: scanId, known: rows.length } : undefined;
      const i = withCopies
        ? await copyImpact(id, withCopies, step, have)
        : await requestImpact(id, step, have);
      affected = i.affected;
      rows =
        i.from && have && i.from === have.known
          ? [...rows, ...(i.rows ?? [])]
          : (i.rows ?? []);
      scanId = i.id;
      hidden = i.hidden ?? { breaks: 0, changes: 0 };
      copies = i.copies ?? { breaks: 0, changes: 0 };
      breaking = i.breaking ?? 0;
      scanned = i.scanned ?? 0;
      total = i.total ?? 0;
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
    untrack(() => void more());
  });

  const regions = $derived(
    [...new Set(rows.map((r) => r.region ?? "-"))].sort(),
  );
  const shown = $derived(
    [...rows]
      .filter((r) =>
        only === "all" ? true : only === "breaks" ? r.breaks : !r.breaks,
      )
      .filter((r) => !region || (r.region ?? "-") === region)
      .sort((a, b) => {
        if (a.breaks !== b.breaks) return a.breaks ? -1 : 1;
        if (sort === "uses" && a.count !== b.count) return b.count - a.count;
        if (sort === "region") {
          const c = (a.region ?? "~").localeCompare(b.region ?? "~");
          if (c) return c;
        }
        return a.file.localeCompare(b.file);
      }),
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
    <p class="muted">Looking for uses of what changed…</p>
  {:else if loaded && affected.length === 0}
    <p class="muted">
      Nothing it defines is removed or changed, so nothing else is affected.
    </p>
  {:else if loaded}
    <ul class="affected">
      {#each affected as a (`${a.kind} ${a.name}`)}
        <li>
          {#if a.kind !== "arch"}<span class="muted">{KINDS[a.kind]}</span>
          {/if}<code>{a.name}</code>
          {#if a.via}
            <span class={a.via.removed ? "bad" : "muted"}>
              through its {KINDS[a.via.kind]}
              <code>{a.via.name}</code>{a.via.removed ? ", removed" : ""}
            </span>
          {:else if a.removed}
            <span class="bad">removed or renamed</span>
          {:else}
            <span class="muted">
              changed{a.attributes?.length
                ? `: ${a.attributes.join(", ")}`
                : ""}
            </span>
          {/if}
        </li>
      {/each}
    </ul>
    {#if breaking > 0}
      <p class="warn-box">
        {plural(breaking, "file or copy", "files or copies")}
        {breaking === 1 ? "uses" : "use"} what it removes: they break. {withCopies
          ? "Committing"
          : "Approving"} needs a reason, which goes into the commit message.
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
        {#if regions.length > 1}
          <label>
            Region
            <select bind:value={region}>
              <option value="">all</option>
              {#each regions as g (g)}
                <option value={g}>{g === "-" ? "(none)" : g}</option>
              {/each}
            </select>
          </label>
        {/if}
        <label>
          Sort by
          <select bind:value={sort}>
            <option value="file">file</option>
            <option value="region">region</option>
            <option value="uses">uses</option>
          </select>
        </label>
      {/if}
    </div>
    {#if shown.length}
      <table>
        <thead>
          <tr>
            <th>File</th><th></th><th>Region</th><th>Uses of</th><th>
              Uses
            </th><th>Where</th>
          </tr>
        </thead>
        <tbody>
          {#each shown as r (r.file)}
            <tr>
              <td>
                {#if r.external}{r.file}
                  <span
                    class="muted"
                    title="Read from a scan source on the server"
                  >
                    (not in git)
                  </span>{:else}<a href={link(r)}>{r.file}</a>{/if}
              </td>
              <td>
                {#if r.breaks}<span class="bad">breaks</span>{:else}<span
                    class="muted"
                  >
                    changes behaviour
                  </span>{/if}
              </td>
              <td>{r.region ?? ""}</td>
              <td>{r.names.join(", ")}</td>
              <td>{r.count}</td>
              <td class="muted">
                {places(r)}
                {#if r.tiles && !r.external}
                  <button
                    type="button"
                    class="small"
                    aria-expanded={open?.row.file === r.file}
                    onclick={() => toggleMap(r)}
                  >
                    {open?.row.file === r.file ? "Hide" : "Show"}
                  </button>
                {/if}
              </td>
            </tr>
            {#if open?.row.file === r.file}
              <tr>
                <td colspan="6">
                  {#if open.map}
                    <MapCanvas
                      map={open.map}
                      {index}
                      path={r.file}
                      label={`${r.file}, with the tiles that use what changed marked.`}
                      marks={(r.tiles ?? []).map(([x, y]) => ({ x, y }))}
                      focus={r.tiles?.[0]
                        ? { x: r.tiles[0][0], y: r.tiles[0][1] }
                        : null}
                    />
                  {:else}
                    <p class="muted">Loading the map…</p>
                  {/if}
                </td>
              </tr>
            {/if}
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
    <div class="row">
      {#if next !== undefined}
        <button type="button" onclick={() => more("more")} disabled={busy}>
          Show more
        </button>
        <button type="button" onclick={() => more("all")} disabled={busy}>
          Check all
        </button>
      {/if}
      <button
        type="button"
        onclick={() => more("restart")}
        disabled={busy}
        title="Forget what was found and check again from the start"
      >
        Check again
      </button>
      {#if busy}<span class="muted">Checking…</span>{/if}
    </div>
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</section>

<style>
  .affected {
    margin: 0 0 8px;
    padding-left: 20px;
  }
  .small {
    margin-left: 6px;
    font-size: 12px;
    padding: 0 6px;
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
