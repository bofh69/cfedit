<script lang="ts">
  import { tableKeys } from "../keys";
  // Direct grants to users and groups. Delegated administrators see and
  // change only the grants on patterns inside the ones they may grant on.
  import {
    createGrant,
    deleteGrant,
    listGrants,
    listPrincipals,
    kindsText,
    type Effect,
    type FileKind,
    type Grant,
    type Principal,
  } from "../admin";
  import type { Permission } from "../session.svelte";
  import PermissionPicker from "./PermissionPicker.svelte";
  import KindPicker from "./KindPicker.svelte";

  let grants = $state<Grant[]>([]);
  let users = $state<Principal[]>([]);
  let groups = $state<Principal[]>([]);
  let error = $state<string | null>(null);
  let filter = $state("");

  /** `g<id>` or `u<id>`. */
  let who = $state("g1");
  let pattern = $state("");
  let kinds = $state<FileKind[]>([]);
  let permissions = $state<Permission[]>(["read"]);
  let effect = $state<Effect>("allow");

  let shown = $derived(
    grants.filter(
      (g) =>
        !filter ||
        g.pattern.includes(filter) ||
        g.principal.toLowerCase().includes(filter.toLowerCase()),
    ),
  );

  async function load() {
    try {
      const [gs, ps] = await Promise.all([listGrants(), listPrincipals()]);
      grants = gs;
      users = ps.users;
      groups = ps.groups;
    } catch (e) {
      error = (e as Error).message;
    }
  }
  load();

  async function add(e: SubmitEvent) {
    e.preventDefault();
    error = null;
    const id = Number(who.slice(1));
    try {
      await createGrant({
        ...(who.startsWith("u") ? { user_id: id } : { group_id: id }),
        pattern: pattern.trim(),
        kinds,
        permissions,
        effect,
      });
      pattern = "";
      await load();
    } catch (err) {
      error = (err as Error).message;
    }
  }

  async function remove(g: Grant) {
    if (
      !confirm(
        `Remove the grant on ${g.pattern} to ${g.principal}? It cannot be undone.`,
      )
    )
      return;
    error = null;
    try {
      await deleteGrant(g.id);
      await load();
    } catch (err) {
      error = (err as Error).message;
    }
  }
</script>

<p class="muted">
  For each permission, the rule with the most specific matching pattern wins (a
  pattern without wildcards beats one with them); at the same pattern, a rule
  for certain kinds beats one for all kinds, and then deny beats allow; with no
  matching rule there is no access. Roles add more rules.
</p>

{#if error}<p class="error" role="alert">{error}</p>{/if}

<form class="box" onsubmit={add}>
  <h3>Add a grant</h3>
  <div class="row">
    <label>
      To
      <select bind:value={who}>
        <optgroup label="Groups">
          {#each groups as g (g.id)}
            <option value={`g${g.id}`}>{g.name}</option>
          {/each}
        </optgroup>
        <optgroup label="Users">
          {#each users as u (u.id)}
            <option value={`u${u.id}`}>{u.name} ({u.display_name})</option>
          {/each}
        </optgroup>
      </select>
    </label>
    <label>
      Pattern
      <input
        bind:value={pattern}
        required
        placeholder="maps/scorn/**"
        size="28"
      />
    </label>
    <select bind:value={effect} aria-label="Allow or deny">
      <option value="allow">allow</option>
      <option value="deny">deny</option>
    </select>
  </div>
  <div class="row">
    <PermissionPicker bind:value={permissions} />
    <KindPicker bind:value={kinds} />
    <button class="primary" disabled={permissions.length === 0}>Add</button>
  </div>
</form>

<label class="row">
  Filter <input bind:value={filter} placeholder="pattern or name" />
</label>

<div class="table-wrap">
  <table {@attach tableKeys}>
    <thead>
      <tr>
        <th>Pattern</th>
        <th>Kinds</th>
        <th>To</th>
        <th>Permissions</th>
        <th>Added</th>
        <th><span class="visually-hidden">Actions</span></th>
      </tr>
    </thead>
    <tbody>
      {#each shown as g (g.id)}
        <tr>
          <td><code>{g.pattern}</code></td>
          <td class={{ muted: g.kinds.length === 0 }}>{kindsText(g.kinds)}</td>
          <td>{g.group_id !== null ? "group" : "user"} {g.principal}</td>
          <td class={{ deny: g.effect === "deny" }}>
            {g.effect === "deny" ? "deny" : ""}
            {g.permissions.join(", ")}
          </td>
          <td class="muted">
            {g.created_at.slice(0, 10)}{g.created_by
              ? ` by ${g.created_by}`
              : ""}
          </td>
          <td>
            <button class="danger" onclick={() => remove(g)}>Remove</button>
          </td>
        </tr>
      {:else}
        <tr><td colspan="6" class="muted">No grants.</td></tr>
      {/each}
    </tbody>
  </table>
</div>

<style>
  h3 {
    margin: 0 0 8px;
    font-size: 15px;
  }
  p {
    margin: 0 0 8px;
    max-width: 70ch;
  }
  label {
    display: inline-flex;
    gap: 6px;
    align-items: center;
  }
  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
  }
</style>
