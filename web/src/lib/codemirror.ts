// The CodeMirror setup for the text editor: a highlighter for Crossfire's
// key-value files (maps, arches, faces, treasure lists, quests, scenes and
// licences), completion and problem markers from `codetext.ts`, and a theme
// that follows the page's colours.

import {
  HighlightStyle,
  StreamLanguage,
  syntaxHighlighting,
  type StreamParser,
} from "@codemirror/language";
import { classHighlighter, tags as t } from "@lezer/highlight";
import { EditorView } from "@codemirror/view";
import type { Extension } from "@codemirror/state";
import {
  autocompletion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { linter, lintGutter, type Diagnostic } from "@codemirror/lint";
import { python } from "@codemirror/lang-python";
import { json } from "@codemirror/lang-json";
import {
  offerAt,
  textProblems,
  type TextContext,
  type TextKind,
} from "./codetext";

/** Words that open and close things, coloured as keywords. */
const KEYWORDS = new Set([
  "arch",
  "Object",
  "More",
  "more",
  "end",
  "msg",
  "endmsg",
  "lore",
  "endlore",
  "maplore",
  "endmaplore",
  "face",
  "treasure",
  "treasureone",
  "list",
  "yes",
  "no",
  "quest",
  "end_quest",
  "step",
  "end_step",
  "description",
  "end_description",
  "comment",
  "end_comment",
  "setwhen",
  "end_setwhen",
]);

/** The keyword that names something, so its value is coloured as a name. */
const NAMING = new Set([
  "arch",
  "Object",
  "treasure",
  "treasureone",
  "list",
  "quest",
  "face",
]);

/** Text blocks, and the line that closes each. */
const BLOCKS: Record<string, string> = {
  msg: "endmsg",
  lore: "endlore",
  maplore: "endmaplore",
  description: "end_description",
  comment: "end_comment",
};

interface KvState {
  /** Inside a text block: the line that ends it. */
  block: string | null;
  /** Where in the line: the key, its value, or the rest. */
  at: "start" | "value" | "name";
}

/** Crossfire's `key value` files, with their text blocks. */
const keyValue: StreamParser<KvState> = {
  name: "crossfire",
  startState: () => ({ block: null, at: "start" }),
  copyState: (s) => ({ ...s }),
  token(stream, state) {
    if (stream.sol()) state.at = "start";
    if (state.block) {
      if (stream.sol() && stream.match(state.block) && stream.eol()) {
        state.block = null;
        return "keyword";
      }
      stream.skipToEnd();
      return "string";
    }
    if (stream.sol() && stream.peek() === "#") {
      stream.skipToEnd();
      return "comment";
    }
    if (stream.eatSpace()) return null;
    if (state.at === "start") {
      if (stream.sol() && stream.match(/^\[[^\]]*\]/)) return "heading";
      const word = stream.match(/^[^\s=]+/) as RegExpMatchArray | null;
      if (!word) {
        stream.next();
        return null;
      }
      const w = word[0];
      // `key= value` (scenes) and `0 say …` (scene lines) start with these.
      if (/^-?\d+$/.test(w)) {
        state.at = "value";
        return "number";
      }
      if (BLOCKS[w] && stream.eol()) {
        state.block = BLOCKS[w];
        return "keyword";
      }
      state.at = NAMING.has(w) ? "name" : "value";
      return KEYWORDS.has(w) ? "keyword" : "propertyName";
    }
    if (stream.eat("=")) return "operator";
    if (state.at === "name") {
      stream.skipToEnd();
      return "typeName";
    }
    if (stream.match(/^-?\d+(\.\d+)?(?=\s|$)/)) return "number";
    stream.match(/^\S+/);
    return "string";
  },
};

const crossfire = StreamLanguage.define(keyValue);

