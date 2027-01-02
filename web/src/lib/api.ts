// Typed access to the crossfire-creator-server API.

import { apiFetch, errorMessage } from "./session.svelte";

export interface FileEntry {
  path: string;
  kind: "arch" | "image" | "arch_data" | "script" | "text";
}

export interface FileList {
  files: FileEntry[];
  truncated: boolean;
}

export interface HistoryEntry {
  commit: string;
  author: string;
  date: string;
  subject: string;
}

export interface ObjectView {
  /** Set by the browser's map model, to address the object in edits. */
  id?: number;
  arch: string;
  x: number;
  y: number;
  attrs: [string, string][];
  msg?: string;
  inventory?: ObjectView[];
}

export interface MapView {
  name: string | null;
  width: number;
  height: number;
  header: [string, string][];
  msg?: string;
  objects: ObjectView[];
}

/** What the page title row says about a map. */
export interface MapInfo {
  name: string | null;
  width: number;
  height: number;
  objects: number;
}

const BASE = "api/v1"; // relative: CF Creator may be served under a path

/** Encodes each path segment, keeping the slashes. */
export function encodePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

export async function request(
  url: string,
  init?: RequestInit,
): Promise<Response> {
  const res = await apiFetch(url, init);
  if (!res.ok) {
    throw new Error(await errorMessage(res));
  }
  return res;
}

export async function listFiles(
  q: string,
  limit = 2000,
  prefix?: string,
): Promise<FileList> {
  const params = new URLSearchParams({ q, limit: String(limit) });
  if (prefix) params.set("prefix", prefix);
  return (await request(`${BASE}/files?${params}`)).json() as Promise<FileList>;
}

/** `?commit=<at>` for reading a file at a commit, or nothing. */
function at(commit?: string): string {
  return commit ? `?commit=${encodeURIComponent(commit)}` : "";
}

/**
 * The bytes as UTF-8 text. Text in another encoding (Crossfire's older
 * files are Latin-1) is refused with why: shown decoded anyway, it would
 * be changed when saved. Binary files (with NUL bytes, as images have)
 * are decoded as before, for what reads them so.
 */
export function utf8Text(bytes: Uint8Array): string {
  if (bytes.includes(0)) return new TextDecoder().decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    // The first byte that is not part of valid UTF-8, and its line.
    let at = 0;
    for (let i = 0; i < bytes.length;) {
      const b = bytes[i]!;
      const n =
        b < 0x80
          ? 1
          : b >> 5 === 6
            ? 2
            : b >> 4 === 14
              ? 3
              : b >> 3 === 30
                ? 4
                : 0;
      const ok =
        n > 0 &&
        i + n <= bytes.length &&
        [...bytes.subarray(i + 1, i + n)].every((c) => c >> 6 === 2);
      if (!ok) {
        at = i;
        break;
      }
      i += n;
    }
    let line = 1;
    for (let i = 0; i < at; i++) if (bytes[i] === 10) line++;
    const hex = (bytes[at] ?? 0).toString(16).padStart(2, "0");
    throw new Error(
      `The file is not UTF-8 text: line ${line} has the byte 0x${hex}, so it is probably Latin-1. ` +
        "CF Creator opens UTF-8 files only; convert it in git first (for example with `iconv -f latin1 -t utf-8`).",
    );
  }
}

async function textOf(res: Response): Promise<string> {
  return utf8Text(new Uint8Array(await res.arrayBuffer()));
}

export async function fileText(path: string, commit?: string): Promise<string> {
  return textOf(
    await request(`${BASE}/content/${encodePath(path)}${at(commit)}`),
  );
}

export function contentUrl(path: string, commit?: string): string {
  return `${BASE}/content/${encodePath(path)}${at(commit)}`;
}

export async function fileHistory(
  path: string,
  limit = 20,
): Promise<HistoryEntry[]> {
  return (
    await request(`${BASE}/history/${encodePath(path)}?limit=${limit}`)
  ).json() as Promise<HistoryEntry[]>;
}

/** An attribute that differs; `null` where it is missing. */
export interface AttrChange {
  key: string;
  from: string | null;
  to: string | null;
}

export interface ObjectChange {
  /** `changed` with no attributes, inventory or move: only its layout. */
  change: "added" | "removed" | "changed";
  arch: string;
  name?: string;
  attrs?: AttrChange[];
  inventory?: ObjectChange[];
  /** Changed only by moving in the stack. */
  moved?: boolean;
}

