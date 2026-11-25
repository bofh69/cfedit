// An editable, lossless model of a `.face` file: `face NAME … end` blocks
// (how the server shows a face: its colour on the magic map, its
// visibility, whether it is a floor, and the face used to smooth it onto
// its neighbours) and `animation NAME … mina` blocks (an animation's frames,
// optionally split into `facings` directions).
//
// Like the map document, every line is kept with its own line terminator,
// so an edit only changes the lines it touches.

export class FaceParseError extends Error {
  readonly line: number;

  constructor(line: number, message: string) {
    super(`line ${line}: ${message}`);
    this.line = line;
  }
}

/** The colours `magicmap` accepts, in the server's order. */
export const MAGICMAP_COLOURS = [
  "black",
  "white",
  "blue",
  "red",
  "orange",
  "light_blue",
  "dark_orange",
  "green",
  "light_green",
  "grey",
  "brown",
  "yellow",
  "khaki",
] as const;

/** What each colour looks like, for swatches. */
export const MAGICMAP_CSS: Record<string, string> = {
  black: "#000000",
  white: "#ffffff",
  blue: "#0000ff",
  red: "#ff0000",
  orange: "#ffa500",
  light_blue: "#add8e6",
  dark_orange: "#ff8c00",
  green: "#008000",
  light_green: "#90ee90",
  grey: "#808080",
  brown: "#a52a2a",
  yellow: "#ffff00",
  khaki: "#f0e68c",
};

/** The attributes a `face` block can hold, with what they do. */
export const FACE_FIELDS: { key: string; label: string; about: string }[] = [
  {
    key: "magicmap",
    label: "Magic map colour",
    about:
      "The colour this face has on the magic map (and in the client's map overview). None leaves it off the map.",
  },
  {
    key: "visibility",
    label: "Visibility",
    about:
      "How visible the face is, used when the server picks which faces to show on a crowded tile (higher wins).",
  },
  {
    key: "is_floor",
    label: "Floor",
    about: "Draws as floor on the magic map.",
  },
  {
    key: "smoothface",
    label: "Smoothing face",
    about:
      "The sprite sheet used to blend this face onto neighbouring tiles with a lower smooth level.",
  },
];

export interface FaceBlock {
  kind: "face";
  name: string;
  lines: readonly string[];
}

export interface AnimationBlock {
  kind: "animation";
  name: string;
  lines: readonly string[];
}

export type FaceItem = FaceBlock | AnimationBlock | string;

function content(raw: string): string {
  return raw.replace(/[\r\n]+$/, "");
}

function terminator(raw: string): string {
  return raw.slice(content(raw).length);
}

/** A block's body lines, without the header and closing line, or comments. */
function body(lines: readonly string[]): { index: number; text: string }[] {
  const out: { index: number; text: string }[] = [];
  for (let i = 1; i < lines.length - 1; i++) {
    const text = content(lines[i]!).trim();
    if (text && !text.startsWith("#")) out.push({ index: i, text });
  }
  return out;
}

function split(text: string): [string, string] {
  const sp = text.indexOf(" ");
  return sp < 0 ? [text, ""] : [text.slice(0, sp), text.slice(sp + 1).trim()];
}

/** A face block's attributes, in file order. */
export function faceAttrs(f: FaceBlock): [string, string][] {
  return body(f.lines).map((l) => split(l.text));
}

/** A copy with `key` set to `value`, or removed with `null`. */
export function withFaceAttr(
  f: FaceBlock,
  key: string,
  value: string | null,
  newline: string,
): FaceBlock {
  const lines = [...f.lines];
  const found = body(lines).filter((l) => split(l.text)[0] === key);
  if (value === null) {
    for (const l of found.reverse()) lines.splice(l.index, 1);
  } else if (found.length) {
    const i = found[0]!.index;
    lines[i] = `${key} ${value}${terminator(lines[i]!) || newline}`;
  } else {
    lines.splice(lines.length - 1, 0, `${key} ${value}${newline}`);
  }
  return { ...f, lines };
}

export interface Frames {
  frames: string[];
  facings: number;
}

export function animationFrames(a: AnimationBlock): Frames {
  let facings = 1;
  const frames: string[] = [];
  for (const l of body(a.lines)) {
    const [k, v] = split(l.text);
    if (k === "facings") facings = Math.max(1, Number(v) || 1);
    else frames.push(l.text);
  }
  return { frames, facings };
}

