<script lang="ts">
  // The introduction's balloon, pointing at one part of the window at a
  // time, with the rest of the window dimmed. It does not block the app:
  // clicks go through the dimming. Next, Back and Close (or the arrow
  // keys and Escape) move through it; steps whose part is not on screen,
  // such as Notifications in single-user mode, are left out.
  import { tick } from "svelte";
  import { tour, TOUR, type TourStep } from "./tour.svelte";

  interface Rect {
    left: number;
    top: number;
    width: number;
    height: number;
  }

  /** The steps whose part of the window is there. */
  let steps = $state<TourStep[]>([]);
  let balloon: HTMLElement | undefined = $state();
  /** Where the part pointed at is; null for a centred step. */
  let spot = $state<Rect | null>(null);
  let place = $state({
    left: 0,
    top: 0,
    side: "below" as "below" | "above" | "right" | "left" | "centre",
    arrow: 0,
  });
  /** What had the focus before the tour, given it back after. */
  let before: HTMLElement | null = null;

  const GAP = 12;
  const PAD = 4;

  function targetOf(s: TourStep): HTMLElement | null {
    if (!s.target) return null;
    const el = document.querySelector<HTMLElement>(`[data-tour="${s.target}"]`);
    return el && rectOf(el) ? el : null;
  }

  /** An element's box; for one shown as `display: contents`, its child's. */
  function rectOf(el: Element): DOMRect | null {
    let r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0 && el.firstElementChild)
      r = el.firstElementChild.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? r : null;
  }

  // Opening: work out which steps can be shown, and remember the focus.
  $effect(() => {
    if (tour.step === null) return;
    if (tour.step === 0 && steps.length === 0) {
      before =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      steps = TOUR.filter((s) => !s.target || targetOf(s));
    }
  });

  const index = $derived(
    tour.step === null ? null : Math.min(tour.step, steps.length - 1),
  );
  const current = $derived(index === null ? undefined : steps[index]);

  function layout() {
    if (!current || !balloon) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const b = balloon.getBoundingClientRect();
    const el = targetOf(current);
    const r = el ? rectOf(el) : null;
    if (!r) {
      spot = null;
      place = {
        left: (vw - b.width) / 2,
        top: (vh - b.height) / 3,
        side: "centre",
        arrow: 0,
      };
      return;
    }
    spot = {
      left: r.left - PAD,
      top: r.top - PAD,
      width: r.width + 2 * PAD,
      height: r.height + 2 * PAD,
    };
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const clamp = (v: number, lo: number, hi: number) =>
      Math.max(lo, Math.min(hi, v));
    let side: "below" | "above" | "right" | "left" | "centre";
    if (r.bottom + PAD + GAP + b.height <= vh) side = "below";
    else if (r.top - PAD - GAP - b.height >= 0) side = "above";
    else if (r.right + PAD + GAP + b.width <= vw) side = "right";
    else if (r.left - PAD - GAP - b.width >= 0) side = "left";
    // No room round it (the page, as big as the window): in its middle.
    else side = "centre";
    let left: number;
    let top: number;
    if (side === "centre") {
      left = clamp(cx - b.width / 2, 8, vw - b.width - 8);
      top = clamp(cy - b.height / 2, 8, vh - b.height - 8);
      place = { left, top, side, arrow: 0 };
    } else if (side === "below" || side === "above") {
      left = clamp(cx - b.width / 2, 8, vw - b.width - 8);
      top =
        side === "below" ? r.bottom + PAD + GAP : r.top - PAD - GAP - b.height;
      place = { left, top, side, arrow: clamp(cx - left, 16, b.width - 16) };
    } else {
      top = clamp(cy - b.height / 2, 8, vh - b.height - 8);
      left =
        side === "right" ? r.right + PAD + GAP : r.left - PAD - GAP - b.width;
      place = { left, top, side, arrow: clamp(cy - top, 16, b.height - 16) };
    }
  }

  // Each step: lay out, then put the focus on its main button.
  $effect(() => {
    if (!current || !balloon) return;
    void tick().then(() => {
      layout();
      balloon
        ?.querySelector<HTMLElement>(
          index === steps.length - 1 ? "button.done" : "button.next",
        )
        ?.focus();
    });
  });

  function next() {
    if (index === null) return;
    if (index >= steps.length - 1) close();
    else tour.step = index + 1;
  }
  function back() {
    if (index !== null && index > 0) tour.step = index - 1;
  }
  function close() {
    tour.close();
    steps = [];
    spot = null;
    const to = before;
    before = null;
    if (to?.isConnected) to.focus();
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === "Escape") close();
    else if (e.key === "ArrowRight") next();
    else if (e.key === "ArrowLeft") back();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
