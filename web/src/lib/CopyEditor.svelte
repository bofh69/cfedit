<script lang="ts">
  import { useShortcuts } from "./shortcuts.svelte";
  import ImpactView from "./ImpactView.svelte";
  import TestServer from "./TestServer.svelte";
  import MoveDialog from "./MoveDialog.svelte";
  import DuplicateDialog from "./DuplicateDialog.svelte";
  import { useCommands, type Command } from "./commands.svelte";
  import type { Problem } from "./checks";
  import { summaryOf } from "./checks.svelte";
  import { tick, untrack } from "svelte";
  import BookmarkButton from "./BookmarkButton.svelte";
  import { noteOpened } from "./bookmarks.svelte";
  import ArchEditor from "./ArchEditor.svelte";
  import FaceEditor from "./FaceEditor.svelte";
  import TreasureEditor from "./TreasureEditor.svelte";
  import DialogueEditor from "./DialogueEditor.svelte";
  import QuestEditor from "./QuestEditor.svelte";
  import AnimEditor from "./AnimEditor.svelte";
  import { isAnimFile } from "./animfile";
  import LicenseEditor from "./LicenseEditor.svelte";
  import { isLicenceFile } from "./licensefile";
  import IconButton from "./IconButton.svelte";
  import MapEditor from "./MapEditor.svelte";
  import PaneTab from "./PaneTab.svelte";
  import { panes } from "./panes.svelte";
  import CodeEditor from "./CodeEditor.svelte";
  import {
    checkCopy,
    copyContentUrl,
    copyDetail,
    type SavedProblem,
    copyText,
    discardCopy,
    listCopies,
    rebaseCopy,
    restoreVersion,
    submitRequest,
    type RebaseConflict,
    saveCopy,
    type ArchIndex,
    type CopyDetail,
    type CopyInfo,
    type MapInfo,
  } from "./api";
  import { go, goToFile } from "./route";
  import { dropDraft, keepDraft, loadDraft, type Draft } from "./drafts";
  import { STATE_NAMES } from "./requests";
  import { tabContext } from "./tabs.svelte";
  import { keepView } from "./mapview.svelte";
  import { isPng, pngSize } from "./newfile";
  import { inDialog, inField, listKeys, shownElement, tableKeys } from "./keys";
  import { UndoHistory, undoKey } from "./history.svelte";

  let {
    id,
    tile,
    index,
    onchange,
  }: {
    id: number;
    /** A tile to scroll to and point out on a map. */
    tile?: { x: number; y: number };
    index: ArchIndex | null;
    onchange: () => void;
  } = $props();
  const tab = tabContext();

  // A map being edited counts as opened lately, under the copy's path.
  $effect(() => {
    if (detail && isMap && tab.active()) {
      const p = detail.path;
      untrack(() => noteOpened(p));
    }
  });

  let detail = $state<CopyDetail | null>(null);
  /** The server's checks of the current version. */
  let report = $state<{ version: number; problems: SavedProblem[] } | null>(
    null,
  );
  let codeEditor = $state<{ gotoLine: (n: number) => void } | null>(null);
  let text = $state("");
  let saved = $state("");
  /** The map's problems, from the map editor's checks. */
  let mapProblems = $state.raw<Problem[]>([]);
  let message = $state("");
  let busy = $state(false);
  let error = $state<string | null>(null);
  let mode = $state<"map" | "text">("map");
  /** The map's name and size, for the title row. */
  let mapInfo = $state<MapInfo | null>(null);
  let conflict = $state<RebaseConflict | null>(null);
  let rebased = $state<string | null>(null);
  /** An older version being looked at, read-only. */
  let viewing = $state<{ number: number; text: string } | null>(null);
  /** The Move dialog is open. */
  let moving = $state(false);
  /** The "Copy to a new file" dialog is open. */
  let duplicating = $state(false);
  let moved = $state<string | null>(null);
  /**
   * Unsaved edits this browser kept for the copy: `restored` when they were
   * brought back on opening it, `stale` when they were made to an older
   * version and wait for the user to say whether to bring them back.
   */
  let draft = $state<{ kind: "restored" | "stale"; draft: Draft } | null>(null);

  const dirty = $derived(detail !== null && text !== saved);
  const isMap = $derived(
    text.startsWith("arch map") || saved.startsWith("arch map"),
  );
  /** Arch, face, treasure, dialogue, quest, scene and licence files also have a form view. */
  const formKind = $derived(
    detail?.path.endsWith(".arc")
      ? "arch"
      : detail?.path.endsWith(".face")
        ? "face"
        : detail?.path.endsWith(".trs")
          ? "treasure"
          : detail?.path.endsWith(".msg")
            ? "dialogue"
            : detail?.path.endsWith(".quests")
              ? "quest"
              : detail && isAnimFile(detail.path, saved || text)
                ? "scene"
                : detail && isLicenceFile(detail.path)
                  ? "licence"
                  : null,
  );
  const changedUpstream = $derived(detail?.changed_in_git === true);
  /** Images are shown, and replaced by uploading another. */
  const isImage = $derived(detail?.path.endsWith(".png") === true);
  let imageNote = $state<string | null>(null);

  async function replaceImage(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = "";
    if (!file || !detail?.current || busy || locked) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!isPng(bytes)) {
      error = `${file.name} is not a PNG.`;
      return;
    }
    const size = pngSize(bytes);
    imageNote =
      size && (size.width % 32 || size.height % 32)
        ? `It is ${size.width} × ${size.height}: faces are usually a multiple of 32 pixels each way.`
        : null;
    const current = detail.current.number;
    await run(async () => {
      await saveCopy(
        id,
        current,
        new Blob([bytes], { type: "image/png" }),
        message || `Replaced with ${file.name}`,
      );
      message = "";
      detail = await copyDetail(id);
      onchange();
      void refreshReport();
    });
  }
  /**
   * You may no longer change this copy (you lost `edit` on its path), or
   * it waits to be committed after its review request was approved: it is
   * shown read-only.
   */
  const locked = $derived(
    detail !== null && (!detail.can_edit || detail.state !== "open"),
  );
  /** The form to submit the copy for review is open. */
  let submitting = $state(false);
  let requestTitle = $state("");
  let requestDescription = $state("");
  /** Your other copies that may go into the request with this one. */
  let others = $state.raw<CopyInfo[]>([]);
  /** Those picked to go with it. */
  let along = $state<number[]>([]);
  $effect(() => {
    if (!submitting) return;
    const self = id;
    listCopies()
      .then(
        (all) =>
          (others = all.filter(
            (c) =>
              c.id !== self && c.state === "open" && c.request_id === undefined,
          )),
      )
      .catch(() => (others = []));
  });

  /** Why to commit directly although it breaks other files, once the
   * server has said it does. */
  let breaksReason = $state("");
  let needsReason = $state(false);
  /** Files and copies the direct commit would break, by the impact check. */
  let breaking = $state(0);
  /** The files going in the commit, and their versions, for the check. */
  const commitFiles = $derived(
    detail
      ? [
          `${detail.path}:${detail.current?.number}`,
          ...along.map((c) => {
            const o = others.find((o) => o.id === c);
            return `${o?.path}:${o?.current?.number}`;
          }),
        ]
      : [],
  );
  /** The impact check is shown when an arch, treasure or face file that
   * is in git goes in. */
  const impactChecked = $derived(
    detail?.can_commit === true &&
      [
        detail.origin_commit ? detail.path : "",
        ...along.map((c) => {
          const o = others.find((o) => o.id === c);
          return o?.origin_commit ? o.path : "";
        }),
      ].some((p) => [".arc", ".trs", ".face"].some((e) => p.endsWith(e))),
  );

  function submitForReview(direct = false) {
    if (!detail || dirty) return;
    const versions = [
      detail.current?.number ?? 0,
      ...along.map((c) => others.find((o) => o.id === c)?.current?.number ?? 0),
    ];
    return run(async () => {
      let r;
      try {
        r = await submitRequest(
          [id, ...along],
          requestTitle,
          requestDescription,
          direct ? { versions, breaksReason } : undefined,
        );
      } catch (e) {
        if (direct && /say why/.test((e as Error).message)) needsReason = true;
        throw e;
      }
      breaksReason = "";
      needsReason = false;
      submitting = false;
      requestTitle = "";
      requestDescription = "";
      along = [];
      // Committed directly, the copy is gone: its record is the request.
      if (!direct) detail = await copyDetail(id);
      onchange();
      go({ kind: "request", id: r.id });
    });
  }

  /**
   * The copy `detail` belongs to. The old copy stays in place until the
   * new one has loaded: clearing it first would leave the editor, still
   * being torn down, reading a copy that is gone.
   */
  let loadedId = $state<number | null>(null);
  const loading = $derived(loadedId !== id);

  async function load(isCurrent: () => boolean = () => true) {
    const want = id;
    const opening = untrack(() => loadedId) !== want;
    const [d, t, kept] = await Promise.all([
      copyDetail(want),
      copyText(want),
      opening ? loadDraft(want) : null,
    ]);
    if (!isCurrent()) return;
    error = null;
    viewing = null;
    detail = d;
    text = saved = t;
    if (opening) {
      draft = null;
      const editable = d.can_edit && d.state === "open";
      if (kept && kept.path === d.path && kept.text !== t && editable) {
        if (kept.base === d.current?.number) {
          text = kept.text;
          draft = { kind: "restored", draft: kept };
        } else draft = { kind: "stale", draft: kept };
      }
    }
    // Undo in the forms goes on across saves and restores of one copy.
    if (loadedId !== want) {
      formHistory.clear();
    }
    loadedId = want;
    void refreshReport();
  }

  /** Asks the server to check the current version. */
  async function refreshReport() {
    const want = id;
    const number = detail?.current?.number;
    if (number === undefined) {
      report = null;
      return;
    }
    try {
      const r = await checkCopy(want, number);
      if (want === id && detail?.current?.number === number)
        report = { version: number, problems: r.problems };
    } catch {
      report = null;
    }
  }

  /** Shows line `n` in the text. */
  async function showLine(n: number) {
    if (isMap || formKind) switchMode("text");
    viewing = null;
    await tick();
    await tick();
    codeEditor?.gotoLine(n);
  }

  $effect(() => {
    void id;
    error = null;
    let current = true;
    load(() => current).catch((e: Error) => current && (error = e.message));
    return () => {
      current = false;
    };
  });

  /**
   * Reads the copy's state again (its review request may have been
   * reviewed meanwhile), keeping the editor as it is: only when the copy
   * has not been saved elsewhere since.
   */
  async function refreshDetail() {
    const want = id;
    const number = detail?.current?.number;
    if (loadedId !== want || number === undefined) return;
    try {
      const d = await copyDetail(want);
      if (want === id && d.current?.number === detail?.current?.number)
        detail = d;
    } catch (e) {
      // Committed (or discarded elsewhere): the tab shows the file in git.
      if (want === id && (e as Error).message === "no such copy" && detail)
        tab.replace({ kind: "file", path: detail.path });
      // Otherwise not now; the next time the tab comes to the front.
    }
  }

  // ... when its tab comes to the front, and when the window does.
  $effect(() => {
    if (!tab.active()) return;
    untrack(() => void refreshDetail());
    const onfocus = () => void refreshDetail();
    window.addEventListener("focus", onfocus);
    return () => window.removeEventListener("focus", onfocus);
  });

  /** What the window title names: the map's or the arch's name. */
  const titleName = $derived.by(() => {
    if (!detail) return null;
    const base = detail.path.split("/").at(-1) ?? detail.path;
    if (isMap) {
      const header = text.slice(0, text.search(/^end\r?$/m) >>> 0);
      return /^name (.+?)\r?$/m.exec(header)?.[1]?.trim() || base;
    }
    if (formKind === "arch")
      return /^Object (.+?)\r?$/m.exec(text)?.[1]?.trim() || base;
    return base;
  });

  $effect(() => {
    if (!titleName || !tab.active()) return;
    document.title = `CF Creator - ${titleName}`;
    return () => {
      document.title = "CF Creator";
    };
  });

  // The tab shows the file's name, and whether it has unsaved edits.
  $effect(() => {
    if (!detail) return;
    tab.describe(detail.path, dirty);
  });

  // Ask before closing the tab with unsaved edits.
  $effect(() => {
    if (!dirty || !detail) return;
    const path = detail.path;
    const copy = id;
    tab.guard(() => {
      const close = confirm(
        `You have unsaved changes to ${path}. Close it without saving them?`,
      );
      if (close) void dropDraft(copy);
      return close;
    });
    return () => tab.guard(null);
  });

  // Warn before leaving the page with unsaved edits.
  $effect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  });

  // Unsaved edits are kept in the browser as they are made, and forgotten
  // once saved or thrown away. Kept edits the user has not yet said what to
  // do with are left alone.
  $effect(() => {
    if (loading || locked || isImage || draft?.kind === "stale") return;
    const copy = id;
    const path = detail?.path;
    const base = detail?.current?.number;
    const t = text;
    if (!dirty || !path || base === undefined) {
      void dropDraft(copy);
      return;
    }
    const timer = setTimeout(
      () => void keepDraft({ id: copy, path, base, text: t }),
      300,
    );
    return () => clearTimeout(timer);
  });

  /** Brings back kept edits made to an older version. */
  function bringBackDraft() {
    if (draft?.kind !== "stale") return;
    text = draft.draft.text;
    draft = { kind: "restored", draft: draft.draft };
  }

  /** Throws away the edits kept in the browser, and any made since. */
  function throwAwayDraft() {
    if (!draft) return;
    if (
      draft.kind === "restored" &&
      text !== draft.draft.text &&
      !confirm("Throw away the brought-back edits and the edits made since?")
    )
      return;
    draft = null;
    text = saved;
    void dropDraft(id);
  }

  const draftTime = $derived(
    draft
      ? new Date(draft.draft.at).toLocaleString(undefined, {
          dateStyle: "medium",
          timeStyle: "short",
        })
      : "",
  );

  async function run(action: () => Promise<void>) {
    busy = true;
    error = null;
    try {
      await action();
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = false;
    }
  }

  /** Errors the checks found in the saved version. */
  const checkErrors = $derived(
    report?.problems.filter((p) => p.level === "error").length ?? 0,
  );

  let saveDialog: HTMLDialogElement | undefined = $state();
  let saveOpen = $state(false);

  /** Opens the dialog that saves a version, with a message. */
  function openSave() {
    if (locked || viewing !== null) return;
    error = null;
    saveOpen = true;
    saveDialog?.showModal();
  }

  async function saveFromDialog() {
    await save();
    if (!error) saveDialog?.close();
  }

  function save() {
    if (!detail?.current || !dirty || busy || locked) return;
    const current = detail.current.number;
    // What is sent; edits made while the save is on its way stay.
    const sent = text;
    return run(async () => {
      await saveCopy(id, current, sent, message);
      message = "";
      saved = sent;
      draft = null;
      detail = await copyDetail(id);
      onchange();
      void refreshReport();
    });
  }

  function restore(number: number) {
    if (locked) return;
    if (
      dirty &&
      !confirm("Discard your unsaved edits and restore this version?")
    )
      return;
    return run(async () => {
      await restoreVersion(id, number);
      await load();
      onchange();
    });
  }

  function bringIn() {
    if (locked) return;
    if (dirty) {
      alert("Save your changes first, then bring in the changes from git.");
      return;
    }
    return run(async () => {
      conflict = null;
      const r = await rebaseCopy(id);
      if (!r.ok) {
        conflict = r.conflict;
        return;
      }
      await load();
      rebased = r.version
        ? `Brought in the changes from git as version ${r.version.number}.`
        : "Your copy now starts from the latest git version; nothing in it had to change.";
      onchange();
    });
  }

  function view(number: number) {
    return run(async () => {
      viewing = { number, text: await copyText(id, number) };
    });
  }

  function discard() {
    if (!detail) return;
    if (
      !confirm(
        `Discard your copy of ${detail.path} and all its versions? This cannot be undone.`,
      )
    )
      return;
    const path = detail.path;
    return run(async () => {
      await discardCopy(id);
      text = saved;
      onchange();
      // The copy's tab shows the file in git instead.
      tab.replace({ kind: "file", path });
    });
  }

  /**
   * Goes to a neighbouring map: opens your copy of it in a tab of its own,
   * starting one from git if you have none. This copy stays open in its
   * tab, unsaved edits and all.
   */
  /** Follows an exit: to the user's copy of the map in the editor, or to
   * the map in the viewer when they have none. */
  async function openMap(path: string, at?: { x: number; y: number }) {
    await run(() => goToFile(path, at));
  }

  // ── Undo for the arch and face forms ─────────────────────────────
  // Each change a form makes is a step; the map editor keeps its own.
  const formHistory = new UndoHistory<string>();
  const formShown = $derived(
    formKind !== null &&
      !isMap &&
      mode === "map" &&
      viewing === null &&
      !locked,
  );

  function formChange(t: string) {
    if (t === text) return;
    formHistory.record(text);
    text = t;
  }

  /** Undoes (or redoes) the last change made in the form. */
  function formStep(how: "undo" | "redo") {
    const to = formHistory[how](() => text);
    if (to !== undefined) text = to;
  }

  useShortcuts(() => [
    {
      title: "Editing a copy",
      keys: [
        ...(locked
          ? []
          : ([["Ctrl+S", "Save a version"]] as [string, string][])),
        ...((isMap || formKind) && viewing === null
          ? ([
              ["Ctrl+E", `Switch between ${isMap ? "Map" : "Form"} and Text`],
            ] as [string, string][])
          : []),
        ...(formShown
          ? ([
              ["Ctrl+Z", "Undo in the form"],
              ["Ctrl+Y, Ctrl+Shift+Z", "Redo in the form"],
            ] as [string, string][])
          : []),
      ],
    },
  ]);

  /**
   * Saves a version. A field being edited takes its value on blur; finish
   * it first, so the save has it, then give it focus back.
   */
  function saveFromKeys() {
    const field = document.activeElement;
    const had = field instanceof HTMLElement && field !== document.body;
    if (had) field.blur();
    void tick().then(() => {
      if (had && field.isConnected) field.focus();
      return save();
    });
  }

  /** Shows the map (or form) or the text, and focuses it. */
  function switchMode(to: "map" | "text") {
    const field = document.activeElement;
    if (field instanceof HTMLElement && field !== document.body) field.blur();
    mode = to;
    void tick().then(() => {
      const q = (sel: string) => shownElement(sel);
      const el =
        mode === "text"
          ? q('.cm-content[aria-label="File text"]')
          : (q("main [role=application]") ??
            q(".modes button[aria-pressed=true]"));
      el?.focus();
    });
  }

  useCommands(() => {
    const g = "Editing a copy";
    const out: Command[] = locked
      ? []
      : [
          {
            label: "Save a version",
            group: g,
            keys: "Ctrl+S",
            run: saveFromKeys,
          },
        ];
    const as = locked ? "Show as" : "Edit as";
    if ((isMap || formKind) && viewing === null)
      out.push(
        mode === "map"
          ? {
              label: `${as} text`,
              group: g,
              keys: "Ctrl+E",
              run: () => switchMode("text"),
            }
          : {
              label: `${as} ${isMap ? "a map" : "a form"}`,
              group: g,
              keys: "Ctrl+E",
              run: () => switchMode("map"),
            },
      );
    return out;
  });

  function onkeydown(e: KeyboardEvent) {
    // A tab that is not in front answers no keys.
    if (!tab.active()) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "s") {
      e.preventDefault();
      saveFromKeys();
      return;
    }
    if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "e") {
      if (!(isMap || formKind) || inDialog(e)) return;
      // Map (or Form) and Text, from anywhere, the text box included.
      e.preventDefault();
      switchMode(mode === "map" ? "text" : "map");
      return;
    }
    // Fields keep their own undo while typing in them.
    if (!formShown || !mod || e.defaultPrevented || inField(e) || inDialog(e))
      return;
    const how = undoKey(e);
    if (how) {
      e.preventDefault();
      formStep(how);
    }
  }
