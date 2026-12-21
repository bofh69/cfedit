// The maps the signed-in user opened lately, and the files they
// bookmarked, kept with their settings so both follow them to any
// browser. The file panel lists them, and Ctrl+K finds them.

import { save, setting } from "./usersettings.svelte";

/** How many recently opened maps are remembered. */
export const RECENT_MAX = 15;
/** How many bookmarks a user may keep. */
export const BOOKMARKS_MAX = 200;

/** A list of paths from a setting: strings only, no repeats. */
export function readPaths(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const p of v)
    if (typeof p === "string" && p !== "" && !out.includes(p)) out.push(p);
  return out;
}

/** `list` with `path` first, at most `max` long. */
export function withFirst(list: string[], path: string, max: number) {
  return [path, ...list.filter((p) => p !== path)].slice(0, max);
}

/** The maps opened lately, the latest first. */
export function recentMaps(): string[] {
  return readPaths(setting("maps.recent"));
}

/** Notes that the map at `path` was opened (looked at or edited). */
export function noteOpened(path: string) {
  const list = recentMaps();
  if (list[0] === path) return; // nothing new: no save
  save("maps.recent", withFirst(list, path, RECENT_MAX));
}

/** Forgets the maps opened lately. */
export function clearRecent() {
  save("maps.recent", []);
}

/** The bookmarked files, the latest first. */
export function bookmarks(): string[] {
  return readPaths(setting("files.bookmarks"));
}

export function isBookmarked(path: string): boolean {
  return bookmarks().includes(path);
}

/** Bookmarks the file at `path`, or takes its bookmark away. */
export function toggleBookmark(path: string) {
  const list = bookmarks();
  save(
    "files.bookmarks",
    list.includes(path)
      ? list.filter((p) => p !== path)
      : withFirst(list, path, BOOKMARKS_MAX),
  );
}