</script>

<svelte:window onresize={layout} />

{#if current && index !== null}
  <div
    class="dim"
    class:whole={!spot}
    style:left={spot ? `${spot.left}px` : undefined}
    style:top={spot ? `${spot.top}px` : undefined}
    style:width={spot ? `${spot.width}px` : undefined}
    style:height={spot ? `${spot.height}px` : undefined}
    aria-hidden="true"
  ></div>
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    bind:this={balloon}
    class="balloon {place.side}"
    style:left="{place.left}px"
    style:top="{place.top}px"
    style:--arrow="{place.arrow}px"
    role="dialog"
    aria-labelledby="tour-title"
    aria-describedby="tour-text"
    tabindex="-1"
    {onkeydown}
  >
    <h2 id="tour-title">{current.title}</h2>
    <p id="tour-text">{current.text}</p>
    <div class="row">
      <span class="count">{index + 1} of {steps.length}</span>
      {#if index < steps.length - 1}
        <button class="minor" onclick={close}>Close</button>
      {/if}
      <button class="minor" onclick={back} disabled={index === 0}>Back</button>
      {#if index < steps.length - 1}
        <button class="primary next" onclick={next}>Next</button>
      {:else}
        <button class="primary done" onclick={close}>Done</button>
      {/if}
    </div>
  </div>
{/if}

<style>
  /* A hole round the part pointed at, the rest of the window dimmed. */
  .dim {
    --dim: rgba(0, 0, 0, 0.35);
    position: fixed;
    z-index: 1000;
    border: 2px solid var(--accent);
    border-radius: 8px;
    box-shadow: 0 0 0 100vmax var(--dim);
    pointer-events: none;
    transition:
      left 0.2s,
      top 0.2s,
      width 0.2s,
      height 0.2s;
  }
  .dim.whole {
    inset: 0;
    border: 0;
    border-radius: 0;
    box-shadow: none;
    background: var(--dim);
  }
  @media (prefers-color-scheme: dark) {
    .dim {
      --dim: rgba(0, 0, 0, 0.55);
    }
  }
  .balloon {
    position: fixed;
    z-index: 1001;
    box-sizing: border-box;
    width: min(340px, calc(100vw - 16px));
    padding: 14px 16px 12px;
    border: 1px solid var(--border);
    border-radius: 10px;
    background: var(--bg);
    box-shadow: 0 8px 28px rgba(0, 0, 0, 0.3);
  }
  .balloon:focus {
    outline: none;
  }
  /* The arrow: a turned square half under the balloon's edge. */
  .balloon:not(.centre)::before {
    content: "";
    position: absolute;
    width: 12px;
    height: 12px;
    background: var(--bg);
    border: 1px solid var(--border);
    transform: rotate(45deg);
  }
  .balloon.below::before {
    top: -7px;
    left: calc(var(--arrow) - 6px);
    border-right: 0;
    border-bottom: 0;
  }
  .balloon.above::before {
    bottom: -7px;
    left: calc(var(--arrow) - 6px);
    border-left: 0;
    border-top: 0;
  }
  .balloon.right::before {
    left: -7px;
    top: calc(var(--arrow) - 6px);
    border-right: 0;
    border-top: 0;
  }
  .balloon.left::before {
    right: -7px;
    top: calc(var(--arrow) - 6px);
    border-left: 0;
    border-bottom: 0;
  }
  h2 {
    margin: 0 0 6px;
    font-size: 15px;
  }
  p {
    margin: 0 0 12px;
    line-height: 1.45;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .count {
    flex: 1;
    color: var(--muted);
    font-size: 12px;
  }
  .row .primary {
    padding: 4px 14px;
  }
</style>
