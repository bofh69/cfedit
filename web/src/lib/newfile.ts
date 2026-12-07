// New files of each kind: where they go, what they are named, and the
// text they start with. Each template is a file the editors and checks
// read without errors, kept small so it is easy to fill in.

import { LICENCES } from "./licensefile";

/** An extra field a kind asks for, besides the folder and name. */
export interface Extra {
  key: string;
  label: string;
  about: string;
  /** Its starting value, from the folder and name. */
  initial: (folder: string, name: string) => string;
  /** Whole numbers only, at least this. */
  min?: number;
  choices?: { value: string; label: string }[];
}

export interface NewKind {
  id: string;
  label: string;
  about: string;
  /** The repository it belongs in (`maps` or `arch`), or either. */
  mount: "maps" | "arch" | null;
  /** What the name field holds. */
  nameLabel: string;
  extras: Extra[];
  /** The file's path. */
  path: (folder: string, name: string, extra: Record<string, string>) => string;
  /** Its text; binary kinds (images) have none. */
  text?: (ctx: TemplateContext) => string;
}

export interface TemplateContext {
  folder: string;
  name: string;
  path: string;
  extra: Record<string, string>;
}

/** The folder without its repository (`maps/scorn/x` → `scorn/x`). */
export const inRepo = (folder: string) => folder.replace(/^[^/]+\/?/, "");

/** `goblin_king` → `Goblin king`. */
const words = (name: string) => {
  const w = name.replace(/[_-]+/g, " ").trim();
  return w.charAt(0).toUpperCase() + w.slice(1);
};

const join = (folder: string, file: string) =>
  folder ? `${folder.replace(/\/+$/, "")}/${file}` : file;

const FACESET: Extra = {
  key: "faceset",
  label: "Face set",
  about: "base for the usual images, clsc for the classic set.",
  initial: () => "base",
  choices: [
    { value: "base", label: "base" },
    { value: "clsc", label: "clsc (classic)" },
  ],
};

const DEFAULT_LICENCE = LICENCES.find((l) => l.id === "cc-by-sa-4.0")!;

export const NEW_KINDS: NewKind[] = [
  {
    id: "map",
    label: "Map",
    about: "An empty map, ready to draw on.",
    mount: "maps",
    nameLabel: "File name",
    extras: [
      {
        key: "title",
        label: "Map name",
        about: "The name players see.",
        initial: (_f, n) => words(n),
      },
      {
        key: "width",
        label: "Width",
        about: "In tiles.",
        initial: () => "16",
        min: 1,
      },
      {
        key: "height",
        label: "Height",
        about: "In tiles.",
        initial: () => "16",
        min: 1,
      },
    ],
    path: (f, n) => join(f, n),
    text: ({ extra }) =>
      `arch map\nname ${extra.title}\nwidth ${extra.width}\nheight ${extra.height}\ndifficulty 1\nend\n`,
  },
  {
    id: "arch",
    label: "Arch",
    about: "An arch file (.arc) with one arch.",
    mount: "arch",
    nameLabel: "Arch name",
    extras: [],
    path: (f, n) => join(f, `${n}.arc`),
    text: ({ name }) =>
      `Object ${name}\nname ${words(name).toLowerCase()}\nface ${name}.111\nend\n`,
  },
  {
    id: "face",
    label: "Face",
    about: "A face file (.face): how a face shows on the magic map.",
    mount: "arch",
    nameLabel: "Face name",
    extras: [],
    path: (f, n) => join(f, `${n}.face`),
    text: ({ name }) => `face ${name}.111\nmagicmap white\nend\n`,
  },
  {
    id: "image",
    label: "Image",
    about:
      "A PNG for a face: a blank 32×32 tile to paint elsewhere, or one you upload.",
    mount: "arch",
    nameLabel: "Face name",
    extras: [
      FACESET,
      {
        key: "frame",
        label: "Frame",
        about:
          "111 for most faces; x11, x12 … or 112, 113 … for more frames and parts.",
        initial: () => "111",
      },
    ],
    path: (f, n, e) => join(f, `${n}.${e.faceset}.${e.frame}.png`),
  },
  {
    id: "licence",
    label: "Image licence",
    about:
      "A licence for the images of a face (.LICENSE). Only images under another licence than the default need one.",
    mount: "arch",
    nameLabel: "Face name",
    extras: [FACESET],
    path: (f, n, e) => join(f, `${n}.${e.faceset}.LICENSE`),
    text: () =>
      `comment \nlicense ${DEFAULT_LICENCE.id}\nlicenseurl ${DEFAULT_LICENCE.urls[0]}\nsourcename \nsourceurl \n`,
  },
  {
    id: "treasure",
    label: "Treasure list",
    about: "A treasure file (.trs) with one list.",
    mount: "arch",
    nameLabel: "List name",
    extras: [],
    path: (f, n) => join(f, `${n}.trs`),
    text: ({ name }) => `treasure ${name}\n\tlist NONE\nend\n`,
  },
  {
    id: "dialogue",
    label: "NPC dialogue",
    about: "A dialogue (.msg) with one rule that answers anything.",
    mount: "maps",
    nameLabel: "File name",
    extras: [
      {
        key: "location",
        label: "Location",
        about: "Where the player's tokens for this dialogue are kept.",
        initial: (f, n) => join(inRepo(f), n),
      },
    ],
    path: (f, n) => join(f, `${n}.msg`),
    text: ({ extra }) =>
      `${JSON.stringify(
        {
          location: extra.location,
          rules: [{ match: ["*"], pre: [], post: [], msg: ["Hello."] }],
        },
        null,
        2,
      )}\n`,
  },
  {
    id: "quest",
    label: "Quest",
    about: "A quest file (.quests) with one quest of two steps.",
    mount: "maps",
    nameLabel: "File name",
    extras: [
      {
        key: "quest",
        label: "Quest name",
        about: "How dialogues and scripts name the quest (region/Name).",
        initial: (f, n) =>
          join(
            inRepo(f).split("/")[0] ?? "",
            n.charAt(0).toUpperCase() + n.slice(1),
          ),
      },
      {
        key: "title",
        label: "Title",
        about: "The quest's name, as the player sees it.",
        initial: (_f, n) => words(n),
      },
    ],
    path: (f, n) => join(f, `${n}.quests`),
    text: ({ extra }) =>
      [
        `quest ${extra.quest}`,
        `title ${extra.title}`,
        "description",
        "What the quest is about.",
        "end_description",
        "step 10",
        "description",
        "What the player was asked to do.",
        "end_description",
        "end_step",
        "step 20",
        "finishes_quest",
        "description",
        "What the player did.",
        "end_description",
        "end_step",
        "end_quest",
        "",
      ].join("\n"),
  },
  {
    id: "scene",
    label: "Scene",
    about: "A CFAnim scene (.animation) with one scene.",
    mount: "maps",
    nameLabel: "File name",
    extras: [],
    path: (f, n) => join(f, `${n}.animation`),
    text: ({ name }) =>
      `[Config]\nname= ${words(name)}\nvictimtype= object\nvictim= who\nanimation= Start\n[Start]\n0 say Hello.\n`,
  },
  {
    id: "python",
    label: "Python script",
    about: "A script for map events (.py).",
    mount: "maps",
    nameLabel: "File name",
    extras: [],
    path: (f, n) => join(f, `${n}.py`),
    text: ({ path }) =>
      `# ${path.replace(/^maps\//, "/")}\nimport Crossfire\n\nme = Crossfire.WhoAmI()\nactivator = Crossfire.WhoIsActivator()\n`,
  },
  {
    id: "text",
    label: "Text",
    about: "An empty file; the name says what it is.",
    mount: null,
    nameLabel: "File name",
    extras: [],
    path: (f, n) => join(f, n),
    text: () => "",
  },
];

