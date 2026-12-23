<script lang="ts">
  import { listKeys } from "../keys";
  // The administration screen: users, groups, roles, grants, the access
  // checker, the audit log, announcements to every user, and problems (failed
  // commits and pushes). Delegated administrators (who may change
  // some grants but are not administrators) see grants and the checker.
  import { go, type AdminTab } from "../route";
  import { session } from "../session.svelte";
  import Announce from "./Announce.svelte";
  import Check from "./Check.svelte";
  import Grants from "./Grants.svelte";
  import Groups from "./Groups.svelte";
  import Log from "./Log.svelte";
  import ProblemsView from "./ProblemsView.svelte";
  import { problems } from "../problems.svelte";
  import ReviewPolicy from "./ReviewPolicy.svelte";
  import Roles from "./Roles.svelte";
  import Users from "./Users.svelte";

  let { tab }: { tab: AdminTab } = $props();

  const LABELS: Record<AdminTab, string> = {
    users: "Users",
    groups: "Groups",
    roles: "Roles",
    grants: "Grants",
    check: "Check access",
    log: "Audit log",
    problems: "Problems",
    review: "Review",
    announce: "Announce",
  };

  let tabs = $derived<AdminTab[]>(
    session.me?.is_admin
      ? [
          "problems",
          "users",
          "groups",
          "roles",
          "grants",
          "review",
          // Nobody else to tell in single-user mode.
          ...(session.me.single_user ? [] : ["announce" as const]),
          "check",
          "log",
        ]
      : session.me?.can_grant
        ? ["grants", "check"]
        : ["check"],
  );
  let shown = $derived(tabs.includes(tab) ? tab : tabs[0]!);
</script>

<div class="admin">
  <h2>Administration</h2>
  <div
    class="tabs"
    role="tablist"
    aria-label="Administration"
    {@attach listKeys({ grid: true })}
  >
    {#each tabs as t (t)}
      <button
        role="tab"
        aria-selected={t === shown}
        onclick={() => go({ kind: "admin", tab: t })}
      >
        {LABELS[t]}{#if t === "problems" && problems.latest?.count}
          <span class="count">{problems.latest.count}</span>{/if}
      </button>
    {/each}
  </div>
  <div role="tabpanel" aria-label={LABELS[shown]}>
    {#if shown === "users"}
      <Users />
    {:else if shown === "groups"}
      <Groups />
    {:else if shown === "roles"}
      <Roles />
    {:else if shown === "grants"}
      <Grants />
    {:else if shown === "check"}
      <Check />
    {:else if shown === "problems"}
      <ProblemsView />
    {:else if shown === "review"}
      <ReviewPolicy />
    {:else if shown === "announce"}
      <Announce />
    {:else}
      <Log />
    {/if}
  </div>
</div>

<style>
  .count {
    margin-left: 4px;
    padding: 0 6px;
    border-radius: 8px;
    background: #cf222e;
    color: white;
    font-size: 12px;
  }
  h2 {
    font-size: 18px;
    margin: 8px 0 12px;
  }
  .tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    border-bottom: 1px solid var(--border);
    margin-bottom: 16px;
  }
  .tabs button {
    border: 0;
    background: none;
    padding: 6px 12px;
    border-bottom: 2px solid transparent;
  }
  .tabs button[aria-selected="true"] {
    border-bottom-color: var(--accent);
    font-weight: 600;
  }
  /* Shared by the tabs' tables and forms. */
  .admin :global(table) {
    border-collapse: collapse;
    width: 100%;
    margin: 8px 0 16px;
  }
  .admin :global(th),
  .admin :global(td) {
    text-align: left;
    padding: 4px 8px;
    border-bottom: 1px solid var(--border);
    vertical-align: top;
  }
  .admin :global(th) {
    color: var(--muted);
    font-weight: 600;
  }
  .admin :global(input:not([type="checkbox"])),
  .admin :global(select),
  .admin :global(textarea) {
    padding: 4px 6px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    font: inherit;
    color: inherit;
  }
  .admin :global(.row) {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    margin: 8px 0;
  }
  .admin :global(.box) {
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 12px;
    margin: 8px 0 16px;
    background: var(--panel);
  }
  .admin :global(.muted) {
    color: var(--muted);
  }
  .admin :global(.error) {
    color: #c0392b;
  }
  .admin :global(.note) {
    background: var(--note-bg);
    color: var(--note-text);
    padding: 6px 8px;
    border-radius: 4px;
  }
  .admin :global(.tag) {
    display: inline-block;
    padding: 0 6px;
    border-radius: 8px;
    border: 1px solid var(--border);
    font-size: 12px;
    margin-right: 4px;
    white-space: nowrap;
  }
  .admin :global(.deny) {
    color: #c0392b;
    font-weight: 600;
  }
  .admin :global(code) {
    font-size: 13px;
  }
  .admin :global(.table-wrap) {
    overflow-x: auto;
  }
</style>
