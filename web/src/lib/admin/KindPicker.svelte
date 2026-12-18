<script lang="ts">
  // A set of file kinds a rule covers; none chosen means every kind. Folded
  // away until opened, since most rules cover all kinds.
  import { KINDS, kindsText, type FileKind } from "../admin";

  let {
    value = $bindable([]),
    label = "Kinds",
  }: { value: FileKind[]; label?: string } = $props();

  function toggle(k: FileKind, on: boolean) {
    value = on
      ? KINDS.filter((q) => q === k || value.includes(q))
      : value.filter((q) => q !== k);
  }
</script>

<details>
  <summary>{label}: {kindsText(value)}</summary>
  <fieldset>
    <legend class="visually-hidden">{label} (none chosen: all kinds)</legend>
    {#each KINDS as k (k)}
      <label>
        <input
          type="checkbox"
          checked={value.includes(k)}
          onchange={(e) => toggle(k, e.currentTarget.checked)}
        />
        {k}
      </label>
    {/each}
  </fieldset>
</details>

<style>
  details {
    display: inline-block;
    vertical-align: top;
  }
  summary {
    cursor: pointer;
  }
  fieldset {
    border: 0;
    padding: 4px 0 0;
    margin: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 4px 10px;
    max-width: 44ch;
  }
  label {
    display: inline-flex;
    gap: 4px;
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
