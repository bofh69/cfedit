<script lang="ts">
  // Pushes a copy (or a request) to the user's own test server: lays it
  // over git in one of their sync profiles, for the cfsync agent there to
  // fetch. Saved versions then go there by themselves. For a request this
  // is "Try it": a reviewer walks its maps on their own server.
  import {
    describeStatus,
    firstProfile,
    lays,
    withOverlay,
    type Overlay,
    type SyncProfile,
  } from "./sync";
  import { profiles } from "./profiles.svelte";
  import { tabContext } from "./tabs.svelte";

  let {
    overlay,
    unsaved = false,
  }: {
    overlay: Overlay;
    /** The editor has changes that are not saved as a version yet. */
    unsaved?: boolean;
  } = $props();

  let chosen = $state<number | null>(null);
  let busy = $state(false);
  let error = $state<string | null>(null);

  // Kept current while this view's tab is in front.
  const inTab = tabContext();
  profiles.use(() => inTab.active());

  const list = $derived(profiles.list);
  const on = $derived(list?.filter((p) => lays(p, overlay)) ?? []);
  const off = $derived(list?.filter((p) => !lays(p, overlay)) ?? []);
  const what = $derived(overlay.kind === "copy" ? "this copy" : "this request");
  const verb = $derived(overlay.kind === "copy" ? "Push to" : "Try it on");

  $effect(() => {
    if (!off.some((p) => p.id === chosen)) chosen = off[0]?.id ?? null;
  });

  async function run(f: () => Promise<unknown>) {
    error = null;
    busy = true;
    try {
      await f();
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
        ? profiles.save(withOverlay(p, overlay, true), p.id)
        : profiles.save(firstProfile(overlay)),
    );
  }

  function takeOff(p: SyncProfile) {
    return run(() => profiles.save(withOverlay(p, overlay, false), p.id));
  }
</script>

<h3>Test server</h3>
{#if error ?? profiles.error}
  <p class="error" role="alert">{error ?? profiles.error}</p>
{/if}
{#if list === null}
  <p class="muted">Loading your sync profiles…</p>
{:else}
  {#each on as p (p.id)}
    <p class="laid">
      On your sync profile “{p.name}”.
      <span role="status">{describeStatus(p)}</span>
      {#if profiles.checking}<span class="muted">Checking…</span>{/if}
      <button class="minor" onclick={() => takeOff(p)} disabled={busy}>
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
  {#if off.length || !list.length}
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
        {#if list.length}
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
