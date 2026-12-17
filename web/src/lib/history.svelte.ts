// Undo and redo lists for an editor. The editor decides what a step is
// (usually the state to go back to); this keeps the two lists, bounded,
// and reactive so the Undo and Redo buttons follow them. `undoKey` reads
// the keys every editor undoes and redoes with.

/**
 * Ctrl+Z undoes (Cmd+Z on a Mac); Ctrl+Y and Ctrl+Shift+Z redo. Null for
 * any other key.
 */
export function undoKey(
  e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey">,
): "undo" | "redo" | null {
  if (!(e.ctrlKey || e.metaKey)) return null;
  const key = e.key.toLowerCase();
  if (key === "z") return e.shiftKey ? "redo" : "undo";
  if (key === "y") return "redo";
  return null;
}

export class UndoHistory<T> {
  #undo = $state.raw<T[]>([]);
  #redo = $state.raw<T[]>([]);

  /** At most `limit` steps are kept to undo; the oldest go first. */
  constructor(readonly limit = 200) {}

  get canUndo(): boolean {
    return this.#undo.length > 0;
  }

  get canRedo(): boolean {
    return this.#redo.length > 0;
  }

  /** The steps to undo, the oldest first. */
  get undoList(): readonly T[] {
    return this.#undo;
  }

  /** The steps to redo, the next one last. */
  get redoList(): readonly T[] {
    return this.#redo;
  }

  /** The step the next undo goes back to, without taking it. */
  peek(): T | undefined {
    return this.#undo.at(-1);
  }

  /** Records a step to undo after a new edit; what could be redone is gone. */
  record(step: T): void {
    this.#undo = [...this.#undo.slice(-(this.limit - 1)), step];
    this.#redo = [];
  }

  /** Forgets every step, as when another file is loaded. */
  clear(): void {
    this.#undo = [];
    this.#redo = [];
  }

  /** Forgets what could be redone. */
  dropRedo(): void {
    this.#redo = [];
  }

  /**
   * Takes the step to undo. `swap` gives what redoing it will need (such as
   * the state now), which goes on the redo list.
   */
  undo(swap: (step: T) => T): T | undefined {
    const step = this.#undo.at(-1);
    if (step === undefined) return undefined;
    this.#undo = this.#undo.slice(0, -1);
    this.#redo = [...this.#redo, swap(step)];
    return step;
  }

  /** Takes the step to redo; `swap` gives what undoing it again will need. */
  redo(swap: (step: T) => T): T | undefined {
    const step = this.#redo.at(-1);
    if (step === undefined) return undefined;
    this.#redo = this.#redo.slice(0, -1);
    this.#undo = [...this.#undo, swap(step)];
    return step;
  }
}
