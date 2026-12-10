<script lang="ts">
  // A review request: where the copy came from, the checks of the version
  // proposed, the changes against its origin (for maps also drawn, before
  // and after, with the changed tiles marked), the thread of comments, and
  // what the reader may do: review it, or, as its author, withdraw or
  // resubmit it.
  import { untrack } from "svelte";
  import DiffBody from "./DiffBody.svelte";
  import ImpactView from "./ImpactView.svelte";
  import MapCanvas from "./MapCanvas.svelte";
  import {
    addComment,
    commitRequest,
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
    type MapView,
    type RequestDetail,
    type ReviewComment,
  } from "./api";
  import { listKeys } from "./keys";
  import { refreshProblems } from "./problems.svelte";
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
  let changes = $state.raw<Changes | null>(null);
  /** The version the changes were read for. */
  let changesVersion = $state<number | null>(null);
  let maps = $state.raw<{ old: MapView | null; new: MapView } | null>(null);
  let error = $state<string | null>(null);
  let busy = $state(false);

  /** The tile pointed out on both maps, and offered to comment on. */
  let focus = $state<{ x: number; y: number } | null>(null);
  /** A line of the newer text, offered to comment on. */
  let line = $state<number | null>(null);
  let view = $state<"new" | "old" | "both">("new");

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
    tab.describe(d.path, false);
    // The changes are read again only when the version shown moves.
    if (changes && changesVersion === d.version) return;
    const diff = await requestDiff(id);
    changes = diff.changes;
    changesVersion = diff.version;
    if (diff.changes.structure?.kind === "map") {
      const [n, o] = await Promise.all([
        requestMap(id, "new"),
        diff.from ? requestMap(id, "old").catch(() => null) : null,
      ]);
      maps = { old: o, new: n };
    } else {
      maps = null;
    }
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

  const changedTiles = $derived(
    changes?.structure?.kind === "map"
      ? changes.structure.tiles.map((t) => ({ x: t.x, y: t.y }))
      : [],
  );
  const commented = $derived(
    commentedTiles(detail?.comments ?? []).map((t) => ({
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
    detail?.problems.filter((p) => p.level === "error").length ?? 0,
  );

  function show(t: { x: number; y: number }) {
    focus = { ...t };
    anchor = "tile";
  }

  function onpointer(e: { x: number; y: number; kind: string }) {
    if (e.kind === "down") show(e);
  }

  function pickLine(n: number) {
    line = n;
    anchor = "line";
    document.getElementById(`comment-${id}`)?.focus();
  }

  function postComment() {
    const body = commentText.trim();
    if (!body) return;
    const at =
      anchor === "tile" && focus
        ? { x: focus.x, y: focus.y }
        : anchor === "line" && line !== null
          ? { line }
          : {};
    return run(async () => {
      await addComment(id, { body, ...at });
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
    const version = detail.version;
    return run(async () => {
      detail = await reviewRequest(
        id,
        action,
        reviewText,
        version,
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

  function commitLink(commit: string): string {
    return detail
      ? formatRoute({ kind: "file", path: detail.path, at: commit })
      : "#";
  }
</script>

{#snippet comment(c: ReviewComment)}
  <div class="who">
    <strong>{c.author}</strong>
    {#if c.kind !== "comment"}{EVENT_NAMES[c.kind]}{/if}
    {#if anchorOf(c)}
      on
      {#if c.x !== null && c.y !== null}
        <button class="link" onclick={() => show({ x: c.x!, y: c.y! })}>
          {anchorOf(c)}
        </button>
      {:else}
        {anchorOf(c)}
      {/if}
    {/if}
    {#if c.version !== null && detail && c.version !== detail.version}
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
  {@const d = detail}
  <div class="page" tabindex="-1">
    <div class="title">
      <h2>{d.title}</h2>
      <span class="badge state {d.state}">{STATE_NAMES[d.state]}</span>
      <span class="muted">#{d.id}</span>
    </div>
    <p class="provenance">
      {d.mine ? "Your" : `${d.author}'s`} copy →
      <a href={formatRoute({ kind: "file", path: d.path })}>
        <code>{d.path}</code>
      </a>.
      {#if d.origin}
        Started from
        {#if d.origin.last_change}
          <a href={commitLink(d.origin.last_change.commit)}>
            <code>{d.origin.last_change.commit.slice(0, 9)}</code>
          </a>
          ({d.origin.last_change.date.slice(0, 10)}, “{d.origin.last_change
            .subject}”).
        {:else}
          <code>{d.origin.commit.slice(0, 9)}</code>.
        {/if}
      {:else}
        A new file, with no origin.
      {/if}
      Version {d.version ?? "?"}.
      {#if d.mine && d.copy_id !== null}
        <a href={formatRoute({ kind: "copy", id: d.copy_id })}>
          Open your copy
        </a>
      {/if}
    </p>
    {#if d.reviewer && d.state !== "submitted"}
      <p class="muted">Last reviewed by {d.reviewer}.</p>
    {/if}
    {#if d.state === "committed" && d.commit_hash}
      <p class="ok">
        Committed to git as
        <a href={commitLink(d.commit_hash)}>
          <code>{d.commit_hash.slice(0, 9)}</code>
        </a>; the copy is gone.
      </p>
    {:else if d.state === "approved"}
      <div class="warn-box">
        <p>
          Approved, but not committed: the conversation below says why.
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

    {#if d.stale}
      <div class="warn-box">
        <p>
          The file has changed in git since the copy was started:
          {d.newer_commits.length}{d.newer_commits.length >= 20 ? "+" : ""} newer
          commit{d.newer_commits.length === 1 ? "" : "s"}.
          {d.mine
            ? "Bring them into your copy (in the copy's page) before it can be approved."
            : "The author must bring them into the copy before it can be approved."}
        </p>
        {#if d.newer_commits.length}
          <ul>
            {#each d.newer_commits as c (c.commit)}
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

    {#if d.problems.length}
      <details class="report" open={errors > 0}>
        <summary>
          Checks of version {d.version}:
          {errors} error{errors === 1 ? "" : "s"},
          {d.problems.length - errors} warning{d.problems.length - errors === 1
            ? ""
            : "s"}
        </summary>
        <ul aria-label="Problems in the version proposed">
          {#each d.problems as p, i (i)}
            <li class={p.level}>
              {#if p.line}line {p.line}:{/if}
              {p.message}
            </li>
          {/each}
        </ul>
      </details>
    {:else}
      <p class="ok">The checks found nothing wrong in version {d.version}.</p>
    {/if}

    {#if maps}
      <section aria-label="The map before and after">
        <div class="views" role="group" aria-label="Show">
          <button aria-pressed={view === "new"} onclick={() => (view = "new")}>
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
          <span class="muted">
            Changed tiles are outlined; tiles with open comments are yellow.
            Click a tile to comment on it.
          </span>
        </div>
        <div class:both={view === "both"}>
          {#if view !== "old"}
            <div class="side">
              <MapCanvas
                map={maps.new}
                {index}
                path={d.path}
                label={`The map as proposed, ${maps.new.width} by ${maps.new.height}.`}
                heading={false}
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
                path={d.path}
                label={`The map before, ${maps.old.width} by ${maps.old.height}.`}
                heading={false}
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

    {#if changes}
      <h3>Changes</h3>
      <DiffBody
        result={changes}
        path={d.path}
        oldUrl={d.origin ? requestContentUrl(d.id, "old") : null}
        newUrl={requestContentUrl(d.id, "new")}
        onshow={show}
        online={pickLine}
      />
    {/if}

    {#if [".arc", ".trs", ".face"].some((e) => d.path.endsWith(e)) && d.origin}
      <ImpactView {id} version={d.version} {index} bind:breaking />
    {/if}

    <h3>Conversation</h3>
    <ol class="timeline">
      {#each entries as e (e.comment.id)}
        <li
          class:event={e.comment.kind !== "comment"}
          class:resolved={e.comment.resolved}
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
                <button class="link" onclick={() => (replyTo = null)}>
                  Cancel
                </button>
              {:else}
                <button
                  class="link"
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
                  class="link"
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
          use:listKeys
        >
          <label>
            <input type="radio" bind:group={anchor} value="request" />
            the whole request
          </label>
          <label class:disabled={!focus}>
            <input
              type="radio"
              bind:group={anchor}
              value="tile"
              disabled={!focus}
            />
            {focus ? `tile ${focus.x}, ${focus.y}` : "a tile (click one)"}
          </label>
          <label class:disabled={line === null}>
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

    {#if d.can_review || (d.mine && open)}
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
              title={`Approve version ${d.version}`}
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
            {#if d.state !== "approved" && d.copy_id !== null}
              <button
                class="link"
                onclick={() => go({ kind: "copy", id: d.copy_id! })}
              >
                Edit your copy
              </button>
              <span class="muted"> Saving the copy updates the request. </span>
            {/if}
          {/if}
        </div>
      </section>
    {/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
  </div>
{/if}

<style>
  .page:focus {
    outline: none;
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
    color: white;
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
    color: white;
  }
  .views .muted {
    font-size: 12px;
    margin-left: 8px;
  }
  /* Each map in a cell of its own (a MapCanvas is several elements), and
     the maps level at the bottom: only the first has the view menu above. */
  .both {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
    align-items: end;
  }
  .side {
    min-width: 0;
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
