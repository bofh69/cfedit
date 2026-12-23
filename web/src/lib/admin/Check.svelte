<script lang="ts">
  import { tableKeys } from "../keys";
  // "Why can Bob edit this?": a user's permissions on a path, with the
  // rule that decided each one.
  import { effectivePermissions, explainRule, type Effective } from "../admin";
  import { session } from "../session.svelte";

  let user = $state(session.me?.name ?? "");
  let path = $state("");
  let result = $state<Effective | null>(null);
  let error = $state<string | null>(null);
  let busy = $state(false);

  let mayAskOthers = $derived(
    !!session.me && (session.me.is_admin || session.me.can_grant),
  );

  async function check(e: SubmitEvent) {
    e.preventDefault();
    error = null;
    busy = true;
    try {
      result = await effectivePermissions(user.trim(), path.trim());
    } catch (err) {
      result = null;
      error = (err as Error).message;
    } finally {
      busy = false;
    }
  }
</script>

<form class="row" onsubmit={check}>
  <label>
    User
    <input
      bind:value={user}
      required
      readonly={!mayAskOthers}
      autocapitalize="none"
      spellcheck="false"
    />
  </label>
  <label>
    Path
    <input bind:value={path} required placeholder="maps/scorn/town" size="36" />
  </label>
  <button class="primary" disabled={busy}>Check</button>
</form>

{#if error}<p class="error" role="alert">{error}</p>{/if}

{#if result}
  {#if result.disabled}
    <p class="note">{result.user}'s account is disabled: nothing is allowed.</p>
  {:else if result.is_admin}
    <p class="note">{result.user} is an administrator and may do everything.</p>
  {/if}
  <p>
    <code>{result.path}</code> is of the kind <strong>{result.kind}</strong> for rights.
  </p>
  <table {@attach tableKeys}>
    <thead>
      <tr>
        <th>Permission</th>
        <th>Allowed</th>
        <th>Because</th>
      </tr>
    </thead>
    <tbody>
      {#each result.decisions as d (d.permission)}
        <tr>
          <td>{d.permission}</td>
          <td class={{ deny: !d.allowed }}>{d.allowed ? "yes" : "no"}</td>
          <td>
            {#if d.rule}
              {explainRule(d.rule)}{#if d.admin && !d.rule.allow}
                <span class="muted">(overridden: administrator)</span>{/if}
            {:else if d.admin}
              administrator
            {:else}
              <span class="muted">no rule matches</span>
            {/if}
          </td>
        </tr>
      {/each}
    </tbody>
  </table>
{/if}

<style>
  label {
    display: inline-flex;
    gap: 6px;
    align-items: center;
  }
  p {
    margin: 8px 0;
  }
</style>
