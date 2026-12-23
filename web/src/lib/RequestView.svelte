<script lang="ts">
  import { tileKey } from "./tilekey";
  // A review request: its files and, for the one picked, where the copy
  // came from, the checks of the version proposed, and the changes against
  // its origin (for maps also drawn, before and after, with the changed
  // tiles marked); the arch impact check of them all, the thread of
  // comments, and what the reader may do: review it, or, as its author,
  // change its files, withdraw or resubmit it.
  import TestServer from "./TestServer.svelte";
  import { tick, untrack } from "svelte";
  import PaneTab from "./PaneTab.svelte";
  import { toneOf } from "./checks.svelte";
  import { panes } from "./panes.svelte";
  import DiffBody from "./DiffBody.svelte";
  import ImpactView from "./ImpactView.svelte";
  import MapCanvas from "./MapCanvas.svelte";
  import {
    addComment,
    addRequestFile,
    commitRequest,
    listCopies,
    removeRequestFile,
    requestContentUrl,
    requestDetail,
    requestDiff,
    requestMap,
    resolveComment,
    resubmitRequest,
    reviewRequest,
    withdrawRequest,
    type ArchIndex,
    type Changes,
    type CopyInfo,
    type MapView,
    type RequestDetail,
    type RequestFile,
    type ReviewComment,
  } from "./api";
  import { listKeys } from "./keys";
  import { openedRequest } from "./notifications.svelte";
  import { refreshProblems } from "./problems.svelte";
  import { bothChanged, changedTiles as tilesOf, runs } from "./threeway";
  import { formatRoute, go } from "./route";
  import {
    EVENT_NAMES,
    STATE_NAMES,
    anchorOf,
    commentedTiles,
    timeline,
  } from "./requests";
  import { tabContext } from "./tabs.svelte";

  let {
    id,
    tile,
    index,
    onchange,
  }: {
    id: number;
    /** A tile to point out on the map. */
    tile?: { x: number; y: number };
    index: ArchIndex | null;
    /** The request changed: lists should reload. */
    onchange: () => void;
  } = $props();
  const tab = tabContext();

  let detail = $state<RequestDetail | null>(null);
  /** The file shown (its position). */
  let picked = $state<number | null>(null);
  const file = $derived<RequestFile | null>(
    detail?.files.find((f) => f.position === picked) ??
      detail?.files[0] ??
      null,
  );
  let changes = $state.raw<Changes | null>(null);
  /** The file and version the changes were read for. */
  let changesFor = $state<string | null>(null);
  let maps = $state.raw<{
    old: MapView | null;
    new: MapView;
    /** The file in git now, when it moved on since the origin. */
    git: MapView | null;
  } | null>(null);
  /** For a file changed in git since its origin: what git changed. */
  let gitChanges = $state.raw<Changes | null>(null);
  let error = $state<string | null>(null);
  let busy = $state(false);

  /** The tile pointed out on both maps, and offered to comment on. */
  let focus = $state<{ x: number; y: number } | null>(null);
  /** A line of the newer text, offered to comment on. */
  let line = $state<number | null>(null);
  let view = $state<"new" | "old" | "both" | "three">("new");

  let commentText = $state("");
  /** What a new comment is about. */
  let anchor = $state<"request" | "tile" | "line">("request");
  let replyTo = $state<number | null>(null);
  let replyText = $state("");
  let reviewText = $state("");
  /** Files and copies that break (from the arch impact check). */
  let breaking = $state(0);
  let breaksReason = $state("");

  $effect(() => {
    if (tile) {
      focus = tile;
      anchor = "tile";
    }
  });

  async function load() {
    const d = await requestDetail(id);
    detail = d;
    // What you are told of it is seen now.
    if (tab.active()) void openedRequest(id);
    tab.describe(d.title, false);
    if (!d.files.some((f) => f.position === picked)) {
      picked = d.files[0]?.position ?? null;
    }
    await loadFile();
  }

  /** Reads the picked file's changes, unless they are read already. */
  async function loadFile() {
    const f = file;
    if (!f) return;
    const key = `${f.position}:${f.version}:${f.stale}`;
    if (changes && changesFor === key) return;
    const [diff, git] = await Promise.all([
      requestDiff(id, f.position),
      f.stale ? requestDiff(id, f.position, "git") : null,
    ]);
    let m: typeof maps = null;
    if (diff.changes.structure?.kind === "map") {
      const [n, o, g] = await Promise.all([
        requestMap(id, "new", f.position),
        diff.from ? requestMap(id, "old", f.position).catch(() => null) : null,
        // Gone from git, or no longer a map there: none.
        f.stale ? requestMap(id, "git", f.position).catch(() => null) : null,
      ]);
      m = { old: o, new: n, git: g };
    }
    // Another file may have been picked meanwhile.
    if (file?.position !== f.position) return;
    changes = diff.changes;
    gitChanges = git?.changes ?? null;
    changesFor = key;
    maps = m;
    if (view === "three" && !m?.git) view = "new";
  }

  function pick(position: number) {
    if (picked === position) return;
    picked = position;
    focus = null;
    line = null;
    if (anchor !== "request") anchor = "request";
    loadFile().catch((e: Error) => (error = e.message));
  }

  $effect(() => {
    void id;
    error = null;
    load().catch((e: Error) => (error = e.message));
  });

  // The copy may have been saved, or the request reviewed, meanwhile:
  // read it again when its tab or the window comes to the front.
  let shownOnce = false;
  $effect(() => {
    if (!tab.active()) return;
    if (shownOnce) untrack(() => void load().catch(() => {}));
    shownOnce = true;
    const onfocus = () => void load().catch(() => {});
    window.addEventListener("focus", onfocus);
    return () => window.removeEventListener("focus", onfocus);
  });

  async function run(f: () => Promise<unknown>) {
    if (busy) return;
    busy = true;
    error = null;
    try {
      await f();
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = false;
    }
  }

  const changedTiles = $derived(tilesOf(changes));
  const gitTiles = $derived(tilesOf(gitChanges));
  /** What both the request and git changed since the origin. */
  const both = $derived(
    changes && gitChanges ? bothChanged(changes, gitChanges) : null,
  );
  const many = $derived((detail?.files.length ?? 0) > 1);
  /** Whether a comment is about the picked file. */
  function onFile(c: ReviewComment): boolean {
    return c.path === null ? !many : c.path === file?.path;
  }
  const commented = $derived(
    commentedTiles((detail?.comments ?? []).filter(onFile)).map((t) => ({
      ...t,
      colour: "rgba(255, 196, 0, 0.45)",
    })),
  );
  const entries = $derived(timeline(detail?.comments ?? []));
  const open = $derived(
    detail !== null &&
      ["submitted", "changes_requested", "approved"].includes(detail.state),
  );
  const errors = $derived(
    file?.problems.filter((p) => p.level === "error").length ?? 0,
  );
  /** Errors in a file's checks. */
  function errorsIn(f: RequestFile): number {
    return f.problems.filter((p) => p.level === "error").length;
  }
  /** The versions shown, for the impact check to follow. */
  const versions = $derived(
    detail?.files.map((f) => `${f.position}:${f.version}`).join(",") ?? "",
  );
  const checked = $derived(
    detail?.files.some(
      (f) =>
        [".arc", ".trs", ".face"].some((e) => f.path.endsWith(e)) && f.origin,
    ) ?? false,
  );

  /** Your copies that could go into the request. */
  let candidates = $state.raw<CopyInfo[]>([]);
  let adding = $state<number | "">("");
  $effect(() => {
    if (!detail?.can_change_files) return;
    const inIt = new Set(detail.files.map((f) => f.copy_id));
    listCopies()
      .then(
        (all) =>
          (candidates = all.filter(
            (c) =>
              c.state === "open" &&
              c.request_id === undefined &&
              !inIt.has(c.id),
          )),
      )
      .catch(() => (candidates = []));
  });

  function addFile() {
    if (adding === "") return;
    const copy = adding;
    return run(async () => {
      detail = await addRequestFile(id, copy);
      adding = "";
      const added = detail.files.at(-1);
      if (added) pick(added.position);
      onchange();
    });
  }

  function removeFile(f: RequestFile) {
    if (!confirm(`Take ${f.path} out of this request? Your copy stays.`))
      return;
    return run(async () => {
      detail = await removeRequestFile(id, f.position);
      const first = detail.files[0];
      if (picked === f.position && first) pick(first.position);
      onchange();
    });
  }

  function show(t: { x: number; y: number }, path?: string | null) {
    const f = path ? detail?.files.find((f) => f.path === path) : null;
    if (f) pick(f.position);
    if (focus?.x !== t.x || focus?.y !== t.y) object = null;
    focus = { ...t };
    anchor = "tile";
    // Where a comment on it is written.
    panes.reveal("right", "conversation");
  }

  /** The object of the focused tile a comment is about (0 at the bottom),
   * or `null` for the whole tile. */
  let object = $state<number | null>(null);
  /** The focused tile's objects in the version proposed, bottom first. */
  const tileObjects = $derived(
    focus && maps
      ? maps.new.objects.filter((o) => o.x === focus!.x && o.y === focus!.y)
      : [],
  );

  function onpointer(e: { x: number; y: number; kind: string }) {
    if (e.kind === "down") show(e);
  }

  function pickLine(n: number) {
    line = n;
    anchor = "line";
    panes.reveal("right", "conversation");
    void tick().then(() => document.getElementById(`comment-${id}`)?.focus());
  }

  function postComment() {
    const body = commentText.trim();
    if (!body) return;
    const at =
      anchor === "tile" && focus
        ? {
            x: focus.x,
            y: focus.y,
            ...(object !== null && object < tileObjects.length
              ? { object }
              : {}),
          }
        : anchor === "line" && line !== null
          ? { line }
          : {};
    const path = "x" in at || "line" in at ? file?.path : undefined;
    return run(async () => {
      await addComment(id, { body, ...at, ...(path ? { path } : {}) });
      commentText = "";
      await load();
      onchange();
    });
  }

  function postReply(parent: number) {
    const body = replyText.trim();
    if (!body) return;
    return run(async () => {
      await addComment(id, { body, parent_id: parent });
      replyText = "";
      replyTo = null;
      await load();
    });
  }

  function toggleResolved(c: ReviewComment) {
    return run(async () => {
      await resolveComment(id, c.id, !c.resolved);
      await load();
    });
  }

  function act(action: "approve" | "request_changes" | "reject") {
    if (!detail) return;
    if (action === "request_changes" && !reviewText.trim()) {
      error = "Say what should change.";
      return;
    }
    if (action === "approve" && breaking > 0 && !breaksReason.trim()) {
      error = "Say why to approve it although it breaks files.";
      return;
    }
    if (
      action === "reject" &&
      !confirm("Reject this request? The author keeps their copy.")
    )
      return;
    const versions = detail.files.map((f) => f.version);
    return run(async () => {
      detail = await reviewRequest(
        id,
        action,
        reviewText,
        versions,
        action === "approve" && breaking > 0 ? breaksReason : "",
      );
      reviewText = "";
      breaksReason = "";
      onchange();
      void refreshProblems();
    });
  }

  function commitAgain() {
    return run(async () => {
      detail = await commitRequest(id);
      onchange();
      void refreshProblems();
    });
  }

  function withdraw() {
    if (!confirm("Withdraw this request? Your copy stays.")) return;
    return run(async () => {
      detail = await withdrawRequest(id, reviewText);
      reviewText = "";
      onchange();
    });
  }

  function resubmit() {
    return run(async () => {
      detail = await resubmitRequest(id, reviewText);
      reviewText = "";
      await load();
      onchange();
    });
  }

  function date(s: string): string {
    return s.slice(0, 16).replace("T", " ");
  }

  function commitLink(commit: string, path = file?.path): string {
    return path ? formatRoute({ kind: "file", path, at: commit }) : "#";
  }