export type StructureDiff =
  | {
      kind: "map";
      header: AttrChange[];
      /** Tiles with changes, row by row; objects bottom first. */
      tiles: { x: number; y: number; objects: ObjectChange[] }[];
    }
  | { kind: "arch"; arches: ObjectChange[] };

export interface FileDiff extends Changes {
  /** Full commit ids; no `from` when the file is new in `to`. */
  from: string | null;
  to: string;
}

/** What changed between two versions of a file. */
export interface Changes {
  binary: boolean;
  /** Each line starts with " ", "-" or "+". */
  hunks: { old_start: number; new_start: number; lines: string[] }[];
  added: number;
  removed: number;
  /** Hunks were left out of a very long diff. */
  truncated: boolean;
  structure: StructureDiff | null;
  structure_truncated: boolean;
}

/** The changes to a file from commit `from` (none: from nothing) to `to`. */
export async function fileDiff(
  path: string,
  from: string | undefined,
  to: string,
): Promise<FileDiff> {
  const params = new URLSearchParams({ to });
  if (from) params.set("from", from);
  return (
    await request(`${BASE}/diff/${encodePath(path)}?${params}`)
  ).json() as Promise<FileDiff>;
}

export async function mapView(path: string, commit?: string): Promise<MapView> {
  return (
    await request(`${BASE}/map/${encodePath(path)}${at(commit)}`)
  ).json() as Promise<MapView>;
}

/** What decides how the server animates an object: the arch's values,
 * which map objects may override. */
export interface AnimTiming {
  /** `speed`, as written: only objects that act animate (unless the
   * client does it). */
  speed?: string;
  /** Ticks per frame; 0 (absent) is a frame each time the object acts. */
  anim_speed?: number;
  /** Set by `animation`, unless `is_animated 0`. */
  animated?: boolean;
  client_sync?: boolean;
  client_random?: boolean;
  direction?: number;
}

export interface ArchInfo {
  face?: string;
  animation?: string;
  is_floor?: boolean;
  /** Blocks the view: walls, and the black `blocked` squares round maps. */
  blocksview?: boolean;
  smoothlevel?: number;
  /** `[min_x, min_y, max_x, max_y]` part offsets for multi-part arches. */
  bounds?: [number, number, number, number];
  /**
   * For multi-part arches whose parts have faces of their own: each part's
   * offset from the head and its face, the head first. Absent when the
   * head's face is one big image for the whole arch.
   */
  parts?: [number, number, string][];
  /**
   * For multi-part arches: the offsets of the parts, the head included,
   * that do not stop walking, where a big exit is entered.
   */
  open_parts?: [number, number][];
  /** The object type, when not 0. */
  type?: number;
  /** For arches with an animation: how the server plays it. */
  anim?: AnimTiming;
  /** For exits: the destination x and y the arch sets (`-1 -1`: entry point). */
  dest?: [number, number];
  /** Stops walking (`no_pass`, or `move_block` with walk). */
  blocks?: boolean;
  /** A monster or another living thing. */
  alive?: boolean;
  no_pick?: boolean;
  /** The weight in grams, when the arch sets one. */
  weight?: number;
  /** The treasure list objects of this arch get. */
  randomitems?: string;
  /** A monster (`monster 1`): its `exp` counts towards the difficulty. */
  monster?: boolean;
  /** Makes monsters (`generator 1`), of arch `other_arch`. */
  generator?: boolean;
  /** The experience for killing it, when not 0. */
  exp?: number;
  /** The light it gives off, when not 0; negative darkens. */
  glow_radius?: number;
  /** What a generator makes. */
  other_arch?: string;
  /** How a monster moves with no enemy, and attacks, when not 0. */
  attack_movement?: number;
  /** Never moves (`stand_still 1`). */
  stand_still?: boolean;
  /** Wanders at random with no enemy (`random_movement 1`). */
  random_movement?: boolean;
  /** The level, when not 0. */
  level?: number;
  /** Does not attack players (`friendly` or `unaggressive`). */
  peaceful?: boolean;
  /** Can be pushed out of the way (`can_roll`), as boulders. */
  rolls?: boolean;
  /** Not seen in the game (`invisible` other than 0), as `dungeon_magic`. */
  invisible?: boolean;
  /** The `slaying` it sets, which map objects inherit when they set none. */
  slaying?: string;
  /** `move_type`, `move_block` and `move_allow`, as written, when set. */
  move_type?: string;
  move_block?: string;
  move_allow?: string;
  /** Its category: the folder of its `.arc` file, or its `editor_folder`. */
  folder?: string;
}

