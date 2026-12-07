<script lang="ts">
  // Make a new file of any kind: pick the kind, a folder and a name (and
  // what the kind needs besides), see the path it gets, and start a private
  // copy of it from the kind's template, opened in its editor.
  import { onDestroy, tick } from "svelte";
  import { createFile, listFiles } from "./api";
  import {
    BLANK_PNG,
    isPng,
    NEW_KIND,
    NEW_KINDS,
    nameProblem,
    pngSize,
    setNewFileOpener,
    type NewFileRequest,
  } from "./newfile";
  import { go, formatRoute } from "./route";

  let { oncreated }: { oncreated?: () => void } = $props();

  let dialog: HTMLDialogElement | undefined = $state();
  let before: Element | null = null;
  let kindId = $state("map");
  let folder = $state("");
  let name = $state("");
  let extra = $state<Record<string, string>>({});
  /** Extras the user has typed in, which no longer follow the name. */
  let touched = $state<Set<string>>(new Set());
  let upload = $state<{
    name: string;
    base64: string;
    note: string | null;
  } | null>(null);
  let useUpload = $state(false);
  let error = $state<string | null>(null);
  let busy = $state(false);
  /** Every file and folder, to suggest folders and spot names in use. */
  let files = $state<Set<string> | null>(null);
  let folders = $state<string[]>([]);
  const uid = `new-${Math.random().toString(36).slice(2, 8)}`;

  const kind = $derived(NEW_KIND.get(kindId)!);
  const path = $derived(
    kind.path(folder.trim().replace(/\/+$/, ""), name.trim(), extra),
  );
  const problem = $derived(
    nameProblem(kind, folder, name.trim(), extra) ??
      (files?.has(path) ? "There is a file of that name already." : null) ??
      (kind.id === "image" && useUpload && !upload
        ? "Pick a PNG to upload."
        : null),
  );

  // Extras follow the folder and name until typed in.
  $effect(() => {
    const f = folder.trim().replace(/\/+$/, "");
    const n = name.trim();
    const next = { ...extra };
    let changed = false;
    for (const x of kind.extras) {
      if (touched.has(x.key) && next[x.key] !== undefined) continue;
      const v = x.initial(f, n);
      if (next[x.key] !== v) {
        next[x.key] = v;
        changed = true;
      }
    }
    if (changed) extra = next;
  });

  setNewFileOpener((r) => void open(r));
  onDestroy(() => setNewFileOpener(null));

  export async function open(r: NewFileRequest = {}) {
    if (dialog?.open) return;
    before = document.activeElement;
    error = null;
    upload = null;
    useUpload = false;
    touched = new Set(Object.keys(r.extra ?? {}));
    extra = { ...(r.extra ?? {}) };
    if (r.kind && NEW_KIND.has(r.kind)) kindId = r.kind;
    name = r.name ?? "";
    folder = r.folder ?? folder;
    fitFolder();
    dialog?.showModal();
    await tick();
    document.getElementById(`${uid}-${r.kind ? "name" : "kind"}`)?.focus();
    if (!files)
      listFiles("", 200_000)
        .then(({ files: all }) => {
          const paths = all.map((f) => f.path);
          const dirs = new Set<string>();
          for (const p of paths)
            for (let i = p.indexOf("/"); i > 0; i = p.indexOf("/", i + 1))
              dirs.add(p.slice(0, i));
          files = new Set([...paths, ...dirs]);
          folders = [...dirs].sort();
        })
        .catch(() => (files = new Set()));
  }

  /** A folder in the kind's repository. */
  function fitFolder() {
    const m = kind.mount;
    if (m && folder.split("/")[0] !== m) folder = m;
  }

  function onclose() {
    const now = document.activeElement;
    const lost = !now || now === document.body || dialog?.contains(now);
    if (lost && before instanceof HTMLElement && before.isConnected)
      before.focus();
    before = null;
  }

  async function pick(file: File | undefined) {
    upload = null;
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!isPng(bytes)) {
      error = `${file.name} is not a PNG.`;
      return;
    }
    error = null;
    const size = pngSize(bytes);
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    upload = {
      name: file.name,
      base64: btoa(bin),
      note:
        size && (size.width % 32 || size.height % 32)
          ? `It is ${size.width} × ${size.height}: faces are usually a multiple of 32 pixels each way.`
          : null,
    };
  }

  async function create(e: SubmitEvent) {
    e.preventDefault();
    if (problem || busy) return;
    busy = true;
    error = null;
    try {
      const text = kind.text?.({
        folder: folder.trim().replace(/\/+$/, ""),
        name: name.trim(),
        path,
        extra,
      });
      const id = await createFile(
        path,
        text !== undefined
          ? { text }
          : { base64: useUpload && upload ? upload.base64 : BLANK_PNG },
      );
      files?.add(path);
      dialog?.close();
      oncreated?.();
      go({ kind: "copy", id });
    } catch (err) {
      error = (err as Error).message;
    } finally {
      busy = false;
    }
  }
