<script lang="ts">
  // A toolbar button showing an icon, with a tooltip that names it, gives
  // its keyboard shortcut and says what it does. The tooltip shows on hover
  // and on keyboard focus; screen readers get the name as the label and the
  // hint as the description.
  import { ICONS, type IconName } from "./icons";

  let {
    icon,
    label,
    shortcut,
    hint,
    active,
    expanded,
    disabled = false,
    onclick,
  }: {
    icon: IconName;
    label: string;
    /** Shown after the name, e.g. "B" or "Ctrl+Z". */
    shortcut?: string;
    hint?: string;
    /** For tools: whether this one is chosen (`aria-pressed`). */
    active?: boolean;
    /** For menu buttons: whether the menu is open (`aria-expanded`). */
    expanded?: boolean;
    disabled?: boolean;
    onclick: () => void;
  } = $props();

  const id = `tip-${Math.random().toString(36).slice(2, 10)}`;
</script>

<span class="wrap">
  <button
    type="button"
    class:active
    aria-label={label}
    aria-pressed={active}
    aria-expanded={expanded}
    aria-describedby={id}
    {disabled}
    {onclick}
  >
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={ICONS[icon]} />
    </svg>
  </button>
  <span class="tip" role="tooltip" {id}>
    <!-- The name is the button's label; the description adds the rest. -->
    <strong aria-hidden="true">{label}</strong>{#if shortcut}<kbd>
        <span class="sr">Shortcut: </span>{shortcut}<span class="sr">.</span>
      </kbd>{/if}
    {#if hint}<span class="hint">{hint}</span>{/if}
  </span>
</span>

<style>
  .wrap {
    position: relative;
    display: inline-flex;
  }
  button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border: 1px solid var(--border);
    background: var(--panel);
    border-radius: 6px;
    color: inherit;
    cursor: pointer;
  }
  button:hover:not(:disabled) {
    border-color: var(--accent);
  }
  button.active {
    background: var(--accent);
    border-color: var(--accent);
    color: white;
  }
  button:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .tip {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    z-index: 20;
    width: max-content;
    max-width: 280px;
    padding: 6px 8px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--panel);
    color: inherit;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.25);
    font-size: 12px;
    line-height: 1.4;
    pointer-events: none;
    opacity: 0;
    visibility: hidden;
    transition: opacity 0.1s;
  }
  .wrap:hover .tip,
  button:focus-visible + .tip {
    opacity: 1;
    visibility: visible;
    transition-delay: 0.25s;
  }
  /* An open menu covers the tooltip's place; the tooltip would hide it. */
  .wrap:hover button[aria-expanded="true"] + .tip,
  button[aria-expanded="true"]:focus-visible + .tip {
    opacity: 0;
    visibility: hidden;
  }
  kbd {
    margin-left: 6px;
    padding: 0 4px;
    border: 1px solid var(--border);
    border-radius: 3px;
    font-family: ui-monospace, monospace;
    font-size: 11px;
  }
  .hint {
    display: block;
    margin-top: 2px;
    color: var(--muted);
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
