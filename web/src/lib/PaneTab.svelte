<script lang="ts">
  // A tab of the right or bottom pane, from the view it is written in: its
  // content is moved into the pane (see panes.svelte.ts) and shows while
  // the view's tab is in front, `shown` is true and this tab is chosen.
  import { untrack, type Snippet } from "svelte";
  import type { IconName } from "./icons";
  import type { Tone } from "./IconButton.svelte";
  import { panes, type TabbedSide } from "./panes.svelte";
  import { tabContext } from "./tabs.svelte";

  let {
    side,
    id,
    label,
    icon,
    tone,
    hint,
    order,
    shown = true,
    children,
  }: {
    side: TabbedSide;
    id: string;
    label: string;
    icon?: IconName;
    /** The icon's colour, and what it means (for the tooltip). */
    tone?: Tone;
    hint?: string;
    order: number;
    /** Whether the view this belongs to is shown in its tab. */
    shown?: boolean;
    children: Snippet;
  } = $props();

  const tab = tabContext();
  const entry = {
    // The pane reads these as they change.
    get side() {
      return side;
    },
    get id() {
      return id;
    },
    get label() {
      return label;
    },
    get icon() {
      return icon;
    },
    get tone() {
      return tone;
    },
    get hint() {
      return hint;
    },
    get order() {
      return order;
    },
    visible: () => shown && tab.active(),
  };
  // Added once mounted (not while the page is being made), and taken out
  // when the view goes.
  let uid = $state(0);
  $effect(() =>
    untrack(() => {
      const u = panes.add(entry);
      uid = u;
      return () => panes.remove(u);
    }),
  );

  const front = $derived(panes.current(side)?.uid === uid);

  let el: HTMLElement | undefined = $state();
  $effect(() => {
    const target = panes.targets[side];
    if (!el || !target) return;
    const node = el;
    target.appendChild(node);
    return () => node.remove();
  });
</script>

<div class="panetab" hidden={!front} bind:this={el}>
  {@render children()}
</div>

<style>
  /* At least as tall as the pane, so that a view's main list (marked
     pane-scroll, inside blocks marked pane-fill) takes the height left. */
  .panetab {
    padding: 8px;
    box-sizing: border-box;
    min-height: 100%;
    display: flex;
    flex-direction: column;
  }
  .panetab :global(.pane-fill) {
    flex: 1 1 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .panetab :global(.pane-scroll) {
    flex: 1 1 0;
    min-height: 6em;
    max-height: none;
    overflow: auto;
  }
  .panetab[hidden] {
    display: none;
  }
</style>
