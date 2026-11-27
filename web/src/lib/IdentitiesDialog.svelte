<script lang="ts">
  // The signed-in user's linked accounts at sign-in providers (OpenID
  // Connect): link another and unlink them. Both need a recent sign-in;
  // otherwise the password is asked for first (or, without one, a new
  // sign-in with a provider).
  import { tick } from "svelte";
  import {
    linkAccount,
    myIdentities,
    signInWith,
    unlinkAccount,
    type MyIdentities,
  } from "./oidc";
  import { confirmPassword } from "./passkeys";

  let dialog: HTMLDialogElement | undefined = $state();
  let data = $state<MyIdentities | null>(null);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);
  let busy = $state(false);
  let password = $state("");

  /** Opens the dialog, optionally with what a provider just answered. */
  export async function open(result: { error?: string; notice?: string } = {}) {
    error = result.error ?? null;
    notice = result.notice ?? null;
    password = "";
    dialog?.showModal();
    await load();
    await tick();
    dialog
      ?.querySelector<HTMLElement>(
        ".box input, .box button, button[data-link], ul button:not(:disabled)",
      )
      ?.focus();
  }

  async function load() {
    try {
      data = await myIdentities();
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

  function unlink(id: number, name: string) {
    if (!window.confirm(`Unlink your ${name} account?`)) return;
    act(() => unlinkAccount(id), `Unlinked your ${name} account.`);
  }

  /** Leaves for the provider; the page comes back when done. */
  function go(action: () => Promise<void>) {
    error = null;
    busy = true;
    action().catch((e: Error) => {
      error = e.message;
      busy = false;
    });
  }

  function date(s: string | null): string {
    return s ? new Date(s).toLocaleString() : "never";
  }

  /** The providers the user has an account linked at. */
  let linked = $derived(
    data?.providers.filter((p) =>
      data?.identities.some((i) => i.provider === p.id),
    ) ?? [],
  );

  /** The user has no other way to sign in than one linked account. */
  let only = $derived(
    data !== null &&
      !data.has_password &&
      data.passkeys === 0 &&
      data.identities.length === 1,
  );
</script>

<dialog bind:this={dialog} aria-labelledby="id-title">
  <div class="body">
    <h2 id="id-title">Linked accounts</h2>
    <p class="muted">
      Sign in with an account you have elsewhere instead of a password.
    </p>
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    {#if notice}<p role="status">{notice}</p>{/if}

    {#if data}
      {#if data.identities.length === 0}
        <p class="muted">You have no linked accounts yet.</p>
      {:else}
        <ul>
          {#each data.identities as i (i.id)}
            <li>
              <div class="row">
                <strong class="name">
                  {i.provider_name}{#if i.email}
                    <span class="muted"> ({i.email})</span>{/if}
                </strong>
                <button
                  type="button"
                  class="danger"
                  disabled={busy || !data.fresh || only}
                  title={only
                    ? "Your only way to sign in"
                    : !data.fresh
                      ? "Confirm it is you first"
                      : undefined}
                  onclick={() => unlink(i.id, i.provider_name)}
                >
                  Unlink
                </button>
              </div>
              <span class="muted small">
                Linked {date(i.created_at)}; last used {date(i.last_used_at)}
              </span>
            </li>
          {/each}
        </ul>
      {/if}

      {#if !data.fresh}
        {#if data.has_password}
          <form class="box" onsubmit={confirm}>
            <label>
              To link or unlink accounts, enter your password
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
            <p>To link or unlink accounts, sign in again.</p>
            {#each linked as p (p.id)}
              <button
                type="button"
                disabled={busy}
                onclick={() => go(() => signInWith(p.id))}
              >
                Sign in with {p.name}
              </button>
            {/each}
          </div>
        {/if}
      {:else if data.providers.length > 0}
        <div class="row">
          {#each data.providers as p (p.id)}
            <button
              type="button"
              class="primary"
              data-link={p.id}
              disabled={busy}
              onclick={() => go(() => linkAccount(p.id))}
            >
              Link a {p.name} account
            </button>
          {/each}
        </div>
      {:else}
        <p class="note">This server has no sign-in providers set up.</p>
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
  .muted {
    color: var(--muted);
    font-weight: normal;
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
