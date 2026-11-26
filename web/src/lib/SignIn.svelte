<script lang="ts">
  // The sign-in screen, or, with a setup token from an invitation or reset
  // link, the screen for choosing a password.
  import { login, setupAccount } from "./admin";
  import { session } from "./session.svelte";

  let {
    token = null,
    ondone,
  }: {
    token?: string | null;
    /** Called once a setup link has been used. */
    ondone?: () => void;
  } = $props();

  let name = $state("");
  let password = $state("");
  let again = $state("");
  let busy = $state(false);
  let error = $state<string | null>(null);

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    error = null;
    if (token && password !== again) {
      error = "The two passwords differ.";
      return;
    }
    busy = true;
    try {
      if (token) {
        await setupAccount(token, password);
        // The link is used up; drop it from the address.
        history.replaceState(null, "", location.pathname + location.search);
        ondone?.();
      } else {
        await login(name, password);
      }
    } catch (err) {
      error = (err as Error).message;
    } finally {
      busy = false;
    }
  }
</script>

<div class="page">
  <form class="card" onsubmit={submit}>
    <h1>cfedit</h1>
    {#if token}
      <p>Choose a password to finish setting up your account.</p>
    {:else if session.expired}
      <p class="note" role="status">You have been signed out. Sign in again.</p>
    {/if}
    {#if !token}
      <label>
        User name
        <input
          bind:value={name}
          autocomplete="username"
          required
          autocapitalize="none"
          spellcheck="false"
        />
      </label>
    {/if}
    <label>
      {token ? "New password" : "Password"}
      <input
        type="password"
        bind:value={password}
        autocomplete={token ? "new-password" : "current-password"}
        minlength={token ? 8 : undefined}
        required
      />
    </label>
    {#if token}
      <label>
        The same password again
        <input
          type="password"
          bind:value={again}
          autocomplete="new-password"
          required
        />
      </label>
      <p class="muted">At least 8 characters.</p>
    {/if}
    {#if error}
      <p class="error" role="alert">{error}</p>
    {/if}
    <button class="primary" disabled={busy}>
      {token ? "Set password and sign in" : "Sign in"}
    </button>
  </form>
</div>

<style>
  .page {
    min-height: 100vh;
    display: grid;
    place-items: center;
    padding: 16px;
    box-sizing: border-box;
  }
  .card {
    width: min(360px, 100%);
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 24px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--panel);
  }
  h1 {
    margin: 0;
    font-size: 20px;
  }
  p {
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
  .muted {
    color: var(--muted);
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
</style>
