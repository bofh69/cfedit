// The arch browser in the brush panel (ArchPalette.svelte): arches by
// folder (category), multi-part footprints and favourites.

import type { ArchIndex, ArchInfo } from "./api";

/** A folder under the one browsed, with how many arches it holds in all. */
export interface SubFolder {
  name: string;
  /** Its whole path, such as `floor/grass`. */
  path: string;
  count: number;
}

/**
 * What is in `folder` ("" for the top): its folders, then its own arches,
 * each sorted by name. Arches the index gives no folder are at the top.
 */
export function browse(
  index: ArchIndex,
  folder: string,
): { folders: SubFolder[]; arches: string[] } {
  const prefix = folder ? `${folder}/` : "";
  const counts = new Map<string, number>();
  const arches: string[] = [];
  for (const [name, info] of Object.entries(index.arches)) {
    const f = info.folder ?? "";
    if (f === folder) arches.push(name);
    else if (f.startsWith(prefix) || (!folder && f)) {
      const sub = f.slice(prefix.length).split("/")[0]!;
      counts.set(sub, (counts.get(sub) ?? 0) + 1);
    }
  }
  const folders = [...counts]
    .map(([name, count]) => ({ name, path: prefix + name, count }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { folders, arches: arches.sort() };
}

/** The folders from the top down to `folder`, for a breadcrumb trail. */
export function crumbs(folder: string): { name: string; path: string }[] {
  if (!folder) return [];
  const parts = folder.split("/");
  return parts.map((name, i) => ({
    name,
    path: parts.slice(0, i + 1).join("/"),
  }));
}

/** The folder above `folder` ("" from a top folder). */
export function parentFolder(folder: string): string {
  const i = folder.lastIndexOf("/");
  return i < 0 ? "" : folder.slice(0, i);
}

/**
 * A multi-part arch's footprint: its size in tiles, and which tiles a
 * part covers (rows top down), with the head at (`headX`, `headY`).
 * Null for a one-tile arch.
 */
export interface Footprint {
  width: number;
  height: number;
  headX: number;
  headY: number;
  cells: boolean[][];
}

export function footprint(info: ArchInfo | undefined): Footprint | null {
  const b = info?.bounds;
  if (!b) return null;
  const [x0, y0, x1, y1] = b;
  const width = x1 - x0 + 1;
  const height = y1 - y0 + 1;
  if (width <= 1 && height <= 1) return null;
  // Without the parts listed (they share the head's image), the bounds
  // are all there is: every tile in them is taken.
  const cells = Array.from({ length: height }, () =>
    new Array<boolean>(width).fill(!info.parts),
  );
  for (const [x, y] of info.parts ?? []) cells[y - y0]![x - x0] = true;
  return { width, height, headX: 0 - x0, headY: 0 - y0, cells };
}

/** Adds `arch` to the favourites, or takes it away; kept sorted. */
export function toggleFavourite(favourites: string[], arch: string): string[] {
  return favourites.includes(arch)
    ? favourites.filter((a) => a !== arch)
    : [...favourites, arch].sort();
}
