<script lang="ts">
  // The newest notifications: what happened to review requests (each opens
  // its request), announcements and news (read here), and whether to
  // get them by e-mail too.
  import {
    markRead,
    notifications,
    notificationSettings,
    refreshNotifications,
    setNotificationSettings,
    whatHappened,
    type Notification,
    type NotificationSettings,
  } from "./notifications.svelte";
  import { go } from "./route";

  let dialog: HTMLDialogElement | undefined = $state();
  let settings = $state<NotificationSettings | null>(null);
  let error = $state<string | null>(null);
  let busy = $state(false);
  /** The list is drawn only while the dialog is open. */
  let shown = $state(false);

  const list = $derived(notifications.latest?.notifications ?? []);
  const unread = $derived(notifications.latest?.unread ?? 0);

  export async function open() {
    error = null;
    shown = true;
    dialog?.showModal();
    await refreshNotifications();
    try {
      settings = await notificationSettings();
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function run(f: () => Promise<unknown>) {
    busy = true;
    error = null;
    try {
      await f();
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = false;
    }
  }

  function show(n: Notification) {
    if (n.request_id !== null) {
      dialog?.close();
      go({ kind: "request", id: n.request_id });
    }
    if (!n.read)
      void markRead({ ids: [n.id] }).then(() => refreshNotifications());
  }

  function allRead() {
    return run(async () => {
      await markRead({ all: true });
      await refreshNotifications();
    });
  }

  function setEmail(email: boolean) {
    return run(async () => {
      settings = await setNotificationSettings({ email });
    });
  }

  function date(s: string): string {
    return s.slice(0, 16).replace("T", " ");
  }
</script>

<dialog
  bind:this={dialog}
  aria-labelledby="notifications-title"
  onclose={() => (shown = false)}
>
  {#if shown}<div class="body">
      <h2 id="notifications-title">Notifications</h2>
      {#if list.length}
        <ul aria-label="Notifications, newest first">
          {#each list as n (n.id)}
            <li class={{ unread: !n.read }}>
              <button class="item" onclick={() => show(n)}>
                <span class="what">
                  {#if !n.read}<span class="sr-only">Unread: </span>{/if}
                  {whatHappened(n)}
                </span>
                {#if n.body}<span class="quote">{n.body}</span>{/if}
                <span class="muted">{date(n.created_at)}</span>
              </button>
            </li>
          {/each}
        </ul>
      {:else}
        <p class="muted">
          Nothing yet. You are told here when a request you may review comes in,
          and of reviews, comments and commits of requests you take part in.
          Announcements and news about CF Creator come here too.
        </p>
      {/if}

      {#if settings}
        <section aria-label="E-mail">
          {#if !settings.mail}
            <p class="muted">This server does not send e-mail.</p>
          {:else}
            <label class="check">
              <input
                type="checkbox"
                checked={settings.email}
                disabled={busy}
                onchange={(e) => setEmail(e.currentTarget.checked)}
              />
              Also by e-mail, when they are still unread after a few minutes
            </label>
            {#if settings.email}
              {#if !settings.address}
                <p class="muted">
                  You have no e-mail address: set one under “Git name and
                  e-mail”, and ask an administrator to confirm it.
                </p>
              {:else if !settings.address_trusted}
                <p class="muted">
                  An administrator must confirm <code>{settings.address}</code> (under
                  Administration › Users) before CF Creator e-mails it.
                </p>
              {:else}
                <p class="muted">To <code>{settings.address}</code>.</p>
              {/if}
            {/if}
          {/if}
        </section>
      {/if}

      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <div class="buttons">
        <button onclick={allRead} disabled={busy || unread === 0}>
          Mark all read
        </button>
        <button onclick={() => dialog?.close()}>Close</button>
      </div>
    </div>{/if}
</dialog>

<style>
  dialog {
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--panel);
    color: var(--text);
    width: min(520px, calc(100vw - 32px));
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
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    max-height: 60vh;
    overflow: auto;
  }
  li {
    border-bottom: 1px solid var(--border);
  }
  .item {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    width: 100%;
    text-align: left;
    border: 0;
    background: none;
    padding: 6px 4px;
    color: inherit;
  }
  .item:hover {
    background: var(--bg);
  }
  li.unread .what {
    font-weight: 600;
  }
  li.unread .what::before {
    content: "● ";
    color: var(--accent);
  }
  .quote {
    color: var(--muted);
    white-space: pre-wrap;
    border-left: 2px solid var(--border);
    padding-left: 6px;
  }
  .muted {
    color: var(--muted);
    font-size: 12px;
  }
  .check {
    display: flex;
    gap: 6px;
    align-items: center;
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
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
  }
</style>
