<script lang="ts">
  // A multi-line text block of a map object or the map header, such as
  // `msg` or `lore`, edited in a box that folds away. The text is handed
  // back when the box is left.
  import type { MapObject } from "./mapdoc";

  let {
    object,
    block,
    label,
    about,
    readonly = false,
    error = null,
    onset,
  }: {
    object: MapObject;
    /** The block's name in the file: `msg`, `lore`, `maplore`. */
    block: string;
    label: string;
    /** What the block is for; the tooltip and the empty box's placeholder. */
    about: string;
    readonly?: boolean;
    /** Why the last text typed was not saved, if it was not. */
    error?: string | null;
    onset: (object: MapObject, block: string, text: string) => void;
  } = $props();

  const text = $derived(object.block(block));
  const lines = $derived((text ?? "").split("\n").length);
</script>

{#if text !== undefined || !readonly}
  <details
    class="block"
    open={text !== undefined && block !== "lore" && block !== "maplore"}
  >
    <summary title={about}>
      {label}
      <span class="muted small">
        {text === undefined
          ? "none"
          : `${lines} line${text.includes("\n") ? "s" : ""}`}
      </span>
    </summary>
    <textarea
      rows={Math.min(12, Math.max(3, lines + 1))}
      value={text ?? ""}
      {readonly}
      placeholder={about}
      spellcheck="true"
      aria-label={label}
      aria-invalid={error !== null}
      onchange={(e) => onset(object, block, e.currentTarget.value)}></textarea>
    {#if error !== null}
      <p class="error small">Not saved: {error}</p>
    {/if}
    <p class="muted small">
      Saved to the map when you leave the box; empty removes it.
    </p>
  </details>
{/if}

<style>
  .block {
    margin-top: 8px;
  }
  summary {
    cursor: pointer;
    font-weight: 600;
  }
  textarea {
    width: 100%;
    box-sizing: border-box;
    margin-top: 4px;
    font-family: ui-monospace, monospace;
    font-size: 12px;
    padding: 4px 6px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: inherit;
    resize: vertical;
  }
  textarea[aria-invalid="true"] {
    border-color: #c0392b;
  }
  .small {
    font-size: 12px;
  }
  .muted {
    color: var(--muted);
  }
  .error {
    color: #c0392b;
  }
</style>
