<script lang="ts">
  // A button that opens the map view's settings: zoom, floor smoothing,
  // exits, neighbouring maps, the minimap, the layers shown and the map
  // checks that run. While layers are hidden, a note beside it says so.
  // The checks are the user's, kept on the server, the same in the viewer
  // and the editor.
  import IconButton from "./IconButton.svelte";
  import { CHECKS } from "./checks";
  import { LAYER_NAMES, LAYERS, type Layer } from "./faces";
  import { hasLight } from "./light";
  import type { MapView } from "./api";
  import { checkOn, setCheck } from "./usersettings.svelte";
  import {
    viewSettings,
    ZOOM_MAX,
    ZOOM_MIN,
    type ViewKind,
  } from "./viewsettings.svelte";

  let {
    kind,
    map,
    neighbours = false,
    arches = true,
    changes,
    onstepchange,
    onsave,
  }: {
    /** The viewer's or the editor's settings. */
    kind: ViewKind;
    /** The map shown, so the light can say whether it is dark. */
    map?: MapView;
    /** Offer the neighbouring maps (for maps that join onto others). */
    neighbours?: boolean;
    /** Arch images are shown, so smoothing and exits apply. */
    arches?: boolean;
    /**
     * In the editor of a copy that started from a file in git: what has
     * changed since, said beside the button while the changes are shown
     * (empty while they are read). Without it, they are not offered.
     */
    changes?: string;
    /** Goes to the next or previous change, for the buttons beside it. */
    onstepchange?: (by: 1 | -1) => void;
    /** Saves the map as a picture, with its neighbours or not. */
    onsave?: (withNeighbours: boolean) => void;
  } = $props();

  // svelte-ignore state_referenced_locally
  const vs = viewSettings(kind);
  let open = $state(false);
  let root: HTMLElement | undefined = $state();
  let panel: HTMLElement | undefined = $state();
  /**
   * Where the panel sits in the window (it is `position: fixed`), and how
   * tall it may be: the room left on screen, so a long panel scrolls
   * inside instead of running off the bottom of the window.
   */
  let place = $state({ top: 0, left: 0, max: 0 });

  /**
   * Puts the panel under the button, kept inside the window. Fixed positioning keeps it out of the scrolling areas that
   * would otherwise clip it or hide it behind the file panel.
   */
  function position() {
    if (!root || !panel) return;
    const b = root.getBoundingClientRect();
    const w = panel.offsetWidth;
    const margin = 8;
    // Open rightwards from the button when there is room, so the panel
    // stays over the map; otherwise leftwards from its right edge.
    let left = b.left + w <= window.innerWidth - margin ? b.left : b.right - w;
    left = Math.max(margin, Math.min(left, window.innerWidth - w - margin));
    // Its whole height, even while it is limited and scrolls.
    const h = panel.scrollHeight;
    const below = window.innerHeight - margin - (b.bottom + 4);
    const above = b.top - 4 - margin;
    let top: number;
    let max: number;
    // Below the button when it fits there, or there is more room there;
    // otherwise upwards.
    if (h <= below || below >= above) {
      top = b.bottom + 4;
      max = below;
    } else {
      max = above;
      top = b.top - 4 - Math.min(h, above);
    }
    // A window too short for either: from the top, as tall as it is.
    if (max < 120) {
      top = margin;
      max = window.innerHeight - 2 * margin;
    }
    place = { top, left, max };
  }

  $effect(() => {
    if (!open || !panel) return;
    position();
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  });
  function toggle(l: Layer, shown: boolean) {
    vs.hidden = shown
      ? vs.hidden.filter((h) => h !== l)
      : LAYERS.filter((x) => x === l || vs.hidden.includes(x));
  }

  const id = `view-${Math.random().toString(36).slice(2, 8)}`;

  // Opening moves focus to the first setting, so the keyboard is there.
  $effect(() => {
    if (!open || !panel) return;
    panel.querySelector<HTMLElement>("input, select, button")?.focus();
  });

  /**
   * Tabbing out of the menu closes it. A click on a label's text focuses
   * the nearest focusable ancestor: the panel itself, which is focusable
   * for that reason, so it stays open.
   */
  function onfocusout(e: FocusEvent) {
    const to = e.relatedTarget;
    if (open && to instanceof Node && !root?.contains(to)) open = false;
  }

  // Close on a click elsewhere or Escape.
  $effect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (root && !root.contains(e.target as Node)) open = false;
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // Focus goes back to the View button if it was in the panel.
        const inside = panel?.contains(document.activeElement);
        open = false;
        e.stopPropagation();
        e.preventDefault();
        if (inside) root?.querySelector<HTMLElement>("button")?.focus();
      }
    };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", esc, true);
    return () => {
      window.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", esc, true);
    };
  });
