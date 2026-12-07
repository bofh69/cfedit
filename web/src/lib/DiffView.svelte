<script lang="ts">
  // The changes to a file between two commits: for maps and arch files
  // what changed object by object, then the text diff; images side by side.
  import {
    contentUrl,
    fileDiff,
    type AttrChange,
    type FileDiff,
    type HistoryEntry,
    type ObjectChange,
  } from "./api";
  import { formatRoute, type Diff } from "./route";

  let {
    path,
    diff,
    history,
    onshow,
  }: {
    path: string;
    diff: Diff;
    /** The file's history, to name the commits. */
    history: HistoryEntry[];
    /** Point out a map tile in the newer version. */
    onshow: (tile: { x: number; y: number }) => void;
  } = $props();

  let result = $state.raw<FileDiff | null>(null);
  let error = $state<string | null>(null);

  $effect(() => {
    const [p, from, to] = [path, diff.from, diff.to];
    result = null;
    error = null;
    let live = true;
    fileDiff(p, from, to)
      .then((d) => live && (result = d))
      .catch((e: Error) => live && (error = e.message));
    return () => {
      live = false;
    };
  });

  function named(commit: string | undefined) {
    if (!commit) return null;
    const h = history.find((h) => h.commit.startsWith(commit));
    return { short: commit.slice(0, 9), h };
  }
  const from = $derived(named(diff.from));
  const to = $derived(named(diff.to));

  const isImage = $derived(/\.(png|jpe?g|gif)$/i.test(path));

  /** Rows of the text diff, with line numbers on each side. */
  type Row =
    | { kind: "hunk"; old: number; new: number }
    | { kind: " " | "-" | "+"; old?: number; new?: number; text: string };
  const rows = $derived.by(() => {
    const out: Row[] = [];
    for (const h of result?.hunks ?? []) {
      let [o, n] = [h.old_start, h.new_start];
      out.push({ kind: "hunk", old: o, new: n });
      for (const l of h.lines) {
        const kind = l[0] === "-" ? "-" : l[0] === "+" ? "+" : " ";
        const text = l.slice(1);
        if (kind === "-") out.push({ kind, old: o++, text });
        else if (kind === "+") out.push({ kind, new: n++, text });
        else out.push({ kind, old: o++, new: n++, text });
      }
    }
    return out;
  });

  /** Whether a value needs more than a short line. */
  function long(v: string | null): boolean {
    return v !== null && (v.includes("\n") || v.length > 60);
  }

  function what(o: ObjectChange): string {
    return o.name ? `${o.arch} “${o.name}”` : o.arch;
  }

  const SIGN = { added: "+", removed: "−", changed: "~" } as const;
</script>