/** A treasure list in the arch repository. */
export interface TreasureInfo {
  /** The `.trs` file that defines it, in the arch repository. */
  file: string;
  /** A `treasureone` list. */
  one?: boolean;
  /** The lists its entries name. */
  lists?: string[];
}

export interface ArchIndex {
  commit: string;
  tile_size: number;
  arches: Record<string, ArchInfo>;
  animations: Record<string, string>;
  /** Face name to its smoothing sprite sheet. */
  smooth_faces: Record<string, string>;
  /** Treasure list name to where it is and what it uses (newer servers). */
  treasures?: Record<string, TreasureInfo>;
}

/** The arch index, or `null` when the server has no arch repository. */
export async function archIndex(): Promise<ArchIndex | null> {
  const res = await apiFetch(`${BASE}/arches`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`arch index: ${res.status} ${res.statusText}`);
  return (await res.json()) as ArchIndex;
}

export function faceUrl(face: string, commit: string): string {
  return `${BASE}/faces/${encodeURIComponent(face)}?v=${encodeURIComponent(commit)}`;
}

// ── Private copies ──────────────────────────────────────────────────────

export interface VersionInfo {
  number: number;
  size: number;
  message: string;
  created_at: string;
  blob_sha256: string;
}

export interface CopyInfo {
  id: number;
  path: string;
  /** The git commit the copy started from; `null` for a new file. */
  origin_commit: string | null;
  /**
   * The path the copy started from, when it was moved since: its origin
   * is the file there, and committing it deletes that file.
   */
  moved_from?: string;
  state: "open" | "in_review" | "committed";
  created_at: string;
  updated_at: string;
  current?: VersionInfo;
  /**
   * Whether you may change the copy: it is yours and you still have
   * `edit` on its path. Shown read-only otherwise.
   */
  can_edit: boolean;
  /** The open review request the copy is in (in the list of copies). */
  request_id?: number;
}

export interface CopyDetail extends CopyInfo {
  /** Newest first. */
  versions: VersionInfo[];
  /** The newest git commit that changed the file. */
  latest_commit: string | null;
  /** Whether the file in git differs from the copy's starting point. */
  changed_in_git: boolean;
  /** A moved copy's new path has a file in git now. */
  path_taken: boolean;
  /** The copy's open review request, if it has one. */
  request: { id: number; state: RequestState } | null;
  /** You may commit it without review: review is optional on its path,
   * you have `commit` there, and it is not a map. */
  can_commit: boolean;
}

/**
 * Starts a private copy of `path` at `commit` (default: the branch head).
 * If the user already has a copy of the file, returns that one's id.
 */
export async function startCopy(
  path: string,
  commit?: string,
): Promise<{ id: number; existing: boolean }> {
  const res = await apiFetch(`${BASE}/copies`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path, commit }),
  });
  const body = (await res
    .clone()
    .json()
    .catch(() => ({}))) as {
    id?: number;
    copy_id?: number;
    error?: string;
  };
  if (res.status === 409 && body.copy_id !== undefined)
    return { id: body.copy_id, existing: true };
  if (!res.ok || body.id === undefined)
    throw new Error(body.error ?? (await errorMessage(res)));
  return { id: body.id, existing: false };
}

export async function listCopies(): Promise<CopyInfo[]> {
  return (await request(`${BASE}/copies`)).json() as Promise<CopyInfo[]>;
}

export async function copyDetail(id: number): Promise<CopyDetail> {
  return (await request(`${BASE}/copies/${id}`)).json() as Promise<CopyDetail>;
}

export async function copyText(id: number, version?: number): Promise<string> {
  const url =
    version === undefined
      ? `${BASE}/copies/${id}/content`
      : `${BASE}/copies/${id}/versions/${version}/content`;
  return textOf(await request(url));
}

/** Saves `text` (or bytes, for images) as a new version on top of version `current`. */
export async function saveCopy(
  id: number,
  current: number,
  text: string | Blob,
  message: string,
): Promise<VersionInfo> {
  const res = await request(
    `${BASE}/copies/${id}/versions?${new URLSearchParams({ message })}`,
    {
      method: "POST",
      headers: {
        "content-type":
          typeof text === "string"
            ? "text/plain; charset=utf-8"
            : "application/octet-stream",
        "if-match": `"${current}"`,
      },
      body: text,
    },
  );
  return res.json() as Promise<VersionInfo>;
}