</script>

<span class="menu" bind:this={root} {onfocusout}>
  <IconButton
    icon="view"
    label="View"
    hint="Zoom, floor smoothing, exits, neighbouring maps, minimap, layers and checks"
    expanded={open}
    onclick={() => (open = !open)}
  />
  {#if vs.hidden.length || !vs.showInvisible}
    <span class="hidden-note">
      Hidden: {[
        ...vs.hidden.map((l) => LAYER_NAMES[l].toLowerCase()),
        ...(vs.showInvisible ? [] : ["what players can't see"]),
      ].join(", ")}
      <button
        class="minor"
        onclick={() => {
          vs.hidden = [];
          vs.showInvisible = true;
        }}
      >
        Show all
      </button>
    </span>
  {/if}
  {#if changes !== undefined && vs.showChanges}
    <span class="hidden-note" role="status">
      {changes}
      {#if onstepchange}
        <button
          class="minor"
          title="Go to the previous changed tile"
          onclick={() => onstepchange(-1)}
        >
          Previous
        </button>
        <button
          class="minor"
          title="Go to the next changed tile"
          onclick={() => onstepchange(1)}
        >
          Next
        </button>
      {/if}
      <button class="minor" onclick={() => (vs.showChanges = false)}>
        Hide
      </button>
    </span>
  {/if}
  {#if open}
    <div
      class="panel"
      {id}
      role="group"
      aria-label="View settings"
      tabindex="-1"
      bind:this={panel}
      style:top="{place.top}px"
      style:left="{place.left}px"
      style:max-height={place.max ? `${place.max}px` : undefined}
    >
      <label title="Ctrl+wheel over the map also zooms">
        <span>Zoom</span>
        <input
          type="range"
          min={ZOOM_MIN}
          max={ZOOM_MAX}
          step="8"
          bind:value={vs.zoom}
        />
        <span class="pct">{Math.round((vs.zoom / 32) * 100)}%</span>
      </label>
      {#if arches}
        <label>
          <input type="checkbox" bind:checked={vs.smoothing} /> Smooth floors
        </label>
        <label
          title="Plays animated faces as the game does: each object at its own speed, facing its direction"
        >
          <input type="checkbox" bind:checked={vs.animate} /> Animate
        </label>
        <label
          title="Arrows show where exits lead on this map; rings mark exits to other maps"
        >
          <input type="checkbox" bind:checked={vs.showExits} /> Show exits
        </label>
        <label
          title="How monsters move while no player is near: green where they wander at random, violet lines where they pace or circle, a red square on monsters that never move, a dashed white frame on monsters that stay where they are until they see a player, a dashed orange frame where a generator puts what it makes"
        >
          <input type="checkbox" bind:checked={vs.showMovement} /> Monster movement
        </label>
        {#if vs.showMovement}
          <label
            class="sub"
            title={kind === "edit"
              ? "Only for the monsters and generators in the selection"
              : "Only for the monsters and generators on the tile clicked"}
          >
            <span>For</span>
            <select
              bind:value={vs.movementSelected}
              aria-label="Show the movement for"
            >
              <option value={false}>All monsters</option>
              <option value={true}>The selected ones</option>
            </select>
          </label>
          <p class="key" aria-label="What the colours mean">
            <span class="sw wander"></span> wanders
            <span class="sw paced"></span> paces or circles
            <span class="sw still"></span> never moves
            <span class="sw waits"></span> waits for a player
            <span class="sw spawn"></span> spawns
          </p>
        {/if}
      {/if}
      {#if neighbours}
        <label
          title="Show the edges of the maps this one joins onto; double-click one to go there"
        >
          <span>Neighbours</span>
          <select bind:value={vs.depth}>
            <option value={0}>Off</option>
            <option value={4}>4 tiles</option>
            <option value={8}>8 tiles</option>
            <option value={16}>16 tiles</option>
          </select>
        </label>
      {/if}
      <label
        title="A small picture of the whole map in the corner of the view, when the map does not fit; click or drag on it to move the view, drag it with the right button to move it (Shift+M)"
      >
        <input type="checkbox" bind:checked={vs.minimap} /> Minimap
      </label>
      <label title="Thin lines between the tiles of this map">
        <input type="checkbox" bind:checked={vs.grid} /> Grid
      </label>
      <label
        title="Shades each tile by how dark it is in the game, from the map's darkness and the lights on it"
      >
        <input type="checkbox" bind:checked={vs.showLight} /> Light and darkness
      </label>
      {#if vs.showLight && map && !hasLight(map)}
        <p class="note">This map is not dark: lights change nothing here.</p>
      {/if}
      {#if changes !== undefined}
        <label
          title="Mark the tiles that differ from the file the copy started from: green filled, red emptied, blue changed"
        >
          <input type="checkbox" bind:checked={vs.showChanges} /> Changes since the
          copy started
        </label>
      {/if}
      <fieldset>
        <legend>Layers shown</legend>
        {#each LAYERS as l (l)}
          <label>
            <input
              type="checkbox"
              checked={!vs.hidden.includes(l)}
              onchange={(e) => toggle(l, e.currentTarget.checked)}
            />
            {LAYER_NAMES[l]}
          </label>
        {/each}
        <label
          title="Objects with invisible set, such as dungeon_magic and other markers only the server uses"
        >
          <input type="checkbox" bind:checked={vs.showInvisible} />
          What players can't see
        </label>
      </fieldset>
      {#if onsave}
        <fieldset class="picture">
          <legend>Picture</legend>
          <p class="note">
            Drawn as shown here: {vs.hidden.length
              ? `without the ${vs.hidden.length === 1 ? "layer" : "layers"} turned off above`
              : "every layer"}, and {vs.showInvisible ? "with" : "without"} what players
            can't see.
          </p>
          <button
            title="Save the map as a PNG file, as shown here (the layers shown, what players can't see, smoothing), at the faces' own size"
            onclick={() => {
              open = false;
              onsave(false);
            }}
          >
            Save as PNG
          </button>
          {#if neighbours}
            <button
              title="Save the map and the whole of every map it joins onto as one PNG file"
              onclick={() => {
                open = false;
                onsave(true);
              }}
            >
              With the neighbours
            </button>
          {/if}
        </fieldset>
      {/if}
      <fieldset>
        <legend>Checks</legend>
        {#each CHECKS as c (c.id)}
          <label title={c.hint}>
            <input
              type="checkbox"
              title={c.hint}
              checked={checkOn(c.id)}
              onchange={(e) => setCheck(c.id, e.currentTarget.checked)}
            />
            {c.label}
          </label>
        {/each}
      </fieldset>
    </div>
  {/if}
</span>

<style>
  .menu {
    position: relative;
    display: inline-flex;
  }
  .panel {
    position: fixed;
    z-index: 25;
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 220px;
    /* max-height is the room on screen, padding and border included. */
    box-sizing: border-box;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--panel);
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.3);
    font-size: 13px;
  }
  .panel:focus {
    outline: none;
  }
  fieldset {
    border: 0;
    border-top: 1px solid var(--border);
    margin: 0;
    padding: 6px 0 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  legend {
    padding: 0;
    color: var(--muted, #888);
  }
  .hidden-note {
    margin-left: 6px;
    font-size: 12px;
    color: var(--muted, #888);
    white-space: nowrap;
  }
  label {
    display: flex;
    gap: 6px;
    align-items: center;
    white-space: nowrap;
  }
  input[type="range"] {
    flex: 1;
  }
  .sub {
    margin-left: 1.5em;
  }
  .key {
    margin: 0 0 0 1.5em;
    font-size: 0.85em;
    opacity: 0.85;
    line-height: 1.6;
  }
  .sw {
    display: inline-block;
    width: 0.8em;
    height: 0.8em;
    margin-left: 0.4em;
    vertical-align: middle;
    border-radius: 2px;
  }
  .sw.wander {
    background: rgba(90, 220, 110, 0.6);
  }
  .sw.paced {
    background: #c77dff;
  }
  .sw.still {
    background: #ff4d4d;
  }
  .sw.waits {
    border: 1.5px dashed #fff;
  }
  .sw.spawn {
    border: 1.5px dashed #ffb347;
  }
  .note {
    margin: 0 0 0 1.5em;
    font-size: 12px;
    color: var(--muted, #888);
  }
  .pct {
    min-width: 3em;
    text-align: right;
  }
</style>