</script>

<svelte:window {onkeydown} />

{#snippet copyTools()}
  <span class="copytools">
    {#if detail}<BookmarkButton path={detail.path} tip="end" />{/if}
    {#if isMap || formKind}
      <div
        class="modes"
        role="group"
        aria-label={locked ? "Show as" : "Edit as"}
        {@attach listKeys({ grid: true })}
      >
        <button
          aria-pressed={mode === "map"}
          onclick={() => (mode = "map")}
          title="Ctrl+E switches"
        >
          {isMap ? "Map" : "Form"}
        </button>
        <button
          aria-pressed={mode === "text"}
          onclick={() => (mode = "text")}
          title="Ctrl+E switches"
        >
          Text
        </button>
      </div>
    {/if}
    {#if !locked}
      <IconButton
        icon="save"
        label="Save a version…"
        shortcut="Ctrl+S"
        hint={dirty
          ? "Save your changes as a new version, with a message if you like. Ctrl+S saves at once."
          : "Nothing to save: all changes are saved."}
        tip="end"
        badge={dirty || undefined}
        disabled={busy || viewing !== null}
        onclick={openSave}
      />
      <span class="muted savestate" aria-live="polite">
        {dirty ? "Unsaved changes" : "All changes saved"}
      </span>
    {/if}
    {#if checkErrors}
      <button
        class="minor checks"
        onclick={() => panes.reveal("bottom", "copy")}
        title="The checks of the saved version found errors"
      >
        Checks: {checkErrors} error{checkErrors === 1 ? "" : "s"}
      </button>
    {/if}
  </span>
{/snippet}

<dialog
  class="savedlg"
  bind:this={saveDialog}
  aria-labelledby={`save-title-${id}`}
  onclose={() => (saveOpen = false)}
>
  <form
    onsubmit={(e) => {
      e.preventDefault();
      void saveFromDialog();
    }}
  >
    <h2 id={`save-title-${id}`}>Save a version</h2>
    <p class="muted">
      {#if dirty}
        Your edits become version {(detail?.current?.number ?? 0) + 1}.
      {:else}
        There is nothing to save.
      {/if}
      {#if isMap && mapProblems.length}
        The map has {summaryOf(mapProblems)} (F8 goes to them).
      {/if}
    </p>
    <label>
      What did you change? (optional)
      <input
        type="text"
        bind:value={message}
        disabled={busy}
        aria-label="Version message"
      />
    </label>
    {#if error && saveOpen}<p class="error" role="alert">{error}</p>{/if}
    <div class="buttons">
      <button class="primary" type="submit" disabled={!dirty || busy}>
        Save version
      </button>
      <button type="button" onclick={() => saveDialog?.close()}>Cancel</button>
    </div>
  </form>
</dialog>

{#if !detail || loading}
  {#if error}<p class="error">{error}</p>{:else}<p class="muted">
      Loading…
    </p>{/if}
{:else}
  {#if moved}
    <p class="ok" role="status">
      {moved}
      <button
        class="glyph"
        title="Dismiss"
        aria-label="Dismiss"
        onclick={() => (moved = null)}
      >
        ✕
      </button>
    </p>
  {/if}
  {#if detail.path_taken}
    <div class="warn-box">
      <p>
        A file has been added at <code>{detail.path}</code> in git since you moved
        this copy there: move it somewhere else before it can be committed.
      </p>
    </div>
  {/if}
  {#if changedUpstream}
    <div class="warn-box">
      <p>
        This file has changed in git since you started this copy (now at
        <code>{detail.latest_commit?.slice(0, 9)}</code>).
      </p>
      {#if !locked}
        <button onclick={bringIn} disabled={busy}>
          Bring in changes from git
        </button>
      {/if}
    </div>
  {/if}
  {#if conflict}
    <div class="error-box">
      <p>{conflict.error}.</p>
      {#if conflict.details?.length}
        <ul>
          {#each conflict.details as d, i (i)}<li>{d}</li>{/each}
        </ul>
      {/if}
      <p class="muted">
        Undo or change those edits and try again, or discard the copy and start
        a new one.
      </p>
      <button onclick={() => (conflict = null)}>Dismiss</button>
    </div>
  {/if}
  {#if draft?.kind === "restored" && dirty}
    <p class="ok" role="status">
      Brought back your unsaved edits from {draftTime}, which this browser kept.
      <button class="minor" onclick={throwAwayDraft} disabled={busy}>
        Throw them away
      </button>
      <button
        class="glyph"
        title="Dismiss"
        aria-label="Dismiss"
        onclick={() => (draft = null)}
      >
        ✕
      </button>
    </p>
  {:else if draft?.kind === "stale"}
    <div class="warn-box" role="status">
      <p>
        This browser kept unsaved edits from {draftTime}, made to version {draft
          .draft.base}, but the copy has been saved as version {detail.current
          ?.number ?? 0} since. Bringing them back replaces that version's text with
        them once you save.
      </p>
      <button onclick={bringBackDraft} disabled={busy}>
        Bring them back
      </button>
      <button onclick={throwAwayDraft} disabled={busy}>
        Throw them away
      </button>
    </div>
  {/if}
  {#if rebased}
    <p class="ok">
      {rebased}
      <button
        class="glyph"
        title="Dismiss"
        aria-label="Dismiss"
        onclick={() => (rebased = null)}
      >
        ✕
      </button>
    </p>
  {/if}

  {#if detail.request}
    <p class="in-review">
      This copy is in
      <a href={`#request=${detail.request.id}`}>
        review request #{detail.request.id}
      </a>
      ({STATE_NAMES[detail.request.state]}).
      {#if detail.request.state !== "approved"}
        Saving a version updates the request.
      {/if}
    </p>
  {/if}
  {#if locked}
    <div class="warn-box" role="status">
      <p>
        {#if detail.state !== "open"}
          The review request for this copy has been approved, but it could not
          be committed yet (the request says why), so it is read-only. Withdraw
          the request to change it again.
        {:else}
          You no longer have edit access to {detail.path}, so this copy is
          read-only. You can still look at it and discard it.
        {/if}
      </p>
    </div>
    {#if isMap && mapProblems.length}
      <p class="muted">
        The map has {summaryOf(mapProblems)} (F8 goes to them).
      </p>
    {/if}
  {/if}
  {#if error}<p class="error">{error}</p>{/if}
  {#if viewing}
    <p class="viewing">
      Looking at version {viewing.number} (read-only).
      {#if !locked}
        <button onclick={() => restore(viewing!.number)} disabled={busy}>
          Restore this version
        </button>
      {/if}
      <button onclick={() => (viewing = null)}>Back to current</button>
    </p>
  {/if}

  {#if !(isMap && mode === "map" && viewing === null && !locked)}
    <div class="edbar" role="toolbar" aria-label="Editing tools">
      {#if formShown}
        <IconButton
          icon="undo"
          label="Undo"
          shortcut="Ctrl+Z"
          hint="Undo the last change made in the form"
          disabled={!formHistory.canUndo}
          onclick={() => formStep("undo")}
        />
        <IconButton
          icon="redo"
          label="Redo"
          shortcut="Ctrl+Y"
          hint="Redo what was undone"
          disabled={!formHistory.canRedo}
          onclick={() => formStep("redo")}
        />
      {/if}
      {@render copyTools()}
    </div>
  {/if}

  {#if isMap}
    <!-- Kept mounted while hidden (behind the Text tab, or while an old
         version is shown) so its undo history survives. -->
    <div class="mapwrap" hidden={mode !== "map" || viewing !== null}>
      <MapEditor
        {text}
        tools={locked || mode !== "map" || viewing !== null
          ? undefined
          : copyTools}
        {index}
        readonly={locked}
        active={mode === "map" && viewing === null}
        path={detail.path}
        copyId={detail.id}
        origin={detail.origin_commit
          ? {
              path: detail.moved_from ?? detail.path,
              commit: detail.origin_commit,
            }
          : null}
        focus={tile ?? null}
        onopen={openMap}
        onchange={(t) => (text = t)}
        onproblems={(p) => (mapProblems = p)}
        oninfo={(i) => (mapInfo = i)}
      />
    </div>
    {#if viewing && mode === "map"}
      {#key viewing.number}
        <div class="mapwrap">
          <MapEditor
            text={viewing.text}
            {index}
            readonly
            active
            path={detail.path}
            onopen={openMap}
          />
        </div>
      {/key}
    {/if}
  {/if}
  {#if formKind && !isMap && mode === "map"}
    {#if formKind === "arch"}
      <ArchEditor
        text={viewing ? viewing.text : text}
        path={detail.path}
        {index}
        readonly={viewing !== null || locked}
        onchange={formChange}
      />
    {:else if formKind === "licence"}
      <LicenseEditor
        text={viewing ? viewing.text : text}
        path={detail.path}
        readonly={viewing !== null || locked}
        onchange={formChange}
      />
    {:else if formKind === "scene"}
      <AnimEditor
        text={viewing ? viewing.text : text}
        path={detail.path}
        {index}
        readonly={viewing !== null || locked}
        onchange={formChange}
      />
    {:else if formKind === "quest"}
      <QuestEditor
        text={viewing ? viewing.text : text}
        path={detail.path}
        {index}
        readonly={viewing !== null || locked}
        onchange={formChange}
      />
    {:else if formKind === "dialogue"}
      <DialogueEditor
        text={viewing ? viewing.text : text}
        path={detail.path}
        readonly={viewing !== null || locked}
        onchange={formChange}
      />
    {:else if formKind === "treasure"}
      <TreasureEditor
        text={viewing ? viewing.text : text}
        {index}
        path={detail.path}
        readonly={viewing !== null || locked}
        onchange={formChange}
      />
    {:else}
      <FaceEditor
        text={viewing ? viewing.text : text}
        {index}
        readonly={viewing !== null || locked}
        onchange={formChange}
      />
    {/if}
  {/if}
  {#if isImage}
    {const shownVersion = $derived(viewing?.number ?? detail.current?.number)}
    <div class="image">
      {#if shownVersion !== undefined}
        <img
          src={copyContentUrl(id, shownVersion)}
          alt={`${detail.path}, version ${shownVersion}`}
        />
      {/if}
      {#if viewing === null && !locked}
        <label>
          Replace it with a PNG
          <input
            type="file"
            accept="image/png"
            disabled={busy}
            onchange={(e) => replaceImage(e.currentTarget)}
          />
        </label>
        {#if imageNote}<p class="muted">{imageNote}</p>{/if}
      {/if}
    </div>
  {:else if (!isMap && !formKind) || mode === "text"}
    {#key viewing?.number}
      <CodeEditor
        bind:this={codeEditor}
        value={viewing ? viewing.text : text}
        path={detail.path}
        {index}
        readonly={viewing !== null || locked}
        onchange={(t) => {
          if (viewing === null) text = t;
        }}
      />
    {/key}
  {/if}

  {#if duplicating}
    <DuplicateDialog
      path={detail.path}
      text={isImage ? null : saved}
      imageUrl={detail.current
        ? copyContentUrl(id, detail.current.number)
        : undefined}
      {index}
      onclose={() => {
        duplicating = false;
        onchange();
      }}
    />
  {/if}

  {#if moving}
    <MoveDialog
      copy={detail}
      text={saved}
      {isMap}
      {index}
      onclose={(report) => {
        moving = false;
        if (report === null) return;
        moved = report;
        onchange();
        void load();
      }}
    />
  {/if}

  <PaneTab side="bottom" id="copy" label="File" order={0}>
    <div class="title">
      <span class="badge">private copy</span>
      {#if detail.origin_commit}
        {const copyPath = $derived(detail.path)}
        {const gitPath = $derived(detail.moved_from ?? detail.path)}
        <button
          class="minor"
          onclick={() => {
            // The map opens showing the part of it shown here.
            keepView(copyPath, gitPath);
            go({ kind: "file", path: gitPath });
          }}
        >
          View git version
        </button>
      {/if}
      {#if !locked && !detail.request}
        <button
          class="minor"
          disabled={busy || dirty}
          title={dirty ? "Save your changes first" : undefined}
          onclick={() => (moving = true)}
        >
          Move or rename…
        </button>
      {/if}
      {#if detail.current}
        <button
          class="minor"
          disabled={busy || dirty}
          title={dirty ? "Save your changes first" : undefined}
          onclick={() => (duplicating = true)}
        >
          Copy to a new file…
        </button>
      {/if}
      <button
        class="danger"
        onclick={discard}
        disabled={busy || detail.request !== null}
        title={detail.request ? "Withdraw its review request first" : undefined}
      >
        Discard this copy
      </button>
      {#if isMap && mapInfo}
        <span class="mapinfo">
          <strong>{mapInfo.name ?? "(unnamed map)"}</strong>
          <span class="muted">
            {mapInfo.width} × {mapInfo.height}, {mapInfo.objects} objects
          </span>
        </span>
      {/if}
    </div>
    <p class="muted">
      {#if detail.origin_commit}
        Started from <code>
          {detail.origin_commit.slice(0, 9)}
        </code>{#if detail.moved_from}
          as <code>{detail.moved_from}</code>, which is deleted when this is
          committed{/if}.
      {:else}
        New file.
      {/if}
      Current version {detail.current?.number}.
    </p>
    {#if report && report.problems.length}
      {const errors = $derived(
        report.problems.filter((p) => p.level === "error").length,
      )}
      {const warnings = $derived(report.problems.length - errors)}
      <details class="report" open={errors > 0}>
        <summary>
          Checks of version {report.version}:
          {[
            errors ? `${errors} error${errors > 1 ? "s" : ""}` : "",
            warnings ? `${warnings} warning${warnings > 1 ? "s" : ""}` : "",
          ]
            .filter(Boolean)
            .join(", ")}
        </summary>
        <ul aria-label="Problems in the saved version">
          {#each report.problems as p, i (i)}
            <li class={p.level}>
              {#if p.line}
                <button class="link" onclick={() => showLine(p.line!)}>
                  line {p.line}
                </button>:
              {/if}
              {p.message}
            </li>
          {/each}
        </ul>
      </details>
    {:else if report}
      <p class="muted small">Version {report.version} passes the checks.</p>
    {/if}
  </PaneTab>
  <PaneTab side="bottom" id="versions" label="Versions" order={1}>
    <table {@attach tableKeys}>
      <tbody>
        {#each detail.versions as v (v.number)}
          <tr class={{ current: v.number === detail.current?.number }}>
            <td>{v.number}</td>
            <td>{v.created_at.slice(0, 16).replace("T", " ")}</td>
            <td>{v.message || "—"}</td>
            <td>{v.size} bytes</td>
            <td>
              {#if v.number === detail.current?.number}
                <span class="muted">current</span>
              {:else}
                <button
                  class="minor"
                  onclick={() => view(v.number)}
                  disabled={busy}
                >
                  View
                </button>
                {#if !locked}
                  <button
                    class="minor"
                    onclick={() => restore(v.number)}
                    disabled={busy}
                  >
                    Restore
                  </button>
                {/if}
              {/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </PaneTab>
  {#if !detail.request && !locked}
    <PaneTab side="bottom" id="review" label="Review" order={2}>
      {#if submitting}
        {#if impactChecked}
          <ImpactView
            {id}
            copies={along}
            version={commitFiles.join(",")}
            {index}
            bind:breaking
          />
        {/if}
        <form
          class="submit"
          onsubmit={(e) => {
            e.preventDefault();
            void submitForReview();
          }}
        >
          <label>
            Title
            <input
              type="text"
              bind:value={requestTitle}
              maxlength="200"
              placeholder={`${detail.origin_commit ? "Change" : "Add"} ${detail.path}`}
            />
          </label>
          <label>
            What changed, and why
            <textarea bind:value={requestDescription} rows="3"></textarea>
          </label>
          {#if others.length}
            <fieldset class="along">
              <legend>
                With your other copies (committed together, such as a map and
                the arches it needs)
              </legend>
              {#each others as c (c.id)}
                <label>
                  <input type="checkbox" bind:group={along} value={c.id} />
                  <code>{c.path}</code>
                </label>
              {/each}
            </fieldset>
          {/if}
          {#if report?.problems.some((p) => p.level === "error")}
            <p class="muted">
              The checks found errors in this version: it can be reviewed, but
              not approved until they are fixed.
            </p>
          {/if}
          {#if changedUpstream}
            <p class="muted">
              The file has changed in git: bring in those changes before it can
              be approved.
            </p>
          {/if}
          {#if detail.can_commit && (needsReason || breaking > 0)}
            <label>
              Why commit it although it breaks other files
              <textarea bind:value={breaksReason} rows="2"></textarea>
            </label>
          {/if}
          <div class="buttons">
            <button class="primary" type="submit" disabled={busy || dirty}>
              Submit version {detail.current?.number} for review
            </button>
            {#if detail.can_commit}
              <button
                type="button"
                disabled={busy ||
                  dirty ||
                  ((needsReason || breaking > 0) && !breaksReason.trim())}
                title="Review is optional for this file: commit it to git now"
                onclick={() => submitForReview(true)}
              >
                Commit without review
              </button>
            {/if}
            <button type="button" onclick={() => (submitting = false)}>
              Cancel
            </button>
            {#if dirty}<span class="muted">Save your changes first.</span>{/if}
          </div>
        </form>
      {:else}
        <p>
          <button onclick={() => (submitting = true)} disabled={busy}>
            Submit for review…
          </button>
          <span class="muted">
            A reviewer looks at the changes; once approved they go into git.
            {#if detail.can_commit}Review is optional for this file: you may
              also commit it yourself.{/if}
          </span>
        </p>
      {/if}
    </PaneTab>
  {/if}
  {#if detail.current}
    <PaneTab side="bottom" id="server" label="Test server" order={3}>
      <TestServer overlay={{ kind: "copy", id }} unsaved={dirty} />
    </PaneTab>
  {/if}
{/if}

<style>
  .in-review {
    padding: 4px 10px;
    border-left: 3px solid var(--accent);
    background: var(--panel);
  }
  .along {
    display: flex;
    flex-direction: column;
    gap: 2px;
    border: 1px solid var(--border);
    border-radius: 6px;
  }
  .along label {
    font-weight: normal;
  }
  .submit {
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-width: 640px;
  }
  .submit label {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .submit input,
  .submit textarea {
    padding: 6px 8px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
    color: inherit;
    font: inherit;
  }
  .submit .buttons {
    display: flex;
    gap: 8px;
    align-items: center;
  }
  .title {
    display: flex;
    align-items: baseline;
    gap: 12px;
    flex-wrap: wrap;
  }
  .title + p {
    margin: 6px 0;
  }
  .mapinfo {
    display: inline-flex;
    gap: 8px;
    align-items: baseline;
  }
  .badge {
    font-size: 12px;
    padding: 1px 8px;
    border-radius: 10px;
    background: var(--accent);
    color: var(--on-accent);
  }
  table {
    border-collapse: collapse;
  }
  td {
    padding: 2px 12px 2px 0;
  }
  tr.current {
    font-weight: 600;
  }
  .edbar {
    display: flex;
    gap: 4px;
    align-items: center;
    margin: 0 0 6px;
  }
  /* Map or text, and saving: at the end of the editor's toolbar. */
  .copytools {
    display: inline-flex;
    gap: 8px;
    align-items: center;
    margin-left: auto;
  }
  .savestate {
    font-size: 12px;
    white-space: nowrap;
  }
  .checks {
    color: #c0392b;
    white-space: nowrap;
  }
  .modes {
    display: flex;
    gap: 2px;
    border: 1px solid var(--border);
    border-radius: 6px;
    overflow: hidden;
  }
  .modes button {
    border: 0;
    background: none;
    padding: 4px 10px;
  }
  .modes button[aria-pressed="true"] {
    background: var(--accent);
    color: var(--on-accent);
  }
  /* The map fills what the page leaves. */
  .mapwrap {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .mapwrap[hidden] {
    display: none;
  }
  .savedlg {
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--panel);
    color: var(--text);
    width: min(420px, calc(100vw - 32px));
  }
  .savedlg form {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .savedlg h2 {
    font-size: 16px;
    margin: 0;
  }
  .savedlg p {
    margin: 0;
  }
  .savedlg label {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .savedlg input {
    padding: 6px 8px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
  }
  .savedlg .buttons {
    display: flex;
    gap: 8px;
  }
  .warn-box,
  .error-box {
    border-radius: 6px;
    padding: 8px 12px;
    margin: 8px 0;
  }
  .warn-box {
    border: 1px solid #b9770e;
  }
  .error-box {
    border: 1px solid #c0392b;
  }
  .warn-box p,
  .error-box p {
    margin: 0 0 6px;
  }
  .ok {
    color: #2e8b57;
  }
  .viewing {
    background: var(--panel);
    padding: 8px 12px;
    border-radius: 6px;
  }
  .muted {
    color: var(--muted);
  }
  .error {
    color: #c0392b;
  }
  .report {
    margin: 8px 0;
    padding: 6px 12px;
    border: 1px solid var(--border);
    border-radius: 6px;
  }
  .report ul {
    margin: 6px 0 0;
    padding-left: 18px;
  }
  .report li.error::marker {
    color: #c0392b;
  }
  .report li.warning::marker {
    color: #b9770e;
  }
  .small {
    font-size: 12px;
    margin: 4px 0;
  }
  .image {
    display: flex;
    flex-direction: column;
    gap: 8px;
    align-items: flex-start;
    margin: 8px 0;
  }
  .image img {
    image-rendering: pixelated;
    min-width: 64px;
    min-height: 64px;
    object-fit: contain;
    border: 1px solid var(--border);
  }
</style>