/** Colours from the page's own variables, so they follow light and dark. */
const highlight = HighlightStyle.define([
  { tag: t.keyword, color: "var(--cm-keyword)", fontWeight: "600" },
  { tag: t.propertyName, color: "var(--cm-key)" },
  { tag: t.typeName, color: "var(--cm-name)" },
  { tag: t.number, color: "var(--cm-number)" },
  { tag: [t.string, t.special(t.string)], color: "var(--cm-string)" },
  { tag: t.comment, color: "var(--muted)", fontStyle: "italic" },
  { tag: t.heading, color: "var(--cm-keyword)", fontWeight: "600" },
  { tag: [t.bool, t.atom], color: "var(--cm-number)" },
  {
    tag: [
      t.definitionKeyword,
      t.controlKeyword,
      t.operatorKeyword,
      t.moduleKeyword,
    ],
    color: "var(--cm-keyword)",
    fontWeight: "600",
  },
  {
    tag: [t.function(t.variableName), t.function(t.propertyName)],
    color: "var(--cm-name)",
  },
  { tag: t.className, color: "var(--cm-name)" },
]);

export const theme = EditorView.theme({
  "&": {
    fontSize: "13px",
    background: "var(--panel)",
    color: "var(--text)",
    border: "1px solid var(--border)",
    borderRadius: "6px",
  },
  "&.cm-focused": { outline: "2px solid var(--accent)" },
  ".cm-scroller": { fontFamily: "ui-monospace, monospace" },
  ".cm-content": { caretColor: "var(--text)" },
  ".cm-gutters": {
    background: "var(--panel)",
    color: "var(--muted)",
    borderRight: "1px solid var(--border)",
  },
  ".cm-activeLine, .cm-activeLineGutter": {
    background: "color-mix(in srgb, var(--accent) 8%, transparent)",
  },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection":
    { background: "color-mix(in srgb, var(--accent) 30%, transparent)" },
  ".cm-tooltip": {
    background: "var(--bg)",
    color: "var(--text)",
    border: "1px solid var(--border)",
  },
  ".cm-tooltip-autocomplete ul li[aria-selected]": {
    background: "var(--accent)",
    color: "white",
  },
});

/** The language of a kind of file. */
export function languageFor(kind: TextKind): Extension {
  switch (kind) {
    case "python":
      return python();
    case "dialogue":
      return json();
    case "text":
      return [];
    default:
      return crossfire;
  }
}

/** Colours for every language, and `tok-…` classes on the tokens. */
export const colours: Extension = [
  syntaxHighlighting(highlight),
  syntaxHighlighting(classHighlighter),
];

/** Completion of keys and names, for a kind of file. */
export function completionFor(
  kind: TextKind,
  ctx: () => TextContext,
): Extension {
  const source = (c: CompletionContext): CompletionResult | null => {
    const line = c.state.doc.lineAt(c.pos);
    const before = line.text.slice(0, c.pos - line.from);
    const offer = offerAt(kind, before, ctx(), c.state.doc.toString());
    if (!offer) return null;
    // Keys only when asked for or once a letter is typed.
    if (offer.what === "key" && before.trim() === "" && !c.explicit)
      return null;
    return {
      from: line.from + offer.from,
      options: offer.options.map((label) => ({
        label,
        type: offer.what === "key" ? "property" : "constant",
      })),
      validFor: /^\S*$/,
    };
  };
  return autocompletion({ override: [source], activateOnTyping: true });
}

/** Markers for the problems `codetext` finds. */
export function problemsFor(
  kind: TextKind,
  path: string,
  ctx: () => TextContext,
): Extension {
  return [
    lintGutter(),
    linter(
      (view) => {
        const doc = view.state.doc;
        return textProblems(kind, path, doc.toString(), ctx()).map(
          (p): Diagnostic => {
            const line = doc.line(
              Math.min(Math.max(p.line ?? 1, 1), doc.lines),
            );
            return {
              from: line.from,
              to: line.to,
              severity: p.level,
              message: p.message,
            };
          },
        );
      },
      { delay: 400 },
    ),
  ];
}