{#snippet attrs(list: AttrChange[])}
  <ul class="attrs">
    {#each list as a (a.key)}
      <li>
        {#if long(a.from) || long(a.to)}
          <details>
            <summary><code>{a.key}</code> changed</summary>
            <div class="texts">
              <div>
                <div class="muted">Before</div>
                <pre>{a.from ?? "(none)"}</pre>
              </div>
              <div>
                <div class="muted">After</div>
                <pre>{a.to ?? "(none)"}</pre>
              </div>
            </div>
          </details>
        {:else}
          <code>{a.key}</code>:
          <span class:was={a.from !== null}>{a.from ?? "(none)"}</span>
          →
          <span>{a.to ?? "(none)"}</span>
        {/if}
      </li>
    {/each}
  </ul>
{/snippet}

{#snippet objects(list: ObjectChange[])}
  <ul class="objects">
    {#each list as o, i (i)}
      <li class={o.change}>
        <span class="sign" aria-hidden="true">{SIGN[o.change]}</span>
        {o.change}
        <strong>{what(o)}</strong>
        {#if o.moved}
          <span class="muted">(moved in the stack)</span>
        {:else if o.change === "changed" && !o.attrs?.length && !o.inventory?.length}
          <span class="muted">(only the layout of its lines)</span>
        {/if}
        {#if o.attrs?.length}{@render attrs(o.attrs)}{/if}
        {#if o.inventory?.length}
          <div class="muted">In its inventory:</div>
          {@render objects(o.inventory)}
        {/if}
      </li>
    {/each}
  </ul>
{/snippet}

<section class="diff" aria-labelledby="diff-title">
  <h3 id="diff-title">
    Changes from
    {#if from}
      <code>{from.short}</code>{#if from.h}&nbsp;({from.h.date.slice(
          0,
          10,
        )}){/if}
    {:else}
      nothing (the file is new)
    {/if}
    to
    {#if to}
      <code>{to.short}</code>{#if to.h}&nbsp;({to.h.date.slice(0, 10)}){/if}
    {/if}
    <a class="close" href={formatRoute({ kind: "file", path })}>Close</a>
  </h3>

  {#if error}
    <p class="error">{error}</p>
  {:else if !result}
    <p class="muted" role="status">Loading the changes…</p>
  {:else}
    {@const r = result}
    <p class="summary" role="status">
      {#if r.binary}
        A binary file: no text to compare.
      {:else if r.added === 0 && r.removed === 0}
        No changes.
      {:else}
        {r.added} line{r.added === 1 ? "" : "s"} added, {r.removed}
        removed{r.truncated ? " (only the first part is shown)" : ""}.
      {/if}
    </p>

    {#if isImage && r.binary}
      <div class="images">
        <figure>
          {#if r.from}
            <img src={contentUrl(path, r.from)} alt={`${path} before`} />
          {:else}
            <p class="muted">(none)</p>
          {/if}
          <figcaption>Before</figcaption>
        </figure>
        <figure>
          <img src={contentUrl(path, r.to)} alt={`${path} after`} />
          <figcaption>After</figcaption>
        </figure>
      </div>
    {/if}

    {#if r.structure?.kind === "map"}
      {@const s = r.structure}
      {#if s.header.length}
        <h4>Map header</h4>
        {@render attrs(s.header)}
      {/if}
      {#if s.tiles.length}
        <h4>
          {s.tiles.length}{r.structure_truncated ? "+" : ""}
          tile{s.tiles.length === 1 ? "" : "s"} changed
        </h4>
        <ul class="tiles">
          {#each s.tiles as t (`${t.x},${t.y}`)}
            <li>
              <button class="link" onclick={() => onshow({ x: t.x, y: t.y })}>
                <span class="visually-hidden">Show tile</span>
                {t.x}, {t.y}
              </button>
              {@render objects(t.objects)}
            </li>
          {/each}
        </ul>
      {/if}
    {:else if r.structure?.kind === "arch" && r.structure.arches.length}
      <h4>
        {r.structure.arches.length}{r.structure_truncated ? "+" : ""}
        arch{r.structure.arches.length === 1 ? "" : "es"} changed
      </h4>
      {@render objects(r.structure.arches)}
    {/if}

    {#if rows.length}
      <details open={!r.structure || rows.length < 400}>
        <summary>Text</summary>
        <div class="text">
          <table>
            <tbody>
              {#each rows as row, i (i)}
                {#if row.kind === "hunk"}
                  <tr class="hunk">
                    <td colspan="4">
                      Line {row.old} before, {row.new} after
                    </td>
                  </tr>
                {:else}
                  <tr class:del={row.kind === "-"} class:add={row.kind === "+"}>
                    <td class="no">{row.old ?? ""}</td>
                    <td class="no">{row.new ?? ""}</td>
                    <td class="mark">
                      {#if row.kind === "-"}<span aria-label="removed">
                          −
                        </span>{:else if row.kind === "+"}<span
                          aria-label="added"
                        >
                          +
                        </span>{/if}
                    </td>
                    <td class="code">{row.text}</td>
                  </tr>
                {/if}
              {/each}
            </tbody>
          </table>
        </div>
      </details>
    {/if}
  {/if}
</section>

<style>
  .diff {
    margin: 8px 0 16px;
    padding: 8px 12px;
    border: 1px solid var(--border);
    border-radius: 6px;
  }
  h3 {
    font-size: 14px;
    margin: 0 0 6px;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: baseline;
  }
  h4 {
    font-size: 13px;
    margin: 10px 0 4px;
  }
  .close {
    margin-left: auto;
    font-weight: normal;
  }
  .summary {
    margin: 0 0 6px;
  }
  ul {
    margin: 0;
    padding-left: 18px;
  }
  .tiles {
    list-style: none;
    padding: 0;
    max-height: 360px;
    overflow: auto;
  }
  .tiles > li {
    display: flex;
    gap: 8px;
    padding: 2px 0;
    border-top: 1px solid var(--border);
  }
  .tiles > li > button {
    min-width: 4em;
    text-align: left;
    align-self: start;
  }
  .objects {
    list-style: none;
    padding-left: 0;
  }
  .objects .objects {
    padding-left: 18px;
  }
  .sign {
    display: inline-block;
    width: 1em;
    font-weight: bold;
  }
  .added > .sign {
    color: var(--diff-add, #1a7f37);
  }
  .removed > .sign {
    color: var(--diff-del, #cf222e);
  }
  .attrs {
    font-size: 12px;
  }
  .was {
    text-decoration: line-through;
    opacity: 0.8;
  }
  .texts {
    display: flex;
    gap: 12px;
  }
  .texts > div {
    flex: 1;
    min-width: 0;
  }
  .texts pre {
    margin: 2px 0;
    white-space: pre-wrap;
    max-height: 240px;
    overflow: auto;
  }
  .images {
    display: flex;
    gap: 24px;
  }
  .images img {
    image-rendering: pixelated;
    min-width: 64px;
  }
  .text {
    max-height: 480px;
    overflow: auto;
    margin-top: 4px;
  }
  table {
    border-collapse: collapse;
    font-family: ui-monospace, monospace;
    font-size: 12px;
    width: 100%;
  }
  td {
    padding: 0 6px;
    vertical-align: top;
  }
  .no {
    text-align: right;
    color: var(--muted, #888);
    user-select: none;
    width: 1%;
  }
  .mark {
    width: 1%;
    user-select: none;
  }
  .code {
    white-space: pre-wrap;
    word-break: break-all;
  }
  tr.add {
    background: color-mix(in srgb, #2da44e 18%, transparent);
  }
  tr.del {
    background: color-mix(in srgb, #cf222e 18%, transparent);
  }
  tr.hunk td {
    color: var(--muted, #888);
    background: var(--panel);
    padding: 2px 6px;
  }
</style>
