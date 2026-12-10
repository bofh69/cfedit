<script lang="ts">
  // The signed-in user's name in the header, with notifications (and how
  // many are unread), administration, a password change, passkeys, linked accounts, API tokens, the git name
  // and e-mail for commits, and signing out.
  import { onMount, tick } from "svelte";
  import { changePassword, logout } from "./admin";
  import { useCommands } from "./commands.svelte";
  import GitIdentityDialog from "./GitIdentityDialog.svelte";
  import IdentitiesDialog from "./IdentitiesDialog.svelte";
  import NotificationsDialog from "./NotificationsDialog.svelte";
  import { notifications, watchNotifications } from "./notifications.svelte";
  import { oidcProviders } from "./oidc";
  import PasskeysDialog from "./PasskeysDialog.svelte";
  import { problems, watchProblems } from "./problems.svelte";
  import SyncDialog from "./SyncDialog.svelte";
  import TokensDialog from "./TokensDialog.svelte";
  import { go } from "./route";
  import { tabs } from "./tabs.svelte";
  import { session } from "./session.svelte";

  let dialog: HTMLDialogElement | undefined = $state();
  let passkeys: PasskeysDialog | undefined = $state();
  let identities: IdentitiesDialog | undefined = $state();
  let tokens: TokensDialog | undefined = $state();
  let sync: SyncDialog | undefined = $state();
  let gitIdentity: GitIdentityDialog | undefined = $state();
  let notes: NotificationsDialog | undefined = $state();
  let unread = $derived(notifications.latest?.unread ?? 0);

  $effect(() => {
    if (!session.me || session.me.single_user) return;
    return watchNotifications();
  });
  /** The server has sign-in providers, so accounts can be linked. */
  let hasProviders = $state(false);
  let current = $state("");
  let next = $state("");
  let again = $state("");
  let error = $state<string | null>(null);
  let done = $state(false);

  let me = $derived(session.me);
  /** Failed commits and pushes, for administrators. */
  let problemCount = $derived(problems.latest?.count ?? 0);

  $effect(() => {
    if (!session.me?.is_admin) return;
    return watchProblems();
  });

  onMount(() => {
    oidcProviders().then((p) => (hasProviders = p.length > 0));
  });

  /** Opens the linked accounts, e.g. on coming back from a provider. */
  export function openIdentities(result?: { error?: string; notice?: string }) {
    void identities?.open(result);
  }

  useCommands(() => {
    if (!me) return [];
    const group = "Account";
    const syncing = {
      label: "Sync to your server",
      group,
      run: () => sync?.open(),
    };
    if (me.single_user) return [syncing];
    return [
      syncing,
      { label: "Notifications", group, run: () => notes?.open() },
      { label: "Passkeys", group, run: () => passkeys?.open() },
      ...(hasProviders
        ? [{ label: "Linked accounts", group, run: () => openIdentities() }]
        : []),
      { label: "API tokens", group, run: () => tokens?.open() },
      { label: "Git name and e-mail", group, run: () => gitIdentity?.open() },
    ];
  });
  /** Signs in with passkeys only, so sets a password without the old one. */
  let noPassword = $derived(me !== null && !me.has_password);

  function openPassword() {
    current = next = again = "";
    error = null;
    done = false;
    dialog?.showModal();
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    error = null;
    if (next !== again) {
      error = "The two new passwords differ.";
      return;
    }
    try {
      await changePassword(current, next);
      done = true;
      // The form went; its Close button takes focus.
      await tick();
      dialog?.querySelector<HTMLElement>("button.primary")?.focus();
    } catch (err) {
      error = (err as Error).message;
    }
  }

  async function signOut() {
    // Unsaved edits would be lost: ask, as closing their tab does.
    const unsaved = tabs.list.filter((t) => t.dirty).map((t) => t.title);
    if (
      unsaved.length > 0 &&
      !confirm(
        `You have unsaved changes to ${unsaved.join(", ")}. Sign out without saving them?`,
      )
    )
      return;
    try {
      await logout();
    } catch {
      // Gone already; the sign-in screen shows either way.
      session.me = null;
    }
  }