/** A problem the server's checks found in a saved version. */
export interface SavedProblem {
  /** The line, from 1, or missing for the whole file. */
  line?: number | null;
  level: "error" | "warning";
  message: string;
}

/** The server's checks of a version (the current one by default). */
export async function checkCopy(
  id: number,
  version?: number,
): Promise<{ version: number | null; problems: SavedProblem[] }> {
  const q = version === undefined ? "" : `?version=${version}`;
  return (await request(`${BASE}/copies/${id}/check${q}`)).json() as Promise<{
    version: number | null;
    problems: SavedProblem[];
  }>;
}

/** Where a copy's version is served (as an image, for PNGs). */
export function copyContentUrl(id: number, version: number): string {
  return `${BASE}/copies/${id}/versions/${version}/content`;
}

/**
 * Starts a private copy of a file that is not in git yet, with `text` or
 * (for images) base64 bytes.
 */
export async function createFile(
  path: string,
  content: { text: string } | { base64: string },
): Promise<number> {
  const body =
    "text" in content
      ? { path, new: true, content: content.text }
      : { path, new: true, content_base64: content.base64 };
  const res = await request(`${BASE}/copies`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return ((await res.json()) as { id: number }).id;
}

export async function restoreVersion(
  id: number,
  version: number,
): Promise<VersionInfo> {
  const res = await request(`${BASE}/copies/${id}/restore`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ version }),
  });
  return res.json() as Promise<VersionInfo>;
}

/** The content-type overlay painted on a copy (`{}` when none). */
export async function copyOverlay(id: number): Promise<unknown> {
  return (await request(`${BASE}/copies/${id}/overlay`)).json();
}

export async function saveCopyOverlay(
  id: number,
  data: unknown,
): Promise<void> {
  await request(`${BASE}/copies/${id}/overlay`, {
    method: "PUT",
    ...json(data),
  });
}

/** Moves (renames) a copy to another path in the same repository. */
export async function moveCopy(id: number, path: string): Promise<CopyInfo> {
  const res = await request(`${BASE}/copies/${id}/move`, {
    method: "POST",
    ...json({ path }),
  });
  return (await res.json()) as CopyInfo;
}

export async function discardCopy(id: number): Promise<void> {
  await request(`${BASE}/copies/${id}`, { method: "DELETE" });
}

/** Parses map text (e.g. unsaved edits) on the server. */
export async function parseMap(text: string): Promise<MapView> {
  const res = await request(`${BASE}/parse/map`, {
    method: "POST",
    body: text,
  });
  return res.json() as Promise<MapView>;
}

export interface RebaseConflict {
  error: string;
  conflicts: number;
  /** For maps: one line per object that could not be merged. */
  details?: string[];
}

/**
 * Brings the changes made in git since the copy started into the copy.
 * Returns the conflicts instead when they clash with the copy's edits.
 */
export async function rebaseCopy(
  id: number,
): Promise<
  | { ok: true; version: VersionInfo | null }
  | { ok: false; conflict: RebaseConflict }
> {
  const res = await apiFetch(`${BASE}/copies/${id}/rebase`, { method: "POST" });
  const body = (await res
    .clone()
    .json()
    .catch(() => ({}))) as Partial<RebaseConflict> & {
    version?: VersionInfo | null;
  };
  if (res.status === 409 && body.conflicts !== undefined)
    return { ok: false, conflict: body as RebaseConflict };
  if (!res.ok) throw new Error(body.error ?? (await errorMessage(res)));
  return { ok: true, version: body.version ?? null };
}

// ── Editor objects ──────────────────────────────────────────────────────

export type EditorObjectKind =
  "random" | "shape" | "prefab" | "palette" | "content" | "example";

export interface EditorObject<D = unknown> {
  id: number;
  kind: EditorObjectKind;
  name: string;
  shared: boolean;
  /** The owner's display name. */
  owner: string;
  /** Whether the current user owns it and may change it. */
  mine: boolean;
  version: number;
  created_at: string;
  updated_at: string;
  data: D;
}

