<script lang="ts">
  // The tabs of the right or bottom pane, which the view in front fills
  // with <PaneTab>s, and the place their content goes. The right pane's
  // tabs are icons, named by their tooltips; the bottom pane's are words.
  import IconButton from "./IconButton.svelte";
  import { listKeys } from "./keys";
  import { panes, type TabbedSide } from "./panes.svelte";

  let { side, label }: { side: TabbedSide; label: string } = $props();

  let body: HTMLElement | undefined = $state();
  $effect(() => {
    if (!body) return;
    panes.targets[side] = body;
    return () => {
      if (panes.targets[side] === body) panes.targets[side] = null;
    };
  });

  const list = $derived(panes.shown(side));
  const current = $derived(panes.current(side));
</script>

<div class="panetabs {side}">
  <div
    class="heads"
    role="group"
    aria-label={label}
    {@attach listKeys({ grid: true })}
  >
    {#each list as e (e.uid)}
      <!-- Something dragged over a tab brings it to the front, so it can
           be dropped there: a tile's object onto a palette, say. -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <span class="head" ondragenter={() => panes.choose(side, e.id)}>
        {#if side === "right" && e.icon}
          <IconButton
            icon={e.icon}
            label={e.label}
            tone={e.tone}
            hint={e.hint}
            flat
            tip={list.indexOf(e) < 2 ? "start" : "end"}
            active={e === current}
            onclick={() => panes.choose(side, e.id)}
          />
        {:else}
          <button
            type="button"
            class="word"
            aria-pressed={e === current}
            onclick={() => panes.choose(side, e.id)}
          >
            {e.label}
          </button>
        {/if}
      </span>
    {/each}
  </div>
  <!-- The tabs' content is moved in here; only the chosen one shows. -->
  <div class="content" bind:this={body}></div>
</div>

<style>
  .panetabs {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .heads {
    flex: none;
    display: flex;
    flex-wrap: wrap;
    gap: 2px;
    padding: 2px 4px 0;
    border-bottom: 1px solid var(--border);
  }
  .head {
    display: inline-flex;
  }
  .word {
    border: 0;
    background: none;
    padding: 6px 10px;
    border-bottom: 2px solid transparent;
    color: inherit;
  }
  .word:hover {
    color: var(--accent);
  }
  .word[aria-pressed="true"] {
    border-bottom-color: var(--accent);
    font-weight: 600;
  }
  .content {
    flex: 1;
    min-height: 0;
    overflow: auto;
    background: var(--bg);
  }
</style>
