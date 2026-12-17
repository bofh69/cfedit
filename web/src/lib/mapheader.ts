// Every map header key the server reads (`load_map_header` in the server's
// common/map.cpp), grouped as the map properties pane shows them, with the
// range its field in `mapstruct` can keep.

export type HeaderKind = "text" | "int" | "number" | "flag" | "tile";

export interface HeaderField {
  key: string;
  label: string;
  kind: HeaderKind;
  about: string;
  /** For `int` and `tile`: the smallest and largest value the field keeps. */
  range?: [number, number];
  /** For `tile`: the key of the y coordinate; `key` is the x one. */
  yKey?: string;
}

export interface HeaderGroup {
  title: string;
  /** Shown folded when none of its keys is set. */
  foldable?: boolean;
  fields: HeaderField[];
}

const INT32_MAX = 2147483647;

export const HEADER_GROUPS: HeaderGroup[] = [
  {
    title: "Map",
    fields: [
      {
        key: "name",
        label: "Name",
        kind: "text",
        about: "The map's name, shown to players.",
      },
      {
        key: "width",
        label: "Width",
        kind: "int",
        about: "Width in tiles.",
        range: [1, 9999],
      },
      {
        key: "height",
        label: "Height",
        kind: "int",
        about: "Height in tiles.",
        range: [1, 9999],
      },
      {
        key: "region",
        label: "Region",
        kind: "text",
        about: "The region the map is in, from the regions file.",
      },
      {
        key: "difficulty",
        label: "Difficulty",
        kind: "int",
        about:
          "The level a player should be to play here; 0 lets the game work it out from the monsters.",
        range: [0, 65535],
      },
      {
        key: "enter_x",
        yKey: "enter_y",
        label: "Entry point",
        kind: "tile",
        about:
          "The tile where players arrive when an exit to the map gives no place of its own, as x, y.",
        range: [-32768, 32767],
      },
    ],
  },
  {
    title: "Light and look",
    fields: [
      {
        key: "darkness",
        label: "Darkness",
        kind: "int",
        about: "How dark the map is, from 0 (lit) to 5 (pitch dark).",
        range: [0, 255],
      },
      {
        key: "outdoor",
        label: "Outdoor",
        kind: "flag",
        about: "Outdoors: the time of day and the weather change the light.",
      },
      {
        key: "nosmooth",
        label: "No smoothing",
        kind: "flag",
        about: "Draw the map's tiles without smoothing their edges.",
      },
      {
        key: "background_music",
        label: "Music",
        kind: "text",
        about: "Background music the client plays on the map.",
      },
    ],
  },
  {
    title: "Reset",
    fields: [
      {
        key: "reset_timeout",
        label: "Reset after",
        kind: "int",
        about:
          "Seconds the map must be left empty before it resets; 0 uses the server's default.",
        range: [0, INT32_MAX],
      },
      {
        key: "fixed_resettime",
        label: "Fixed reset",
        kind: "flag",
        about:
          "Reset a fixed time after the map loaded, however long players stay.",
      },
      {
        key: "reset_group",
        label: "Reset group",
        kind: "text",
        about: "Maps in the same reset group only reset together.",
      },
      {
        key: "unique",
        label: "Unique",
        kind: "flag",
        about: "Each player gets a copy of their own, which never resets.",
      },
    ],
  },
  {
    title: "Shop",
    foldable: true,
    fields: [
      {
        key: "shopitems",
        label: "Items",
        kind: "text",
        about:
          "The kinds of item the shop deals in, e.g. `weapon:30;armour:30;*:5`.",
      },
      {
        key: "shopgreed",
        label: "Greed",
        kind: "number",
        about: "How much the shopkeeper overcharges: 1 is fair.",
      },
      {
        key: "shopmin",
        label: "Least price",
        kind: "int",
        about: "The least the shop pays for an item, in silver.",
        range: [0, Number.MAX_SAFE_INTEGER],
      },
      {
        key: "shopmax",
        label: "Most price",
        kind: "int",
        about: "The most the shop pays for an item, in silver.",
        range: [0, Number.MAX_SAFE_INTEGER],
      },
      {
        key: "shoprace",
        label: "Race",
        kind: "text",
        about: "The race the shopkeeper prefers to deal with.",
      },
    ],
  },
  {
    title: "Tiled with",
    foldable: true,
    fields: [
      ["1", "North"],
      ["2", "East"],
      ["3", "South"],
      ["4", "West"],
    ].map(([n, side]) => ({
      key: `tile_path_${n}`,
      label: side!,
      kind: "text" as const,
      about: `The map that joins this one on its ${side!.toLowerCase()} side, seamlessly.`,
    })),
  },
];

/** Keys the server reads but ignores, or that only it writes. */
export const OLD_KEYS: Record<string, string> = {
  swap_time: "No longer used: the server ignores it.",
  template: "Template maps are no longer supported: the server ignores it.",
  first_load: "Written by the server when it saves a map in play.",
};

const BY_KEY = new Map(
  HEADER_GROUPS.flatMap((g) => g.fields).flatMap((f) =>
    f.yKey
      ? [
          [f.key, f],
          [f.yKey, f],
        ]
      : [[f.key, f]],
  ),
) as Map<string, HeaderField>;

export function headerField(key: string): HeaderField | undefined {
  return BY_KEY.get(key);
}

/** Header keys not in the groups: old, written by the server, or unknown. */
export function otherKeys(header: [string, string][]): string[] {
  return header.map(([k]) => k).filter((k) => k !== "arch" && !BY_KEY.has(k));
}

/** Why `value` cannot be set on header `key`, or null if it can. */
export function headerValueProblem(key: string, value: string): string | null {
  const f = BY_KEY.get(key);
  if (!f || value === "") return null;
  if (f.kind === "flag" && value !== "0" && value !== "1")
    return `${f.label} must be 0 or 1.`;
  if (f.kind === "number" && !/^-?(\d+\.?\d*|\.\d+)$/.test(value))
    return `${f.label} must be a number.`;
  if (f.kind === "int" || f.kind === "tile") {
    if (!/^-?\d+$/.test(value)) return `${f.label} must be a whole number.`;
    const [lo, hi] = f.range!;
    const n = Number(value);
    if (n < lo || n > hi)
      return `${f.label} must be from ${lo} to ${hi}: the server cannot keep more in it.`;
  }
  return null;
}