/**
 * A copy with these frames and facings. The header and `mina` lines are
 * kept; `facings` goes first, as in the arch repository, and only when it
 * is more than one (or the file already had it).
 */
export function withFrames(
  a: AnimationBlock,
  next: Frames,
  newline: string,
): AnimationBlock {
  const had = body(a.lines).some((l) => split(l.text)[0] === "facings");
  const lines = [a.lines[0]!];
  if (next.facings > 1 || had) lines.push(`facings ${next.facings}${newline}`);
  for (const f of next.frames) lines.push(`${f}${newline}`);
  lines.push(a.lines.at(-1)!);
  return { ...a, lines };
}

/** A copy with another name, in the header line. */
export function renamed<T extends FaceBlock | AnimationBlock>(
  b: T,
  name: string,
  newline: string,
): T {
  const first = b.lines[0]!;
  const lines = [`${b.kind} ${name}${terminator(first) || newline}`];
  return { ...b, name, lines: [...lines, ...b.lines.slice(1)] };
}

export class FaceFile {
  readonly items: readonly FaceItem[];
  readonly newline: string;

  constructor(items: readonly FaceItem[], newline: string) {
    this.items = items;
    this.newline = newline;
  }

  static parse(text: string): FaceFile {
    const lines = text.split(/(?<=\n)/);
    if (lines.length === 1 && lines[0] === "") lines.pop();
    const newline = text.includes("\r\n") ? "\r\n" : "\n";
    const items: FaceItem[] = [];
    let i = 0;
    while (i < lines.length) {
      const [keyword, name] = split(content(lines[i]!).trim());
      if ((keyword === "face" || keyword === "animation") && name) {
        const close = keyword === "face" ? "end" : "mina";
        let j = i + 1;
        while (j < lines.length && content(lines[j]!).trim() !== close) j++;
        if (j >= lines.length)
          throw new FaceParseError(
            i + 1,
            `\`${keyword} ${name}\` without \`${close}\``,
          );
        items.push({ kind: keyword, name, lines: lines.slice(i, j + 1) });
        i = j + 1;
      } else {
        items.push(lines[i]!);
        i++;
      }
    }
    return new FaceFile(items, newline);
  }

  toText(): string {
    let out = "";
    for (const item of this.items)
      out += typeof item === "string" ? item : item.lines.join("");
    return out;
  }

  faces(): FaceBlock[] {
    return this.items.filter(
      (i): i is FaceBlock => typeof i !== "string" && i.kind === "face",
    );
  }

  animations(): AnimationBlock[] {
    return this.items.filter(
      (i): i is AnimationBlock =>
        typeof i !== "string" && i.kind === "animation",
    );
  }

  /** Replaces the block at item position `at`. */
  replace(at: number, block: FaceBlock | AnimationBlock): FaceFile {
    const items = [...this.items];
    items[at] = block;
    return new FaceFile(items, this.newline);
  }

  remove(at: number): FaceFile {
    const items = [...this.items];
    items.splice(at, 1);
    return new FaceFile(items, this.newline);
  }

  /** Appends a block, on a line of its own. */
  add(block: FaceBlock | AnimationBlock): FaceFile {
    const items = [...this.items];
    const last = items.at(-1);
    const text =
      last === undefined
        ? ""
        : typeof last === "string"
          ? last
          : last.lines.at(-1)!;
    if (text && !text.endsWith("\n")) {
      if (typeof last === "string")
        items[items.length - 1] = last + this.newline;
      else
        items[items.length - 1] = {
          ...last!,
          lines: [...last!.lines.slice(0, -1), text + this.newline],
        } as FaceBlock | AnimationBlock;
    }
    items.push(block);
    return new FaceFile(items, this.newline);
  }

  newFace(name: string): FaceBlock {
    const nl = this.newline;
    return { kind: "face", name, lines: [`face ${name}${nl}`, `end${nl}`] };
  }

  newAnimation(name: string, frames: string[]): AnimationBlock {
    const nl = this.newline;
    return {
      kind: "animation",
      name,
      lines: [
        `animation ${name}${nl}`,
        ...frames.map((f) => `${f}${nl}`),
        `mina${nl}`,
      ],
    };
  }
}
