<script lang="ts">
  // Beside an image: the licence that covers it (`name.faceset.LICENSE`),
  // in short, with a link to it. Most images have none: they are under
  // the default licence.
  import { fileText, listFiles } from "./api";
  import { findLicence, LicenceFile, licencesFor } from "./licensefile";
  import { formatRoute } from "./route";
  import { openNewFile } from "./newfile";

  let { path, at }: { path: string; at?: string } = $props();

  const candidates = $derived(licencesFor(path));
  /** The face the image belongs to (wall pieces: the whole wall's licence is the second candidate). */
  const target = $derived.by(() => {
    const m = /^(?:(.*)\/)?([^/.]+)\.([^./]+)\.[^./]+\.png$/.exec(path);
    return m ? { dir: m[1] ?? "", name: m[2]!, faceset: m[3]! } : null;
  });
  /** The licence's path and file; null when there is none, undefined while looking. */
  let found = $state<{ path: string; file: LicenceFile } | null | undefined>(
    undefined,
  );

  $effect(() => {
    const c = candidates;
    const commit = at;
    found = undefined;
    if (!c.length) return;
    let cancelled = false;
    const dir = c[0]!.slice(0, c[0]!.lastIndexOf("/") + 1);
    (async () => {
      try {
        const { files } = await listFiles(".LICENSE", 2000, dir);
        const there = new Set(files.map((f) => f.path));
        const p = c.find((x) => there.has(x));
        const next = p
          ? { path: p, file: LicenceFile.parse(await fileText(p, commit)) }
          : null;
        if (!cancelled) found = next;
      } catch {
        if (!cancelled) found = null;
      }
    })();
    return () => (cancelled = true);
  });

  const fields = $derived(found ? found.file.fields() : []);
  const all = (key: string) =>
    fields
      .filter((f) => f.key === key && f.value.trim())
      .map((f) => f.value.trim());
</script>

{#if candidates.length}
  <aside class="note" aria-label="Image licence">
    <h3>Licence</h3>
    {#if found === undefined}
      <p class="muted">Looking for it…</p>
    {:else if found === null}
      <p class="muted">
        Under the default licence: there is no {candidates[0]!
          .split("/")
          .at(-1)} for it, which only images under another licence need.
      </p>
      {#if target}
        <button
          class="link"
          onclick={() =>
            openNewFile({
              kind: "licence",
              folder: target.dir,
              name: target.name,
              extra: { faceset: target.faceset },
            })}
        >
          Give it a licence of its own
        </button>
      {/if}
    {:else}
      <dl>
        {#each found.file.licences() as l (l.line)}
          {@const known = findLicence(l.value)}
          {@const url =
            found.file.urlsOf(l.line)[0]?.value.trim() || known?.urls[0]}
          <dt>Licence</dt>
          <dd class:warn={!known || known.unclear}>
            {#if url && /^https?:\/\//.test(url)}<a
                href={url}
                target="_blank"
                rel="noreferrer noopener"
              >
                {known?.name ?? l.value}
              </a>{:else}{known?.name ?? l.value}{/if}
          </dd>
        {/each}
        {#if all("sourcename").length}
          <dt>Author</dt>
          <dd>{all("sourcename").join(", ")}</dd>
        {/if}
        {#each all("attribution") as a, k (k)}
          <dt>Attribution</dt>
          <dd>{a}</dd>
        {/each}
        {#each all("comment") as c, k (k)}
          <dt>Comment</dt>
          <dd>{c}</dd>
        {/each}
      </dl>
      <a href={formatRoute({ kind: "file", path: found.path })}>
        {found.path.split("/").at(-1)}
      </a>
    {/if}
  </aside>
{/if}

<style>
  .note {
    max-width: 32em;
    font-size: 13px;
  }
  h3 {
    margin: 0 0 4px;
    font-size: 14px;
  }
  dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 2px 8px;
    margin: 0 0 6px;
  }
  dt {
    color: var(--muted);
  }
  dd {
    margin: 0;
  }
  .muted {
    color: var(--muted);
  }
  .warn {
    color: #b9770e;
  }
  .link {
    border: 0;
    background: none;
    color: var(--accent);
    padding: 0;
    font: inherit;
    cursor: pointer;
  }
</style>
