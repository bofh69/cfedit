<script lang="ts">
  // A file's text in CodeMirror: colours for its kind, completion of keys
  // and of arch, face, animation and treasure list names, and markers for
  // the problems in it.
  import { onDestroy, onMount, untrack } from "svelte";
  import { Compartment, EditorState } from "@codemirror/state";
  import {
    EditorView,
    drawSelection,
    highlightActiveLine,
    highlightActiveLineGutter,
    highlightSpecialChars,
    keymap,
    lineNumbers,
  } from "@codemirror/view";
  import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
  import { bracketMatching } from "@codemirror/language";
  import { forceLinting, lintKeymap } from "@codemirror/lint";
  import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
  import {
    colours,
    completionFor,
    hintsFor,
    refreshHints,
    languageFor,
    problemsFor,
    theme,
  } from "./codemirror";
  import { textKind, type TextContext } from "./codetext";
  import { faceIndex, type ArchIndex, type FaceIndex } from "./api";
  import { loadSchema, type TypeSchema } from "./typeschema";

  let {
    value,
    path,
    index = null,
    readonly = false,
    label = "File text",
    onchange,
  }: {
    value: string;
    path: string;
    index?: ArchIndex | null;
    readonly?: boolean;
    label?: string;
    onchange?: (text: string) => void;
  } = $props();

  let host: HTMLDivElement;
  let view: EditorView | null = null;
  let faces: FaceIndex | null = null;
  let schema: TypeSchema | null = null;
  const editable = new Compartment();
  const language = new Compartment();
  /** The kind the language was set up for. */
  let kind = untrack(() => textKind(path, value));

  const context = (): TextContext => ({ index, faces, schema });

  function kindExtensions() {
    return [
      languageFor(kind),
      completionFor(kind, context),
      hintsFor(kind, context),
      problemsFor(kind, path, context),
    ];
  }

  function editableExtensions(ro: boolean) {
    return [
      EditorState.readOnly.of(ro),
      EditorView.editable.of(!ro),
      EditorView.contentAttributes.of({ "aria-readonly": String(ro) }),
    ];
  }

  onMount(() => {
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightSpecialChars(),
          history(),
          drawSelection(),
          bracketMatching(),
          highlightActiveLine(),
          highlightSelectionMatches(),
          keymap.of([
            ...defaultKeymap,
            ...searchKeymap,
            ...historyKeymap,
            ...lintKeymap,
          ]),
          colours,
          theme,
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({
            "aria-label": label,
            spellcheck: "false",
          }),
          language.of(kindExtensions()),
          editable.of(editableExtensions(readonly)),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) onchange?.(u.state.doc.toString());
          }),
        ],
      }),
    });
    // For tests and scripts: the whole text, which the page shows only in part.
    (
      view.contentDOM as HTMLElement & { creatorText?: () => string }
    ).creatorText = () => view?.state.doc.toString() ?? "";
    // The names to check and offer come in after the editor is up.
    void Promise.all([
      faceIndex().then((f) => (faces = f)),
      kind === "map" || kind === "arch"
        ? loadSchema().then((s) => (schema = s))
        : null,
    ])
      .catch(() => {})
      .then(() => {
        if (!view) return;
        forceLinting(view);
        view.dispatch({ effects: refreshHints.of(null) });
      });
  });

  onDestroy(() => view?.destroy());

  /** Puts the cursor on line `n` (from 1), in view, and focuses it. */
  export function gotoLine(n: number) {
    if (!view) return;
    const doc = view.state.doc;
    const line = doc.line(Math.min(Math.max(n, 1), doc.lines));
    view.dispatch({
      selection: { anchor: line.from },
      effects: EditorView.scrollIntoView(line.from, { y: "center" }),
    });
    view.focus();
  }

  // A text from outside (a form, a restore, another version) replaces it.
  $effect(() => {
    const text = value;
    if (!view || view.state.doc.toString() === text) return;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: text },
    });
  });

  $effect(() => {
    const ro = readonly;
    view?.dispatch({ effects: editable.reconfigure(editableExtensions(ro)) });
  });

  // A new path, or a file that becomes a map, changes the language.
  $effect(() => {
    const k = textKind(path, value);
    if (!view || k === kind) return;
    kind = k;
    view.dispatch({ effects: language.reconfigure(kindExtensions()) });
  });

  // The arch index loads after the editor: check again with it.
  $effect(() => {
    void index;
    if (view) forceLinting(view);
  });
</script>

<div class="code" bind:this={host}></div>

<style>
  /* Fills what the page leaves (the page is a column as tall as its
     place), like the map does, and scrolls inside; never shorter than a
     few lines, when the page then scrolls instead. */
  .code {
    margin-top: 12px;
    flex: 1 1 0;
    min-height: 12em;
    display: flex;
    flex-direction: column;
  }
  .code :global(.cm-editor) {
    flex: 1 1 0;
    min-height: 0;
  }
</style>
