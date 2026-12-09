// The editor objects the user can use (their own and shared ones), loaded
// once and shared by every editor in the page.

import {
  createEditorObject,
  deleteEditorObject,
  restoreEditorObject,
  listEditorObjects,
  updateEditorObject,
  type EditorObject,
  type EditorObjectKind,
} from "./api";
import type { Clip } from "./editor";
import type { RandomGroup, ShapeGroup } from "./groups";

export type RandomObject = EditorObject<RandomGroup>;
export type ShapeObject = EditorObject<ShapeGroup>;
export type PrefabObject = EditorObject<Clip>;

export const library = $state({
  objects: [] as EditorObject[],
  loaded: false,
  error: null as string | null,
});

let loading: Promise<void> | null = null;

/** Loads the objects, once; `force` loads them again. */
export function loadLibrary(force = false): Promise<void> {
  if (loading && !force) return loading;
  loading = listEditorObjects()
    .then((list) => {
      library.objects = list;
      library.loaded = true;
      library.error = null;
    })
    .catch((e: Error) => {
      library.error = e.message;
      loading = null;
    });
  return loading;
}

export function ofKind<D>(kind: EditorObjectKind): EditorObject<D>[] {
  return library.objects.filter((o) => o.kind === kind) as EditorObject<D>[];
}

export function randomGroup(id: number): RandomGroup | undefined {
  const o = library.objects.find((o) => o.id === id && o.kind === "random");
  return o?.data as RandomGroup | undefined;
}

/** Saves an object: creates it without an id, else changes it. */
/** The library's order: by kind, then by name (ignoring case). */
function byKindAndName(a: EditorObject, b: EditorObject): number {
  return (
    a.kind.localeCompare(b.kind) ||
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
  );
}

export async function saveObject(o: {
  id?: number;
  kind: EditorObjectKind;
  name: string;
  shared: boolean;
  data: unknown;
  version?: number;
}): Promise<EditorObject> {
  const saved =
    o.id === undefined
      ? await createEditorObject(o)
      : await updateEditorObject(o.id, {
          name: o.name,
          shared: o.shared,
          data: o.data,
          version: o.version ?? 0,
        });
  const rest = library.objects.filter((x) => x.id !== saved.id);
  library.objects = [...rest, saved].sort(byKindAndName);
  return saved;
}

/** Sets the items of the palette `id`, as it is in the library now. */
export async function setPaletteItems(
  id: number,
  items: unknown[],
): Promise<void> {
  const o = library.objects.find((x) => x.id === id && x.kind === "palette");
  if (!o) throw new Error("The palette is gone.");
  await saveObject({
    id,
    kind: "palette",
    name: o.name,
    shared: o.shared,
    data: { items },
    version: o.version,
  });
}

export async function removeObject(id: number): Promise<void> {
  await deleteEditorObject(id);
  library.objects = library.objects.filter((o) => o.id !== id);
}

/** Brings back a deleted object (with its id, so references still work). */
export async function restoreObject(id: number): Promise<EditorObject> {
  const back = await restoreEditorObject(id);
  library.objects = [...library.objects.filter((o) => o.id !== id), back].sort(
    byKindAndName,
  );
  return back;
}
