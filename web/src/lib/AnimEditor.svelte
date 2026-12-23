<script lang="ts">
  import { OutsideText } from "./outsidetext";
  import { shownElement } from "./keys";
  // A CFAnim scene file (`.animation`, `.anim`): its `[Config]` settings as
  // a form, what starts it (map events and dialogue rules), and each scene
  // block as a timeline and a list of commands, with fields for each
  // command's parameters.
  import { tick } from "svelte";
  import { animRefs, type AnimRef, type ArchIndex } from "./api";
  import ScenePlayer from "./ScenePlayer.svelte";
  import TileField from "./TileField.svelte";
  import TilePicker from "./TilePicker.svelte";
  import type { Tile } from "./tilecoord";
  import {
    AnimFile,
    animProblems,
    COMMAND,
    COMMANDS,
    CONFIG_FIELDS,
    moveText,
    readBool,
    readMove,
    type AnimBlock,
    type AnimProblem,
    type CommandInfo,
    type ParamKind,
  } from "./animfile";
  import { formatRoute } from "./route";

  let {
    text,
    path,
    readonly = false,
    onchange,
    index = null,
  }: {
    text: string;
    /** The file's path (`maps/…`), to find what starts it. */
    path?: string;
    readonly?: boolean;
    onchange?: (text: string) => void;
    /** The arches, to draw the map a scene is played on. */
    index?: ArchIndex | null;
  } = $props();

  let file = $state.raw<AnimFile>(AnimFile.parse(""));
  let error = $state<string | null>(null);
  let refs = $state.raw<Record<string, AnimRef[]> | null>(null);
  void animRefs().then((r) => (refs = r));
  const uid = `anim-${Math.random().toString(36).slice(2, 8)}`;

  const outside = new OutsideText({
    parse: (t) => (file = AnimFile.parse(t)),
    onchange: () => onchange,
  });
  $effect(() => outside.sync(text));

  const starters = $derived(path && refs ? (refs[path] ?? []) : []);
  /**
   * The file's problems. Without a Scene to play, callers must name one:
   * when every known caller does, that is fine.
   */
  const problems = $derived(
    animProblems(file).filter(
      (p) =>
        !(
          p.line === null &&
          p.message.startsWith("No Scene to play") &&
          starters.length &&
          starters.every((r) => r.animation || r.from_script)
        ),
    ),
  );
  const problemsAt = (line: number | null) =>
    problems.filter((p) => p.line === line);
  const cls = (p: AnimProblem) => (p.level === "error" ? "error" : "warn");
  const config = $derived(file.config());
  const blocks = $derived(file.blocks());
  const unit = $derived(
    file.setting("time_representation") === "tick" ? "ticks" : "s",
  );
  const defaultScene = $derived(file.setting("animation"));
  /** The map the actor is on, when every map event that starts it agrees. */
  const actorMap = $derived.by(() => {
    const maps = new Set(
      starters.filter((r) => r.kind === "map").map((r) => r.file),
    );
    return maps.size === 1 ? [...maps][0]! : null;
  });

  /** The chosen scene, by its header line. */
  let chosen = $state<number | null>(null);
  const current = $derived(
    blocks.find((b) => b.head === chosen) ??
      (defaultScene ? file.find(defaultScene) : null) ??
      blocks[0] ??
      null,
  );

  let picker: TilePicker | undefined = $state();

  // ── Playing a scene on its map ───────────────────────────────────
  let playDialog: HTMLDialogElement | undefined = $state();
  let playing = $state.raw<AnimBlock | null>(null);
  /** What starts scene `b`: the callers that play it (or that a script
   * fires, naming any scene); all of them when none names it. */
  function startersOf(b: AnimBlock): AnimRef[] {
    const own = starters.filter((r) => {
      const scene = sceneOf(r);
      return r.from_script || (scene && file.find(scene)?.head === b.head);
    });
    return own.length ? own : starters;
  }

  function emit(next: AnimFile) {
    file = next;
    error = null;
    outside.emit(next.toText());
  }

  function attempt(make: () => AnimFile) {
    if (readonly) return;
    try {
      emit(make());
    } catch (e) {
      error = (e as Error).message;
    }
  }

  async function refocus(...labels: string[]) {
    await tick();
    for (const l of labels) {
      const el = shownElement(`[aria-label="${CSS.escape(l)}"]`);
      if (el && !(el as HTMLButtonElement).disabled) return el.focus();
    }
  }

  // ── Rows of a scene ──────────────────────────────────────────────

  type Row =
    | {
        kind: "move";
        line: number;
        time: string;
        delay: number;
        command: CommandInfo;
        params: string;
        start: number;
      }
    | { kind: "raw"; line: number; text: string };

  /** The lines of a block the editor shows: commands, and lines it cannot read. */
  function rowsOf(b: AnimBlock): Row[] {
    const out: Row[] = [];
    let t = 0;
    for (let i = b.head + 1; i < b.end; i++) {
      const l = file.lines[i]!.text;
      if (l.startsWith("#") || l.trim() === "") continue;
      const m = readMove(l);
      const c = m ? COMMAND.get(m.command) : undefined;
      if (m && c && /^[+-]?\d+$/.test(m.time) && m.delay >= 0) {
        t += m.delay;
        out.push({
          kind: "move",
          line: i,
          time: m.time,
          delay: m.delay,
          command: c,
          params: m.params,
          start: t,
        });
      } else out.push({ kind: "raw", line: i, text: l });
    }
    return out;
  }
  const rows = $derived(current ? rowsOf(current) : []);
  const moves = $derived(
    rows.filter((r): r is Extract<Row, { kind: "move" }> => r.kind === "move"),
  );
  const total = $derived(moves.at(-1)?.start ?? 0);

  const GROUPS: [CommandInfo["group"], string][] = [
    ["move", "Move"],
    ["speech", "Speak"],
    ["act", "Act"],
    ["state", "Change the actor"],
    ["other", "Turn (and unfinished commands)"],
  ];

  /** Parameters to start from when a command takes another kind. */
  function freshParams(kind: ParamKind, old: string, oldKind: ParamKind) {
    if (kind === oldKind) return old;
    if (
      (kind === "text" || kind === "object") &&
      (oldKind === "text" || oldKind === "object")
    )
      return old;
    return {
      none: "",
      text: "…",
      object: "",
      xy: "0 0",
      teleport: "0 0 /",
      bool: "yes",
      connection: "1",
    }[kind];
  }

  function setRow(line: number, time: string, command: string, params: string) {
    attempt(() => file.setLine(line, moveText({ time, command, params })));
  }

  function words(p: string, n: number): string[] {
    const w = p.trim().split(/\s+/);
    if (n === 3) {
      // x y and a map path that may hold spaces.
      const m = /^(\S*)\s*(\S*)\s*(.*)$/.exec(p.trim())!;
      return [m[1]!, m[2]!, m[3]!];
    }
    return Array.from({ length: n }, (_, k) => w[k] ?? "");
  }

  const NEW_COMMAND = moveText({ time: 1, command: "say", params: "…" });

  /** A new command at the end of the scene. */
  function addCommand() {
    if (!current) return;
    const b = current;
    attempt(() => file.insertMove(b, moves.length, NEW_COMMAND));
    void refocus(`Command ${rows.length + 1}`);
  }

  /** Swaps a row with the one above or below it. */
  function moveRow(k: number, by: -1 | 1) {
    const a = rows[k];
    const b = rows[k + by];
    if (!a || !b) return;
    attempt(() => file.swapLines(a.line, b.line));
    void refocus(
      `Move row ${k + 1 + by} ${by < 0 ? "up" : "down"}`,
      `Move row ${k + 1 + by} ${by < 0 ? "down" : "up"}`,
    );
  }

  // ── Scenes ───────────────────────────────────────────────────────

  let newScene = $state("");
  function addScene() {
    const name = newScene.trim();
    if (!name) return;
    attempt(() =>
      file.addBlock(name, moveText({ time: 0, command: "say", params: "…" })),
    );
    const added = file.blocks().at(-1);
    if (added?.name === name) {
      chosen = added.head;
      newScene = "";
      void refocus("Scene name");
    }
  }

  function renameScene(b: AnimBlock, name: string) {
    const old = b.name;
    attempt(() => {
      let f = file.renameBlock(b, name.trim());
      // Keep the default pointing at it.
      if (f.setting("animation") === old)
        f = f.setSetting("animation", name.trim());
      return f;
    });
  }

  function sceneOf(r: AnimRef): string | undefined {
    return r.animation ?? defaultScene;
  }

  function refHref(r: AnimRef): string {
    const m = r.kind === "map" ? /^(\d+), (\d+)$/.exec(r.at) : null;
    return formatRoute(
      m
        ? { kind: "file", path: r.file, tile: { x: +m[1]!, y: +m[2]! } }
        : { kind: "file", path: r.file },
    );
  }
  /** The tile of a `moveto` or `teleport`, when both numbers are there. */
  const tileOf = (w: string[]): Tile | null =>
    /^\d+$/.test(w[0]!) && /^\d+$/.test(w[1]!)
      ? { x: +w[0]!, y: +w[1]! }
      : null;

  /**
   * The map a `moveto` (on the map of what starts the scene) or a
   * `teleport` (to the map it names) goes to; or why it is not known.
   */
  function mapOf(
    kind: ParamKind,
    teleportTo: string | undefined,
  ): { path: string } | string {
    if (kind === "teleport") {
      if (!teleportTo) return "Give the map first.";
      if (!teleportTo.startsWith("/"))
        return "The map must be a path from the top of the maps, such as /world/world_105_115.";
      return { path: `maps${teleportTo}` };
    }
    if (actorMap) return { path: actorMap };
    return starters.some((r) => r.kind === "map")
      ? "Map events on more than one map start this scene, so which map it walks on is not known."
      : "No map event starts this scene, so which map it walks on is not known.";
  }

  const GROUP_COLOUR: Record<CommandInfo["group"], string> = {
    move: "#2e86c1",
    speech: "#28b463",
    act: "#d68910",
    state: "#8e44ad",
    other: "#7f8c8d",
  };

  function summary(r: Extract<Row, { kind: "move" }>): string {
    return `${r.start} ${unit}: ${r.command.name}${r.params ? ` ${r.params}` : ""}`;
  }