</script>

{#if me}
  <div class="account">
    {#if me.single_user}
      <span class="muted">single-user mode</span>
    {/if}
    {#if me.is_admin || me.can_grant}
      <button
        class="link"
        onclick={() =>
          go({
            kind: "admin",
            tab: me.is_admin ? (problemCount ? "problems" : "users") : "grants",
          })}
        title={problemCount
          ? `${problemCount} problem${problemCount === 1 ? "" : "s"}: failed commits or pushes`
          : undefined}
      >
        Administration{#if problemCount}<span
            class="count"
            aria-label={`, ${problemCount} problem${problemCount === 1 ? "" : "s"}`}
          >
            {problemCount}
          </span>{/if}
      </button>
    {/if}
    <button class="link" onclick={() => sync?.open()}>Sync</button>
    {#if !me.single_user}
      <button
        class="link"
        onclick={() => notes?.open()}
        title={unread ? `${unread} unread` : undefined}
      >
        Notifications{#if unread}<span
            class="count new"
            aria-label={`, ${unread} unread`}
          >
            {unread}
          </span>{/if}
      </button>
      <span title={me.name}>{me.display_name}</span>
      <button class="link" onclick={openPassword}>
        {noPassword ? "Set a password" : "Change password"}
      </button>
      <button class="link" onclick={() => passkeys?.open()}>Passkeys</button>
      {#if hasProviders}
        <button class="link" onclick={() => openIdentities()}>
          Linked accounts
        </button>
      {/if}
      <button class="link" onclick={() => tokens?.open()}>API tokens</button>
      <button class="link" onclick={() => gitIdentity?.open()}>
        Git name and e-mail
      </button>
      <button class="link" onclick={signOut}>Sign out</button>
    {/if}
  </div>
{/if}

<dialog bind:this={dialog} aria-labelledby="pw-title">
  <form onsubmit={submit}>
    <h2 id="pw-title">{noPassword ? "Set a password" : "Change password"}</h2>
    {#if done}
      <p role="status">Your password is set. Other sessions were ended.</p>
      <button type="button" class="primary" onclick={() => dialog?.close()}>
        Close
      </button>
    {:else}
      {#if noPassword}
        <p class="muted">
          You sign in with passkeys only. A password gives you another way in.
        </p>
      {:else}
        <label>
          Current password
          <input
            type="password"
            bind:value={current}
            autocomplete="current-password"
            required
          />
        </label>
      {/if}
      <label>
        New password
        <input
          type="password"
          bind:value={next}
          autocomplete="new-password"
          minlength="8"
          required
        />
      </label>
      <label>
        The new password again
        <input
          type="password"
          bind:value={again}
          autocomplete="new-password"
          required
        />
      </label>
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <div class="buttons">
        <button class="primary">{noPassword ? "Set" : "Change"}</button>
        <button type="button" onclick={() => dialog?.close()}>Cancel</button>
      </div>
    {/if}
  </form>
</dialog>

<PasskeysDialog bind:this={passkeys} />
<IdentitiesDialog bind:this={identities} />
<TokensDialog bind:this={tokens} />
<SyncDialog
  bind:this={sync}
  onToken={(id) => void tokens?.open({ syncProfile: id })}
/>
<GitIdentityDialog bind:this={gitIdentity} />
<NotificationsDialog bind:this={notes} />

<style>
  .account {
    margin-left: auto;
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    align-items: baseline;
  }
  .link {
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
  .count {
    margin-left: 4px;
    padding: 0 6px;
    border-radius: 8px;
    background: #cf222e;
    color: white;
    font-size: 12px;
  }
  .count.new {
    background: var(--accent);
  }
  dialog {
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--panel);
    color: var(--text);
    width: min(340px, calc(100vw - 32px));
  }
  form {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  h2 {
    font-size: 16px;
    margin: 0;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  input {
    padding: 6px 8px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
  }
  .buttons {
    display: flex;
    gap: 8px;
  }
  .error {
    color: #c0392b;
  }
  p {
    margin: 0;
  }
</style>
