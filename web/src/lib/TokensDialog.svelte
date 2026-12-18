<script lang="ts">
  // The signed-in user's API tokens, for sync agents and scripts: make one
  // with a scope (path patterns and what the token may do there), see when
  // each was last used, and revoke them. Making one needs a recent
  // sign-in; otherwise the password (or a passkey) is asked for first.
  // A token can instead be for one sync profile, for cfsync.
  import { tick } from "svelte";
  import {
    confirmPassword,
    signInChallenge,
    signInWithPasskey,
  } from "./passkeys";
  import {
    createToken,
    describeScope,
    myTokens,
    revokeToken,
    TOKEN_PERMISSIONS,
    type MyTokens,
    type ScopeRule,
  } from "./tokens";
  import type { Permission } from "./session.svelte";
  import { listProfiles, type SyncProfile } from "./sync";
  import { session } from "./session.svelte";

  interface RuleDraft {
    key: number;
    pattern: string;
    permissions: Permission[];
  }

  let dialog: HTMLDialogElement | undefined = $state();
  let data = $state<MyTokens | null>(null);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);
  let busy = $state(false);
  let password = $state("");
  let name = $state("");
  let expires = $state("90");
  let nextKey = 0;
  let rules = $state<RuleDraft[]>([]);
  /** The token just made, shown until the dialog closes. */
  let made = $state<{ name: string; token: string } | null>(null);
  let copied = $state(false);
  let profiles = $state<SyncProfile[]>([]);
  /** "" for paths and permissions, "metrics" for Prometheus (administrators),
   *  else the sync profile's id. */
  let forProfile = $state("");

  function blankRule(): RuleDraft {
    return { key: nextKey++, pattern: "maps/**", permissions: ["read"] };
  }

  /** Opens the dialog; `syncProfile` picks a token for that profile. */
  export async function open(opts: { syncProfile?: number } = {}) {
    error = notice = null;
    made = null;
    password = "";
    expires = "90";
    rules = [blankRule()];
    forProfile = opts.syncProfile ? String(opts.syncProfile) : "";
    dialog?.showModal();
    await load();
    try {
      profiles = await listProfiles();
    } catch {
      profiles = [];
    }
    const profile = profiles.find((p) => String(p.id) === forProfile);
    name = profile ? `cfsync for ${profile.name}` : "";
    await tick();
    dialog
      ?.querySelector<HTMLElement>(".box input, .box button, #token-name")
      ?.focus();
  }

  async function load() {
    try {
      data = await myTokens();
    } catch (e) {
      error = (e as Error).message;
    }
  }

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

  function confirmWithPasskey() {
    act(async () => {
      const c = await signInChallenge();
      if (c) await signInWithPasskey(c);
    });
  }

  function toggle(r: RuleDraft, p: Permission, on: boolean) {
    r.permissions = on
      ? TOKEN_PERMISSIONS.filter((q) => q === p || r.permissions.includes(q))
      : r.permissions.filter((q) => q !== p);
  }

  async function addRule() {
    rules.push(blankRule());
    await tick();
    dialog
      ?.querySelector<HTMLInputElement>(".rule:last-of-type input[type=text]")
      ?.focus();
  }

  async function removeRule(i: number) {
    rules.splice(i, 1);
    await tick();
    const inputs = dialog?.querySelectorAll<HTMLInputElement>(
      ".rule input[type=text]",
    );
    inputs?.[Math.min(i, inputs.length - 1)]?.focus();
  }

  function create(e: SubmitEvent) {
    e.preventDefault();
    const scope = rules.map((r) => ({
      pattern: r.pattern.trim(),
      permissions: r.permissions,
    }));
    const metrics = forProfile === "metrics";
    if (!forProfile && scope.some((r) => r.permissions.length === 0)) {
      error = "Pick at least one permission for every pattern.";
      return;
    }
    act(async () => {
      const t = await createToken(
        name.trim(),
        metrics
          ? "metrics"
          : forProfile
            ? { syncProfile: Number(forProfile) }
            : scope,
        expires === "never" ? null : Number(expires),
      );
      made = { name: t.name, token: t.token };
      copied = false;
      name = "";
      forProfile = "";
      rules = [blankRule()];
      await tick();
      dialog?.querySelector<HTMLInputElement>("#new-token")?.select();
    });
  }

  async function copy() {
    if (!made) return;
    try {
      await navigator.clipboard.writeText(made.token);
      copied = true;
    } catch {
      dialog?.querySelector<HTMLInputElement>("#new-token")?.select();
    }
  }

  function revoke(id: number, tokenName: string) {
    if (
      !window.confirm(
        `Revoke the token “${tokenName}”? What uses it stops working.`,
      )
    )
      return;
    act(() => revokeToken(id), `Revoked “${tokenName}”.`);
  }

  function describe(t: {
    scope: ScopeRule[];
    sync_profile_id: number | null;
    metrics: boolean;
  }) {
    if (t.metrics) return "Prometheus metrics only";
    if (t.sync_profile_id === null) return describeScope(t.scope);
    const p = profiles.find((p) => p.id === t.sync_profile_id);
    return `cfsync for the sync profile “${p?.name ?? t.sync_profile_id}” only`;
  }

  function date(s: string | null, none = "never"): string {
    return s ? new Date(s).toLocaleString() : none;
  }
