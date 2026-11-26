<script lang="ts">
  // Checkboxes for a set of permissions.
  import { PERMISSIONS, type Permission } from "../session.svelte";

  let {
    value = $bindable([]),
    label = "Permissions",
  }: { value: Permission[]; label?: string } = $props();

  function toggle(p: Permission, on: boolean) {
    value = on
      ? PERMISSIONS.filter((q) => q === p || value.includes(q))
      : value.filter((q) => q !== p);
  }
</script>

<fieldset>
  <legend class="visually-hidden">{label}</legend>
  {#each PERMISSIONS as p (p)}
    <label>
      <input
        type="checkbox"
        checked={value.includes(p)}
        onchange={(e) => toggle(p, e.currentTarget.checked)}
      />
      {p}
    </label>
  {/each}
</fieldset>

<style>
  fieldset {
    border: 0;
    padding: 0;
    margin: 0;
    display: inline-flex;
    flex-wrap: wrap;
    gap: 4px 10px;
  }
  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
  }
</style>
