<script lang="ts">
  import { tableKeys, takeFocus } from "../keys";
  // Users: add (with an invitation link), change, disable, reset a
  // password (a new link), clear passkeys, sign out everywhere, delete.
  import {
    createUser,
    deleteUser,
    listGroups,
    listUsers,
    newSetupLink,
    setupLink,
    signOutEverywhere,
    updateUser,
    type Group,
    type User,
    type UserChange,
  } from "../admin";
  import { clearUserPasskeys } from "../passkeys";
  import { clearUserIdentities } from "../oidc";
  import { clearUserTokens } from "../tokens";
  import { session } from "../session.svelte";

  let users = $state<User[]>([]);
  let groups = $state<Group[]>([]);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);
  /** A setup link to hand to someone, with whose it is. */
  let link = $state<{ name: string; url: string } | null>(null);

  let adding = $state({ name: "", display_name: "", is_admin: false });
  let editing = $state<
    (UserChange & { id: number; trusted: boolean; email: string | null }) | null
  >(null);

  let userGroups = $derived(groups.filter((g) => !g.builtin));

  async function load() {
    try {
      [users, groups] = await Promise.all([listUsers(), listGroups()]);
    } catch (e) {
      error = (e as Error).message;
    }
  }
  load();

  /** Runs an action, showing its error or `done`, then reloads. */
  async function act(action: () => Promise<unknown>, done?: string) {
    error = null;
    notice = null;
    try {
      await action();
      if (done) notice = done;
      await load();
    } catch (e) {
      error = (e as Error).message;
    }
  }

  function add(e: SubmitEvent) {
    e.preventDefault();
    act(async () => {
      const r = await createUser({ ...adding, groups: [] });
      link = { name: r.user.name, url: setupLink(r.setup_token) };
      adding = { name: "", display_name: "", is_admin: false };
    });
  }

  function edit(u: User) {
    link = null;
    editing = {
      id: u.id,
      name: u.name,
      display_name: u.display_name,
      git_name: u.git_name,
      git_email: u.git_email,
      trusted: u.git_email_trusted,
      email: u.git_email,
      is_admin: u.is_admin,
      disabled: u.disabled,
      groups: [...u.groups],
    };
  }

  function save(e: SubmitEvent) {
    e.preventDefault();
    const u = editing;
    if (!u) return;
    act(async () => {
      const { id, trusted: _t, email: _e, ...change } = u;
      await updateUser(id, change);
      editing = null;
    }, `Saved ${u.name}.`);
  }

  function toggleGroup(id: number, on: boolean) {
    if (!editing) return;
    editing.groups = on
      ? [...editing.groups, id]
      : editing.groups.filter((g) => g !== id);
  }

  function reset(u: User) {
    act(async () => {
      const r = await newSetupLink(u.id);
      link = { name: u.name, url: setupLink(r.setup_token) };
    });
  }

  function clearPasskeys(u: User) {
    if (
      !confirm(
        `Remove all ${u.passkeys} passkey(s) of ${u.name}? Use this when a device is lost.` +
          (u.has_password
            ? ""
            : ` ${u.name} has no password, so send them a new setup link too.`),
      )
    )
      return;
    act(() => clearUserPasskeys(u.id), `Removed the passkeys of ${u.name}.`);
  }

  function clearIdentities(u: User) {
    if (
      !confirm(
        `Unlink all ${u.identities} linked account(s) of ${u.name}?` +
          (u.has_password || u.passkeys > 0
            ? ""
            : ` ${u.name} has no other way to sign in, so send them a new setup link too.`),
      )
    )
      return;
    act(() => clearUserIdentities(u.id), `Unlinked the accounts of ${u.name}.`);
  }

  function clearTokens(u: User) {
    if (
      !confirm(
        `Revoke all ${u.tokens} API token(s) of ${u.name}? Sync agents and scripts using them stop working.`,
      )
    )
      return;
    act(() => clearUserTokens(u.id), `Revoked the API tokens of ${u.name}.`);
  }

  function remove(u: User) {
    if (!confirm(`Delete the account ${u.name}? This cannot be undone.`))
      return;
    act(async () => {
      await deleteUser(u.id);
      if (editing?.id === u.id) editing = null;
    }, `Deleted ${u.name}.`);
  }

  function groupName(id: number): string {
    return groups.find((g) => g.id === id)?.name ?? `#${id}`;
  }

  async function copyLink() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      notice = "Link copied.";
    } catch {
      notice = "Copy the link by hand.";
    }
  }
</script>

