<script lang="ts">
  // The signed-in user's sync profiles: what their own Crossfire server
  // should hold (git, with copies and requests laid over it), how the
  // cfsync agent there stands, and the command that sets it up.
  import { tick } from "svelte";
  import {
    listCopies,
    listRequests,
    type CopyInfo,
    type RequestListEntry,
  } from "./api";
  import { session } from "./session.svelte";
  import {
    deleteProfile,
    describeStatus,
    exportUrl,
    formatPins,
    listProfiles,
    parsePins,
    profileGeneration,
    saveProfile,
    setupCommand,
    type Overlay,
    type SyncProfile,
  } from "./sync";

  let {
    onToken,
  }: {
    /** Opens the API tokens dialog to make a token for a profile. */
    onToken?: (profile: number) => void;
  } = $props();

  let dialog: HTMLDialogElement | undefined = $state();
  let profiles = $state<SyncProfile[] | null>(null);
  let copies = $state<CopyInfo[]>([]);
  let requests = $state<RequestListEntry[]>([]);
  let error = $state<string | null>(null);
  let busy = $state(false);
  /** The profile being edited: `null` for none, 0 for a new one. */
  let editing = $state<number | null>(null);
  let name = $state("");
  let include = $state("");
  let pins = $state("");
  let overlays = $state<Overlay[]>([]);

  /** Without accounts, cfsync needs no token. */
  let singleUser = $derived(session.me?.single_user === true);

  const origin = new URL(".", document.baseURI).href.replace(/\/$/, "");

  export async function open() {
    error = null;
    editing = null;
    dialog?.showModal();
    await load();
  }

  async function load() {
    try {
      const list = await listProfiles();
      // Bring each generation up to date, so "in sync" is true now.
      await Promise.all(list.map((p) => profileGeneration(p.id)));
      profiles = await listProfiles();
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function edit(p: SyncProfile | null) {
    error = null;
    editing = p?.id ?? 0;
    name = p?.name ?? "";
    include = (p?.include ?? ["maps/**", "arch/**"]).join("\n");
    pins = formatPins(p?.pins ?? {});
    overlays = p ? [...p.overlays] : [];
    try {
      [copies, requests] = await Promise.all([listCopies(), listRequests()]);
    } catch (e) {
      error = (e as Error).message;
    }
    await tick();
    dialog?.querySelector<HTMLElement>("#sync-name")?.focus();
  }

  function laid(kind: Overlay["kind"], id: number): boolean {
    return overlays.some((o) => o.kind === kind && o.id === id);
  }

  function toggle(kind: Overlay["kind"], id: number, on: boolean) {
    overlays = on
      ? [...overlays, { kind, id }]
      : overlays.filter((o) => !(o.kind === kind && o.id === id));
  }

  async function save(e: SubmitEvent) {
    e.preventDefault();
    error = null;
    busy = true;
    try {
      await saveProfile(
        {
          name: name.trim(),
          include: include
            .split("\n")
            .map((l) => l.trim())
            .filter(Boolean),
          pins: parsePins(pins),
          overlays,
        },
        editing || undefined,
      );
      editing = null;
      await load();
    } catch (err) {
      error = (err as Error).message;
    } finally {
      busy = false;
    }
  }

  async function remove(p: SyncProfile) {
    if (!confirm(`Delete the sync profile “${p.name}”?`)) return;
    error = null;
    try {
      await deleteProfile(p.id);
      await load();
    } catch (e) {
      error = (e as Error).message;
    }
  }

  /** Overlays that are gone (committed, closed) are kept but noted. */
  let missing = $derived(
    overlays.filter((o) =>
      o.kind === "copy"
        ? !copies.some((c) => c.id === o.id)
        : !requests.some((r) => r.id === o.id),
    ),
  );
</script>

<dialog bind:this={dialog} aria-labelledby="sync-title">
  <div class="body">
    <h2 id="sync-title">Sync to your server</h2>
    <p class="muted">
      A sync profile is what your own Crossfire server should hold: the files in
      git, with your copies and open requests laid over them. The
      <code>cfsync</code> agent beside the server keeps its files in step, with an
      API token of yours that may read them.
    </p>
    {#if error}<p class="error" role="alert">{error}</p>{/if}

    {#if editing !== null}
      <form class="box" onsubmit={save}>
        <h3>{editing ? "Change the profile" : "New profile"}</h3>
        <label>
          Name
          <input
            id="sync-name"
            type="text"
            bind:value={name}
            maxlength="100"
            placeholder="e.g. Test server"
            required
          />
        </label>
        <label>
          Files to sync (path patterns, one per line)
          <textarea bind:value={include} rows="3" required></textarea>
        </label>
        <fieldset>
          <legend>Laid over git, in this order</legend>
          {#if copies.length === 0 && requests.length === 0}
            <p class="muted">You have no copies or open requests.</p>
          {/if}
          {#each copies as c (c.id)}
            <label class="check">
              <input
                type="checkbox"
                checked={laid("copy", c.id)}
                onchange={(e) =>
                  toggle("copy", c.id, (e.target as HTMLInputElement).checked)}
              />
              Your copy of {c.path}
            </label>
          {/each}
          {#each requests as r (r.id)}
            <label class="check">
              <input
                type="checkbox"
                checked={laid("request", r.id)}
                onchange={(e) =>
                  toggle(
                    "request",
                    r.id,
                    (e.target as HTMLInputElement).checked,
                  )}
              />
              Request #{r.id}: {r.title}
            </label>
          {/each}
          {#if missing.length}
            <p class="muted small">
              {missing.length} more no longer open; they add nothing.
            </p>
          {/if}
        </fieldset>
        <label>
          Pinned commits (one per line: repository, then a commit or tag; others
          follow their branch)
          <textarea
            bind:value={pins}
            rows="2"
            placeholder="crossfire-maps 1.75.0"></textarea>
        </label>
        <div class="row">
          <button class="primary" disabled={busy}>Save</button>
          <button type="button" onclick={() => (editing = null)}>
            Cancel
          </button>
        </div>
      </form>
    {:else if profiles}
      {#if profiles.length === 0}
        <p class="muted">You have no sync profiles.</p>
      {:else}
        <ul>
          {#each profiles as p (p.id)}
            <li>
              <div class="row">
                <strong class="name">{p.name}</strong>
                <button type="button" onclick={() => edit(p)}>Change</button>
                <button type="button" class="danger" onclick={() => remove(p)}>
                  Delete
                </button>
              </div>
              <span class="small">
                {p.include.join(", ")}{#if p.overlays.length}; {p.overlays
                    .length} laid over git{/if}
              </span>
              <span class="small" role="status">{describeStatus(p)}</span>
              {#each [...(p.status?.conflicts ?? []), ...(p.status?.errors ?? [])] as problem, i (i)}
                <span class="small note">{problem}</span>
              {/each}
              <a class="small" href={exportUrl(p.id)} download>
                Download its files (.tar.gz)
              </a>
              <details>
                <summary class="small">Set up cfsync</summary>
                <p class="small">
                  On the Crossfire server's host{singleUser
                    ? ""
                    : ", with a token that may only sync this profile"}:
                </p>
                <code class="small command">
                  {setupCommand(origin, p.id, !singleUser)}
                </code>
                {#if onToken && !singleUser}
                  <button type="button" onclick={() => onToken(p.id)}>
                    Make a token for it
                  </button>
                {/if}
              </details>
            </li>
          {/each}
        </ul>
      {/if}
      <div>
        <button type="button" onclick={() => edit(null)}>New profile</button>
      </div>
    {/if}

    <div class="buttons">
      <button type="button" onclick={() => dialog?.close()}>Close</button>
    </div>
  </div>
</dialog>

<style>
  dialog {
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--panel);
    color: var(--text);
    width: min(600px, calc(100vw - 32px));
  }
  .body {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  h2 {
    font-size: 16px;
    margin: 0;
  }
  h3 {
    font-size: 14px;
    margin: 0;
  }
  p {
    margin: 0;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  li {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 6px 0;
    border-bottom: 1px solid var(--border);
  }
  .row {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
  }
  .name {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .box {
    display: flex;
    flex-direction: column;
    gap: 8px;
    align-items: flex-start;
    padding: 8px;
    border: 1px solid var(--border);
    border-radius: 4px;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    align-self: stretch;
  }
  label.check {
    flex-direction: row;
    align-items: center;
    gap: 6px;
    overflow-wrap: anywhere;
  }
  fieldset {
    align-self: stretch;
    border: 1px solid var(--border);
    border-radius: 4px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-height: 240px;
    overflow: auto;
  }
  input:not([type="checkbox"]),
  textarea {
    padding: 6px 8px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: var(--text);
    font: inherit;
  }
  textarea {
    font-family: monospace;
  }
  a {
    color: var(--accent);
    align-self: flex-start;
  }
  .command {
    display: block;
    margin-top: 4px;
    padding: 6px 8px;
    background: var(--bg);
    border-radius: 4px;
    overflow-wrap: anywhere;
    user-select: all;
  }
  .muted {
    color: var(--muted);
    font-weight: normal;
  }
  .small {
    font-size: 12px;
    overflow-wrap: anywhere;
  }
  .note {
    background: var(--note-bg);
    color: var(--note-text);
    padding: 4px 8px;
    border-radius: 4px;
  }
  .error {
    color: #c0392b;
  }
  .buttons {
    display: flex;
    justify-content: flex-end;
  }
</style>
