<script lang="ts">
  // Announcements: a notification to every user, by e-mail too if asked for.
  import { announce } from "../admin";
  import { notificationSettings } from "../notifications.svelte";

  let message = $state("");
  let email = $state(false);
  /** The server sends e-mail at all. */
  let mail = $state(false);
  let error = $state<string | null>(null);
  let told = $state<number | null>(null);
  let busy = $state(false);

  notificationSettings().then(
    (s) => (mail = s.mail),
    (e) => (error = (e as Error).message),
  );

  async function send(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    error = told = null;
    try {
      told = (await announce(message, email)).users;
      message = "";
      email = false;
    } catch (err) {
      error = (err as Error).message;
    } finally {
      busy = false;
    }
  }
</script>

<p class="muted">
  Every other user gets the message under Notifications. It cannot be changed or
  taken back once sent.
</p>

<form onsubmit={send}>
  <label class="message">
    Message
    <textarea bind:value={message} rows="5" maxlength="2000" required
    ></textarea>
  </label>
  <label class="check">
    <input type="checkbox" bind:checked={email} disabled={!mail} />
    Also send it by e-mail
  </label>
  <p class="muted">
    {#if mail}
      E-mail goes to those who have not read it after a few minutes, have a
      confirmed address and have not turned e-mails off.
    {:else}
      This server does not send e-mail.
    {/if}
  </p>
  <div>
    <button class="primary" disabled={busy || !message.trim()}>
      Send announcement
    </button>
  </div>
</form>

{#if error}<p class="error" role="alert">{error}</p>{/if}
{#if told !== null}
  <p role="status">Sent to {told} user{told === 1 ? "" : "s"}.</p>
{/if}

<style>
  form {
    display: flex;
    flex-direction: column;
    gap: 8px;
    max-width: 600px;
  }
  .message {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .check {
    display: flex;
    gap: 6px;
    align-items: center;
  }
  form p {
    margin: 0;
  }
</style>