</script>

<dialog bind:this={dialog} aria-labelledby="tokens-title">
  <div class="body">
    <h2 id="tokens-title">API tokens</h2>
    <p class="muted">
      For sync agents and scripts. A token acts for you, but only on the paths
      and with the permissions you give it, and never beyond your own rights.
      Send it as <code>Authorization: Bearer …</code>.
    </p>
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    {#if notice}<p role="status">{notice}</p>{/if}

    {#if made}
      <div class="box made" role="status">
        <label>
          Your new token “{made.name}”. Copy it now: it is not shown again.
          <input id="new-token" readonly value={made.token} />
        </label>
        <button type="button" class="primary" onclick={copy}>
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    {/if}

    {#if data}
      {#if data.tokens.length === 0}
        <p class="muted">You have no API tokens.</p>
      {:else}
        <ul>
          {#each data.tokens as t (t.id)}
            <li>
              <div class="row">
                <strong class="name">{t.name}</strong>
                <button
                  type="button"
                  class="danger"
                  disabled={busy}
                  onclick={() => revoke(t.id, t.name)}
                >
                  Revoke
                </button>
              </div>
              <span class="small">{describe(t)}</span>
              <span class="muted small">
                Made {date(t.created_at)}; expires {date(
                  t.expires_at,
                  "never",
                )}; last used {date(t.last_used_at)}
              </span>
            </li>
          {/each}
        </ul>
      {/if}

      {#if !data.fresh}
        {#if data.has_password}
          <form class="box" onsubmit={confirm}>
            <label>
              To make a token, enter your password
              <input
                type="password"
                bind:value={password}
                autocomplete="current-password"
                required
              />
            </label>
            <button class="primary" disabled={busy}>Confirm</button>
          </form>
        {:else if data.passkeys > 0}
          <div class="box">
            <p>To make a token, sign in again with a passkey.</p>
            <button type="button" disabled={busy} onclick={confirmWithPasskey}>
              Sign in with a passkey
            </button>
          </div>
        {:else}
          <p class="note">To make a token, sign out and sign in again.</p>
        {/if}
      {:else}
        <form class="box" onsubmit={create}>
          <h3>New token</h3>
          <label>
            Name
            <input
              id="token-name"
              type="text"
              bind:value={name}
              maxlength="100"
              placeholder="e.g. cfsync on the test server"
              required
            />
          </label>
          {#if profiles.length || session.me?.is_admin}
            <label>
              For
              <select bind:value={forProfile}>
                <option value="">the paths and permissions below</option>
                {#if session.me?.is_admin}
                  <option value="metrics">Prometheus metrics</option>
                {/if}
                {#each profiles as p (p.id)}
                  <option value={String(p.id)}>
                    cfsync, for the sync profile “{p.name}” only
                  </option>
                {/each}
              </select>
            </label>
          {/if}
          {#if forProfile === "metrics"}
            <p class="muted small">
              It may only read <code>/metrics</code>, and stops working if you
              are no longer an administrator.
            </p>
          {:else if forProfile}
            <p class="muted small">
              It may read only that profile's files, and report how its server
              stands.
            </p>
          {:else}
            <fieldset>
              <legend>What it may do</legend>
              {#each rules as r, i (r.key)}
                <div class="rule">
                  <input
                    type="text"
                    bind:value={r.pattern}
                    aria-label="Path pattern {i + 1}"
                    placeholder="maps/**"
                    required
                  />
                  <div
                    class="perms"
                    role="group"
                    aria-label="Permissions on pattern {i + 1}"
                  >
                    {#each TOKEN_PERMISSIONS as p (p)}
                      <label class="check">
                        <input
                          type="checkbox"
                          checked={r.permissions.includes(p)}
                          onchange={(e) =>
                            toggle(
                              r,
                              p,
                              (e.target as HTMLInputElement).checked,
                            )}
                        />
                        {p}
                      </label>
                    {/each}
                  </div>
                  {#if rules.length > 1}
                    <button
                      type="button"
                      aria-label="Remove pattern {i + 1}"
                      onclick={() => removeRule(i)}
                    >
                      Remove
                    </button>
                  {/if}
                </div>
              {/each}
              {#if rules.length < 20}
                <button type="button" class="minor" onclick={addRule}>
                  Add a pattern
                </button>
              {/if}
            </fieldset>
          {/if}
          <label>
            Expires
            <select bind:value={expires}>
              <option value="30">in 30 days</option>
              <option value="90">in 90 days</option>
              <option value="365">in a year</option>
              <option value="never">never (until revoked)</option>
            </select>
          </label>
          <button class="primary" disabled={busy}>Make the token</button>
        </form>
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
    width: min(560px, calc(100vw - 32px));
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
  .made input {
    font-family: var(--font-mono);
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
    gap: 4px;
    align-self: auto;
  }
  fieldset {
    align-self: stretch;
    border: 1px solid var(--border);
    border-radius: 4px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    align-items: flex-start;
  }
  .rule {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    align-self: stretch;
  }
  .rule input[type="text"] {
    flex: 1;
    min-width: 140px;
  }
  .perms {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  input:not([type="checkbox"]),
  select {
    padding: 6px 8px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: var(--text);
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
