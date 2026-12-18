// Editors keep a parsed document and emit text when it changes. Text that
// arrives from outside (loading, the text tab, undo of a version) must be
// parsed; the text the editor just emitted must not be, or the document
// would be rebuilt (and, say, every object given a new id).
//
// An editor calls `sync(text)` from an `$effect` and `emit(text)` for
// each change it makes.

interface Options {
  parse: (text: string) => void;
  onError?: (e: unknown) => void;
  onchange: () => ((text: string) => void) | undefined;
}

export class OutsideText {
  #last: string | null = null;
  #opts: Options;

  /**
   * `parse` applies the text and throws if it can't; `onError` then shows
   * the error (without it the error is not caught). `onchange` gives the
   * editor's callback, read when it is needed as props can change.
   */
  constructor(opts: Options) {
    this.#opts = opts;
  }

  /** Parses `text` unless this editor just produced it. */
  sync(text: string): void {
    if (text === this.#last) return;
    try {
      this.#opts.parse(text);
      // Only after a successful parse. Text coming back to an earlier
      // emit (redo) is parsed again, as this is what is shown now.
      this.#last = text;
    } catch (e) {
      if (!this.#opts.onError) throw e;
      this.#opts.onError(e);
    }
  }

  /** Reports text the editor produced, so it isn't parsed again. */
  emit(text: string): void {
    this.#last = text;
    this.#opts.onchange()?.(text);
  }
}
