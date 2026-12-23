<script lang="ts">
  // Where review is optional: users with `commit` on a file under one of
  // these patterns may commit their copy without review. Maps always need
  // a review.
  import {
    addOptionalReview,
    listOptionalReview,
    removeOptionalReview,
    type OptionalReview,
  } from "../admin";
  import { tableKeys } from "../keys";

  let rows = $state<OptionalReview[]>([]);
  let pattern = $state("");
  let error = $state<string | null>(null);
  let busy = $state(false);

  async function run(f: () => Promise<unknown>) {
    busy = true;
    error = null;
    try {
      await f();
      rows = await listOptionalReview();
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = false;
    }
  }
  void run(async () => {});

  function add(e: SubmitEvent) {
    e.preventDefault();
    return run(async () => {
      await addOptionalReview(pattern.trim());
      pattern = "";
    });
  }
</script>

<p class="muted">
  Review is required for every file, unless its path matches one of these
  patterns: there, users with <code>commit</code> on the file may also commit their
  copy straight away, without review. Maps always need a review.
</p>

<form class="row" onsubmit={add}>
  <label>
    Pattern
    <input
      bind:value={pattern}
      placeholder="arch/**/*.trs"
      autocapitalize="none"
      spellcheck="false"
      required
    />
  </label>
  <button class="primary" disabled={busy}>Make review optional</button>
</form>

{#if error}<p class="error" role="alert">{error}</p>{/if}

{#if rows.length}
  <div class="table-wrap">
    <table {@attach tableKeys} aria-label="Where review is optional">
      <thead>
        <tr><th>Pattern</th><th>Since</th><th></th></tr>
      </thead>
      <tbody>
        {#each rows as r (r.id)}
          <tr>
            <td><code>{r.pattern}</code></td>
            <td>{r.created_at.slice(0, 10)}</td>
            <td>
              <button
                disabled={busy}
                aria-label={`Require review on ${r.pattern}`}
                onclick={() => run(() => removeOptionalReview(r.id))}
              >
                Require review
              </button>
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{:else}
  <p class="muted">Review is required everywhere.</p>
{/if}
