<script lang="ts">
  import { inDialog, inField, listKeys, onButton, tableKeys } from "./keys";
  import ArchEditor from "./ArchEditor.svelte";
  import FaceEditor from "./FaceEditor.svelte";
  import TreasureEditor from "./TreasureEditor.svelte";
  import DialogueEditor from "./DialogueEditor.svelte";
  import QuestEditor from "./QuestEditor.svelte";
  import AnimEditor from "./AnimEditor.svelte";
  import { isAnimFile } from "./animfile";
  import LicenseEditor from "./LicenseEditor.svelte";
  import LicenceNote from "./LicenceNote.svelte";
  import { isLicenceFile } from "./licensefile";
  import MapCanvas from "./MapCanvas.svelte";
  import MapProperties from "./MapProperties.svelte";
  import PaneTab from "./PaneTab.svelte";
  import { MapDocument, type MapObject } from "./mapdoc";
  import { panes } from "./panes.svelte";
  import { untrack } from "svelte";
  import BookmarkButton from "./BookmarkButton.svelte";
  import { isTiled } from "./neighbours";
  import { noteOpened } from "./bookmarks.svelte";
  import DiffView from "./DiffView.svelte";
  import DuplicateDialog from "./DuplicateDialog.svelte";
  import {
    contentUrl,
    fileHistory,
    fileText,
    mapView,
    startCopy,
    listCopies,
    type ArchIndex,
    type HistoryEntry,
    type MapView,
    type ObjectView,
  } from "./api";
  import { myPermissions } from "./admin";
  import { formatRoute, go, goToFile, type Diff } from "./route";
  import { useShortcuts } from "./shortcuts.svelte";
  import { useCommands } from "./commands.svelte";
  import { typedTile } from "./palette";
  import { marksOf, summaryOf, toneOf, useChecks } from "./checks.svelte";
  import MapOverview from "./MapOverview.svelte";
  import { exits } from "./overview";
  import { tabContext } from "./tabs.svelte";
  import { holdDestination } from "./destination.svelte";
  import { destinationLabel } from "./exitlink";

  let {
    path,
    at,
    tile,
    diff,
    index,
  }: {
    path: string;
    /** The commit to show the file at; the branch head when missing. */
    at?: string;
    /** A tile to point out on a map. */
    tile?: { x: number; y: number };
    /** Two versions to show the changes between. */
    diff?: Diff;
    index: ArchIndex | null;
  } = $props();
  const inTab = tabContext();

  // A map looked at (its current version) counts as opened lately.
  $effect(() => {
    if (shown && !loading && shown.kind === "map" && !at && inTab.active()) {
      const p = path;
      untrack(() => noteOpened(p));
    }
  });

  type Shown =
    | { kind: "map"; map: MapView; text: string }
    | { kind: "arch"; text: string }
    | { kind: "face"; text: string }
    | { kind: "treasure"; text: string }
    | { kind: "dialogue"; text: string }
    | { kind: "quest"; text: string }
    | { kind: "scene"; text: string }
    | { kind: "licence"; text: string }
    | { kind: "text"; text: string }
    | { kind: "image" };

  // Raw: the file is replaced whole, never changed in place, and a deep
  // proxy over every object of a big map makes reading it slow.
  let shown = $state.raw<Shown | null>(null);
  let history = $state<HistoryEntry[]>([]);
  let error = $state<string | null>(null);
  let starting = $state(false);
  /** The "Copy to a new file" dialog is open. */
  let duplicating = $state(false);
  /** The history entry being viewed, when looking at an old version. */
  const viewing = $derived(
    at ? history.find((h) => h.commit.startsWith(at)) : undefined,
  );

  /** How many history entries were asked for; fewer came: that is all. */
  let historyLimit = $state(20);
  const historyComplete = $derived(history.length < historyLimit);
  $effect(() => {
    void path;
    historyLimit = 20;
    history = [];
  });

  // The history only depends on the path, not on the version shown.
  $effect(() => {
    const p = path;
    const limit = historyLimit;
    let cancelled = false;
    fileHistory(p, limit)
      .then((h) => !cancelled && (history = h))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  });

  /**
   * Which file and version `shown` holds. The old file stays in `shown`
   * until the next one has loaded: clearing it first would leave the map
   * view, still being torn down, reading a map that is gone.
   */
  let shownKey = $state<string | null>(null);
  const key = $derived(`${path}@${at ?? ""}`);
  const loading = $derived(shownKey !== key);
  /** Maps, arches, faces, treasure lists, dialogues, quests, scenes and licences have a Source tab: other files are shown as text. */
  const hasSource = $derived(
    !loading &&
      (shown?.kind === "map" ||
        shown?.kind === "arch" ||
        shown?.kind === "face" ||
        shown?.kind === "treasure" ||
        shown?.kind === "dialogue" ||
        shown?.kind === "quest" ||
        shown?.kind === "scene" ||
        shown?.kind === "licence"),
  );
  // Changes asked for are shown in the History tab, brought to the front
  // once this file's tab is.
  $effect(() => {
    if (diff && inTab.active())
      untrack(() => panes.reveal("bottom", "history"));
  });

  /** The map file's own objects, by the server's views of them (in the
   * same order), for the inspector to show all of each. */
  /** The shown map's file, parsed; null if it cannot be. */
  const mapDoc = $derived.by(() => {
    if (shown?.kind !== "map") return null;
    try {
      return MapDocument.parse(shown.text);
    } catch {
      return null;
    }
  });
  const objectsOf = $derived.by(() => {
    const byView = new Map<ObjectView, MapObject>();
    if (shown?.kind !== "map" || !mapDoc) return byView;
    try {
      const objects = mapDoc.objects();
      if (objects.length === shown.map.objects.length)
        shown.map.objects.forEach((v, i) => byView.set(v, objects[i]!));
    } catch {
      // Shown from the views alone.
    }
    return byView;
  });

  /** The two versions picked to compare, as commits. */
  let pickFrom = $state<string | null>(null);
  let pickTo = $state<string | null>(null);
  // Follow the diff shown, else the last change.
  $effect(() => {
    const d = diff;
    const h = history;
    const find = (c: string | undefined) =>
      c ? (h.find((e) => e.commit.startsWith(c))?.commit ?? null) : null;
    pickTo = find(d?.to) ?? h[0]?.commit ?? null;
    pickFrom = d ? find(d.from) : (h[1]?.commit ?? null);
  });
  /** Whether two commit ids, either maybe shortened, are the same. */
  function same(a: string, b: string): boolean {
    return a.length < b.length ? b.startsWith(a) : a.startsWith(b);
  }
  function sameDiff(a: Diff, b: Diff): boolean {
    return (
      same(a.to, b.to) &&
      (a.from && b.from ? same(a.from, b.from) : !a.from && !b.from)
    );
  }
  /** The changes made by history entry `i`: from the entry before it. */
  function changesOf(i: number): Diff | null {
    const h = history[i]!;
    const before = history[i + 1];
    if (before) return { from: before.commit, to: h.commit };
    // The oldest known entry: from nothing, if it added the file.
    return historyComplete ? { to: h.commit } : null;
  }
  function showDiff(d: Diff) {
    go({ kind: "file", path, at, diff: d });
  }
  /** From the changes: point out a tile in the newer version. */
  function showTile(t: { x: number; y: number }) {
    if (!diff) return;
    const head = history[0]?.commit;
    const toIsHead = !!head && same(head, diff.to);
    const shownIsTo = at ? same(at, diff.to) : toIsHead;
    // The map is above the changes: bring it into view.
    document
      .querySelector(".shown")
      ?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    if (shownIsTo && viewer) viewer.inspect(t);
    else {
      go({
        kind: "file",
        path,
        at: toIsHead ? undefined : diff.to,
        tile: t,
        diff,
      });
    }
  }

  $effect(() => {
    const p = path;
    const commit = at;
    const k = key;
    error = null;
    let cancelled = false;
    (async () => {
      try {
        let next: Shown;
        if (p.endsWith(".png")) next = { kind: "image" };
        else {
          const text = await fileText(p, commit);
          next = text.startsWith("arch map")
            ? { kind: "map", map: await mapView(p, commit), text }
            : p.endsWith(".arc")
              ? { kind: "arch", text }
              : p.endsWith(".face")
                ? { kind: "face", text }
                : p.endsWith(".trs")
                  ? { kind: "treasure", text }
                  : p.endsWith(".msg")
                    ? { kind: "dialogue", text }
                    : p.endsWith(".quests")
                      ? { kind: "quest", text }
                      : isAnimFile(p, text)
                        ? { kind: "scene", text }
                        : isLicenceFile(p)
                          ? { kind: "licence", text }
                          : { kind: "text", text };
        }
        if (cancelled) return;
        shown = next;
        shownKey = k;
      } catch (e) {
        if (!cancelled) error = (e as Error).message;
      }
    })();
    return () => {
      cancelled = true;
    };
  });

  /** Your open copy of this file, if you have one. */
  let myCopy = $state<number | null>(null);
  /** Whether the user may start a copy of this file. */
  let canEdit = $state(false);
  /** Whether the permissions and the copies have been looked up yet. */
  let permsKnown = $state(false);
  let copiesKnown = $state(false);
  /** Ctrl+S was pressed before that was known: do it once it is. */
  let editAsked = $state(false);
  $effect(() => {
    if (!editAsked || !permsKnown || !copiesKnown || loading) return;
    editAsked = false;
    editNow();
  });
  $effect(() => {
    void path;
    editAsked = false;
  });
  $effect(() => {
    const p = path;
    let live = true;
    canEdit = false;
    permsKnown = false;
    myPermissions(p)
      .then((ps) => {
        if (live) canEdit = ps.includes("edit");
      })
      .catch(() => {})
      .finally(() => live && (permsKnown = true));
    return () => {
      live = false;
    };
  });
  $effect(() => {
    const p = path;
    myCopy = null;
    copiesKnown = false;
    let live = true;
    listCopies()
      .then((cs) => {
        if (live) myCopy = cs.find((c) => c.path === p)?.id ?? null;
      })
      .catch(() => {})
      .finally(() => live && (copiesKnown = true));
    return () => {
      live = false;
    };
  });

  /** What Ctrl+S does here: open your copy, or start one, if either can be. */
  const editAction = $derived(
    myCopy !== null
      ? "Open my copy"
      : shown && !loading && shown.kind !== "image" && canEdit
        ? at
          ? "Edit this version"
          : "Edit (start a private copy)"
        : null,
  );

  /** The exit X last went to, for the next one. */
  let exitAt = -1;

  /** X and Shift+X in the viewer: inspect the next or previous exit. */
  function stepExit(by: 1 | -1) {
    if (shown?.kind !== "map") return;
    const list = exits(shown.map, index, path);
    if (list.length === 0) return;
    exitAt =
      (Math.max(-1, Math.min(exitAt, list.length)) + by + list.length) %
      list.length;
    const e = list[exitAt]!;
    viewer?.inspect({ x: e.x, y: e.y });
  }

  /** Ctrl+S edits: the browser's own "save page" is never wanted here. */
  function onkeydown(e: KeyboardEvent) {
    // A tab that is not in front answers no keys.
    if (!inTab.active()) return;
    if (
      (e.key === "x" || e.key === "X" || e.key === "D") &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !e.defaultPrevented &&
      !inField(e) &&
      !inDialog(e) &&
      shown?.kind === "map"
    ) {
      const t = e.target;
      if (
        t === document.body ||
        onButton(e) ||
        (t instanceof HTMLCanvasElement &&
          t.getAttribute("role") === "application")
      ) {
        e.preventDefault();
        if (e.key === "D") copyDestination(viewer?.inspected() ?? null);
        else stepExit(e.shiftKey ? -1 : 1);
        return;
      }
    }
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== "s")
      return;
    e.preventDefault();
    if (!permsKnown || !copiesKnown || loading) editAsked = true;
    else editNow();
  }

  function editNow() {
    if (myCopy !== null) go({ kind: "copy", id: myCopy });
    else if (editAction && !starting) void edit(at);
  }

  let viewer: ReturnType<typeof MapCanvas> | undefined = $state();

  /** Copies tile `t` of this map as the destination of exits. */
  function copyDestination(t: { x: number; y: number; arch?: string } | null) {
    if (!t) {
      copied =
        "Inspect a tile first (click it, or move to it with the arrows).";
      return;
    }
    const d = { path, ...t };
    holdDestination(d);
    copied = `Destination copied: ${destinationLabel(d)}. Set it on an exit in a copy of a map (Shift+W, or Shift+L to link both ways).`;
  }
  /** What copying a destination did, shown under the map. */
  let copied = $state<string | null>(null);

  // The checks the map editor runs, here to see before editing.
  const checks = useChecks(
    () => (shown?.kind === "map" ? { map: shown.map, path, index } : null),
    0,
  );

  useCommands(
    () => [
      ...(editAction
        ? [
            {
              label: editAction.startsWith("Edit")
                ? editAction
                : `Edit: ${editAction.toLowerCase()}`,
              group: "Viewing a file",
              keys: "Ctrl+S",
              run: editNow,
            },
          ]
        : []),
      ...(shown?.kind === "map"
        ? [
            {
              label: "Copy the inspected tile as a destination for exits",
              group: "Map viewer",
              keys: "Shift+D",
              run: () => copyDestination(viewer?.inspected() ?? null),
            },
            {
              label: "Save the map as a PNG picture",
              group: "Map viewer",
              run: () => void viewer?.savePicture(false),
            },
            ...(isTiled(shown.map)
              ? [
                  {
                    label: "Save the map and its neighbours as a PNG picture",
                    group: "Map viewer",
                    run: () => void viewer?.savePicture(true),
                  },
                ]
              : []),
          ]
        : []),
    ],
    (q) => {
      const t = typedTile(q);
      if (!t || shown?.kind !== "map") return [];
      if (t.x >= shown.map.width || t.y >= shown.map.height) return [];
      return [
        {
          label: `Go to tile ${t.x}, ${t.y}`,
          group: "Map viewer",
          run: () => viewer?.inspect(t),
        },
      ];
    },
  );

  useShortcuts(() => [
    {
      title: "Viewing a file",
      keys: editAction ? [["Ctrl+S", editAction]] : [],
    },
    {
      title: "Map viewer",
      keys:
        shown?.kind === "map"
          ? [
              ["Tab", "Focus the map"],
              ["Arrows", "Move the inspected tile"],
              ["Page Up, Page Down", "A screen up or down"],
              ["Alt+Page Up, Alt+Page Down", "A screen left or right"],
              ["Ctrl+arrows", "Move it to the map's edge"],
              ["Enter", "Follow an exit on the tile"],
              ["X, Shift+X", "Inspect the next or previous exit"],
              ["Shift+D", "Copy the inspected tile as a destination"],
              ["Escape", "Stop inspecting the tile"],
              ["+  -", "Zoom in and out"],
            ]
          : [],
    },
  ]);

  /** Starts a private copy, at `commit` or the branch head. */
  async function edit(commit?: string) {
    starting = true;
    try {
      const { id } = await startCopy(path, commit);
      go({ kind: "copy", id });
    } catch (e) {
      error = (e as Error).message;
    } finally {
      starting = false;
    }
  }