</script>

{#snippet comment(c: ReviewComment)}
  <div class="who">
    <strong>{c.author}</strong>
    {#if c.kind !== "comment"}{EVENT_NAMES[c.kind]}{/if}
    {#if anchorOf(c)}
      on
      {#if c.x !== null && c.y !== null}
        <button class="link" onclick={() => show({ x: c.x!, y: c.y! }, c.path)}>
          {anchorOf(c)}
        </button>
      {:else}
        {anchorOf(c)}
      {/if}
      {#if many && c.path}of <code>{c.path}</code>{/if}
    {/if}
    {#if c.version !== null && c.path && detail && c.version !== detail.files.find((f) => f.path === c.path)?.version}
      <span class="muted">(version {c.version})</span>
    {/if}
    <span class="muted">{date(c.created_at)}</span>
    {#if c.resolved}<span class="badge resolved">resolved</span>{/if}
  </div>
  {#if c.body}<p class="body">{c.body}</p>{/if}
{/snippet}

{#if error && !detail}
  <p class="error">{error}</p>
{:else if !detail}
  <p class="muted">Loading…</p>
{:else}
  {const d = $derived(detail)}
  <div class="page" tabindex="-1">
    <div class="title">
      <h2>{d.title}</h2>
      <span class="badge state {d.state}">{STATE_NAMES[d.state]}</span>
      <span class="muted">#{d.id}</span>
    </div>
    {#if d.reviewer && d.state !== "submitted"}
      <p class="muted">Last reviewed by {d.reviewer}.</p>
    {/if}
    {#if d.state === "committed"}
      <p class="ok">
        {#if !many && d.files[0]?.commit_hash}
          Committed to git as
          <a href={commitLink(d.files[0].commit_hash, d.files[0].path)}>
            <code>{d.files[0].commit_hash.slice(0, 9)}</code>
          </a>; the copy is gone.
        {:else}
          Committed to git; the copies are gone.
        {/if}
      </p>
    {:else if d.state === "approved"}
      <div class="warn-box">
        <p>
          Approved, but not {many ? "all" : ""} committed: the conversation below
          says why.
          {d.can_commit ? "" : "A reviewer or an administrator can try again."}
        </p>
        {#if d.can_commit}
          <button class="primary" onclick={commitAgain} disabled={busy}>
            Commit again
          </button>
        {/if}
      </div>
    {/if}
    {#if d.description}<p class="description">{d.description}</p>{/if}

    {#if many || d.can_change_files}
      <PaneTab side="right" id="files" label="Files" icon="files" order={0}>
        <section class="files" aria-labelledby={`files-${id}`}>
          <h3 id={`files-${id}`}>Files</h3>
          <ul>
            {#each d.files as f (f.position)}
              <li class={{ picked: f.position === file?.position }}>
                <button
                  class="link"
                  aria-current={f.position === file?.position}
                  onclick={() => pick(f.position)}
                >
                  <code>{f.path}</code>
                </button>
                <span class="muted">
                  {f.moved_from
                    ? `moved from ${f.moved_from}`
                    : f.origin
                      ? "changed"
                      : "new"}, version {f.version ?? "?"}
                </span>
                {#if errorsIn(f)}
                  <span class="bad">
                    {errorsIn(f)} error{errorsIn(f) === 1 ? "" : "s"}
                  </span>
                {/if}
                {#if f.stale}<span class="bad">changed in git</span>{/if}
                {#if f.commit_hash}
                  <a href={commitLink(f.commit_hash, f.path)}>
                    <code>{f.commit_hash.slice(0, 9)}</code>
                  </a>
                {/if}
                {#if d.can_change_files && many}
                  <button
                    class="minor"
                    onclick={() => removeFile(f)}
                    disabled={busy}
                    aria-label={`Take ${f.path} out`}
                  >
                    Take out
                  </button>
                {/if}
              </li>
            {/each}
          </ul>
          {#if d.can_change_files}
            <div class="row">
              <label>
                Add one of your copies
                <select bind:value={adding} disabled={!candidates.length}>
                  <option value="">
                    {candidates.length ? "Pick a copy…" : "(no other copies)"}
                  </option>
                  {#each candidates as c (c.id)}
                    <option value={c.id}>{c.path}</option>
                  {/each}
                </select>
              </label>
              <button onclick={addFile} disabled={busy || adding === ""}>
                Add
              </button>
            </div>
          {/if}
        </section>
      </PaneTab>
    {/if}

    {#if file}
      {const f = $derived(file)}
      {#if many}<h3><code>{f.path}</code></h3>{/if}
      <p class="provenance">
        {d.mine ? "Your" : `${d.author}'s`} copy →
        <a href={formatRoute({ kind: "file", path: f.path })}>
          <code>{f.path}</code>
        </a>{#if f.moved_from}, moved from
          <a href={formatRoute({ kind: "file", path: f.moved_from })}>
            <code>{f.moved_from}</code>
          </a>, which is deleted when it is committed{/if}.
        {#if f.origin}
          Started from
          {#if f.origin.last_change}
            <a href={commitLink(f.origin.last_change.commit)}>
              <code>{f.origin.last_change.commit.slice(0, 9)}</code>
            </a>
            ({f.origin.last_change.date.slice(0, 10)}, “{f.origin.last_change
              .subject}”).
          {:else}
            <code>{f.origin.commit.slice(0, 9)}</code>.
          {/if}
        {:else}
          A new file, with no origin.
        {/if}
        Version {f.version ?? "?"}.
        {#if d.mine && f.copy_id !== null}
          <a href={formatRoute({ kind: "copy", id: f.copy_id })}>
            Open your copy
          </a>
        {/if}
      </p>

      {#if f.stale}
        <div class="warn-box">
          {#if f.moved_from && f.newer_commits.length === 0}
            <p>
              A file has been added at <code>{f.path}</code> in git since the
              copy was moved there.
              {d.mine
                ? "Move your copy somewhere else (in the copy's page) before it can be approved."
                : "The author must move the copy somewhere else before it can be approved."}
            </p>
          {:else}
            <p>
              The file has changed in git since the copy was started:
              {f.newer_commits.length}{f.newer_commits.length >= 20 ? "+" : ""} newer
              commit{f.newer_commits.length === 1 ? "" : "s"}.
              {d.mine
                ? "Bring them into your copy (in the copy's page) before it can be approved."
                : "The author must bring them into the copy before it can be approved."}
            </p>
          {/if}
          {#if both}
            <p aria-label="Changed by both">
              {#if both.tiles.length || both.header.length || both.lines.length}
                <strong>Changed both in git and in this request:</strong>
                {#if both.header.length}
                  the header ({both.header.join(", ")}){both.tiles.length
                    ? ";"
                    : "."}
                {/if}
                {#if both.tiles.length}
                  {both.tiles.length === 1 ? "tile" : "tiles"}
                  {#each both.tiles as t, i (tileKey(t.x, t.y))}{i
                      ? ", "
                      : ""}<button class="link" onclick={() => show(t)}>
                      ({t.x}, {t.y})
                    </button>{/each}.
                {/if}
                {#if both.lines.length}
                  {both.lines.length === 1 ? "line" : "lines"}
                  {runs(both.lines).join(", ")} of the origin.
                {/if}
              {:else}
                Git and this request changed different parts of the file.
              {/if}
              The changes in git are below the request's.
            </p>
          {/if}
          {#if f.newer_commits.length}
            <ul>
              {#each f.newer_commits as c (c.commit)}
                <li>
                  <a href={commitLink(c.commit)}>
                    <code>{c.commit.slice(0, 9)}</code>
                  </a>
                  {c.date.slice(0, 10)}
                  {c.author}: {c.subject}
                </li>
              {/each}
            </ul>
          {/if}
        </div>
      {/if}

      <PaneTab
        side="right"
        id="checks"
        label="Checks"
        icon="problems"
        tone={toneOf(f.problems)}
        hint={f.problems.length
          ? `${errors} error${errors === 1 ? "" : "s"}, ${f.problems.length - errors} warning${f.problems.length - errors === 1 ? "" : "s"}`
          : "none found"}
        order={3}
      >
        {#if f.problems.length}
          <details class="report" open={errors > 0}>
            <summary>
              Checks of version {f.version}:
              {errors} error{errors === 1 ? "" : "s"},
              {f.problems.length - errors} warning{f.problems.length -
                errors ===
              1
                ? ""
                : "s"}
            </summary>
            <ul aria-label="Problems in the version proposed">
              {#each f.problems as p, i (i)}
                <li class={p.level}>
                  {#if p.line}line {p.line}:{/if}
                  {p.message}
                </li>
              {/each}
            </ul>
          </details>
        {:else}
          <p class="ok">
            The checks found nothing wrong in version {f.version}.
          </p>
        {/if}
      </PaneTab>

      {#if maps}
        <section class="maps" aria-label="The map before and after">
          <div class="views" role="group" aria-label="Show">
            <button
              aria-pressed={view === "new"}
              onclick={() => (view = "new")}
            >
              After
            </button>
            <button
              aria-pressed={view === "old"}
              disabled={!maps.old}
              onclick={() => (view = "old")}
            >
              Before
            </button>
            <button
              aria-pressed={view === "both"}
              disabled={!maps.old}
              onclick={() => (view = "both")}
            >
              Side by side
            </button>
            {#if maps.git}
              <button
                aria-pressed={view === "three"}
                onclick={() => (view = "three")}
                title="The origin, the file in git now, and the request's version"
              >
                Three-way
              </button>
            {/if}
            <span class="muted">
              Changed tiles are outlined; tiles with open comments are yellow.
              Click a tile to comment on it.
            </span>
          </div>
          {#if view === "three" && maps.git}
            <div class="three">
              {#each [{ map: maps.old, what: "Origin", marks: [...changedTiles, ...gitTiles] }, { map: maps.git, what: "In git now", marks: gitTiles }, { map: maps.new, what: "This request", marks: changedTiles }] as side (side.what)}
                <div class="side">
                  <h4>{side.what}</h4>
                  {#if side.map}
                    <MapCanvas
                      map={side.map}
                      {index}
                      path={f.path}
                      label={`${side.what}: the map, ${side.map.width} by ${side.map.height}.`}
                      heading={false}
                      fill
                      controls={false}
                      inspector={false}
                      marks={side.marks}
                      overlay={commented}
                      {focus}
                      {onpointer}
                    />
                  {:else}
                    <p class="muted">Not there.</p>
                  {/if}
                </div>
              {/each}
            </div>
          {/if}
          <div
            class={["pair", { both: view === "both" }]}
            hidden={view === "three"}
          >
            {#if view !== "old"}
              <div class="side">
                <MapCanvas
                  map={maps.new}
                  {index}
                  path={f.path}
                  label={`The map as proposed, ${maps.new.width} by ${maps.new.height}.`}
                  heading={false}
                  fill
                  inspector={view === "new"}
                  marks={changedTiles}
                  overlay={commented}
                  {focus}
                  {onpointer}
                />
              </div>
            {/if}
            {#if view !== "new" && maps.old}
              <div class="side">
                <MapCanvas
                  map={maps.old}
                  {index}
                  path={f.path}
                  label={`The map before, ${maps.old.width} by ${maps.old.height}.`}
                  heading={false}
                  fill
                  controls={view === "old"}
                  inspector={view === "old"}
                  marks={changedTiles}
                  overlay={commented}
                  {focus}
                  {onpointer}
                />
              </div>
            {/if}
          </div>
        </section>
      {/if}

      {#if changes && maps}
        <PaneTab side="bottom" id="changes" label="Changes" order={0}>
          <DiffBody
            result={changes}
            path={f.path}
            oldUrl={f.origin
              ? requestContentUrl(d.id, "old", f.position)
              : null}
            newUrl={requestContentUrl(d.id, "new", f.position)}
            onshow={show}
            online={pickLine}
          />
        </PaneTab>
      {:else if changes}
        <h3>Changes</h3>
        <DiffBody
          result={changes}
          path={f.path}
          oldUrl={f.origin ? requestContentUrl(d.id, "old", f.position) : null}
          newUrl={requestContentUrl(d.id, "new", f.position)}
          onshow={show}
          online={pickLine}
        />
      {/if}

      {#if gitChanges}
        <PaneTab side="bottom" id="git" label="Changes in git" order={1}>
          <section aria-label="Changes in git since the origin">
            <h3>Changes in git since the origin</h3>
            <p class="muted">
              What the newer commits did to the file; the author brings them
              into the copy before it can be approved.
            </p>
            <DiffBody
              result={gitChanges}
              path={f.path}
              oldUrl={f.origin
                ? requestContentUrl(d.id, "old", f.position)
                : null}
              newUrl={requestContentUrl(d.id, "git", f.position)}
              onshow={show}
            />
          </section>
        </PaneTab>
      {/if}
    {/if}

    {#if checked}
      <PaneTab side="bottom" id="impact" label="Arch impact" order={2}>
        <ImpactView {id} version={versions} {index} bind:breaking />
      </PaneTab>
    {/if}

    <PaneTab
      side="right"
      id="conversation"
      label="Conversation"
      icon="comments"
      order={1}
    >
      <h3>Conversation</h3>
      <ol class="timeline pane-scroll">
        {#each entries as e (e.comment.id)}
          <li
            class={{
              event: e.comment.kind !== "comment",
              resolved: e.comment.resolved,
            }}
          >
            {@render comment(e.comment)}
            {#if e.replies.length}
              <ol class="replies">
                {#each e.replies as r (r.id)}
                  <li>{@render comment(r)}</li>
                {/each}
              </ol>
            {/if}
            {#if e.comment.kind === "comment"}
              <div class="thread-actions">
                {#if replyTo === e.comment.id}
                  <textarea
                    bind:value={replyText}
                    rows="2"
                    aria-label="Reply"
                    placeholder="Reply…"></textarea>
                  <button
                    onclick={() => postReply(e.comment.id)}
                    disabled={busy || !replyText.trim()}
                  >
                    Reply
                  </button>
                  <button class="minor" onclick={() => (replyTo = null)}>
                    Cancel
                  </button>
                {:else}
                  <button
                    class="minor"
                    onclick={() => {
                      replyTo = e.comment.id;
                      replyText = "";
                    }}
                  >
                    Reply
                  </button>
                {/if}
                {#if e.comment.can_resolve}
                  <button
                    class="minor"
                    onclick={() => toggleResolved(e.comment)}
                    disabled={busy}
                  >
                    {e.comment.resolved ? "Reopen" : "Resolve"}
                  </button>
                {/if}
              </div>
            {/if}
          </li>
        {/each}
      </ol>

      <div class="new-comment">
        <label for={`comment-${id}`}>Comment</label>
        <textarea
          id={`comment-${id}`}
          bind:value={commentText}
          rows="3"
          placeholder="Write a comment…"></textarea>
        <div class="row">
          <span id={`about-${id}`}>About</span>
          <div
            class="about"
            role="radiogroup"
            aria-labelledby={`about-${id}`}
            {@attach listKeys()}
          >
            <label>
              <input type="radio" bind:group={anchor} value="request" />
              the whole request
            </label>
            <label class={{ disabled: !focus }}>
              <input
                type="radio"
                bind:group={anchor}
                value="tile"
                disabled={!focus}
              />
              {focus ? `tile ${focus.x}, ${focus.y}` : "a tile (click one)"}
            </label>
            {#if focus && tileObjects.length}
              <label class={["object", { disabled: anchor !== "tile" }]}>
                on
                <select
                  bind:value={object}
                  disabled={anchor !== "tile"}
                  aria-label="Which object of the tile"
                >
                  <option value={null}>the whole tile</option>
                  {#each tileObjects
                    .map((o, i) => ({ o, i }))
                    .reverse() as { o, i } (i)}
                    <option value={i}>
                      the {o.arch}{o.attrs.find(([k]) => k === "name")
                        ? ` (${o.attrs.find(([k]) => k === "name")![1]})`
                        : ""}{i === tileObjects.length - 1 ? ", on top" : ""}
                    </option>
                  {/each}
                </select>
              </label>
            {/if}
            <label class={{ disabled: line === null }}>
              <input
                type="radio"
                bind:group={anchor}
                value="line"
                disabled={line === null}
              />
              {line !== null
                ? `line ${line}`
                : "a line (click its number in the changes)"}
            </label>
          </div>
          <button
            class="primary"
            onclick={postComment}
            disabled={busy || !commentText.trim()}
          >
            Comment
          </button>
        </div>
      </div>
    </PaneTab>

    {#if d.can_review || (d.mine && open)}
      <PaneTab side="bottom" id="decide" label="Review" order={3}>
        <section class="decide" aria-labelledby={`decide-${id}`}>
          <h3 id={`decide-${id}`}>
            {d.can_review ? "Your review" : "Your request"}
          </h3>
          {#if d.can_review && d.blockers.length}
            <div class="warn-box">
              <p>It cannot be approved yet:</p>
              <ul>
                {#each d.blockers as b, i (i)}<li>{b}</li>{/each}
              </ul>
            </div>
          {/if}
          <textarea
            bind:value={reviewText}
            rows="2"
            aria-label="A note to go with it"
            placeholder={d.can_review
              ? "A note to the author (needed when asking for changes)"
              : "A note (optional)"}></textarea>
          {#if d.can_review && breaking > 0 && d.state === "submitted"}
            <label class="reason">
              Why approve it although it breaks
              {breaking === 1 ? "a file" : `${breaking} files`} (for the commit message)
              <input
                bind:value={breaksReason}
                placeholder="For example: the maps are fixed in the next request"
              />
            </label>
          {/if}
          <div class="row">
            {#if d.can_review}
              <button
                class="primary"
                onclick={() => act("approve")}
                disabled={busy || d.blockers.length > 0}
                title={many
                  ? "Approve the versions shown of all its files"
                  : `Approve version ${d.files[0]?.version}`}
              >
                Approve
              </button>
              <button onclick={() => act("request_changes")} disabled={busy}>
                Ask for changes
              </button>
              <button
                class="danger"
                onclick={() => act("reject")}
                disabled={busy}
              >
                Reject
              </button>
            {:else}
              {#if d.state === "changes_requested"}
                <button class="primary" onclick={resubmit} disabled={busy}>
                  Submit again
                </button>
              {/if}
              <button class="danger" onclick={withdraw} disabled={busy}>
                Withdraw
              </button>
              {#if d.state !== "approved" && file?.copy_id != null}
                {const copy = $derived(file.copy_id)}
                <button
                  class="minor"
                  onclick={() => go({ kind: "copy", id: copy })}
                >
                  Edit your copy{many ? ` of ${file.path}` : ""}
                </button>
                <span class="muted">
                  Saving {many ? "a" : "the"} copy updates the request.
                </span>
              {/if}
            {/if}
          </div>
        </section>
      </PaneTab>
    {/if}
    {#if open}
      <PaneTab side="bottom" id="server" label="Test server" order={4}>
        <TestServer overlay={{ kind: "request", id }} />
      </PaneTab>
    {/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
  </div>
{/if}

<style>
  .page:focus {
    outline: none;
  }
  /* As tall as the place it is in, so a map fills what is left. */
  .page {
    flex: 1 1 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .maps {
    flex: 1;
    min-height: 320px;
    display: flex;
    flex-direction: column;
  }
  .pair,
  .three {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-rows: minmax(0, 1fr);
  }
  .pair[hidden] {
    display: none;
  }
  .side {
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .title {
    display: flex;
    align-items: baseline;
    gap: 12px;
    flex-wrap: wrap;
  }
  h2 {
    font-size: 16px;
    margin-bottom: 4px;
  }
  h3 {
    font-size: 14px;
    margin-top: 24px;
  }
  .badge {
    font-size: 12px;
    padding: 1px 8px;
    border-radius: 10px;
    background: var(--border);
  }
  .state.submitted {
    background: var(--accent);
    color: var(--on-accent);
  }
  .state.changes_requested {
    background: #d4a72c;
    color: black;
  }
  .state.approved,
  .state.committed {
    background: #1a7f37;
    color: white;
  }
  .state.rejected {
    background: #cf222e;
    color: white;
  }
  .badge.resolved {
    font-size: 11px;
  }
  .files ul {
    list-style: none;
    padding: 0;
    margin: 4px 0;
  }
  .files li {
    display: flex;
    gap: 8px;
    align-items: baseline;
    flex-wrap: wrap;
    padding: 2px 6px;
    border-radius: 4px;
  }
  .files li.picked {
    background: color-mix(in srgb, var(--accent) 15%, transparent);
  }
  .bad {
    color: var(--error, #cf222e);
  }
  .provenance code {
    font-size: 13px;
  }
  .description {
    white-space: pre-wrap;
  }
  .warn-box {
    border: 1px solid #d4a72c;
    background: color-mix(in srgb, #d4a72c 12%, transparent);
    border-radius: 6px;
    padding: 4px 12px;
    margin: 8px 0;
  }
  .reason {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin: 6px 0;
  }
  .warn-box ul {
    margin: 0 0 6px;
  }
  .report ul {
    margin: 4px 0;
  }
  .report li.error {
    color: var(--error, #cf222e);
  }
  .ok {
    color: #1a7f37;
  }
  .views {
    display: flex;
    gap: 4px;
    align-items: center;
    flex-wrap: wrap;
    margin: 12px 0 4px;
  }
  .views button[aria-pressed="true"] {
    background: var(--accent);
    color: var(--on-accent);
  }
  .views .muted {
    font-size: 12px;
    margin-left: 8px;
  }
  /* Each map in a cell of its own (a MapCanvas is several elements), and
     the maps level at the bottom: only the first has the view menu above. */
  /* Side by side, the maps start level: only the first has the view menu
     above, so the menus share a row and the maps the row below. */
  .both {
    grid-template-columns: 1fr 1fr;
    grid-template-rows: auto minmax(0, 1fr);
    column-gap: 8px;
  }
  .both > .side {
    display: grid;
    grid-row: span 2;
    grid-template-rows: subgrid;
  }
  .both > .side > :global(.layout) {
    grid-row: 2;
  }
  .side {
    min-width: 0;
  }
  .three {
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
  }
  .three h4 {
    margin: 0 0 4px;
    font-size: 13px;
  }
  .timeline {
    list-style: none;
    padding: 0;
    margin: 0;
  }
  .timeline > li {
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 6px 10px;
    margin: 6px 0;
  }
  .timeline > li.event {
    border: 0;
    padding: 2px 10px;
    color: var(--muted);
  }
  .timeline > li.event .body {
    color: var(--fg, inherit);
  }
  .timeline > li.resolved {
    opacity: 0.7;
  }
  .replies {
    list-style: none;
    padding-left: 16px;
    margin: 4px 0;
    border-left: 2px solid var(--border);
  }
  .who {
    font-size: 13px;
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
    align-items: baseline;
  }
  .body {
    margin: 2px 0 4px;
    white-space: pre-wrap;
  }
  .thread-actions {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    flex-wrap: wrap;
  }
  textarea {
    width: 100%;
    box-sizing: border-box;
    padding: 6px 8px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
    color: inherit;
    font: inherit;
  }
  .thread-actions textarea {
    flex: 1 1 100%;
  }
  .new-comment {
    margin-top: 12px;
  }
  .new-comment > label {
    font-weight: 600;
    display: block;
    margin-bottom: 4px;
  }
  .row {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
    margin-top: 6px;
  }
  .about {
    display: flex;
    gap: 12px;
    flex-wrap: wrap;
    flex: 1;
  }
  .about .disabled {
    color: var(--muted);
  }
  .decide {
    margin-top: 16px;
    border-top: 1px solid var(--border);
  }
  .error {
    color: #cf222e;
  }
</style>