{#if error}<p class="error" role="alert">{error}</p>{/if}
{#if notice}<p class="muted" role="status">{notice}</p>{/if}
{#if link}
  <div class="note">
    <p>
      Send this link to <strong>{link.name}</strong> to set a password or register
      a passkey. It works once, for 7 days, and is not shown again.
    </p>
    <div class="row">
      <input readonly value={link.url} size="60" aria-label="Setup link" />
      <button onclick={copyLink}>Copy</button>
      <button onclick={() => (link = null)}>Done</button>
    </div>
  </div>
{/if}

<div class="table-wrap">
  <table {@attach tableKeys}>
    <thead>
      <tr>
        <th>User</th>
        <th>Name shown</th>
        <th>Groups</th>
        <th>Status</th>
        <th><span class="visually-hidden">Actions</span></th>
      </tr>
    </thead>
    <tbody>
      {#each users as u (u.id)}
        <tr>
          <td><code>{u.name}</code></td>
          <td>{u.display_name}</td>
          <td>
            {#each u.groups as g (g)}<span class="tag">
                {groupName(g)}
              </span>{/each}
          </td>
          <td>
            {#if u.is_admin}<span class="tag">admin</span>{/if}
            {#if u.disabled}<span class="tag deny">disabled</span>{/if}
            {#if u.passkeys > 0}
              <span class="tag">
                {u.passkeys} passkey{u.passkeys === 1 ? "" : "s"}
              </span>
            {/if}
            {#if u.identities > 0}
              <span class="tag">
                {u.identities} linked account{u.identities === 1 ? "" : "s"}
              </span>
            {/if}
            {#if u.tokens > 0}
              <span class="tag">
                {u.tokens} API token{u.tokens === 1 ? "" : "s"}
              </span>
            {/if}
            {#if !u.has_password}
              <span class="muted">
                {u.setup_expires_at
                  ? "invited"
                  : u.passkeys > 0 || u.identities > 0
                    ? "no password"
                    : "cannot sign in"}
              </span>
            {/if}
          </td>
          <td class="actions">
            <button onclick={() => edit(u)}>Edit</button>
            <button onclick={() => reset(u)}>
              {u.has_password
                ? "Reset password"
                : u.passkeys > 0 || u.identities > 0
                  ? "New setup link"
                  : "New invitation"}
            </button>
            {#if u.passkeys > 0}
              <button onclick={() => clearPasskeys(u)}>Clear passkeys</button>
            {/if}
            {#if u.identities > 0}
              <button onclick={() => clearIdentities(u)}>
                Unlink accounts
              </button>
            {/if}
            {#if u.tokens > 0}
              <button onclick={() => clearTokens(u)}>Revoke tokens</button>
            {/if}
            {#if u.id !== session.me?.id}
              <button
                onclick={() =>
                  act(
                    () => signOutEverywhere(u.id),
                    `Signed ${u.name} out everywhere.`,
                  )}
              >
                Sign out
              </button>
              <button class="danger" onclick={() => remove(u)}>Delete</button>
            {/if}
          </td>
        </tr>
      {/each}
    </tbody>
  </table>
</div>

{#if editing}
  <form class="box" onsubmit={save} {@attach takeFocus()}>
    <h3>Edit {editing.name}</h3>
    <div class="row">
      <label>User name <input bind:value={editing.name} required /></label>
      <label>
        Name shown <input bind:value={editing.display_name} required />
      </label>
    </div>
    <div class="row">
      <label>
        Git author name
        <input
          value={editing.git_name ?? ""}
          oninput={(e) =>
            editing && (editing.git_name = e.currentTarget.value || null)}
        />
      </label>
      <label>
        Git e-mail
        <input
          type="email"
          value={editing.git_email ?? ""}
          oninput={(e) =>
            editing && (editing.git_email = e.currentTarget.value || null)}
        />
        {#if !editing.trusted && editing.email}
          <small class="muted">
            Set by {editing.name}, so not used to link a first sign-in with a
            provider. Saving it here vouches for it.
          </small>
        {/if}
      </label>
    </div>
    <div class="row">
      <label>
        <input type="checkbox" bind:checked={editing.is_admin} />
        Administrator
      </label>
      <label>
        <input type="checkbox" bind:checked={editing.disabled} />
        Disabled (cannot sign in)
      </label>
    </div>
    <fieldset class="row">
      <legend>Groups (everyone is always in <code>everyone</code>)</legend>
      {#each userGroups as g (g.id)}
        <label>
          <input
            type="checkbox"
            checked={editing.groups.includes(g.id)}
            onchange={(e) => toggleGroup(g.id, e.currentTarget.checked)}
          />
          {g.name}
        </label>
      {:else}
        <span class="muted">No groups yet.</span>
      {/each}
    </fieldset>
    <div class="row">
      <button class="primary">Save</button>
      <button type="button" onclick={() => (editing = null)}>Cancel</button>
    </div>
  </form>
{/if}

<form class="box" onsubmit={add}>
  <h3>Add a user</h3>
  <div class="row">
    <label>
      User name
      <input
        bind:value={adding.name}
        required
        pattern="[A-Za-z0-9._\-]+"
        maxlength="64"
        autocapitalize="none"
        spellcheck="false"
      />
    </label>
    <label>
      Name shown <input bind:value={adding.display_name} placeholder="Same" />
    </label>
    <label>
      <input type="checkbox" bind:checked={adding.is_admin} />
      Administrator
    </label>
    <button class="primary">Add and make an invitation link</button>
  </div>
</form>

<style>
  h3 {
    margin: 0 0 8px;
    font-size: 15px;
  }
  label {
    display: inline-flex;
    gap: 6px;
    align-items: center;
  }
  fieldset {
    border: 0;
    padding: 0;
  }
  legend {
    padding: 0;
    margin-bottom: 4px;
  }
  .actions {
    white-space: nowrap;
  }
  .actions button {
    margin-right: 4px;
  }
  p {
    margin: 0 0 8px;
  }
</style>
