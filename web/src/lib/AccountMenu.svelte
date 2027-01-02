<script lang="ts">
  // The right of the menu bar: notifications (and how many are unread),
  // the signed-in user's name, and a menu of administration, a password
  // change, passkeys, linked accounts, API tokens, the git name and e-mail
  // for commits, signing out, the introduction again, and what Crossfire Creator is
  // built on (About).
  import { onMount, tick } from "svelte";
  import AboutDialog from "./AboutDialog.svelte";
  import { changePassword, logout } from "./admin";
  import { useCommands } from "./commands.svelte";
  import GitIdentityDialog from "./GitIdentityDialog.svelte";
  import KeymapDialog from "./KeymapDialog.svelte";
  import IdentitiesDialog from "./IdentitiesDialog.svelte";
  import NotificationsDialog from "./NotificationsDialog.svelte";
  import { notifications, watchNotifications } from "./notifications.svelte";
  import { oidcProviders } from "./oidc";
  import PasskeysDialog from "./PasskeysDialog.svelte";
  import { problems, watchProblems } from "./problems.svelte";
  import SyncDialog from "./SyncDialog.svelte";
  import TokensDialog from "./TokensDialog.svelte";
  import IconButton from "./IconButton.svelte";
  import { listKeys } from "./keys";
  import { go } from "./route";
  import { tabs } from "./tabs.svelte";
  import { session } from "./session.svelte";
  import { tour } from "./tour.svelte";

  let dialog: HTMLDialogElement | undefined = $state();
  let passkeys: PasskeysDialog | undefined = $state();
  let identities: IdentitiesDialog | undefined = $state();
  let tokens: TokensDialog | undefined = $state();
  let sync: SyncDialog | undefined = $state();
  let gitIdentity: GitIdentityDialog | undefined = $state();
  let notes: NotificationsDialog | undefined = $state();
  let about: AboutDialog | undefined = $state();
  let keymap: KeymapDialog | undefined = $state();

  /** Opens the map editor's key bindings. */
  export function openKeymap() {
    keymap?.open();
  }
  let unread = $derived(notifications.latest?.unread ?? 0);
  /** The menu of the account's settings and administration is open. */
  let menuOpen = $state(false);
  let wrap: HTMLElement | undefined = $state();

  /** Escape closes the menu, back on its button; Tab out of it closes it. */
  function menuKey(e: KeyboardEvent) {
    if (!menuOpen) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      menuOpen = false;
      wrap?.querySelector<HTMLElement>("button")?.focus();
    }
  }

  $effect(() => {
    if (!menuOpen || !wrap) return;
    const w = wrap;
    void tick().then(() =>
      w.querySelector<HTMLElement>(".menu button")?.focus(),
    );
    const out = (e: FocusEvent) => {
      if (!w.contains(e.relatedTarget as Node | null)) menuOpen = false;
    };
    w.addEventListener("focusout", out);
    return () => w.removeEventListener("focusout", out);
  });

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
    const aboutIt = {
      label: "About CF Creator",
      group,
      run: () => about?.open(),
    };
    const intro = {
      label: "Show the introduction",
      group,
      run: () => tour.start(),
    };
    if (me.single_user) return [syncing, intro, aboutIt];
    return [
      syncing,
      intro,
      aboutIt,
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
    {#if !me.single_user}
      <span class="contents" data-tour="notifications">
        <IconButton
          icon="bell"
          flat
          tip="end"
          label={unread ? `Notifications, ${unread} unread` : "Notifications"}
          badge={unread || undefined}
          onclick={() => notes?.open()}
        />
      </span>
    {/if}
    {#if me.single_user}
      <span class="who muted">single-user mode</span>
    {:else}
      <span class="who" title={me.name}>{me.display_name}</span>
    {/if}
    <!-- Escape in the menu closes it. -->
    <!-- svelte-ignore a11y_no_static_element_interactions, a11y_no_noninteractive_element_interactions -->
    <div
      class="menuwrap"
      data-tour="account"
      bind:this={wrap}
      onkeydown={menuKey}
    >
      <IconButton
        icon="menu"
        flat
        tip="end"
        label={problemCount
          ? `Account and settings, ${problemCount} problem${problemCount === 1 ? "" : "s"}`
          : "Account and settings"}
        badge={problemCount ? true : undefined}
        expanded={menuOpen}
        onclick={() => (menuOpen = !menuOpen)}
      />
      {#if menuOpen}
        <!-- Each choice closes the menu. -->
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
        <div
          class="menu"
          role="group"
          aria-label="Account and settings"
          {@attach listKeys()}
          onclick={(e) => {
            if ((e.target as Element).closest("button")) menuOpen = false;
          }}
        >
          {#if me.is_admin || me.can_grant}
            <button
              onclick={() =>
                go({
                  kind: "admin",
                  tab: me.is_admin
                    ? problemCount
                      ? "problems"
                      : "users"
                    : "grants",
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
          <button onclick={() => sync?.open()}>Sync</button>
          <button onclick={() => keymap?.open()}>Map editor keys</button>
          {#if !me.single_user}
            <button onclick={openPassword}>
              {noPassword ? "Set a password" : "Change password"}
            </button>
            <button onclick={() => passkeys?.open()}>Passkeys</button>
            {#if hasProviders}
              <button onclick={() => openIdentities()}>Linked accounts</button>
            {/if}
            <button onclick={() => tokens?.open()}>API tokens</button>
            <button onclick={() => gitIdentity?.open()}>
              Git name and e-mail
            </button>
          {/if}
          <button onclick={() => tour.start()}>Introduction</button>
          <button onclick={() => about?.open()}>About CF Creator</button>
          {#if !me.single_user}
            <button onclick={signOut}>Sign out</button>
          {/if}
        </div>
      {/if}
    </div>
  </div>
{/if}

<svelte:window
  onpointerdown={(e) => {
    if (menuOpen && wrap && !wrap.contains(e.target as Node)) menuOpen = false;
  }}
/>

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
<AboutDialog bind:this={about} />
<KeymapDialog bind:this={keymap} />

<style>
  .account {
    display: flex;
    gap: 6px;
    align-items: center;
    flex: none;
  }
  .who {
    max-width: 200px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .muted {
    color: var(--muted);
  }
  .menuwrap {
    position: relative;
  }
  .menu {
    position: absolute;
    right: 0;
    top: calc(100% + 4px);
    z-index: 40;
    display: flex;
    flex-direction: column;
    min-width: 200px;
    padding: 4px 0;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--panel);
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.25);
  }
  .menu button {
    border: 0;
    background: none;
    text-align: left;
    padding: 6px 14px;
    white-space: nowrap;
  }
  .menu button:hover,
  .menu button:focus-visible {
    background: var(--bg);
    color: var(--accent);
    outline: none;
  }
  .count {
    margin-left: 4px;
    padding: 0 6px;
    border-radius: 8px;
    background: #cf222e;
    color: white;
    font-size: 12px;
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
  .contents {
    display: contents;
  }
</style>
