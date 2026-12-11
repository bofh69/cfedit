<script lang="ts">
  // Pushes a copy (or a request) to the user's own test server: lays it
  // over git in one of their sync profiles, for the cfsync agent there to
  // fetch. Saved versions then go there by themselves. For a request this
  // is "Try it": a reviewer walks its maps on their own server.
  import {
    describeStatus,
    firstProfile,
    lays,
    listProfiles,
    profileGeneration,
    saveProfile,
    withOverlay,
    type Overlay,
    type SyncProfile,
  } from "./sync";

  let {
    overlay,
    unsaved = false,
  }: {
    overlay: Overlay;
    /** The editor has changes that are not saved as a version yet. */
    unsaved?: boolean;
  } = $props();

  let profiles = $state<SyncProfile[] | null>(null);
  let chosen = $state<number | null>(null);
  let busy = $state(false);
  let error = $state<string | null>(null);

  const on = $derived(profiles?.filter((p) => lays(p, overlay)) ?? []);
  const off = $derived(profiles?.filter((p) => !lays(p, overlay)) ?? []);
  const what = $derived(overlay.kind === "copy" ? "this copy" : "this request");
  const verb = $derived(overlay.kind === "copy" ? "Push to" : "Try it on");

  async function load() {
    const list = await listProfiles();
    // Bring the generations up to date, so "in sync" is true now.
    const laid = list.filter((p) => lays(p, overlay));
    if (laid.length) {
      await Promise.all(laid.map((p) => profileGeneration(p.id)));
      profiles = await listProfiles();
    } else {
      profiles = list;
    }
    if (!off.some((p) => p.id === chosen)) chosen = off[0]?.id ?? null;
  }

  $effect(() => {
    void overlay.kind;
    void overlay.id;
    load().catch((e: Error) => (error = e.message));
  });

  async function run(f: () => Promise<unknown>) {
    error = null;
    busy = true;
    try {
      await f();
      await load();
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = false;
    }
  }

  function push() {
    const p = off.find((x) => x.id === chosen);
    return run(() =>
      p
        ? saveProfile(withOverlay(p, overlay, true), p.id)
        : saveProfile(firstProfile(overlay)),
    );
  }

  function takeOff(p: SyncProfile) {
    return run(() => saveProfile(withOverlay(p, overlay, false), p.id));
  }
</script>

<h3>Test server</h3>
{#if error}<p class="error" role="alert">{error}</p>{/if}
{#if profiles === null}
  <p class="muted">Loading your sync profiles…</p>
{:else}
  {#each on as p (p.id)}
    <p class="laid">
      On your sync profile “{p.name}”.
      <span role="status">{describeStatus(p)}</span>
      <button class="link" onclick={() => takeOff(p)} disabled={busy}>
        Take it off
      </button>
    </p>
  {/each}
  {#if on.length}
    <p class="muted">
      {#if overlay.kind === "copy"}
        Each version you save goes there by itself{#if unsaved}; save your
          changes to send them{/if}.
      {:else}
        Its files go there as the request shows them, new versions too, until it
        is closed.
      {/if}
    </p>
  {/if}
  {#if off.length || !profiles.length}
    <p>
      {#if off.length > 1}
        <label>
          Sync profile
          <select bind:value={chosen} disabled={busy}>
            {#each off as p (p.id)}
              <option value={p.id}>{p.name}</option>
            {/each}
          </select>
        </label>
      {/if}
      <button onclick={push} disabled={busy}>
        {#if off.length === 1}
          {verb} “{off[0]?.name}”
        {:else}
          {verb} {on.length ? "another profile" : "your test server"}
        {/if}
      </button>
      <span class="muted">
        {#if profiles.length}
          Lays {what} over git for cfsync on your test server.
        {:else}
          Makes a sync profile, “Test server”, with {what}: set up cfsync for it
          from Sync in your account menu.
        {/if}
      </span>
    </p>
  {/if}
{/if}

<style>
  .laid {
    padding: 4px 10px;
    border-left: 3px solid var(--accent);
    background: var(--panel);
  }
</style>