export const NEW_KIND = new Map(NEW_KINDS.map((k) => [k.id, k]));

/** What is wrong with a folder and name for a kind, or null. */
export function nameProblem(
  kind: NewKind,
  folder: string,
  name: string,
  extra: Record<string, string>,
): string | null {
  const f = folder.trim().replace(/\/+$/, "");
  if (!f) return "Pick a folder.";
  if (
    f.split("/").some((s) => !s || s === "." || s === ".." || s.startsWith("."))
  )
    return "The folder cannot have empty, “.” or “..” parts, or ones starting with a dot.";
  if (kind.mount && f.split("/")[0] !== kind.mount)
    return `${kind.label} files go in the ${kind.mount} repository (a folder under ${kind.mount}/).`;
  if (!name) return `Give a ${kind.nameLabel.toLowerCase()}.`;
  if (name.startsWith(".")) return "The name cannot start with a dot.";
  if (!/^[A-Za-z0-9_.+-]+$/.test(name))
    return "Use letters, digits and _ . + - in the name (no spaces or slashes).";
  for (const x of kind.extras) {
    const v = (extra[x.key] ?? "").trim();
    if (!v) return `Give the ${x.label.toLowerCase()}.`;
    if (x.min !== undefined && (!/^\d+$/.test(v) || Number(v) < x.min))
      return `${x.label} must be a whole number of at least ${x.min}.`;
    if (/[\r\n]/.test(v)) return `${x.label} must be one line.`;
  }
  if (kind.id === "image" && !/^[A-Za-z0-9]+$/.test(extra.frame ?? ""))
    return "The frame is letters and digits, like 111 or x11.";
  return null;
}

/** A blank, transparent 32×32 PNG (base64). */
export const BLANK_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAGklEQVR42u3BAQEAAACCIP+vbkhAAQAAAO8GECAAAcm1w7EAAAAASUVORK5CYII=";

/** Whether bytes start with the PNG signature. */
export function isPng(bytes: Uint8Array): boolean {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  return sig.every((b, i) => bytes[i] === b);
}

/** A PNG's width and height, from its IHDR chunk. */
export function pngSize(
  bytes: Uint8Array,
): { width: number; height: number } | null {
  if (!isPng(bytes) || bytes.length < 24) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: v.getUint32(16), height: v.getUint32(20) };
}

/** What to start the New file dialog with. */
export interface NewFileRequest {
  kind?: string;
  folder?: string;
  name?: string;
  extra?: Record<string, string>;
}

let opener: ((r: NewFileRequest) => void) | null = null;

/** Called by the dialog, so other views can open it. */
export function setNewFileOpener(fn: ((r: NewFileRequest) => void) | null) {
  opener = fn;
}

/** Opens the New file dialog. */
export function openNewFile(r: NewFileRequest = {}) {
  opener?.(r);
}
