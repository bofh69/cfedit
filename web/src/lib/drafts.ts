// Unsaved edits to copies, kept in the browser's IndexedDB as they are
// made, so that a crash, a closed window or a lost connection does not
// lose them. The copy editor offers them back the next time the copy is
// opened, and forgets them once they are saved or thrown away.

/** Unsaved edits to one copy. */
export type Draft = {
  /** The copy's id. */
  id: number;
  path: string;
  /** The version the edits were made to. */
  base: number;
  text: string;
  /** When they were last kept, in milliseconds since the epoch. */
  at: number;
};

const DB = "crossfire-creator";
const STORE = "drafts";
/** Drafts left this long are forgotten. */
const KEEP_MS = 60 * 24 * 60 * 60 * 1000;

let opened: Promise<IDBDatabase | null> | null = null;

function promised<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB failed"));
  });
}

/** The database, or null where the browser has none (private windows). */
function db(): Promise<IDBDatabase | null> {
  opened ??= new Promise<IDBDatabase | null>((resolve) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(DB, 1);
    } catch {
      resolve(null);
      return;
    }
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE))
        req.result.createObjectStore(STORE, { keyPath: "id" });
    };
    req.onsuccess = () => {
      const d = req.result;
      resolve(d);
      void prune(d);
    };
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
  return opened;
}

/** Forgets drafts not touched for a long time. */
async function prune(d: IDBDatabase) {
  const old = Date.now() - KEEP_MS;
  const store = d.transaction(STORE, "readwrite").objectStore(STORE);
  for (const draft of await promised(store.getAll() as IDBRequest<Draft[]>))
    if (draft.at < old) store.delete(draft.id);
}

async function store(mode: IDBTransactionMode) {
  const d = await db();
  return d?.transaction(STORE, mode).objectStore(STORE) ?? null;
}

/** The unsaved edits kept for copy `id`, if any. */
export async function loadDraft(id: number): Promise<Draft | null> {
  try {
    const s = await store("readonly");
    return s
      ? (((await promised(s.get(id))) as Draft | undefined) ?? null)
      : null;
  } catch {
    return null;
  }
}

/** Keeps the unsaved edits to a copy, in place of any kept before. */
export async function keepDraft(draft: Omit<Draft, "at">): Promise<void> {
  try {
    const s = await store("readwrite");
    if (s) await promised(s.put({ ...draft, at: Date.now() }));
  } catch {
    // Not kept: the edits are still in the editor.
  }
}

/** Forgets the unsaved edits kept for copy `id`. */
export async function dropDraft(id: number): Promise<void> {
  try {
    const s = await store("readwrite");
    if (s) await promised(s.delete(id));
  } catch {
    // Nothing to forget.
  }
}