</script>

<dialog bind:this={dialog} aria-labelledby={`${uid}-title`} {onclose}>
  <form class="body" onsubmit={create}>
    <h2 id={`${uid}-title`}>New file</h2>
    <p class="muted">
      It starts as your private copy, from a template for its kind; nothing is
      in git until it is committed.
    </p>
    <label>
      <span>Kind</span>
      <select
        id={`${uid}-kind`}
        bind:value={kindId}
        onchange={() => {
          touched = new Set();
          fitFolder();
        }}
      >
        {#each NEW_KINDS as k (k.id)}<option value={k.id}>
            {k.label}
          </option>{/each}
      </select>
    </label>
    <p class="muted small">{kind.about}</p>
    <label>
      <span>Folder</span>
      <input
        bind:value={folder}
        list={`${uid}-folders`}
        spellcheck="false"
        autocomplete="off"
      />
    </label>
    <datalist id={`${uid}-folders`}>
      {#each folders.filter((f) => !kind.mount || f === kind.mount || f.startsWith(`${kind.mount}/`)) as f (f)}<option
          value={f}
        ></option>{/each}
    </datalist>
    <label>
      <span>{kind.nameLabel}</span>
      <input
        id={`${uid}-name`}
        bind:value={name}
        spellcheck="false"
        autocomplete="off"
      />
    </label>
    {#each kind.extras as x (x.key)}
      <label title={x.about}>
        <span>{x.label}</span>
        {#if x.choices}
          <select
            value={extra[x.key] ?? ""}
            onchange={(e) => {
              extra = { ...extra, [x.key]: e.currentTarget.value };
              touched = new Set([...touched, x.key]);
            }}
          >
            {#each x.choices as c (c.value)}<option value={c.value}>
                {c.label}
              </option>{/each}
          </select>
        {:else}
          <input
            value={extra[x.key] ?? ""}
            inputmode={x.min !== undefined ? "numeric" : undefined}
            spellcheck="false"
            oninput={(e) => {
              extra = { ...extra, [x.key]: e.currentTarget.value };
              touched = new Set([...touched, x.key]);
            }}
          />
        {/if}
      </label>
    {/each}
    {#if kind.id === "image"}
      <fieldset>
        <legend>Picture</legend>
        <label class="inline">
          <input type="radio" bind:group={useUpload} value={false} />
          A blank 32 × 32 tile
        </label>
        <label class="inline">
          <input type="radio" bind:group={useUpload} value={true} />
          Upload a PNG
        </label>
        {#if useUpload}
          <input
            type="file"
            accept="image/png"
            aria-label="PNG to upload"
            onchange={(e) => pick(e.currentTarget.files?.[0])}
          />
          {#if upload?.note}<p class="warn small">{upload.note}</p>{/if}
        {/if}
      </fieldset>
    {/if}
    <p class="path" aria-live="polite">
      {#if problem}
        <span class="warn">{problem}</span>
        {#if files?.has(path)}
          <a
            href={formatRoute({ kind: "file", path })}
            onclick={() => dialog?.close()}
          >
            Open it
          </a>
        {/if}
      {:else}
        Makes <code>{path}</code>
      {/if}
    </p>
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    <div class="buttons">
      <button type="button" onclick={() => dialog?.close()}>Cancel</button>
      <button class="primary" type="submit" disabled={!!problem || busy}>
        Create
      </button>
    </div>
  </form>
</dialog>

<style>
  dialog {
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--panel);
    color: var(--text);
    width: min(520px, calc(100vw - 32px));
  }
  .body {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  h2 {
    margin: 0;
    font-size: 16px;
  }
  label {
    display: grid;
    grid-template-columns: 8em 1fr;
    gap: 8px;
    align-items: center;
  }
  label.inline {
    display: flex;
    gap: 6px;
  }
  fieldset {
    border: 1px solid var(--border);
    border-radius: 6px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  p {
    margin: 0;
  }
  .path {
    min-height: 1.4em;
    overflow-wrap: anywhere;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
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
</style>
