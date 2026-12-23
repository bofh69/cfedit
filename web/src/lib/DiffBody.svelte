<script lang="ts">
  import { tileKey } from "./tilekey";
  // What changed between two versions of a file: for maps the header and
  // the tiles, for arch files the arches, object by object; images side by
  // side; then the text diff.
  import type { AttrChange, Changes, ObjectChange } from "./api";

  let {
    result,
    path,
    oldUrl,
    newUrl,
    onshow,
    online,
  }: {
    result: Changes;
    path: string;
    /** Where the older image is; `null` when there was none. */
    oldUrl: string | null;
    newUrl: string;
    /** Point out a map tile in the newer version. */
    onshow: (tile: { x: number; y: number }) => void;
    /** Given: the newer side's line numbers are buttons that call it. */
    online?: (line: number) => void;
  } = $props();

  const r = $derived(result);
  const isImage = $derived(/\.(png|jpe?g|gif)$/i.test(path));

  /** Rows of the text diff, with line numbers on each side. */
  type Row =
    | { kind: "hunk"; old: number; new: number }
    | { kind: " " | "-" | "+"; old?: number; new?: number; text: string };
  const rows = $derived.by(() => {
    const out: Row[] = [];
    for (const h of result.hunks) {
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
          <span class={{ was: a.from !== null }}>{a.from ?? "(none)"}</span>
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

<div class="changes">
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
        {#if oldUrl}
          <img src={oldUrl} alt={`${path} before`} />
        {:else}
          <p class="muted">(none)</p>
        {/if}
        <figcaption>Before</figcaption>
      </figure>
      <figure>
        <img src={newUrl} alt={`${path} after`} />
        <figcaption>After</figcaption>
      </figure>
    </div>
  {/if}

  {#if r.structure?.kind === "map"}
    {const s = $derived(r.structure)}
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
        {#each s.tiles as t (tileKey(t.x, t.y))}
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
                <tr class={{ del: row.kind === "-", add: row.kind === "+" }}>
                  <td class="no">{row.old ?? ""}</td>
                  <td class="no">
                    {#if online && row.new !== undefined}
                      <button
                        class="link"
                        title="Comment on this line"
                        onclick={() => online(row.new!)}
                      >
                        {row.new}
                      </button>
                    {:else}{row.new ?? ""}{/if}
                  </td>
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
</div>

<style>
  h4 {
    font-size: 13px;
    margin: 10px 0 4px;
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
    font-family: var(--font-mono);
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
