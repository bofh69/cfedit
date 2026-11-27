<script lang="ts">
  // The signed-in user's passkeys: add, rename and remove them, and remove
  // the password once there is a passkey. Adding and removing need a
  // recent sign-in; otherwise the password is asked for first (or, without
  // one, a passkey sign-in).
  import { tick } from "svelte";
  import {
    addPasskey,
    browserSupportsPasskeys,
    confirmPassword,
    defaultPasskeyName,
    myPasskeys,
    removePasskey,
    removePassword,
    renamePasskey,
    signInChallenge,
    signInWithPasskey,
    type MyPasskeys,
  } from "./passkeys";

  let dialog: HTMLDialogElement | undefined = $state();
  let data = $state<MyPasskeys | null>(null);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);
  let busy = $state(false);
  let newName = $state("");
  let password = $state("");
  /** The passkey whose name is being edited, and the name so far. */
  let renaming = $state<{ id: number; name: string } | null>(null);

  const supported = browserSupportsPasskeys();

  export async function open() {
    error = notice = null;
    renaming = null;
    password = "";
    newName = defaultPasskeyName();
    dialog?.showModal();
    await load();
    // Focus what comes next: the password to confirm, or the new name.
    await tick();
    dialog
      ?.querySelector<HTMLElement>(
        '.box input, .box button, input[aria-label="Name for the new passkey"]',
      )
      ?.focus();
  }

  /** Starts renaming passkey `id`, with focus in its name. */
  async function startRename(id: number, name: string) {
    renaming = { id, name };
    await tick();
    dialog
      ?.querySelector<HTMLInputElement>('input[aria-label="Passkey name"]')
      ?.select();
  }

  /** Stops renaming, and gives the row's Rename button focus back. */
  async function endRename(id: number) {
    renaming = null;
    await tick();
    dialog?.querySelector<HTMLElement>(`button[data-rename="${id}"]`)?.focus();
  }

  async function load() {
    try {
      data = await myPasskeys();
    } catch (e) {
      error = (e as Error).message;
    }
  }

  /** Runs an action, showing its error or `done`, then reloads. */
  async function act(action: () => Promise<unknown>, done?: string) {
    error = notice = null;
    busy = true;
    try {
      await action();
      if (done) notice = done;
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = false;
      await load();
    }
  }

  function confirm(e: SubmitEvent) {
    e.preventDefault();
    act(async () => {
      await confirmPassword(password);
      password = "";
    });
  }

  /** Proves it is you with a passkey, which starts a new session. */
  function confirmWithPasskey() {
    act(async () => {
      const c = await signInChallenge();
      if (c) await signInWithPasskey(c);
    });
  }

  function add(e: SubmitEvent) {
    e.preventDefault();
    const name = newName.trim();
    act(async () => {
      const p = await addPasskey(name);
      if (p) {
        notice = `Added “${p.name}”.`;
        newName = defaultPasskeyName();
      }
    });
  }

  function saveName(e: SubmitEvent) {
    e.preventDefault();
    const r = renaming;
    if (!r) return;
    act(async () => {
      await renamePasskey(r.id, r.name.trim());
      await endRename(r.id);
    });
  }

  function remove(id: number, name: string) {
    if (!window.confirm(`Remove the passkey “${name}”?`)) return;
    act(() => removePasskey(id), `Removed “${name}”.`);
  }

  function dropPassword() {
    if (
      !window.confirm(
        "Remove your password? You will sign in with your passkeys only.",
      )
    )
      return;
    act(removePassword, "Your password is removed.");
  }

  function date(s: string | null): string {
    return s ? new Date(s).toLocaleString() : "never";
  }

  let only = $derived(
    data !== null && !data.has_password && data.passkeys.length === 1,
  );
</script>

<dialog bind:this={dialog} aria-labelledby="pk-title">
  <div class="body">
    <h2 id="pk-title">Passkeys</h2>
    <p class="muted">
      Sign in with Touch ID, Windows Hello, your phone or a security key instead
      of a password.
    </p>
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    {#if notice}<p role="status">{notice}</p>{/if}

    {#if data && !data.enabled}
      <p class="note">
        Passkeys are not set up on this server. An administrator needs to set
        <code>public_url</code> to the address cfedit is opened at.
      </p>
    {:else if data}
      {#if data.passkeys.length === 0}
        <p class="muted">You have no passkeys yet.</p>
      {:else}
        <ul>
          {#each data.passkeys as p (p.id)}
            <li>
              {#if renaming?.id === p.id}
                <form class="row" onsubmit={saveName}>
                  <input
                    bind:value={renaming.name}
                    aria-label="Passkey name"
                    maxlength="100"
                    required
                    onkeydown={(e) => {
                      // Escape cancels the rename, not the whole dialog.
                      if (e.key === "Escape") {
                        e.preventDefault();
                        void endRename(p.id);
                      }
                    }}
                  />
                  <button class="primary" disabled={busy}>Save</button>
                  <button type="button" onclick={() => endRename(p.id)}>
                    Cancel
                  </button>
                </form>
              {:else}
                <div class="row">
                  <strong class="name">{p.name}</strong>
                  <button
                    type="button"
                    data-rename={p.id}
                    onclick={() => startRename(p.id, p.name)}
                  >
                    Rename
                  </button>
                  <button
                    type="button"
                    class="danger"
                    disabled={busy || !data.fresh || only}
                    title={only
                      ? "Your only way to sign in"
                      : !data.fresh
                        ? "Confirm it is you first"
                        : undefined}
                    onclick={() => remove(p.id, p.name)}
                  >
                    Remove
                  </button>
                </div>
              {/if}
              <span class="muted small">
                Added {date(p.created_at)}; last used {date(p.last_used_at)}
              </span>
            </li>
          {/each}
        </ul>
      {/if}

      {#if !data.fresh}
        {#if data.has_password}
          <form class="box" onsubmit={confirm}>
            <label>
              To add or remove passkeys, enter your password
              <input
                type="password"
                bind:value={password}
                autocomplete="current-password"
                required
              />
            </label>
            <button class="primary" disabled={busy}>Confirm</button>
          </form>
        {:else}
          <div class="box">
            <p>To add or remove passkeys, sign in again with a passkey.</p>
            <button type="button" disabled={busy} onclick={confirmWithPasskey}>
              Sign in with a passkey
            </button>
          </div>
        {/if}
      {:else if supported}
        <form class="row" onsubmit={add}>
          <input
            bind:value={newName}
            aria-label="Name for the new passkey"
            maxlength="100"
            required
          />
          <button class="primary" disabled={busy}>Add a passkey</button>
        </form>
        {#if data.has_password && data.passkeys.length > 0}
          <button
            type="button"
            class="link"
            disabled={busy}
            onclick={dropPassword}
          >
            Remove my password and use passkeys only
          </button>
        {/if}
      {:else}
        <p class="note">This browser cannot use passkeys.</p>
      {/if}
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
    width: min(460px, calc(100vw - 32px));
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
    gap: 2px;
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
  .row input {
    flex: 1;
    min-width: 0;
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
  input {
    padding: 6px 8px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
  }
  .link {
    align-self: flex-start;
    border: 0;
    background: none;
    padding: 0;
    color: var(--accent);
  }
  .link:hover {
    text-decoration: underline;
  }
  .muted {
    color: var(--muted);
  }
  .small {
    font-size: 12px;
  }
  .note {
    background: var(--note-bg);
    color: var(--note-text);
    padding: 6px 8px;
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
