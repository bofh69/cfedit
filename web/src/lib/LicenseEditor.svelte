<script lang="ts">
  import { OutsideText } from "./outsidetext";
  // An image licence (`name.faceset.LICENSE`): the images it covers beside
  // its fields, in file order, with the licence picked from a list and its
  // URL kept in step.
  import { tick } from "svelte";
  import { contentUrl, listFiles } from "./api";
  import {
    covers,
    FIELD,
    FIELDS,
    findLicence,
    LICENCES,
    LicenceFile,
    licenceProblems,
    licenceTarget,
    type LicenceProblem,
  } from "./licensefile";
  import { formatRoute } from "./route";

  let {
    text,
    path,
    at,
    readonly = false,
    onchange,
  }: {
    text: string;
    /** The file's path (`arch/…/name.faceset.LICENSE`), to find its images. */
    path?: string;
    /** The commit the images are shown at. */
    at?: string;
    readonly?: boolean;
    onchange?: (text: string) => void;
  } = $props();

  let file = $state.raw<LicenceFile>(LicenceFile.parse(""));
  let error = $state<string | null>(null);
  /** Rows whose licence is typed rather than picked. */
  let typing = $state<Set<number>>(new Set());
  let adding = $state("comment");
  const uid = `lic-${Math.random().toString(36).slice(2, 8)}`;

  const outside = new OutsideText({
    parse: (t) => (file = LicenceFile.parse(t)),
    onchange: () => onchange,
  });
  $effect(() => outside.sync(text));

  const target = $derived(path ? licenceTarget(path) : null);
  /** The images the licence covers; null while they load. */
  let images = $state<string[] | null>(null);
  $effect(() => {
    const p = path;
    const t = target;
    images = null;
    if (!p || !t) return;
    let cancelled = false;
    listFiles("", 500, `${t.dir ? `${t.dir}/` : ""}${t.name}`)
      .then(({ files }) => {
        if (!cancelled)
          images = files.map((f) => f.path).filter((i) => covers(p, i));
      })
      .catch(() => {
        if (!cancelled) images = [];
      });
    return () => (cancelled = true);
  });

  const problems = $derived(licenceProblems(file, path));
  const problemsAt = (line: number | null) =>
    problems.filter((p) => p.line === line);
  const cls = (p: LicenceProblem) => (p.level === "error" ? "error" : "warn");

  /** Every line but blank ones: fields, and lines CRE cannot read. */
  const rows = $derived(
    file.lines.flatMap((l, line) => {
      if (l.text === "") return [];
      const f = file.fields().find((x) => x.line === line);
      return [
        f
          ? { line, key: f.key, value: f.value }
          : { line, key: null, value: l.text },
      ];
    }),
  );

  function emit(next: LicenceFile) {
    file = next;
    error = null;
    outside.emit(next.toText());
  }

  function attempt(make: () => LicenceFile) {
    if (readonly) return;
    try {
      emit(make());
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function refocus(label: string) {
    await tick();
    document
      .querySelector<HTMLElement>(
        `[data-licence="${uid}"] [aria-label="${label}"]`,
      )
      ?.focus();
  }

  /** Row `k` (from 1) moved up or down a line, past blank ones. */
  function move(k: number, by: -1 | 1) {
    const a = rows[k]!.line;
    const b = rows[k + by]?.line;
    if (b === undefined) return;
    attempt(() => file.swapLines(a, b));
    void refocus(by < 0 ? `Move row ${k} up` : `Move row ${k + 2} down`);
  }

  function remove(k: number) {
    const line = rows[k]!.line;
    attempt(() => file.removeLines(line, line + 1));
    const left = rows.length - 1;
    void refocus(left ? `Remove row ${Math.min(k + 1, left)}` : "Field to add");
  }

  async function add() {
    const key = adding;
    const line = file.fieldPosition(key);
    attempt(() => file.addField(key, key === "license" ? "unknown" : ""));
    await tick();
    const row = rows.findIndex((r) => r.line === line);
    if (row >= 0)
      void refocus(
        key === "license"
          ? `Licence of row ${row + 1}`
          : `${FIELD.get(key)!.label} of row ${row + 1}`,
      );
  }

  const looksLikeUrl = (v: string) => /^https?:\/\//.test(v.trim());
  /** A source that is another image in the repository. */
  function repoImage(v: string): string | null {
    const t = v.trim();
    if (!t || /:\/\//.test(t) || !/\.png$/.test(t)) return null;
    const mount = path?.split("/")[0] ?? "arch";
    return `${mount}/${t.replace(/^\/+/, "")}`;
  }
</script>

<div class="licence" data-licence={uid}>
  <section class="images" aria-label="Images">
    <h3>Images</h3>
    {#if !target}
      <p class="muted small">The file name does not name a face.</p>
    {:else if images === null}
      <p class="muted small">Looking for images…</p>
    {:else if !images.length}
      <p class="warn small">
        No image is named {target.name}.{target.faceset}.*.png here: this
        licence covers nothing.
      </p>
    {:else}
      <ul>
        {#each images as img (img)}
          <li>
            <a href={formatRoute({ kind: "file", path: img })} title={img}>
              <img src={contentUrl(img, at)} alt={img.split("/").at(-1)} />
              <span class="small">{img.split("/").at(-1)}</span>
            </a>
          </li>
        {/each}
      </ul>
    {/if}
  </section>

  <section class="fields" aria-label="Licence">
    <h3>Licence</h3>
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    {#each problemsAt(null) as p, k (k)}<p class={cls(p)}>{p.message}</p>{/each}
    <ol class="rows">
      {#each rows as r, k (r.line)}
        {const n = $derived(k + 1)}
        {const info = $derived(r.key === null ? null : FIELD.get(r.key))}
        <li aria-label={`Row ${n}`}>
          <div class="row">
            {#if r.key === null}
              <span class="key muted">(not a field)</span>
              <input
                class="grow"
                value={r.value}
                aria-label={`Line of row ${n}`}
                {readonly}
                onchange={(e) =>
                  attempt(() => file.setLine(r.line, e.currentTarget.value))}
              />
            {:else}
              <select
                class="key"
                value={r.key}
                disabled={readonly}
                aria-label={`Field of row ${n}`}
                title={info?.about}
                onchange={(e) =>
                  attempt(() =>
                    file.setField(r.line, r.value, e.currentTarget.value),
                  )}
              >
                {#each FIELDS as f (f.key)}<option value={f.key}>
                    {f.label}
                  </option>{/each}
                {#if !info}<option value={r.key}>{r.key}</option>{/if}
              </select>
              {#if r.key === "license"}
                {const known = $derived(findLicence(r.value))}
                {#if typing.has(r.line) || (!known && r.value.trim())}
                  <input
                    class="grow"
                    value={r.value}
                    aria-label={`Licence of row ${n}`}
                    {readonly}
                    onchange={(e) => {
                      const v = e.currentTarget.value;
                      typing = new Set([...typing].filter((x) => x !== r.line));
                      attempt(() => file.setField(r.line, v));
                    }}
                  />
                  {#if !readonly}
                    <button
                      class="minor"
                      onclick={() => {
                        typing = new Set(
                          [...typing].filter((x) => x !== r.line),
                        );
                        attempt(() => file.chooseLicence(r.line, "unknown"));
                        void refocus(`Licence of row ${n}`);
                      }}
                    >
                      pick from the list
                    </button>
                  {/if}
                {:else}
                  <select
                    class="grow"
                    value={known?.id ?? ""}
                    disabled={readonly}
                    aria-label={`Licence of row ${n}`}
                    onchange={(e) => {
                      const v = e.currentTarget.value;
                      if (v === "\u0000other") {
                        typing = new Set([...typing, r.line]);
                        void refocus(`Licence of row ${n}`);
                        e.currentTarget.value = known?.id ?? "";
                        return;
                      }
                      attempt(() => file.chooseLicence(r.line, v));
                    }}
                  >
                    {#if !known}<option value="">(none)</option>{/if}
                    {#each LICENCES as l (l.id)}<option value={l.id}>
                        {l.name} ({l.id})
                      </option>{/each}
                    <option value={"\u0000other"}>Another licence…</option>
                  </select>
                  {#if known?.urls[0]}
                    <a
                      class="small"
                      href={known.urls[0]}
                      target="_blank"
                      rel="noreferrer noopener"
                    >
                      read
                    </a>
                  {/if}
                {/if}
              {:else}
                <input
                  class="grow"
                  value={r.value}
                  type={r.key === "licenseurl" ? "url" : "text"}
                  aria-label={`${info?.label ?? r.key} of row ${n}`}
                  title={info?.about}
                  {readonly}
                  onchange={(e) =>
                    attempt(() => file.setField(r.line, e.currentTarget.value))}
                />
                {#if (r.key === "licenseurl" || r.key === "sourceurl") && looksLikeUrl(r.value)}
                  <a
                    class="small"
                    href={r.value.trim()}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    open
                  </a>
                {:else if r.key === "sourceurl" && repoImage(r.value)}
                  <a
                    class="small"
                    href={formatRoute({
                      kind: "file",
                      path: repoImage(r.value)!,
                    })}
                  >
                    go
                  </a>
                {/if}
                {#if r.key === "licenseurl" && !readonly}
                  {const lic = $derived(file.licenceOf(r.line))}
                  {const want = $derived(
                    lic ? findLicence(lic.value)?.urls[0] : undefined,
                  )}
                  {#if want && want !== r.value.trim() && !findLicence(lic!.value)!.urls.includes(r.value.trim())}
                    <button
                      class="minor"
                      title={want}
                      onclick={() => attempt(() => file.setField(r.line, want))}
                    >
                      use the licence's
                    </button>
                  {/if}
                {/if}
              {/if}
            {/if}
            {#if !readonly}
              <button
                class="icon"
                aria-label={`Move row ${n} up`}
                title="Move up"
                disabled={k === 0}
                onclick={() => move(k, -1)}
              >
                ↑
              </button>
              <button
                class="icon"
                aria-label={`Move row ${n} down`}
                title="Move down"
                disabled={k === rows.length - 1}
                onclick={() => move(k, 1)}
              >
                ↓
              </button>
              <button
                class="icon"
                aria-label={`Remove row ${n}`}
                title="Remove"
                onclick={() => remove(k)}
              >
                ✕
              </button>
            {/if}
          </div>
          {#each problemsAt(r.line) as p, j (j)}<p class={`${cls(p)} small`}>
              {p.message}
            </p>{/each}
        </li>
      {/each}
    </ol>
    {#if !readonly}
      <div class="add">
        <select bind:value={adding} aria-label="Field to add">
          {#each FIELDS as f (f.key)}<option value={f.key}>
              {f.label}
            </option>{/each}
        </select>
        <button onclick={add}>Add</button>
      </div>
    {/if}
  </section>
</div>

<style>
  .licence {
    display: flex;
    gap: 16px;
    align-items: flex-start;
    flex-wrap: wrap;
  }
  h3 {
    margin: 10px 0 4px;
    font-size: 14px;
  }
  .images {
    flex: none;
    max-width: 260px;
  }
  .images ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .images a {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    color: inherit;
    text-decoration: none;
  }
  .images img {
    image-rendering: pixelated;
    min-width: 64px;
    min-height: 64px;
    max-width: 128px;
    object-fit: contain;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--panel, transparent);
  }
  .fields {
    flex: 1;
    min-width: 22em;
  }
  .rows {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .row {
    display: flex;
    gap: 6px;
    align-items: center;
  }
  .key {
    width: 8em;
    flex: none;
  }
  .grow {
    flex: 1;
    min-width: 8em;
  }
  .add {
    display: flex;
    gap: 6px;
    margin-top: 8px;
  }
  .icon {
    padding: 0 6px;
  }
  .link {
    border: 0;
    background: none;
    color: var(--accent);
    padding: 0 3px;
    font: inherit;
    font-size: 12px;
    cursor: pointer;
  }
  .muted {
    color: var(--muted);
  }
  .small {
    font-size: 12px;
  }
  .warn {
    color: #b9770e;
  }
  .error {
    color: #c0392b;
  }
  p.error,
  p.warn {
    margin: 2px 0;
  }
</style>
