<script lang="ts">
  // The sign-in screen, or, with a setup token from an invitation or reset
  // link, the screen for choosing a password (or registering a passkey).
  import { onMount } from "svelte";
  import { login, setupAccount } from "./admin";
  import {
    autofillSupported,
    browserSupportsPasskeys,
    defaultPasskeyName,
    setupWithPasskey,
    signInChallenge,
    signInWithPasskey,
  } from "./passkeys";
  import { oidcProviders, signInWith, type Provider } from "./oidc";
  import { session } from "./session.svelte";

  let {
    token = null,
    ondone,
    error: firstError = null,
  }: {
    token?: string | null;
    /** Called once a setup link has been used. */
    ondone?: () => void;
    /** Why the last sign-in with a provider failed. */
    error?: string | null;
  } = $props();

  let name = $state("");
  let password = $state("");
  let again = $state("");
  let busy = $state(false);
  // svelte-ignore state_referenced_locally
  let error = $state<string | null>(firstError);
  /** Sign-in providers (OpenID Connect) the server offers. */
  let providers = $state<Provider[]>([]);
  /** The server and the browser can both use passkeys. */
  let passkeys = $state(false);
  /** Stops waiting for a passkey from the user name's autofill. */
  let autofill: AbortController | null = null;

  onMount(() => {
    oidcProviders().then((p) => (providers = p));
    if (!browserSupportsPasskeys()) return;
    if (token) {
      // Whether the server has passkeys on: ask for a sign-in challenge.
      signInChallenge()
        .then((c) => (passkeys = c !== null))
        .catch(() => {});
      return;
    }
    startAutofill();
    return () => autofill?.abort();
  });

  /** Offers the site's passkeys in the user name's suggestions. */
  async function startAutofill() {
    try {
      const c = await signInChallenge();
      passkeys = c !== null;
      if (!c || !(await autofillSupported())) return;
      autofill = new AbortController();
      await signInWithPasskey(c, { signal: autofill.signal, autofill: true });
    } catch (err) {
      // Autofill runs in the background: keep an error already shown,
      // such as why a sign-in with a provider failed.
      error ??= (err as Error).message;
    }
  }

  /** Signs in with a passkey from the button. */
  async function passkeySignIn() {
    error = null;
    autofill?.abort();
    autofill = null;
    busy = true;
    try {
      const c = await signInChallenge();
      if (!c) {
        passkeys = false;
        error = "Passkeys are not set up on this server.";
        return;
      }
      const me = await signInWithPasskey(c);
      // Cancelled: offer autofill again.
      if (!me) startAutofill();
    } catch (err) {
      error = (err as Error).message;
      startAutofill();
    } finally {
      busy = false;
    }
  }

  /** Finishes a setup link with a passkey instead of a password. */
  async function passkeySetup() {
    if (!token) return;
    error = null;
    busy = true;
    try {
      const me = await setupWithPasskey(token, defaultPasskeyName());
      if (me) {
        history.replaceState(null, "", location.pathname + location.search);
        ondone?.();
      }
    } catch (err) {
      error = (err as Error).message;
    } finally {
      busy = false;
    }
  }

  /** Leaves for a provider to sign in (or finish the setup link). */
  async function providerSignIn(p: Provider) {
    error = null;
    autofill?.abort();
    autofill = null;
    busy = true;
    try {
      await signInWith(p.id, token ?? undefined);
    } catch (err) {
      error = (err as Error).message;
      busy = false;
    }
  }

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
    <h1>CF Creator</h1>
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
          autocomplete="username webauthn"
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
    {#if passkeys}
      <div class="or" aria-hidden="true">or</div>
      {#if token}
        <button type="button" disabled={busy} onclick={passkeySetup}>
          Use a passkey instead
        </button>
        <p class="muted">
          Touch ID, Windows Hello, your phone or a security key; no password
          needed.
        </p>
      {:else}
        <button type="button" disabled={busy} onclick={passkeySignIn}>
          Sign in with a passkey
        </button>
      {/if}
      <p class="muted passkeys-tip">
        We recommend passkeys: they cannot be guessed, reused or phished.
        Without a device or app that keeps them, pick one from
        <a
          href="https://whatarepasskeys.info/?ref=passkeys.dev#credential-managers"
          target="_blank"
          rel="noopener noreferrer"
        >
          these credential managers
        </a>.
      </p>
    {/if}
    {#if providers.length > 0}
      {#if !passkeys}<div class="or" aria-hidden="true">or</div>{/if}
      {#each providers as p (p.id)}
        <button type="button" disabled={busy} onclick={() => providerSignIn(p)}>
          {token ? `Use ${p.name} instead` : `Sign in with ${p.name}`}
        </button>
      {/each}
    {/if}
  </form>
  <a
    class="fork"
    href="https://github.com/bofh69/crossfire-creator"
    target="_blank"
    rel="noopener noreferrer"
  >
    Fork me on GitHub
  </a>
</div>

<style>
  /* A ribbon across the top right corner. */
  .fork {
    position: fixed;
    top: 38px;
    right: -52px;
    width: 220px;
    padding: 6px 0;
    transform: rotate(45deg);
    background: var(--accent);
    color: var(--on-accent);
    text-align: center;
    font-size: 13px;
    font-weight: 600;
    text-decoration: none;
    box-shadow: 0 2px 4px rgb(0 0 0 / 30%);
    z-index: 1;
  }
  .fork:hover,
  .fork:focus-visible {
    filter: brightness(1.15);
  }
  .fork:focus-visible {
    outline: 2px solid var(--text);
    outline-offset: 2px;
  }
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
  .or {
    display: flex;
    align-items: center;
    gap: 8px;
    color: var(--muted);
  }
  .or::before,
  .or::after {
    content: "";
    flex: 1;
    border-top: 1px solid var(--border);
  }
</style>