</script>

<svelte:window {onkeydown} />

<div class="viewbar">
  {#if myCopy !== null}
    <button
      class="primary"
      onclick={() => myCopy !== null && go({ kind: "copy", id: myCopy })}
    >
      Open my copy
    </button>
  {:else if shown && !loading && shown.kind !== "image" && canEdit}
    <button class="primary" disabled={starting} onclick={() => edit(at)}>
      {at ? "Edit this version" : "Edit (start a private copy)"}
    </button>
  {/if}
  <BookmarkButton {path} />
  {#if at}
    <p class="old">
      Viewing an old version:
      {#if viewing}
        <code>{viewing.commit.slice(0, 9)}</code> from {viewing.date.slice(
          0,
          10,
        )}
        by {viewing.author}, “{viewing.subject}”.
      {:else}
        <code>{at.slice(0, 9)}</code>.
      {/if}
      <a href={formatRoute({ kind: "file", path })}>Show the current version</a>
    </p>
  {/if}
</div>

{#if error}
  <p class="error">{error}</p>
{:else if !shown}
  <p class="muted">Loading…</p>
{:else}
  <!-- While the next file loads, the last one stays (dimmed), so the page
     does not jump; a note floats over it. -->
  <div
    class={["shown", { fills: shown.kind === "map", stale: loading }]}
    aria-busy={loading}
  >
    {#if loading}<p class="loading" role="status">Loading…</p>{/if}
    {#if shown.kind === "image"}
      <div class="image">
        <img src={contentUrl(path, at)} alt={path} />
        <LicenceNote {path} {at} />
      </div>
    {:else if shown.kind === "map"}
      <MapCanvas
        bind:this={viewer}
        map={shown.map}
        label={`Map ${path}, ${shown.map.width} by ${shown.map.height}. Arrow keys move the inspected tile, Enter follows an exit; + and - zoom.`}
        {index}
        {path}
        commit={at}
        focus={tile ?? null}
        heading={false}
        fill
        problems={marksOf(checks.problems)}
        objectOf={(o) => objectsOf.get(o)}
        ondestination={copyDestination}
        onfollow={(exit) =>
          goToFile(
            exit.path,
            exit.x !== undefined ? { x: exit.x, y: exit.y ?? 0 } : undefined,
          )}
      />
      {#if copied}
        <p class="muted copied" role="status">{copied}</p>
      {/if}
      <PaneTab
        side="right"
        id="problems"
        label="Problems"
        icon="problems"
        tone={checks.checked ? toneOf(checks.problems) : undefined}
        hint={summaryOf(checks.problems)}
        order={3}
      >
        <section class="problems pane-fill">
          <h3>Problems: {summaryOf(checks.problems)}</h3>
          {#if checks.problems.length}
            <ul class="pane-scroll" {@attach listKeys()}>
              {#each checks.problems as p, i (i)}
                <li>
                  <button
                    class={{ error: p.level === "error" }}
                    onclick={() => viewer?.inspect({ x: p.x, y: p.y })}
                  >
                    <span class="muted">{p.x}, {p.y}</span>
                    <span class="visually-hidden">
                      {p.level === "error" ? "Error:" : "Warning:"}
                    </span>
                    {p.message}
                  </button>
                </li>
              {/each}
            </ul>
          {/if}
        </section>
      </PaneTab>
      <PaneTab
        side="right"
        id="overview"
        label="Overview"
        icon="overview"
        order={4}
      >
        <section class="mapoverview pane-fill">
          <MapOverview
            map={shown.map}
            {index}
            {path}
            onshow={(e) => viewer?.inspect({ x: e.x, y: e.y })}
            onfollow={(exit) =>
              goToFile(
                exit.path,
                exit.x !== undefined
                  ? { x: exit.x, y: exit.y ?? 0 }
                  : undefined,
              )}
          />
        </section>
      </PaneTab>
      {#if mapDoc}
        <PaneTab
          side="right"
          id="map"
          label="Map properties"
          icon="map"
          order={5}
        >
          <MapProperties
            doc={mapDoc}
            view={shown.map}
            {index}
            readonly
            refresh={0}
            blockError={null}
            onsetheader={() => {}}
            onsettile={() => {}}
            onerror={() => {}}
            onshowtile={(t) => viewer?.inspect(t)}
            onreshape={() => {}}
            onsetblock={() => {}}
          />
        </PaneTab>
      {/if}
    {:else if shown.kind === "arch"}
      <ArchEditor text={shown.text} {index} {path} readonly />
    {:else if shown.kind === "face"}
      <FaceEditor text={shown.text} {index} readonly />
    {:else if shown.kind === "treasure"}
      <TreasureEditor text={shown.text} {index} {path} readonly />
    {:else if shown.kind === "dialogue"}
      <DialogueEditor text={shown.text} {path} readonly />
    {:else if shown.kind === "quest"}
      <QuestEditor text={shown.text} {path} {index} readonly />
    {:else if shown.kind === "scene"}
      <AnimEditor text={shown.text} {path} {index} readonly />
    {:else if shown.kind === "licence"}
      <LicenseEditor text={shown.text} {path} {at} readonly />
    {:else}
      <pre>{shown.text}</pre>
    {/if}
  </div>
{/if}

<PaneTab side="bottom" id="file" label="File" order={0}>
  <div class="title">
    <code>{path}</code>
    {#if shown && !loading && shown.kind === "map"}
      <span class="mapinfo">
        <strong>{shown.map.name ?? "(unnamed map)"}</strong>
        <span class="muted">
          {shown.map.width} × {shown.map.height}, {shown.map.objects.length} objects
        </span>
      </span>
    {/if}
    {#if shown && !loading && canEdit}
      <button class="minor" onclick={() => (duplicating = true)}>
        Copy to a new file…
      </button>
    {/if}
  </div>
</PaneTab>

<PaneTab side="bottom" id="history" label="History" order={1}>
  {#if diff}
    <DiffView {path} {diff} {history} onshow={showTile} />
  {/if}
  {#if history.length === 0}
    <p class="muted">No history yet.</p>
  {:else}
    {#if history.length > 1}
      <p class="compare">
        <button
          disabled={!pickTo || pickFrom === pickTo}
          onclick={() =>
            pickTo &&
            showDiff(
              pickFrom ? { from: pickFrom, to: pickTo } : { to: pickTo },
            )}
        >
          Compare the versions picked
        </button>
        <span class="muted">Pick one in each of the From and To columns.</span>
      </p>
    {/if}
    <table {@attach tableKeys} class="history">
      <thead>
        <tr>
          {#if history.length > 1}
            <th scope="col">From</th>
            <th scope="col">To</th>
          {/if}
          <th scope="col">Commit</th>
          <th scope="col">Date</th>
          <th scope="col">Author</th>
          <th scope="col">Message</th>
          <th scope="col"><span class="visually-hidden">Actions</span></th>
        </tr>
      </thead>
      <tbody>
        {#each history as h, i (h.commit)}
          {const current = $derived(at ? h === viewing : i === 0)}
          {const changes = $derived(changesOf(i))}
          <tr class={{ current }}>
            {#if history.length > 1}
              <td class="pick">
                <input
                  type="radio"
                  name="diff-from"
                  aria-label={`Compare from ${h.commit.slice(0, 9)}`}
                  checked={pickFrom === h.commit}
                  onchange={() => (pickFrom = h.commit)}
                />
              </td>
              <td class="pick">
                <input
                  type="radio"
                  name="diff-to"
                  aria-label={`Compare to ${h.commit.slice(0, 9)}`}
                  checked={pickTo === h.commit}
                  onchange={() => (pickTo = h.commit)}
                />
              </td>
            {/if}
            <td><code>{h.commit.slice(0, 9)}</code></td>
            <td class="date">{h.date.slice(0, 10)}</td>
            <td>{h.author}</td>
            <td>{h.subject}</td>
            <td class="actions">
              {#if current}
                <span class="muted">shown</span>
              {:else}
                <a
                  href={formatRoute(
                    i === 0
                      ? { kind: "file", path }
                      : { kind: "file", path, at: h.commit },
                  )}
                >
                  View
                </a>
              {/if}
              {#if changes}
                {const open = $derived(diff && sameDiff(diff, changes))}
                <a
                  href={formatRoute({ kind: "file", path, at, diff: changes })}
                  aria-current={open ? "page" : undefined}
                  title="What this commit changed in the file"
                >
                  Changes
                </a>
              {/if}
              {#if i > 0 && shown && shown.kind !== "image" && canEdit}
                <!-- One open copy per file: finish or discard it before
                   starting one at another version. -->
                <button
                  class="minor"
                  disabled={starting || myCopy !== null}
                  title={myCopy !== null
                    ? "You have a copy of this file already; finish or discard it first"
                    : undefined}
                  onclick={() => edit(h.commit)}
                >
                  Edit this version
                </button>
              {/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
    {#if !historyComplete && historyLimit < 1000}
      <button
        class="minor"
        onclick={() => (historyLimit = historyLimit < 200 ? 200 : 1000)}
      >
        Show older versions
      </button>
    {/if}
  {/if}
</PaneTab>

{#if hasSource && shown && "text" in shown}
  <PaneTab side="bottom" id="source" label="Source" order={3}>
    <pre>{shown.text}</pre>
  </PaneTab>
{/if}

{#if duplicating && shown}
  <DuplicateDialog
    {path}
    text={shown.kind === "image" ? null : shown.text}
    imageUrl={contentUrl(path, at)}
    {index}
    onclose={() => (duplicating = false)}
  />
{/if}

<style>
  .mapoverview,
  .problems {
    font-size: 13px;
  }
  .problems h3 {
    font-size: 13px;
    margin: 0 0 6px;
  }
  .problems ul {
    list-style: none;
    margin: 4px 0 0;
    padding: 0;
  }
  .problems button {
    display: flex;
    gap: 8px;
    width: 100%;
    text-align: left;
    border: 0;
    border-left: 3px solid #ff9f0a;
    background: none;
    padding: 2px 6px;
    color: inherit;
  }
  .problems button.error {
    border-left-color: #ff3b30;
  }
  .problems button:hover,
  .problems button:focus-visible {
    background: var(--panel);
  }
  .shown {
    position: relative;
  }
  /* A map fills what is left of the page, and scrolls in its own view. */
  .shown.fills {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .viewbar {
    display: flex;
    gap: 12px;
    align-items: center;
    flex-wrap: wrap;
    margin: 0 0 6px;
  }
  .viewbar .old {
    margin: 0;
  }
  .shown.stale > :not(.loading) {
    opacity: 0.5;
    pointer-events: none;
  }
  .loading {
    position: absolute;
    top: 8px;
    left: 8px;
    z-index: 5;
    margin: 0;
    padding: 4px 10px;
    border-radius: 6px;
    background: var(--panel);
    border: 1px solid var(--border);
  }
  .title {
    display: flex;
    align-items: center;
    gap: 16px;
    flex-wrap: wrap;
  }
  .mapinfo {
    display: inline-flex;
    gap: 8px;
    align-items: baseline;
  }
  .compare {
    display: flex;
    gap: 8px;
    align-items: baseline;
    margin: 0 0 6px;
  }
  .history td.pick {
    width: 1%;
    text-align: center;
  }
  .history td.date {
    white-space: nowrap;
  }
  .history th {
    text-align: left;
    font-weight: normal;
    color: var(--muted, #888);
  }
  pre {
    background: var(--panel);
    padding: 12px;
    border-radius: 6px;
    overflow: auto;
    max-height: 70vh;
  }
  .image {
    display: flex;
    gap: 16px;
    align-items: flex-start;
    flex-wrap: wrap;
  }
  img {
    image-rendering: pixelated;
    min-width: 64px;
  }
  table {
    border-collapse: collapse;
  }
  td {
    padding: 2px 12px 2px 0;
    vertical-align: top;
  }
  tr.current td {
    font-weight: 600;
  }
  .actions {
    white-space: nowrap;
  }
  .actions > * + * {
    margin-left: 12px;
  }
  .old {
    background: var(--note-bg);
    color: var(--note-text);
    padding: 6px 10px;
    border-radius: 6px;
  }
  .muted {
    color: var(--muted);
  }
  .error {
    color: #c0392b;
  }
</style>
