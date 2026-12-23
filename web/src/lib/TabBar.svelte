<script lang="ts">
  // The tabs of the open files and copies (tabs.svelte.ts). With the
  // mouse: click a tab to show it, double-click to keep the preview tab
  // open, click × or the middle button to close it. With the keyboard:
  // Alt+. and Alt+, show the next and previous tab, Alt+W closes the tab
  // in front; on a focused tab, Left, Right, Home and End move between
  // tabs and Delete closes it. They sit in the menu bar: when there are
  // more than fit, the arrows at either end (or the mouse wheel) scroll
  // them.
  import { tick } from "svelte";
  import { useCommands, type Command } from "./commands.svelte";
  import IconButton from "./IconButton.svelte";
  import { inDialog } from "./keys";
  import { useShortcuts } from "./shortcuts.svelte";
  import { tabs, type Tab } from "./tabs.svelte";

  let bar: HTMLElement | undefined = $state();
  /** The tabs are scrolled away from that end. */
  let canLeft = $state(false);
  let canRight = $state(false);
  const overflows = $derived(canLeft || canRight);

  function measure() {
    if (!bar) return;
    canLeft = bar.scrollLeft > 0;
    canRight = bar.scrollLeft + bar.clientWidth < bar.scrollWidth - 1;
  }

  $effect(() => {
    if (!bar) return;
    const ro = new ResizeObserver(measure);
    ro.observe(bar);
    return () => ro.disconnect();
  });

  // The tab in front is scrolled into sight, and the arrows follow the
  // tabs as they come and go.
  $effect(() => {
    void tabs.active;
    void tabs.list.length;
    void tick().then(() => {
      bar
        ?.querySelector(".tab.shown")
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
      measure();
    });
  });

  function scrollBy(by: number) {
    bar?.scrollBy({ left: by * Math.max(120, bar.clientWidth * 0.6) });
  }

  /** The wheel scrolls the tabs sideways. */
  function onwheel(e: WheelEvent) {
    if (!bar || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    bar.scrollLeft += e.deltaY;
    e.preventDefault();
  }

  function label(t: Tab): string {
    const where =
      t.route.kind === "copy"
        ? "your copy"
        : t.route.kind === "request"
          ? "review request"
          : t.route.at
            ? `at ${t.route.at.slice(0, 7)}`
            : "in git";
    return `${t.title} (${where}${t.dirty ? ", unsaved" : ""})`;
  }

  function tip(t: Tab): string {
    const lines = [label(t).replace(t.title, t.path ?? t.title)];
    if (!t.kept)
      lines.push(
        "Preview: the next file opened takes this tab. Double-click to keep it.",
      );
    lines.push("Middle-click or Alt+W to close.");
    return lines.join("\n");
  }

  /** Closes a tab; focus stays on the tabs, on the one now in its place. */
  function close(key: string, refocus: boolean) {
    const i = tabs.list.findIndex((t) => t.key === key);
    if (!tabs.close(key) || !refocus) return;
    const left = bar?.querySelectorAll<HTMLElement>("[role=tab]");
    if (!left || left.length === 0) return;
    left[Math.min(i, left.length - 1)]!.focus();
  }

  function onbarkey(e: KeyboardEvent) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const els = [...(bar?.querySelectorAll<HTMLElement>("[role=tab]") ?? [])];
    const i = els.indexOf(e.target as HTMLElement);
    if (i < 0) return;
    let to: number;
    if (e.key === "ArrowLeft") to = i - 1;
    else if (e.key === "ArrowRight") to = i + 1;
    else if (e.key === "Home") to = 0;
    else if (e.key === "End") to = els.length - 1;
    else if (e.key === "Delete") {
      e.preventDefault();
      close(tabs.list[i]!.key, true);
      return;
    } else return;
    e.preventDefault();
    els[Math.max(0, Math.min(els.length - 1, to))]!.focus();
  }

  function closeCurrent() {
    if (tabs.active) close(tabs.active, false);
  }

  /** Alt+. and Alt+, step through the tabs, Alt+W closes one: anywhere. */
  function onwindowkey(e: KeyboardEvent) {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.defaultPrevented || inDialog(e)) return;
    if (e.code === "Period") tabs.step(1);
    else if (e.code === "Comma") tabs.step(-1);
    else if (e.code === "KeyW") closeCurrent();
    else return;
    e.preventDefault();
  }

  useCommands(() => {
    const group = "Tabs";
    const cur = tabs.current;
    const out: Command[] = [];
    if (tabs.list.length > 1)
      out.push(
        {
          label: "Next tab",
          group,
          keys: "Alt+.",
          run: () => tabs.step(1),
        },
        {
          label: "Previous tab",
          group,
          keys: "Alt+,",
          run: () => tabs.step(-1),
        },
      );
    if (cur) {
      if (!cur.kept)
        out.push({
          label: "Keep this tab open",
          group,
          run: () => tabs.keep(cur.key),
        });
      out.push({
        label: "Close this tab",
        group,
        keys: "Alt+W",
        run: closeCurrent,
      });
    }
    for (const t of tabs.list)
      if (t.key !== tabs.active)
        out.push({
          label: `Show tab: ${label(t)}`,
          group,
          run: () => tabs.select(t.key),
        });
    return out;
  });

  useShortcuts(() =>
    tabs.list.length === 0
      ? []
      : [
          {
            title: "Tabs",
            keys: [
              ["Alt+. / Alt+,", "Next and previous tab"],
              ["Alt+W", "Close the tab in front"],
              ["Left, Right, Home, End", "On a tab: move between the tabs"],
              ["Delete", "On a tab: close it"],
            ],
          },
        ],
  );
