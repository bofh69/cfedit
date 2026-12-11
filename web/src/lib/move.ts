// Moving (renaming) a map: the paths written on maps are written anew so
// they lead where they did. On the moved map, relative paths to other maps
// (exits, teleporters, `tile_path_N`) are rewritten from its new folder,
// and paths to itself point at its new path. On other maps, the paths that
// named it (found by the server, `/links-into`) point at its new path,
// absolute if they were.

import type { ArchIndex, LinkInto } from "./api";
import { resolveMapPath } from "./exits";
import { isExit } from "./exitlink";
import type { MapDocument, MapObject } from "./mapdoc";

const TILE_PATHS = ["tile_path_1", "tile_path_2", "tile_path_3", "tile_path_4"];

/** A path written anew. */
export interface PathFix {
  /** Where it lies; 0, 0 for a `tile_path_N`. */
  x: number;
  y: number;
  /** The object's arch, or `map` for the header. */
  arch: string;
  attr: string;
  from: string;
  to: string;
}

/** Paths to other maps that this follows: not random or unique maps. */
function followed(value: string): boolean {
  const v = value.trim();
  return v !== "" && !/^(\/!|\/random\/|~)/.test(v);
}

/** Map `to` (`maps/…`), written relative to map `from`'s folder. */
export function relativePath(from: string, to: string): string {
  const dir = from.split("/").slice(1, -1);
  const target = to.split("/").slice(1);
  let same = 0;
  while (
    same < dir.length &&
    same < target.length - 1 &&
    dir[same] === target[same]
  )
    same++;
  return [
    ...Array<string>(dir.length - same).fill(".."),
    ...target.slice(same),
  ].join("/");
}

/** How map `file` writes the path to map `target`: absolute if `old` was. */
export function writePath(old: string, file: string, target: string): string {
  return old.trim().startsWith("/")
    ? `/${target.split("/").slice(1).join("/")}`
    : relativePath(file, target);
}

function attr(o: MapObject, key: string): string | undefined {
  return o.view.attrs.find(([k]) => k === key)?.[1] ?? undefined;
}

/**
 * The map with every path to another map that `change` gives a new value
 * for written anew: exits' and teleporters' `slaying`, and the header's
 * `tile_path_N`.
 */
function rewrite(
  doc: MapDocument,
  index: ArchIndex | null,
  change: (value: string) => string | null,
): { doc: MapDocument; fixed: PathFix[] } {
  const nl = doc.newline;
  const fixed: PathFix[] = [];
  const changed: MapObject[] = [];
  const header = doc.header();
  if (header) {
    let h = header;
    for (const key of TILE_PATHS) {
      const v = attr(h, key);
      const to = v === undefined || !followed(v) ? null : change(v.trim());
      if (to === null || to === v!.trim()) continue;
      h = h.withAttr(key, to, nl);
      fixed.push({ x: 0, y: 0, arch: "map", attr: key, from: v!.trim(), to });
    }
    if (h !== header) changed.push(h);
  }
  for (const o of doc.objects()) {
    if (!isExit(o, index)) continue;
    const v = attr(o, "slaying");
    const to = v === undefined || !followed(v) ? null : change(v.trim());
    if (to === null || to === v!.trim()) continue;
    changed.push(o.withAttr("slaying", to, nl));
    fixed.push({
      x: o.view.x,
      y: o.view.y,
      arch: o.arch,
      attr: "slaying",
      from: v!.trim(),
      to,
    });
  }
  return { doc: changed.length ? doc.replaceMany(changed) : doc, fixed };
}

/**
 * Map `oldPath` moved to `newPath`, with its own paths written anew:
 * relative ones from its new folder, and those to itself to its new path.
 */
export function keepLinksAfterMove(
  doc: MapDocument,
  oldPath: string,
  newPath: string,
  index: ArchIndex | null,
): { doc: MapDocument; fixed: PathFix[] } {
  return rewrite(doc, index, (v) => {
    const target = resolveMapPath(oldPath, v);
    if (target === null) return null;
    if (target === oldPath) return writePath(v, newPath, newPath);
    return v.startsWith("/") ? null : relativePath(newPath, target);
  });
}

/**
 * The paths on map `file` that name map `oldTarget`, pointed at
 * `newTarget` (absolute if they were).
 */
export function retargetLinks(
  doc: MapDocument,
  file: string,
  oldTarget: string,
  newTarget: string,
  index: ArchIndex | null,
): { doc: MapDocument; fixed: PathFix[] } {
  return rewrite(doc, index, (v) =>
    resolveMapPath(file, v) === oldTarget
      ? writePath(v, file, newTarget)
      : null,
  );
}

/** The paths from `/links-into`, written anew for `newTarget`, by map. */
export function linkFixesByFile(
  links: readonly LinkInto[],
  newTarget: string,
): Map<string, PathFix[]> {
  const out = new Map<string, PathFix[]>();
  for (const l of links) {
    const list = out.get(l.file) ?? [];
    list.push({
      x: l.x,
      y: l.y,
      arch: l.name ? `${l.arch} (${l.name})` : l.arch,
      attr: l.attr,
      from: l.value,
      to: writePath(l.value, l.file, newTarget),
    });
    out.set(l.file, list);
  }
  return out;
}

/** Why a copy cannot move to `path`, or `null` when it may. */
export function movePathProblem(from: string, path: string): string | null {
  const p = path.trim();
  const mount = from.split("/")[0]!;
  if (p === from) return "That is where it is.";
  if (!p.startsWith(`${mount}/`) || p.length === mount.length + 1)
    return `A file is moved within ${mount}/ only.`;
  if (p.endsWith("/")) return "Give the file's name too.";
  if (p.split("/").some((s) => s === "" || s === "." || s === ".."))
    return "Write the path without empty parts, . or ..";
  return null;
}