const json = (body: unknown): RequestInit => ({
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

export async function listEditorObjects(): Promise<EditorObject[]> {
  return (await request(`${BASE}/editor-objects`)).json() as Promise<
    EditorObject[]
  >;
}

export async function createEditorObject(o: {
  kind: EditorObjectKind;
  name: string;
  shared: boolean;
  data: unknown;
}): Promise<EditorObject> {
  return (
    await request(`${BASE}/editor-objects`, { method: "POST", ...json(o) })
  ).json() as Promise<EditorObject>;
}

export async function updateEditorObject(
  id: number,
  o: { name: string; shared: boolean; data: unknown; version: number },
): Promise<EditorObject> {
  return (
    await request(`${BASE}/editor-objects/${id}`, { method: "PUT", ...json(o) })
  ).json() as Promise<EditorObject>;
}

export async function deleteEditorObject(id: number): Promise<void> {
  await request(`${BASE}/editor-objects/${id}`, { method: "DELETE" });
}

/** Undoes a deletion: the object comes back with its id. */
export async function restoreEditorObject(id: number): Promise<EditorObject> {
  return (
    await request(`${BASE}/editor-objects/${id}/restore`, { method: "POST" })
  ).json() as Promise<EditorObject>;
}

export interface ArchDetail {
  name: string;
  /** The arch's own attributes, which map objects inherit. */
  attrs: [string, string][];
  msg?: string;
  source: string;
}

const archDetails = new Map<string, Promise<ArchDetail | null>>();

/** An arch's definition, or `null` when it is unknown; cached per arch. */
export function archDetail(name: string): Promise<ArchDetail | null> {
  let p = archDetails.get(name);
  if (!p) {
    p = apiFetch(`${BASE}/arches/${encodeURIComponent(name)}`)
      .then((r) => (r.ok ? (r.json() as Promise<ArchDetail>) : null))
      .catch(() => null);
    archDetails.set(name, p);
  }
  return p;
}

// ── Faces and animations ───────────────────────────────────────────────

export interface AnimationInfo {
  frames: string[];
  facings: number;
  /** The `.face` file that defines it, in the arch repository. */
  file: string;
}

export interface FaceIndex {
  commit: string;
  /** Every face that has an image, to the image's path in the arch repository. */
  faces: Record<string, string>;
  animations: Record<string, AnimationInfo>;
}

let faceIndexPromise: Promise<FaceIndex | null> | null = null;

/** Every face name and animation in the arch repository; loaded once. */
export function faceIndex(): Promise<FaceIndex | null> {
  faceIndexPromise ??= apiFetch(`${BASE}/face-index`)
    .then((r) => (r.ok ? (r.json() as Promise<FaceIndex>) : null))
    .catch(() => null);
  return faceIndexPromise;
}

/** A quest from a `.quests` file. */
export interface QuestInfo {
  /** The `.quests` file that defines it (`maps/…`). */
  file: string;
  title?: string;
  steps: number[];
  finishing?: number[];
}

let questsPromise: Promise<Record<string, QuestInfo> | null> | null = null;
/**
 * Every quest in files you may read, or `null` when the server cannot say
 * (an older server). Fetched once per page.
 */
export function questIndex(): Promise<Record<string, QuestInfo> | null> {
  questsPromise ??= apiFetch(`${BASE}/quests`)
    .then((r) =>
      r.ok ? (r.json() as Promise<Record<string, QuestInfo>>) : null,
    )
    .catch(() => null);
  return questsPromise;
}

/** A range of quest steps: `to` is `null` for "this step or later". */
export interface StepRange {
  from: number;
  to: number | null;
}

/** Something that refers to a quest: a dialogue rule, a map object, another
 * quest or a Python script. */
export interface QuestRef {
  file: string;
  kind: "dialogue" | "map" | "quest" | "script";
  /** Where in the file: a rule, a tile (`x, y`), a quest and step. */
  at?: string;
  what: string;
  /** The steps it checks the player is at. */
  reads?: StepRange[];
  /** The steps it moves the player to. */
  sets?: number[];
  /** It checks that the quest is finished. */
  finished?: boolean;
}

let questRefsPromise: Promise<Record<string, QuestRef[]> | null> | null = null;
/** What refers to each quest, from files you may read; fetched once. */
export function questRefs(): Promise<Record<string, QuestRef[]> | null> {
  questRefsPromise ??= apiFetch(`${BASE}/quest-refs`)
    .then((r) =>
      r.ok ? (r.json() as Promise<Record<string, QuestRef[]>>) : null,
    )
    .catch(() => null);
  return questRefsPromise;
}

/** Something that starts a CFAnim scene (`/anim-refs`). */
export interface AnimRef {
  /** The file it is in (`maps/…`). */
  file: string;
  kind: "map" | "dialogue";
  /** `x, y` on a map, `rule N (…)` in a dialogue. */
  at: string;
  what: string;
  /** The scene it asks for; null for the file's own `animation`. */
  animation: string | null;
  /** An `event_user`: the script that fires it names the scene. */
  from_script?: boolean;
}

let animRefsPromise: Promise<Record<string, AnimRef[]> | null> | null = null;
/** What starts each scene file, from files you may read; fetched once. */
export function animRefs(): Promise<Record<string, AnimRef[]> | null> {
  animRefsPromise ??= apiFetch(`${BASE}/anim-refs`)
    .then((r) =>
      r.ok ? (r.json() as Promise<Record<string, AnimRef[]>>) : null,
    )
    .catch(() => null);
  return animRefsPromise;
}

/** Something that uses an NPC dialogue (`/dialogue-refs`). */
export interface DialogueRef {
  /** The file it is in (`maps/…`). */
  file: string;
  kind: "map" | "dialogue";
  /** `x, y` on a map, `rule N` in a dialogue. */
  at: string;
  what: string;
}

let dialogueRefsPromise: Promise<Record<string, DialogueRef[]> | null> | null =
  null;
/** What uses each dialogue file, from files you may read; fetched once. */
export function dialogueRefs(): Promise<Record<string, DialogueRef[]> | null> {
  dialogueRefsPromise ??= apiFetch(`${BASE}/dialogue-refs`)
    .then((r) =>
      r.ok ? (r.json() as Promise<Record<string, DialogueRef[]>>) : null,
    )
    .catch(() => null);
  return dialogueRefsPromise;
}

/** An exit on another map that leads to a tile of a map (`/exits-into`). */
export interface ExitInto {
  /** The map it is on (`maps/…`). */
  file: string;
  /** Where it lies there. */
  x: number;
  y: number;
  arch: string;
  name?: string;
  /** The tile it leads to. */
  hp: number;
  sp: number;
}

/**
 * The exits on maps you may read (as in git) that lead to a tile of map
 * `path`: not to its entry point.
 */
export async function exitsInto(path: string): Promise<ExitInto[]> {
  return (
    await request(`${BASE}/exits-into/${encodePath(path)}`)
  ).json() as Promise<ExitInto[]>;
}

/** A path on another map that names a map (`/links-into`). */
export interface LinkInto {
  /** The map it is on (`maps/…`). */
  file: string;
  /** Where it lies there; 0, 0 for a `tile_path_N`. */
  x: number;
  y: number;
  /** The object's arch, or `map` for the header. */
  arch: string;
  name?: string;
  /** `slaying` or `tile_path_N`. */
  attr: string;
  /** The path as written. */
  value: string;
}

/** Exits, teleporters and tiled maps on maps in git that name map `path`. */
export async function linksInto(path: string): Promise<LinkInto[]> {
  return (
    await request(`${BASE}/links-into/${encodePath(path)}`)
  ).json() as Promise<LinkInto[]>;
}

export type RequestState =
  | "submitted"
  | "changes_requested"
  | "approved"
  | "committed"
  | "rejected"
  | "withdrawn";

/** A proposal to commit the versions of private copies to their paths,
 * together. */
export interface ReviewRequest {
  id: number;
  author_id: number | null;
  author: string;
  /** The first file's path. */
  path: string;
  /** How many files it has. */
  files: number;
  title: string;
  description: string;
  state: RequestState;
  /** Who approved, asked for changes or rejected last. */
  reviewer: string | null;
  created_at: string;
  updated_at: string;
}

/** A file of a request. */
export interface RequestFile {
  /** Names the file in the request's other calls. */
  position: number;
  /** Gone once the copy is (after the commit, or discarded). */
  copy_id: number | null;
  path: string;
  /** The path it is moved from (deleted there when committed). */
  moved_from?: string;
  /** The copy version the request shows. */
  version: number | null;
  origin: { commit: string; last_change: HistoryEntry | null } | null;
  /** Commits to the file since the origin, newest first. */
  newer_commits: HistoryEntry[];
  /** The file in git differs from the copy's origin. */
  stale: boolean;
  /** The checks of the version shown. */
  problems: SavedProblem[];
  /** The commit that brought it into git. */
  commit_hash: string | null;
}

export interface RequestListEntry extends ReviewRequest {
  mine: boolean;
  /** You may review it now. */
  can_review: boolean;
  /** Comments, not counting what happened to the request. */
  comments: number;
}

export interface ReviewComment {
  id: number;
  /** The thread's first comment, for a reply. */
  parent_id: number | null;
  author: string;
  /** A comment, or what happened to the request. */
  kind:
    | "comment"
    | "submit"
    | "resubmit"
    | "approve"
    | "request_changes"
    | "reject"
    | "withdraw"
    | "commit"
    | "commit_failed";
  body: string;
  /** The file a comment on a tile or a line is about. */
  path: string | null;
  x: number | null;
  y: number | null;
  /** One object of the tile: its place among the tile's objects in the
   * version commented on (0 at the bottom), and its arch. */
  object?: number | null;
  arch?: string | null;
  line: number | null;
  version: number | null;
  resolved: boolean;
  created_at: string;
  can_resolve: boolean;
}

export interface RequestDetail extends Omit<ReviewRequest, "files"> {
  files: RequestFile[];
  mine: boolean;
  /** You may add copies to it and take files out. */
  can_change_files: boolean;
  /** You may approve, ask for changes and reject. */
  can_review: boolean;
  /** Why it cannot be approved now. */
  blockers: string[];
  /** It is approved but not committed (the commit failed), and you may try again. */
  can_commit: boolean;
  comments: ReviewComment[];
}

function postJson(url: string, body: unknown): Promise<Response> {
  return request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** Opens a request for some of your copies, the first one first. */
export async function submitRequest(
  copies: number[],
  title: string,
  description: string,
  /** Commit at once, without review: the versions looked at, one per
   * copy, and why, if it removes arches other files use. */
  direct?: { versions: number[]; breaksReason?: string },
): Promise<RequestDetail> {
  return (
    await postJson(`${BASE}/requests`, {
      copy_ids: copies,
      title,
      description,
      ...(direct
        ? {
            direct: true,
            versions: direct.versions,
            breaks_reason: direct.breaksReason || undefined,
          }
        : {}),
    })
  ).json() as Promise<RequestDetail>;
}

/** Adds one of your copies to your request. */
export async function addRequestFile(
  id: number,
  copy: number,
): Promise<RequestDetail> {
  return (
    await postJson(`${BASE}/requests/${id}/files`, { copy_id: copy })
  ).json() as Promise<RequestDetail>;
}

/** Takes a file out of your request; the copy stays. */
export async function removeRequestFile(
  id: number,
  position: number,
): Promise<RequestDetail> {
  return (
    await request(`${BASE}/requests/${id}/files/${position}`, {
      method: "DELETE",
    })
  ).json() as Promise<RequestDetail>;
}

export async function listRequests(
  state: "open" | "closed" = "open",
): Promise<RequestListEntry[]> {
  return (await request(`${BASE}/requests?state=${state}`)).json() as Promise<
    RequestListEntry[]
  >;
}

export async function requestDetail(id: number): Promise<RequestDetail> {
  return (
    await request(`${BASE}/requests/${id}`)
  ).json() as Promise<RequestDetail>;
}

/** The changes a request proposes to a file, against its copy's origin. */
/** A file's changes in a request (origin → proposed version), or with `of`
 * "git" those made in git since its copy's origin (origin → git now). */
export async function requestDiff(
  id: number,
  file: number,
  of: "request" | "git" = "request",
): Promise<{ from: string | null; version: number | null; changes: Changes }> {
  return (
    await request(`${BASE}/requests/${id}/diff?file=${file}&of=${of}`)
  ).json() as Promise<{
    from: string | null;
    version: number | null;
    changes: Changes;
  }>;
}

/** A side of a request's file: `old` (the origin), `new` (the proposal) or
 * `git` (the file in git now). */
export type RequestSide = "old" | "new" | "git";

export async function requestMap(
  id: number,
  side: RequestSide,
  file: number,
): Promise<MapView> {
  return (
    await request(`${BASE}/requests/${id}/map?side=${side}&file=${file}`)
  ).json() as Promise<MapView>;
}

export function requestContentUrl(
  id: number,
  side: RequestSide,
  file: number,
): string {
  return `${BASE}/requests/${id}/content?side=${side}&file=${file}`;
}

export async function addComment(
  id: number,
  c: {
    body: string;
    parent_id?: number;
    /** The file, for a comment on a tile or a line. */
    path?: string;
    x?: number;
    y?: number;
    /** One object of the tile: 0 at the bottom. */
    object?: number;
    line?: number;
  },
): Promise<void> {
  await postJson(`${BASE}/requests/${id}/comments`, c);
}

export async function resolveComment(
  id: number,
  comment: number,
  resolved: boolean,
): Promise<void> {
  await postJson(`${BASE}/requests/${id}/comments/${comment}/resolve`, {
    resolved,
  });
}

export async function reviewRequest(
  id: number,
  action: "approve" | "request_changes" | "reject",
  body: string,
  /** The versions you looked at, one per file. */
  versions: (number | null)[],
  /** Why to approve a change that removes arches files still use. */
  breaksReason = "",
): Promise<RequestDetail> {
  return (
    await postJson(`${BASE}/requests/${id}/review`, {
      action,
      body,
      versions,
      ...(breaksReason ? { breaks_reason: breaksReason } : {}),
    })
  ).json() as Promise<RequestDetail>;
}

/** What a change to an `.arc`, `.trs` or `.face` file removes or alters. */
export interface AffectedArch {
  kind: "arch" | "treasure" | "face" | "animation";
  name: string;
  /** Gone (removed or renamed): its uses break. */
  removed: boolean;
  /** The attributes whose values changed. */
  attributes?: string[];
  /** For an arch affected through what it uses: that face, animation or
   * treasure list. */
  via?: { kind: AffectedArch["kind"]; name: string; removed: boolean };
}

/** A file that uses affected arches. */
export interface ImpactRow {
  file: string;
  /** It uses something removed. */
  breaks: boolean;
  /** In a scan source the server reads, not a repository: not served. */
  external?: boolean;
  /** What it uses: arch names, others with their kind, such as
   * `orc (treasure list)`. */
  names: string[];
  count: number;
  /** On a map: its region, when set. */
  region?: string;
  /** On a map: the tiles, `[x, y]`. */
  tiles?: [number, number][];
  /** Elsewhere: line numbers, from 1. */
  lines?: number[];
}

/** Uses counted but not named: files you cannot read, or copies. */
export interface Unnamed {
  breaks: number;
  changes: number;
}

/** The arch impact check of a request so far (the server keeps it). The
 * scan fields are missing when nothing is affected. */
export interface Impact {
  affected: AffectedArch[];
  /** Names the scan: pass it back with the rows you have (`known`). */
  id?: string;
  /** Where `rows` start: 0 for all of them, else the `known` passed. */
  from?: number;
  rows?: ImpactRow[];
  /** Files found that you cannot read. */
  hidden?: Unnamed;
  /** Files checked so far, of `total` that mention an affected name. */
  scanned?: number;
  total?: number;
  /** Set when there are more files to check. */
  next?: number;
  /** Uses in open copies. */
  copies?: Unnamed;
  /** Files and copies that break, in all. */
  breaking?: number;
}

/** The arch impact check so far; with `more` it checks the next batch of
 * files, with `all` the rest, and `restart` starts it over. With `have`,
 * the scan and how many of its rows the page has, only the rest are sent. */
export async function requestImpact(
  id: number,
  step: "" | "more" | "all" | "restart" = "",
  have?: { scan: string; known: number },
): Promise<Impact> {
  const p = new URLSearchParams();
  if (step) p.set(step, "true");
  if (have && step !== "restart") {
    p.set("scan", have.scan);
    p.set("known", String(have.known));
  }
  const q = p.size ? `?${p}` : "";
  return (
    await request(`${BASE}/requests/${id}/impact${q}`)
  ).json() as Promise<Impact>;
}

/** The arch impact check of your copy as it is now (with your other
 * copies going with it), before committing it without review. */
export async function copyImpact(
  id: number,
  others: number[],
  step: "" | "more" | "all" | "restart" = "",
  have?: { scan: string; known: number },
): Promise<Impact> {
  const p = new URLSearchParams();
  if (others.length) p.set("with", others.join(","));
  if (step) p.set(step, "true");
  if (have && step !== "restart") {
    p.set("scan", have.scan);
    p.set("known", String(have.known));
  }
  const q = p.size ? `?${p}` : "";
  return (
    await request(`${BASE}/copies/${id}/impact${q}`)
  ).json() as Promise<Impact>;
}

/** Tries the commit of an approved request again. */
export async function commitRequest(id: number): Promise<RequestDetail> {
  return (
    await postJson(`${BASE}/requests/${id}/commit`, {})
  ).json() as Promise<RequestDetail>;
}

export async function withdrawRequest(
  id: number,
  body = "",
): Promise<RequestDetail> {
  return (
    await postJson(`${BASE}/requests/${id}/withdraw`, { body })
  ).json() as Promise<RequestDetail>;
}

export async function resubmitRequest(
  id: number,
  body = "",
): Promise<RequestDetail> {
  return (
    await postJson(`${BASE}/requests/${id}/resubmit`, { body })
  ).json() as Promise<RequestDetail>;
}
