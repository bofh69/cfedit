<script lang="ts">
  import { tableKeys, takeFocus } from "../keys";
  // Groups of users. `everyone` holds every user and cannot be changed
  // beyond its description.
  import {
    createGroup,
    deleteGroup,
    listGroups,
    listUsers,
    updateGroup,
    type Group,
    type GroupChange,
    type User,
  } from "../admin";

  let groups = $state<Group[]>([]);
  let users = $state<User[]>([]);
  let error = $state<string | null>(null);
  /** The group being edited (`id` 0 for a new one). */
  let editing = $state<(GroupChange & { id: number; builtin: boolean }) | null>(
    null,
  );

  async function load() {
    try {
      [groups, users] = await Promise.all([listGroups(), listUsers()]);
    } catch (e) {
      error = (e as Error).message;
    }
  }
  load();

  function userName(id: number): string {
    return users.find((u) => u.id === id)?.name ?? `#${id}`;
  }

  function edit(g: Group | null) {
    editing = g
      ? {
          id: g.id,
          builtin: g.builtin,
          name: g.name,
          description: g.description,
          members: [...g.members],
        }
      : { id: 0, builtin: false, name: "", description: "", members: [] };
  }

  function toggle(id: number, on: boolean) {
    if (!editing) return;
    editing.members = on
      ? [...editing.members, id]
      : editing.members.filter((m) => m !== id);
  }

  async function save(e: SubmitEvent) {
    e.preventDefault();
    if (!editing) return;
    error = null;
    const { id, builtin: _, ...change } = editing;
    try {
      if (id) await updateGroup(id, change);
      else await createGroup(change);
      editing = null;
      await load();
    } catch (err) {
      error = (err as Error).message;
    }
  }

  async function remove(g: Group) {
    if (
      !confirm(
        `Delete the group ${g.name}? Its grants and role assignments go too.`,
      )
    )
      return;
    error = null;
    try {
      await deleteGroup(g.id);
      if (editing?.id === g.id) editing = null;
      await load();
    } catch (err) {
      error = (err as Error).message;
    }
  }
</script>

{#if error}<p class="error" role="alert">{error}</p>{/if}

<div class="table-wrap">
  <table {@attach tableKeys}>
    <thead>
      <tr>
        <th>Group</th>
        <th>Description</th>
        <th>Members</th>
        <th><span class="visually-hidden">Actions</span></th>
      </tr>
    </thead>
    <tbody>
      {#each groups as g (g.id)}
        <tr>
          <td><code>{g.name}</code></td>
          <td>{g.description}</td>
          <td>
            {#if g.builtin}
              <span class="muted">every user</span>
            {:else}
              {#each g.members as m (m)}<span class="tag">
                  {userName(m)}
                </span>{:else}<span class="muted">none</span>{/each}
            {/if}
          </td>
          <td class="actions">
            <button onclick={() => edit(g)}>Edit</button>
            {#if !g.builtin}
              <button class="danger" onclick={() => remove(g)}>Delete</button>
            {/if}
          </td>
        </tr>
      {/each}
    </tbody>
  </table>
</div>

{#if editing}
  <form class="box" onsubmit={save} {@attach takeFocus("[data-new]")}>
    <h3>{editing.id ? `Edit ${editing.name}` : "New group"}</h3>
    <div class="row">
      <label>
        Name
        <input
          bind:value={editing.name}
          required
          readonly={editing.builtin}
          pattern="[A-Za-z0-9._\-]+"
          maxlength="64"
        />
      </label>
      <label>
        Description <input bind:value={editing.description} size="40" />
      </label>
    </div>
    {#if !editing.builtin}
      <fieldset class="row">
        <legend>Members</legend>
        {#each users as u (u.id)}
          <label>
            <input
              type="checkbox"
              checked={editing.members.includes(u.id)}
              onchange={(e) => toggle(u.id, e.currentTarget.checked)}
            />
            {u.name}
          </label>
        {/each}
      </fieldset>
    {/if}
    <div class="row">
      <button class="primary">Save</button>
      <button type="button" onclick={() => (editing = null)}>Cancel</button>
    </div>
  </form>
{:else}
  <button class="primary" data-new onclick={() => edit(null)}>New group</button>
{/if}

<style>
  h3 {
    margin: 0 0 8px;
    font-size: 15px;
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
  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
  }
</style>
