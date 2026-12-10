<script lang="ts">
  // The signed-in user's git name and e-mail, for the commit trailers that
  // credit them (`Co-authored-by`, `Reviewed-by`).
  import { getGitIdentity, setGitIdentity } from "./admin";

  let dialog: HTMLDialogElement | undefined = $state();
  let name = $state("");
  let email = $state("");
  let error = $state<string | null>(null);
  let done = $state(false);
  let busy = $state(false);

  export async function open() {
    error = null;
    done = false;
    dialog?.showModal();
    try {
      const g = await getGitIdentity();
      name = g.git_name ?? "";
      email = g.git_email ?? "";
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    error = null;
    try {
      const g = await setGitIdentity({ git_name: name, git_email: email });
      name = g.git_name ?? "";
      email = g.git_email ?? "";
      done = true;
    } catch (err) {
      error = (err as Error).message;
    } finally {
      busy = false;
    }
  }
</script>

<dialog bind:this={dialog} aria-labelledby="git-title">
  <form onsubmit={submit}>
    <h2 id="git-title">Git name and e-mail</h2>
    <p class="muted">
      Commits of your approved requests, and of those you approve, credit you
      with these (as <code>Co-authored-by</code> and <code>Reviewed-by</code>).
      Without a name, your display name is used.
    </p>
    <label>
      Name
      <input bind:value={name} autocomplete="name" maxlength="200" />
    </label>
    <label>
      E-mail
      <input type="email" bind:value={email} autocomplete="email" />
    </label>
    {#if done}<p role="status">Saved.</p>{/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    <div class="buttons">
      <button class="primary" disabled={busy}>Save</button>
      <button type="button" onclick={() => dialog?.close()}>Close</button>
    </div>
  </form>
</dialog>

<style>
  dialog {
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--panel);
    color: var(--text);
    width: min(380px, calc(100vw - 32px));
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
  .muted {
    color: var(--muted);
  }
  .error {
    color: #c0392b;
  }
  p {
    margin: 0;
  }
</style>