</script>

<svelte:window onkeydown={onwindowkey} />

<div class="strip">
  {#if overflows}
    <IconButton
      icon="left"
      label="Scroll the tabs left"
      flat
      disabled={!canLeft}
      onclick={() => scrollBy(-1)}
    />
  {/if}
  <!-- The tabs take Left, Right, Home, End and Delete. -->
  <!-- svelte-ignore a11y_interactive_supports_focus -->
  <div
    class="tabbar"
    role="tablist"
    aria-label="Open files"
    tabindex="-1"
    hidden={tabs.list.length === 0}
    bind:this={bar}
    onkeydown={onbarkey}
    onscroll={measure}
    {onwheel}
  >
    {#each tabs.list as t (t.key)}
      {const shown = $derived(t.key === tabs.active)}
      <div class={["tab", { shown, preview: !t.kept }]}>
        <button
          type="button"
          role="tab"
          aria-selected={shown}
          aria-label={label(t)}
          tabindex={shown || (!tabs.active && t === tabs.list[0]) ? 0 : -1}
          title={tip(t)}
          onclick={() => tabs.select(t.key)}
          ondblclick={() => tabs.keep(t.key)}
          onauxclick={(e) => {
            if (e.button !== 1) return;
            e.preventDefault();
            close(t.key, false);
          }}
          onmousedown={(e) => {
            // No autoscroll from the middle button on a tab.
            if (e.button === 1) e.preventDefault();
          }}
        >
          {#if t.route.kind === "copy"}<span
              class="badge"
              aria-hidden="true"
              title="Your copy"
            >
              ✎
            </span>{:else if t.route.kind === "request"}<span
              class="badge"
              aria-hidden="true"
              title="Review request"
            >
              ✓
            </span>{/if}
          <span class="name">{t.title}</span>
          {#if t.dirty}<span class="dirty" aria-hidden="true">•</span>{/if}
        </button>
        <button
          type="button"
          class="close"
          tabindex="-1"
          aria-label={`Close ${t.title}`}
          title={`Close ${t.title} (Alt+W in front, Delete on the tab)`}
          onclick={() => close(t.key, false)}
        >
          ×
        </button>
      </div>
    {/each}
  </div>
  {#if overflows}
    <IconButton
      icon="right"
      label="Scroll the tabs right"
      flat
      tip="end"
      disabled={!canRight}
      onclick={() => scrollBy(1)}
    />
  {/if}
</div>

<style>
  /* In the menu bar, between the name and the account. */
  .strip {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: flex-end;
    align-self: stretch;
  }
  .strip > :global(.wrap) {
    align-self: center;
  }
  .tabbar {
    flex: 1;
    min-width: 0;
    display: flex;
    align-self: stretch;
    align-items: flex-end;
    gap: 2px;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .tabbar[hidden] {
    display: none;
  }
  .tabbar::-webkit-scrollbar {
    display: none;
  }
  .tab {
    display: flex;
    align-items: center;
    flex: none;
    max-width: 240px;
    border: 1px solid var(--border);
    border-bottom: 0;
    border-radius: 4px 4px 0 0;
    background: var(--panel);
  }
  .tab.shown {
    background: var(--bg);
    box-shadow: inset 0 2px 0 var(--accent);
    margin-bottom: -1px;
    padding-bottom: 1px;
  }
  .tab button {
    border: 0;
    background: none;
    padding: 4px 6px;
    cursor: pointer;
  }
  .tab button[role="tab"] {
    display: flex;
    gap: 4px;
    min-width: 0;
    padding-left: 10px;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .preview .name {
    font-style: italic;
  }
  .shown .name {
    font-weight: 600;
  }
  .badge,
  .dirty {
    color: var(--accent);
  }
  .close {
    color: var(--muted);
    padding-right: 8px;
  }
  .close:hover {
    color: inherit;
  }
</style>
