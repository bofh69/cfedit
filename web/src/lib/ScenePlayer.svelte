<script lang="ts">
  import { tileKey } from "./tilekey";
  // Plays a CFAnim scene on the map it runs on (animplay.ts): the actor
  // moves on the map as the scene goes, each command is listed as it runs,
  // and a timeline scrubs back and forth.
  import MapCanvas from "./MapCanvas.svelte";
  import {
    dialogueRefs,
    mapView,
    type AnimRef,
    type ArchIndex,
    type MapView,
    type ObjectView,
  } from "./api";
  import { COMMAND, readBool, type AnimBlock, type AnimFile } from "./animfile";
  import { blocksWalking, isAlive } from "./checks";
  import {
    play,
    stateAt,
    TICK_MS,
    type PlayMove,
    type PlayState,
  } from "./animplay";
  import { formatRoute } from "./route";

  let {
    file,
    block,
    starters,
    index,
  }: {
    file: AnimFile;
    block: AnimBlock;
    /** What starts it (`/anim-refs`). */
    starters: AnimRef[];
    index: ArchIndex | null;
  } = $props();

  /** A place the scene runs: a map and the tile of what starts it. */
  interface Where {
    map: string;
    x: number;
    y: number;
    label: string;
  }

  const xy = (at: string) => {
    const m = /^(\d+), (\d+)$/.exec(at);
    return m ? { x: +m[1]!, y: +m[2]! } : null;
  };

  let places = $state.raw<Where[]>([]);
  // Map events start it where they are; dialogue rules where the NPCs
  // that speak the dialogue stand.
  $effect(() => {
    const list = starters;
    let live = true;
    void (async () => {
      const out: Where[] = [];
      for (const r of list) {
        const t = r.kind === "map" ? xy(r.at) : null;
        if (t)
          out.push({
            map: r.file,
            ...t,
            label: `${r.file}, ${r.at}: ${r.what}`,
          });
      }
      if (list.some((r) => r.kind === "dialogue")) {
        const refs = (await dialogueRefs()) ?? {};
        for (const r of list.filter((r) => r.kind === "dialogue")) {
          for (const d of refs[r.file] ?? []) {
            const t = d.kind === "map" ? xy(d.at) : null;
            if (t)
              out.push({
                map: d.file,
                ...t,
                label: `${d.file}, ${d.at}: ${d.what}, ${r.at}`,
              });
          }
        }
      }
      const seen = new Set<string>();
      if (live)
        places = out.filter((w) => {
          const k = `${w.map} ${w.x} ${w.y}`;
          return !seen.has(k) && (seen.add(k), true);
        });
    })();
    return () => {
      live = false;
    };
  });

  let chosen = $state(0);
  const where = $derived(places[chosen] ?? places[0] ?? null);

  // ── The maps ────────────────────────────────────────────────────

  const maps = new Map<string, Promise<MapView>>();
  /** A map by its path in the maps (`/a/b`) or in the repository. */
  function load(p: string): Promise<MapView> {
    const full = p.startsWith("maps/")
      ? p
      : `maps${p.startsWith("/") ? "" : "/"}${p}`;
    let m = maps.get(full);
    if (!m) {
      m = mapView(full);
      maps.set(full, m);
    }
    return m;
  }

  let startMap = $state.raw<MapView | null>(null);
  let error = $state<string | null>(null);
  $effect(() => {
    const w = where;
    startMap = null;
    error = null;
    if (!w) return;
    let live = true;
    load(w.map)
      .then((m) => live && (startMap = m))
      .catch((e: Error) => live && (error = `${w.map}: ${e.message}`));
    return () => {
      live = false;
    };
  });

  // ── Who acts ────────────────────────────────────────────────────

  const victimtype = $derived(file.setting("victimtype") ?? "player");
  const victim = $derived(file.setting("victim") ?? "");
  const attr = (o: ObjectView, k: string) =>
    o.attrs.find(([key]) => key === k)?.[1];
  const nameOf = (o: ObjectView) => attr(o, "name") ?? o.arch;

  /** The object that acts, when it is on the map; null for a player. */
  const actor = $derived.by((): ObjectView | null => {
    const m = startMap;
    const w = where;
    if (!m || !w) return null;
    if (victimtype === "byname")
      return m.objects.find((o) => nameOf(o) === victim) ?? null;
    if (victim !== "who" && victim !== "who_owner") return null;
    const here = m.objects.filter((o) => o.x === w.x && o.y === w.y);
    // What holds the event (for a dialogue, the NPC that speaks it), else
    // the top living thing there.
    const holds = here.filter((o) =>
      (o.inventory ?? []).some((e) => e.arch.startsWith("event_")),
    );
    const alive = here.filter((o) => isAlive(o, index));
    return holds.at(-1) ?? alive.at(-1) ?? here.at(-1) ?? null;
  });
  const start = $derived.by((): PlayState | null => {
    const w = where;
    if (!w) return null;
    const a = actor;
    return {
      map: null,
      x: a ? a.x : w.x,
      y: a ? a.y : w.y,
      facing: 0,
      invisible: false,
      ghost: null,
    };
  });
  const actorName = $derived(
    actor
      ? nameOf(actor)
      : victim === "activator" || victim === "activator_owner"
        ? "the player who set it off"
        : victimtype === "byname"
          ? `${victim} (not on the map)`
          : "the actor",
  );

  // ── Playing ─────────────────────────────────────────────────────

  /** The commands, as the plugin reads the block, and the command it
   * does not know, which ends the block there. */
  const read = $derived.by(() => {
    const allowed = readBool(file.setting("errors_allowed") ?? "n") === true;
    const out: PlayMove[] = [];
    for (const m of file.moves(block)) {
      if (m.delay < 0) continue;
      if (!COMMAND.has(m.command)) {
        if (allowed) continue;
        return { moves: out, unknown: m.command };
      }
      out.push(m);
    }
    return { moves: out, unknown: null };
  });
  const moves = $derived(read.moves);
  const ticks = $derived(file.setting("time_representation") === "tick");

  const played = $derived.by(() => {
    const m = startMap;
    const s = start;
    if (!m || !s) return null;
    const a = actor;
    const blocked = new Set<string>();
    for (const o of m.objects)
      if (o !== a && blocksWalking(o, index)) blocked.add(tileKey(o.x, o.y));
    return play(moves, {
      ticks,
      start: s,
      width: m.width,
      height: m.height,
      blocked: (x, y) => blocked.has(tileKey(x, y)),
    });
  });

  let time = $state(0);
  let playing = $state(false);
  $effect(() => {
    void played;
    time = 0;
    playing = false;
  });
  $effect(() => {
    if (!playing || !played) return;
    let last = performance.now();
    let frame = 0;
    const go = (now: number) => {
      time = Math.min(played.length, time + (now - last));
      last = now;
      if (time >= played.length) playing = false;
      else frame = requestAnimationFrame(go);
    };
    frame = requestAnimationFrame(go);
    return () => cancelAnimationFrame(frame);
  });

  const scene = $derived(played && start ? stateAt(played, start, time) : null);
  const done = $derived(played ? played.steps.filter((s) => s.at <= time) : []);
  const lastText = $derived(done.findLast((s) => s.text)?.text ?? null);

  /** The map shown: the one the actor is on. */
  let shownMap = $state.raw<MapView | null>(null);
  $effect(() => {
    const s = scene;
    const m = startMap;
    if (!s || !m) return;
    if (s.map === null) {
      shownMap = m;
      return;
    }
    let live = true;
    load(s.map)
      .then((v) => live && (shownMap = v))
      .catch((e: Error) => live && (error = `${s.map}: ${e.message}`));
    return () => {
      live = false;
    };
  });
  const onStart = $derived(shownMap === startMap);

  /** The map as it is at `time`: the actor where it stands now. */
  const view = $derived.by((): MapView | null => {
    const m = shownMap;
    const s = scene;
    if (!m || !s) return null;
    const a = actor;
    if (!onStart || !a) return m;
    const objects: ObjectView[] = [];
    for (const o of m.objects) {
      if (o !== a) objects.push(o);
      else {
        if (s.ghost && s.ghost.map === null)
          objects.push({ ...o, x: s.ghost.x, y: s.ghost.y });
        if (!s.invisible && s.map === null)
          objects.push({ ...o, x: s.x, y: s.y });
      }
    }
    return { ...m, objects };
  });

  const fmt = (ms: number) => `${(ms / 1000).toFixed(ms % 1000 ? 2 : 0)} s`;

  function toggle() {
    if (!played) return;
    if (time >= played.length) time = 0;
    playing = !playing;
  }
