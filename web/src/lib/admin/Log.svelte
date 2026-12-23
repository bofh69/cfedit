<script lang="ts">
  import { tableKeys } from "../keys";
  // The audit log, newest first, filtered by path and user.
  import { listEvents, type AuditEvent } from "../admin";

  const PAGE = 100;

  let events = $state<AuditEvent[]>([]);
  let path = $state("");
  let actor = $state("");
  let error = $state<string | null>(null);
  let more = $state(false);

  async function load(append = false) {
    error = null;
    try {
      const before = append ? events.at(-1)?.id : undefined;
      const page = await listEvents({
        path: path.trim() || undefined,
        actor: actor.trim() || undefined,
        before,
        limit: PAGE,
      });
      events = append ? [...events, ...page] : page;
      more = page.length === PAGE;
    } catch (e) {
      error = (e as Error).message;
    }
  }
  load();

  function search(e: SubmitEvent) {
    e.preventDefault();
    load();
  }

  /** The payload in a line, without the noise of JSON quoting. */
  function details(e: AuditEvent): string {
    return Object.entries(e.payload)
      .filter(([, v]) => v !== null && v !== undefined)
      .map(
        ([k, v]) =>
          `${k.replace(/_/g, " ")}: ${typeof v === "string" ? v : JSON.stringify(v)}`,
      )
      .join("; ");
  }
</script>

<form class="row" onsubmit={search}>
  <label>
    Path
    <input bind:value={path} placeholder="maps/scorn/ (ends in / for under)" />
  </label>
  <label>
    User <input bind:value={actor} autocapitalize="none" spellcheck="false" />
  </label>
  <button class="primary">Show</button>
</form>

{#if error}<p class="error" role="alert">{error}</p>{/if}

<div class="table-wrap">
  <table {@attach tableKeys}>
    <thead>
      <tr>
        <th>When (UTC)</th>
        <th>Who</th>
        <th>What</th>
        <th>Path</th>
        <th>Details</th>
      </tr>
    </thead>
    <tbody>
      {#each events as e (e.id)}
        <tr>
          <td class="when">{e.at.replace("T", " ").replace("Z", "")}</td>
          <td>{e.actor ?? "—"}</td>
          <td>{e.type.replace(/_/g, " ")}</td>
          <td>
            {#if e.path}<code>{e.path}</code>{/if}
          </td>
          <td class="details">{details(e)}</td>
        </tr>
      {:else}
        <tr><td colspan="5" class="muted">Nothing logged.</td></tr>
      {/each}
    </tbody>
  </table>
</div>
{#if more}
  <button onclick={() => load(true)}>Older events</button>
{/if}

<style>
  label {
    display: inline-flex;
    gap: 6px;
    align-items: center;
  }
  .when {
    white-space: nowrap;
  }
  .details {
    color: var(--muted);
    word-break: break-word;
  }
</style>
