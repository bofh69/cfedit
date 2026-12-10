<script lang="ts">
  // What administrators should look at: approved requests whose commit
  // failed, repositories whose commits were not pushed, and repositories
  // whose fetch fails. Each with what to do about it.
  import { fetchRepository, pushRepository } from "../admin";
  import { problems, refreshProblems } from "../problems.svelte";
  import { formatRoute } from "../route";

  let error = $state<string | null>(null);
  let busy = $state<string | null>(null);
  void refreshProblems();

  async function act(name: string, f: () => Promise<unknown>) {
    busy = name;
    error = null;
    try {
      await f();
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = null;
      await refreshProblems();
    }
  }

  const p = $derived(problems.latest);
</script>

{#if !p}
  <p class="muted">Loading…</p>
{:else if p.count === 0}
  <p>
    Nothing to look at: every approved request is committed, and every commit is
    pushed.
  </p>
{:else}
  {#if p.requests.length}
    <h3>Approved, not committed</h3>
    <ul>
      {#each p.requests as r (r.id)}
        <li>
          <a href={formatRoute({ kind: "request", id: r.id })}>{r.title}</a>
          <span class="muted">({r.path}, by {r.author})</span>
          {#if r.reason}<p class="reason">{r.reason}</p>{/if}
        </li>
      {/each}
    </ul>
    <p class="muted">Fix the cause, then use “Commit again” on the request.</p>
  {/if}
  {#if p.repositories.length}
    <h3>Repositories</h3>
    <ul>
      {#each p.repositories as r (r.name)}
        <li>
          <strong>{r.name}</strong>
          {#if r.unpushed}
            <p>
              {r.unpushed} commit{r.unpushed === 1 ? " is" : "s are"} not pushed.
              <button
                onclick={() => act(r.name, () => pushRepository(r.name))}
                disabled={busy !== null}
              >
                Push now
              </button>
            </p>
          {/if}
          {#if r.fetch_error}
            <p>
              Fetching from upstream fails:
              <code class="reason">{r.fetch_error.trim()}</code>
              <button
                onclick={() => act(r.name, () => fetchRepository(r.name))}
                disabled={busy !== null}
              >
                Fetch now
              </button>
            </p>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
{/if}
{#if error}<p class="error" role="alert">{error}</p>{/if}

<style>
  h3 {
    font-size: 15px;
    margin: 12px 0 6px;
  }
  ul {
    margin: 0;
    padding-left: 20px;
  }
  li {
    margin-bottom: 8px;
  }
  .reason {
    white-space: pre-wrap;
    margin: 4px 0;
  }
  p {
    margin: 4px 0;
  }
  .muted {
    color: var(--muted);
  }
  .error {
    color: #c0392b;
  }
</style>