</script>

<div class="player">
  {#if !places.length}
    <p class="muted small">
      Nothing found starts this scene on a map, so there is no map to play it
      on.
    </p>
  {:else}
    <label class="field">
      <span class="label">Where</span>
      <select
        bind:value={chosen}
        aria-label="Where the scene runs"
        disabled={places.length < 2}
      >
        {#each places as w, k (k)}<option value={k}>{w.label}</option>{/each}
      </select>
    </label>
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#if where && view && played && scene}
    <p class="small muted">
      {actorName} acts it, from {start!.x}, {start!.y} on
      <a href={formatRoute({ kind: "file", path: where.map })}>
        {where.map}
      </a>{#if !onStart}; now on {scene.map}{/if}. Monsters and the rest of the
      map stand still.
    </p>
    <div class="stage">
      <div class="map">
        <MapCanvas
          map={view}
          {index}
          path={onStart ? where.map : undefined}
          heading={false}
          inspector={false}
          fill
          overlay={[{ x: scene.x, y: scene.y, colour: "#ffd24a" }]}
          keyTile={{ x: scene.x, y: scene.y }}
          label={`Map ${where.map} as the scene plays: ${actorName} is at ${scene.x}, ${scene.y}.`}
        />
        {#if lastText}
          <p class="said" role="status">
            {#if lastText.kind === "say"}<strong>{actorName} says:</strong>
            {:else}<strong>Message:</strong>{/if}
            {lastText.text}
          </p>
        {/if}
      </div>
      <ol class="steps" aria-label="What the scene does">
        {#each played.steps as s, k (k)}
          <li
            class={{ past: s.at <= time }}
            aria-current={done.at(-1) === s ? "step" : undefined}
          >
            <button
              class="link"
              onclick={() => ((time = s.at), (playing = false))}
            >
              {fmt(s.at)}
            </button>
            <code>{s.command}</code>
            {s.what}{#if s.text}: “{s.text.text}”{/if}
          </li>
        {/each}
      </ol>
    </div>
    <div class="controls">
      <button onclick={toggle} aria-label={playing ? "Pause" : "Play"}>
        {playing ? "Pause" : "Play"}
      </button>
      <input
        type="range"
        min="0"
        max={played.length}
        step={TICK_MS}
        value={time}
        aria-label="Time"
        aria-valuetext={fmt(time)}
        oninput={(e) => {
          playing = false;
          time = Number(e.currentTarget.value);
        }}
      />
      <span class="small">{fmt(time)} of {fmt(played.length)}</span>
    </div>
    {#if played.cut}<p class="warn small">{played.cut}</p>{/if}
    {#if read.unknown}<p class="warn small">
        The scene ends before “{read.unknown}”, a command the plugin does not
        know.
      </p>{/if}
    <p class="small muted">
      Played as the server's Animator plugin times it, a tick every
      {TICK_MS} ms; walks take a shortest way round what blocks them, which may not
      be the one the server picks.
    </p>
  {:else if where && !error}
    <p class="muted">Loading {where.map}…</p>
  {/if}
</div>

<style>
  .player {
    display: flex;
    flex-direction: column;
    gap: 8px;
    flex: 1;
    min-height: 0;
  }
  .stage {
    display: flex;
    gap: 12px;
    flex: 1;
    min-height: 0;
  }
  .map {
    flex: 2 1 0;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .steps {
    flex: 1 1 0;
    min-width: 14em;
    overflow: auto;
    margin: 0;
    padding-left: 1.5em;
    font-size: 13px;
  }
  .steps li {
    opacity: 0.6;
  }
  .steps li.past {
    opacity: 1;
  }
  .steps li[aria-current] {
    background: var(--hover, rgba(255, 210, 74, 0.15));
  }
  .said {
    margin: 0;
    padding: 4px 8px;
    border-left: 3px solid #ffd24a;
  }
  .controls {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .controls input {
    flex: 1;
  }
  .field {
    display: flex;
    gap: 8px;
    align-items: center;
  }
  .field select {
    flex: 1;
    min-width: 0;
  }
</style>
