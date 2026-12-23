<script lang="ts">
  import { keepFocus, tableKeys, takeFocus } from "../keys";
  // Roles: named bundles of rules, assigned to users and groups.
  import {
    createRole,
    deleteRole,
    listGroups,
    listRoles,
    listUsers,
    updateRole,
    type Group,
    type Role,
    type RoleChange,
    type User,
  } from "../admin";
  import PermissionPicker from "./PermissionPicker.svelte";
  import KindPicker from "./KindPicker.svelte";

  let roles = $state<Role[]>([]);
  let users = $state<User[]>([]);
  let groups = $state<Group[]>([]);
  let error = $state<string | null>(null);
  /** The role being edited (`id` 0 for a new one). */
  let editing = $state<(RoleChange & { id: number }) | null>(null);

  async function load() {
    try {
      [roles, users, groups] = await Promise.all([
        listRoles(),
        listUsers(),
        listGroups(),
      ]);
    } catch (e) {
      error = (e as Error).message;
    }
  }
  load();

  function edit(r: Role | null) {
    editing = r
      ? structuredClone($state.snapshot(r))
      : {
          id: 0,
          name: "",
          description: "",
          rules: [
            {
              pattern: "maps/**",
              kinds: [],
              permissions: ["read"],
              effect: "allow",
            },
          ],
          users: [],
          groups: [],
        };
  }

  function toggle(list: "users" | "groups", id: number, on: boolean) {
    if (!editing) return;
    editing[list] = on
      ? [...editing[list], id]
      : editing[list].filter((x) => x !== id);
  }

  async function save(e: SubmitEvent) {
    e.preventDefault();
    if (!editing) return;
    error = null;
    const { id, ...change } = $state.snapshot(editing);
    try {
      if (id) await updateRole(id, change);
      else await createRole(change);
      editing = null;
      await load();
    } catch (err) {
      error = (err as Error).message;
    }
  }

  async function remove(r: Role) {
    if (!confirm(`Delete the role ${r.name}? Whoever has it loses its rules.`))
      return;
    error = null;
    try {
      await deleteRole(r.id);
      if (editing?.id === r.id) editing = null;
      await load();
    } catch (err) {
      error = (err as Error).message;
    }
  }

  function holders(r: Role): string[] {
    return [
      ...r.groups.map(
        (g) => `group ${groups.find((x) => x.id === g)?.name ?? g}`,
      ),
      ...r.users.map((u) => users.find((x) => x.id === u)?.name ?? `#${u}`),
    ];
  }
</script>

{#if error}<p class="error" role="alert">{error}</p>{/if}

<div class="table-wrap">
  <table {@attach tableKeys}>
    <thead>
      <tr>
        <th>Role</th>
        <th>Rules</th>
        <th>Assigned to</th>
        <th><span class="visually-hidden">Actions</span></th>
      </tr>
    </thead>
    <tbody>
      {#each roles as r (r.id)}
        <tr>
          <td>
            <strong>{r.name}</strong>
            <div class="muted">{r.description}</div>
          </td>
          <td>
            {#each r.rules as rule, i (i)}
              <div>
                <code>{rule.pattern}</code>
                {#if rule.kinds.length}<span class="muted">
                    ({rule.kinds.join(", ")})
                  </span>{/if}
                <span class={{ deny: rule.effect === "deny" }}>
                  {rule.effect === "deny" ? "deny" : ""}
                  {rule.permissions.join(", ")}
                </span>
              </div>
            {/each}
          </td>
          <td>
            {#each holders(r) as h (h)}<span class="tag">{h}</span>{:else}<span
                class="muted"
              >
                nobody
              </span>{/each}
          </td>
          <td class="actions">
            <button onclick={() => edit(r)}>Edit</button>
            <button class="danger" onclick={() => remove(r)}>Delete</button>
          </td>
        </tr>
      {/each}
    </tbody>
  </table>
</div>

{#if editing}
  <form class="box" onsubmit={save} {@attach takeFocus("[data-new]")}>
    <h3>{editing.id ? `Edit ${editing.name}` : "New role"}</h3>
    <div class="row">
      <label>Name <input bind:value={editing.name} required /></label>
      <label>
        Description <input bind:value={editing.description} size="40" />
      </label>
    </div>
    <h4>Rules</h4>
    <p class="muted">
      Patterns are paths with <code>*</code> (within a folder),
      <code>?</code> and <code>**</code> (any depth), such as
      <code>maps/scorn/**</code> or <code>lib/config/motd</code>.
    </p>
    <div class="rules" {@attach keepFocus('button[aria-label="Remove rule"]')}>
      {#each editing.rules as rule, i (i)}
        <div class="row rule">
          <input
            bind:value={rule.pattern}
            required
            aria-label="Pattern"
            size="28"
          />
          <select bind:value={rule.effect} aria-label="Allow or deny">
            <option value="allow">allow</option>
            <option value="deny">deny</option>
          </select>
          <PermissionPicker bind:value={rule.permissions} />
          <KindPicker bind:value={rule.kinds} />
          <button
            type="button"
            aria-label="Remove rule"
            onclick={() => editing?.rules.splice(i, 1)}
          >
            Remove
          </button>
        </div>
      {/each}
    </div>
    <button
      type="button"
      onclick={() =>
        editing?.rules.push({
          pattern: "",
          kinds: [],
          permissions: ["read"],
          effect: "allow",
        })}
    >
      Add rule
    </button>
    <h4>Assigned to</h4>
    <fieldset class="row">
      <legend class="muted">Groups</legend>
      {#each groups as g (g.id)}
        <label>
          <input
            type="checkbox"
            checked={editing.groups.includes(g.id)}
            onchange={(e) => toggle("groups", g.id, e.currentTarget.checked)}
          />
          {g.name}
        </label>
      {/each}
    </fieldset>
    <fieldset class="row">
      <legend class="muted">Users</legend>
      {#each users as u (u.id)}
        <label>
          <input
            type="checkbox"
            checked={editing.users.includes(u.id)}
            onchange={(e) => toggle("users", u.id, e.currentTarget.checked)}
          />
          {u.name}
        </label>
      {/each}
    </fieldset>
    <div class="row">
      <button class="primary">Save</button>
      <button type="button" onclick={() => (editing = null)}>Cancel</button>
    </div>
  </form>
{:else}
  <button class="primary" data-new onclick={() => edit(null)}>New role</button>
{/if}

<style>
  /* Only groups the rules for keepFocus; the layout is as before. */
  .rules {
    display: contents;
  }
  h3 {
    margin: 0 0 8px;
    font-size: 15px;
  }
  h4 {
    margin: 12px 0 4px;
    font-size: 14px;
  }
  p {
    margin: 0 0 8px;
  }
  label {
    display: inline-flex;
    gap: 6px;
    align-items: center;
  }
  fieldset {
    border: 0;
    padding: 0;
  }
  legend {
    padding: 0;
    margin-bottom: 4px;
  }
  .actions {
    white-space: nowrap;
  }
  .rule {
    padding-bottom: 8px;
    border-bottom: 1px solid var(--border);
  }
</style>