</script>

<datalist id={`${uid}-victims`}>
  {#each CONFIG_FIELDS.find((f) => f.key === "victim")!.choices! as v (v)}
    <option value={v}></option>
  {/each}
</datalist>

{#if error}<p class="error" role="alert">{error}</p>{/if}
{#each problemsAt(null) as p, k (k)}<p class={cls(p)}>{p.message}</p>{/each}
{#each problems.filter((p) => p.line !== null && (!config || p.line < config.head)) as p, k (k)}
  <p class={cls(p)}>Line {p.line! + 1}: {p.message}</p>
{/each}

{#if config}
  <section class="settings" aria-label="Settings">
    <h3>Settings</h3>
    <div class="fields">
      {#each CONFIG_FIELDS as f (f.key)}
        {const v = $derived(file.setting(f.key))}
        {const line = $derived(
          file
            .settings()
            .filter((s) => s.key === f.key)
            .at(-1)?.line,
        )}
        <label class="field" title={f.about}>
          <span class="label">{f.label}</span>
          {#if f.kind === "bool"}
            <select
              value={v === undefined
                ? ""
                : readBool(v) === null
                  ? v
                  : readBool(v)
                    ? "yes"
                    : "no"}
              disabled={readonly}
              aria-label={f.label}
              onchange={(e) =>
                attempt(() =>
                  file.setSetting(f.key, e.currentTarget.value || null),
                )}
            >
              <option value="">({f.fallback})</option>
              <option value="yes">yes</option>
              <option value="no">no</option>
              {#if v !== undefined && readBool(v) === null}<option value={v}>
                  {v}
                </option>{/if}
            </select>
          {:else if f.kind === "choice"}
            <select
              value={v ?? ""}
              disabled={readonly}
              aria-label={f.label}
              onchange={(e) =>
                attempt(() =>
                  file.setSetting(f.key, e.currentTarget.value || null),
                )}
            >
              <option value="">({f.fallback})</option>
              {#each f.choices! as c (c)}<option value={c}>{c}</option>{/each}
              {#if v !== undefined && !f.choices!.includes(v)}<option value={v}>
                  {v}
                </option>{/if}
            </select>
          {:else if f.kind === "scene"}
            <select
              value={v ?? ""}
              disabled={readonly}
              aria-label={f.label}
              onchange={(e) =>
                attempt(() =>
                  file.setSetting(f.key, e.currentTarget.value || null),
                )}
            >
              <option value="">(none: callers name one)</option>
              {#each blocks as b (b.head)}<option value={b.name}>
                  {b.name}
                </option>{/each}
              {#if v !== undefined && !blocks.some((b) => b.name === v)}<option
                  value={v}
                >
                  {v}
                </option>{/if}
            </select>
          {:else}
            <input
              value={v ?? ""}
              aria-label={f.label}
              list={f.kind === "victim" ? `${uid}-victims` : undefined}
              {readonly}
              onchange={(e) =>
                attempt(() => file.setSetting(f.key, e.currentTarget.value))}
            />
          {/if}
        </label>
        {#if line !== undefined}
          {#each problemsAt(line) as p, k (k)}<p class={`${cls(p)} small full`}>
              {p.message}
            </p>{/each}
        {/if}
      {/each}
    </div>
    {#each problems.filter((p) => config && p.line !== null && p.line > config.head && p.line < config.end && !file
          .settings()
          .some((s) => s.line === p.line && CONFIG_FIELDS.some((f) => f.key === s.key))) as p, k (k)}
      <p class={`${cls(p)} small`}>Line {p.line! + 1}: {p.message}</p>
    {/each}
  </section>
{/if}

<section aria-label="Started by">
  <h3>Started by</h3>
  {#if refs === null}
    <p class="small muted">
      What starts this scene is not known (an older server).
    </p>
  {:else if !starters.length}
    <p class="small muted">
      Nothing found starts it (a Python script may, through an event).
    </p>
  {:else}
    <ul class="refs" aria-label="What starts this scene">
      {#each starters as r, k (k)}
        {const scene = $derived(sceneOf(r))}
        <li>
          <span class="badge">{r.kind}</span>
          <a href={refHref(r)} title={r.file}>
            {r.file.replace(/^maps\//, "")}, {r.kind === "map"
              ? `tile ${r.at}`
              : r.at}
          </a>: {r.what},
          {#if r.from_script}
            <span class="muted">
              with the scene a script names when it fires the event
            </span>
          {:else if scene === undefined}
            <span class="error">
              naming no scene, with no Scene to play set
            </span>
          {:else if !file.find(scene)}
            <span class="error">playing {scene}, which is not here</span>
          {:else}
            playing
            <button
              class="link"
              onclick={() => (chosen = file.find(scene)!.head)}
            >
              {file.find(scene)!.name}
            </button>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>

<div class="layout">
  <nav class="side" aria-label="Scenes in this file">
    <h3>Scenes</h3>
    <ul class="list">
      {#each blocks as b (b.head)}
        {const bad = $derived(
          problems.filter(
            (p) => p.line !== null && p.line >= b.head && p.line < b.end,
          ),
        )}
        <li>
          <button
            class={["pick", { current: current?.head === b.head }]}
            aria-current={current?.head === b.head ? "true" : undefined}
            onclick={() => (chosen = b.head)}
          >
            <span>{b.name}</span>
            {#if b.name === defaultScene}<span class="small muted">
                default
              </span>{/if}
            {#if bad.some((p) => p.level === "error")}<span
                class="error small"
                title={bad.map((p) => p.message).join("\n")}
              >
                ●
              </span>{:else if bad.length}<span
                class="warn small"
                title={bad.map((p) => p.message).join("\n")}
              >
                ●
              </span>{/if}
          </button>
        </li>
      {/each}
    </ul>
    {#if !readonly && config}
      <form
        class="add"
        onsubmit={(e) => {
          e.preventDefault();
          addScene();
        }}
      >
        <input
          bind:value={newScene}
          placeholder="new scene"
          aria-label="New scene name"
        />
        <button type="submit" disabled={!newScene.trim()}>Add a scene</button>
      </form>
    {/if}
  </nav>

  {#if current}
    {const b = $derived(current)}
    {const k0 = $derived(blocks.findIndex((x) => x.head === b.head))}
    <section class="scene" aria-label={`Scene ${b.name}`}>
      <div class="head">
        <label class="field grow">
          <span
            class="label"
            title="Callers name the scene to play by this name."
          >
            Scene
          </span>
          <input
            value={b.name}
            aria-label="Scene name"
            {readonly}
            onchange={(e) => renameScene(b, e.currentTarget.value)}
          />
        </label>
        {#if !readonly}
          <button
            class="glyph"
            title="Earlier in the file"
            aria-label="Move scene up"
            disabled={k0 === 0}
            onclick={() => attempt(() => file.moveBlock(b, -1))}
          >
            ↑
          </button>
          <button
            class="glyph"
            title="Later in the file"
            aria-label="Move scene down"
            disabled={k0 === blocks.length - 1}
            onclick={() => attempt(() => file.moveBlock(b, 1))}
          >
            ↓
          </button>
          <button
            class="glyph"
            title="Remove this scene"
            aria-label={`Remove scene ${b.name}`}
            onclick={() => {
              attempt(() => file.removeBlock(b));
              chosen = null;
              void refocus("New scene name");
            }}
          >
            ✕
          </button>
        {/if}
      </div>
      {#if moves.length && starters.length}
        <button
          class="minor play"
          onclick={() => {
            playing = b;
            playDialog?.showModal();
          }}
        >
          Play on the map…
        </button>
      {/if}
      {#each problemsAt(b.head) as p, k (k)}<p class={`${cls(p)} small`}>
          {p.message}
        </p>{/each}

      {#if moves.length}
        <div
          class="timeline"
          role="group"
          aria-label={`Timeline of ${b.name}: ${total} ${unit}`}
        >
          {#each moves as r (r.line)}
            <button
              class="seg"
              style:flex-grow={Math.max(r.delay, 0.25)}
              style:--c={GROUP_COLOUR[r.command.group]}
              title={summary(r)}
              aria-label={`At ${summary(r)}`}
              onclick={() => refocus(`Command ${rows.indexOf(r) + 1}`)}
            >
              <span class="dot"></span>
            </button>
          {/each}
        </div>
        <p class="small muted">
          {total}
          {unit} of delays{moves.some((r) => r.command.name === "moveto")
            ? ", and more while moveto walks (one delay per tile)"
            : ""}.
          <span class="legend">
            {#each GROUPS as [g, label] (g)}<span>
                <i style:background={GROUP_COLOUR[g]}></i>{label}
              </span>{/each}
          </span>
        </p>
      {/if}

      <ol class="rows">
        {#each rows as r, k (r.line)}
          <li class="row" aria-label={`Row ${k + 1}`}>
            {#if r.kind === "move"}
              {const c = $derived(r.command)}
              <span
                class="start small muted"
                title="When it starts, from the start of the scene"
              >
                {r.start}
                {unit}
              </span>
              <label class="field" title={`Wait this long (${unit}) before it`}>
                <span class="label">after</span>
                <input
                  class="num"
                  value={r.time}
                  inputmode="numeric"
                  aria-label={`Delay of row ${k + 1}`}
                  {readonly}
                  onchange={(e) => {
                    const v = e.currentTarget.value.trim();
                    if (!/^\d+$/.test(v)) {
                      error = "A delay is a whole number, 0 or more.";
                      e.currentTarget.value = r.time;
                      return;
                    }
                    setRow(r.line, v, c.name, r.params);
                  }}
                />
              </label>
              <select
                class="cmd"
                value={c.name}
                title={c.about}
                aria-label={`Command ${k + 1}`}
                disabled={readonly}
                onchange={(e) => {
                  const n = COMMAND.get(e.currentTarget.value)!;
                  setRow(
                    r.line,
                    r.time,
                    n.name,
                    freshParams(n.params, r.params, c.params),
                  );
                }}
              >
                {#each GROUPS as [g, label] (g)}
                  <optgroup {label}>
                    {#each COMMANDS.filter((x) => x.group === g) as x (x.name)}
                      <option value={x.name}>{x.name}</option>
                    {/each}
                  </optgroup>
                {/each}
              </select>
              {#if c.params === "text"}
                <textarea
                  class="text"
                  rows={Math.min(
                    8,
                    Math.max(1, Math.ceil(r.params.length / 80)),
                  )}
                  value={r.params}
                  placeholder="what is said"
                  aria-label={`Text of row ${k + 1}`}
                  {readonly}
                  onkeydown={(e) => {
                    // A command is one line: Enter commits.
                    if (e.key === "Enter") {
                      e.preventDefault();
                      e.currentTarget.blur();
                    }
                  }}
                  onchange={(e) =>
                    setRow(
                      r.line,
                      r.time,
                      c.name,
                      e.currentTarget.value.replace(/\s*[\r\n]+\s*/g, " "),
                    )}></textarea>
              {:else if c.params === "object"}
                <input
                  class="grow"
                  value={r.params}
                  placeholder="the object's name"
                  aria-label={`Object of row ${k + 1}`}
                  {readonly}
                  onchange={(e) =>
                    setRow(r.line, r.time, c.name, e.currentTarget.value)}
                />
              {:else if c.params === "xy" || c.params === "teleport"}
                {const w = $derived(words(r.params, c.params === "xy" ? 2 : 3))}
                {const on = $derived(mapOf(c.params, w[2]))}
                <span class="tile">
                  <TileField
                    value={tileOf(w)}
                    label={`Destination of row ${k + 1}`}
                    about={c.params === "xy"
                      ? `Where the actor walks to${actorMap ? `, on ${actorMap}` : ""}`
                      : "Where the actor is teleported to, on the map after it"}
                    placeholder="x, y"
                    range={[0, 32767]}
                    {readonly}
                    locate={typeof on === "string"
                      ? on
                      : () => {
                          location.hash = formatRoute({
                            kind: "file",
                            path: on.path,
                            tile: tileOf(w) ?? undefined,
                          });
                        }}
                    pick={typeof on === "string"
                      ? on
                      : () =>
                          picker?.open({
                            path: on.path,
                            value: tileOf(w),
                            label: `Destination of row ${k + 1}`,
                            onpick: (t) => {
                              setRow(
                                r.line,
                                r.time,
                                c.name,
                                [t.x, t.y, ...w.slice(2)].join(" "),
                              );
                              void refocus(`Destination of row ${k + 1}`);
                            },
                          })}
                    onset={(t) => {
                      if (!t) {
                        error = `A ${c.name} needs a tile to go to.`;
                        return;
                      }
                      setRow(
                        r.line,
                        r.time,
                        c.name,
                        [t.x, t.y, ...w.slice(2)].join(" "),
                      );
                    }}
                    onerror={(m) => (error = m)}
                  />
                </span>
                {#if c.params === "teleport"}
                  <input
                    class="grow"
                    value={w[2]}
                    placeholder="/path/to/map"
                    aria-label={`Map of row ${k + 1}`}
                    {readonly}
                    onchange={(e) =>
                      setRow(
                        r.line,
                        r.time,
                        c.name,
                        `${w[0]} ${w[1]} ${e.currentTarget.value.trim()}`,
                      )}
                  />
                {/if}
              {:else if c.params === "bool"}
                <select
                  value={readBool(r.params) === null
                    ? r.params
                    : readBool(r.params)
                      ? "yes"
                      : "no"}
                  aria-label={`Value of row ${k + 1}`}
                  disabled={readonly}
                  onchange={(e) =>
                    setRow(r.line, r.time, c.name, e.currentTarget.value)}
                >
                  <option value="yes">yes</option>
                  <option value="no">no</option>
                  {#if readBool(r.params) === null}<option value={r.params}>
                      {r.params || "(nothing)"}
                    </option>{/if}
                </select>
              {:else if c.params === "connection"}
                <label class="field">
                  <span class="label">connection</span>
                  <input
                    class="num"
                    value={r.params}
                    inputmode="numeric"
                    aria-label={`Connection of row ${k + 1}`}
                    {readonly}
                    onchange={(e) =>
                      setRow(r.line, r.time, c.name, e.currentTarget.value)}
                  />
                </label>
                {#if actorMap}<span class="small muted" title={actorMap}>
                    on {actorMap.replace(/^maps\//, "")}
                  </span>{/if}
              {:else if r.params}
                <span class="small muted">{r.params}</span>
              {/if}
            {:else}
              <span
                class="start small error"
                title="The server cannot read this line"
              >
                ?
              </span>
              <input
                class="grow"
                value={r.text}
                aria-label={`Line of row ${k + 1}`}
                {readonly}
                onchange={(e) =>
                  attempt(() => file.setLine(r.line, e.currentTarget.value))}
              />
            {/if}
            {#if !readonly}
              <span class="actions">
                <button
                  class="glyph"
                  title="Up"
                  aria-label={`Move row ${k + 1} up`}
                  disabled={k === 0}
                  onclick={() => moveRow(k, -1)}
                >
                  ↑
                </button>
                <button
                  class="glyph"
                  title="Down"
                  aria-label={`Move row ${k + 1} down`}
                  disabled={k === rows.length - 1}
                  onclick={() => moveRow(k, 1)}
                >
                  ↓
                </button>
                <button
                  class="glyph"
                  title="Add a command after this one"
                  aria-label={`Add a command after row ${k + 1}`}
                  onclick={() => {
                    attempt(() => file.insertLines(r.line + 1, [NEW_COMMAND]));
                    void refocus(`Command ${k + 2}`);
                  }}
                >
                  +
                </button>
                <button
                  class="glyph"
                  title="Remove this row"
                  aria-label={`Remove row ${k + 1}`}
                  onclick={() => {
                    attempt(() => file.removeLines(r.line, r.line + 1));
                    void refocus(
                      `Remove row ${k + 1}`,
                      `Remove row ${k}`,
                      "Add a command",
                    );
                  }}
                >
                  ✕
                </button>
              </span>
            {/if}
            {#each problemsAt(r.line) as p, j (j)}<p
                class={`${cls(p)} small full`}
              >
                {p.message}
              </p>{/each}
          </li>
        {/each}
      </ol>
      {#if !readonly}
        <button aria-label="Add a command" onclick={addCommand}>
          Add a command
        </button>
      {/if}
    </section>
  {:else}
    <p class="muted">
      There are no scenes in this file{readonly || !config ? "" : "; add one"}.
    </p>
  {/if}
</div>

<TilePicker bind:this={picker} {index} />

<dialog
  bind:this={playDialog}
  class="play"
  aria-label={`Play scene ${playing?.name ?? ""} on the map`}
  onclose={() => (playing = null)}
>
  <div class="playbody">
    <h2>Play {playing?.name ?? ""} on the map</h2>
    {#if playing}
      <ScenePlayer
        {file}
        block={playing}
        starters={startersOf(playing)}
        {index}
      />
    {/if}
    <form method="dialog" class="closing">
      <button>Close</button>
    </form>
  </div>
</dialog>

<style>
  dialog.play {
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--panel);
    color: var(--text);
    width: min(1200px, calc(100vw - 32px));
    height: calc(100vh - 32px);
  }
  .playbody {
    height: 100%;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .playbody h2 {
    font-size: 16px;
    margin: 0;
  }
  .closing {
    display: flex;
    justify-content: flex-end;
  }
  .play.minor {
    align-self: flex-start;
  }
  h3 {
    margin: 10px 0 4px;
    font-size: 14px;
  }
  .fields {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 16px;
  }
  .field {
    display: flex;
    gap: 6px;
    align-items: center;
  }
  .label {
    font-size: 12px;
    color: var(--muted);
    cursor: help;
  }
  .full {
    flex-basis: 100%;
    margin: 0;
  }
  .layout {
    display: flex;
    gap: 12px;
    align-items: flex-start;
    margin-top: 6px;
  }
  .side {
    width: 200px;
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .pick {
    width: 100%;
    text-align: left;
    border: 1px solid transparent;
    border-radius: 4px;
    background: none;
    color: inherit;
    padding: 3px 6px;
    cursor: pointer;
    display: flex;
    gap: 6px;
    align-items: baseline;
  }
  .pick.current {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 10%, transparent);
  }
  .add {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .scene {
    flex: 1;
    min-width: 0;
  }
  .head {
    display: flex;
    gap: 6px;
    align-items: center;
    margin-bottom: 6px;
  }
  .grow {
    flex: 1;
    min-width: 8em;
  }
  .timeline {
    display: flex;
    height: 18px;
    border: 1px solid var(--border);
    border-radius: 4px;
    overflow: hidden;
  }
  .seg {
    flex-basis: 0;
    min-width: 6px;
    border: 0;
    padding: 0;
    margin: 0;
    background: color-mix(in srgb, var(--c) 25%, transparent);
    border-right: 1px solid var(--bg);
    position: relative;
    cursor: pointer;
  }
  .seg:hover,
  .seg:focus-visible {
    background: color-mix(in srgb, var(--c) 50%, transparent);
  }
  .dot {
    position: absolute;
    right: 0;
    top: 0;
    bottom: 0;
    width: 3px;
    background: var(--c);
  }
  .legend {
    margin-left: 8px;
    display: inline-flex;
    gap: 8px;
    flex-wrap: wrap;
  }
  .legend i {
    display: inline-block;
    width: 8px;
    height: 8px;
    border-radius: 2px;
    margin-right: 3px;
  }
  .rows {
    list-style: none;
    margin: 6px 0 8px;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 8px;
    align-items: center;
    border-bottom: 1px solid var(--border);
    padding-bottom: 4px;
  }
  .start {
    width: 4.5em;
    text-align: right;
  }
  .actions {
    margin-left: auto;
    display: flex;
    gap: 2px;
  }
  .refs {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 12px;
  }
  .badge {
    font-size: 11px;
    padding: 0 6px;
    border-radius: 8px;
    background: var(--border);
  }
  input.num {
    width: 4em;
  }
  .tile {
    width: 9em;
  }
  textarea.text {
    flex-basis: 100%;
    box-sizing: border-box;
    font: inherit;
    padding: 2px 4px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: inherit;
    resize: vertical;
  }
  select.cmd {
    width: 9.5em;
  }
  input,
  select {
    padding: 2px 4px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: inherit;
    font: inherit;
    min-width: 0;
  }
  .link {
    border: 0;
    background: none;
    cursor: pointer;
    color: var(--accent);
    padding: 0 3px;
    font: inherit;
  }
  .link:disabled {
    color: var(--muted);
    cursor: default;
  }
  .muted {
    color: var(--muted);
  }
  .small {
    font-size: 12px;
  }
  .warn {
    color: #b9770e;
  }
  .error {
    color: #c0392b;
  }
  p.error,
  p.warn {
    margin: 2px 0;
  }
</style>
