// The settings of a random map (the `key value` lines in the message of an
// exit to `/!`), grouped and written back out for the random map dialog.

import { STYLE_DIRS } from "./checks";

export interface RandomSetting {
  key: string;
  label: string;
  help: string;
}

export interface RandomGroup {
  label: string;
  help: string;
  settings: RandomSetting[];
}

/** The settings, grouped for the form. Every setting is in one group. */
export const RANDOM_GROUPS: RandomGroup[] = [
  {
    label: "Layout",
    help: "The shape of the map.",
    settings: [
      {
        key: "layoutstyle",
        label: "Layout style",
        help: "The kind of layout. Random picks one.",
      },
      {
        key: "layoutoptions1",
        label: "Layout option 1",
        help: "A number for the layout; what it does depends on the layout style.",
      },
      {
        key: "layoutoptions2",
        label: "Layout option 2",
        help: "A second number for the layout; what it does depends on the layout style.",
      },
      {
        key: "layoutoptions3",
        label: "Layout option 3",
        help: "A third number for the layout; what it does depends on the layout style.",
      },
      {
        key: "xsize",
        label: "Width",
        help: "The width of the layout, in tiles.",
      },
      {
        key: "ysize",
        label: "Height",
        help: "The height of the layout, in tiles.",
      },
      {
        key: "expand2x",
        label: "Double the size",
        help: "1 makes the layout twice as big; 0 leaves it as it is.",
      },
      {
        key: "symmetry",
        label: "Symmetry",
        help: "Whether the layout mirrors itself. Random picks one.",
      },
      {
        key: "orientation",
        label: "Exit direction",
        help: "Which way the exits point. 0 is random, 1 down, 2 up, 3 right, 4 left, 5 north, 6 south.",
      },
      {
        key: "multiple_floors",
        label: "Several floors",
        help: "Not 0 makes the map with several floors.",
      },
    ],
  },
  {
    label: "Style",
    help: "The looks of the map. Empty picks one at random.",
    settings: [
      {
        key: "floorstyle",
        label: "Floor style",
        help: "The style of the floor, from the floor styles.",
      },
      {
        key: "wallstyle",
        label: "Wall style",
        help: "The style of the walls. none leaves the walls out.",
      },
      {
        key: "wall_name",
        label: "Wall name",
        help: "The start of the names of the wall archetypes, such as wall.",
      },
      {
        key: "doorstyle",
        label: "Door style",
        help: "The style of the doors, from the door styles.",
      },
      {
        key: "decorstyle",
        label: "Decoration style",
        help: "The style of the decorations, from the decoration styles.",
      },
      {
        key: "decoroptions",
        label: "Decoration option",
        help: "A number for the decorations; 0 is random.",
      },
      {
        key: "exitstyle",
        label: "Exit style",
        help: "The style of the exits, from the exit styles.",
      },
      {
        key: "exitoptions",
        label: "Exit option",
        help: "A number for the exits; 0 is random.",
      },
    ],
  },
  {
    label: "Monsters and treasure",
    help: "What lives and what is found on the map.",
    settings: [
      {
        key: "monsterstyle",
        label: "Monster style",
        help: "The style of the monsters, from the monster styles.",
      },
      {
        key: "treasurestyle",
        label: "Treasure style",
        help: "The style of the treasure, from the treasure styles. none leaves it out.",
      },
      {
        key: "treasureoptions",
        label: "Treasure options",
        help: "Flags added together: 1 concentrated, 2 hidden doors, 4 key required, 8 doored, 16 trapped, 32 sparse, 64 rich. 0 is random.",
      },
      {
        key: "cheststyle",
        label: "Chest style",
        help: "The style of the chests, from the chest styles.",
      },
      {
        key: "trapstyle",
        label: "Trap style",
        help: "The style of the traps, from the trap styles.",
      },
    ],
  },
  {
    label: "Levels and difficulty",
    help: "Where this map is in a dungeon, and how hard it is.",
    settings: [
      {
        key: "dungeon_level",
        label: "Dungeon level",
        help: "The level of this map in the dungeon.",
      },
      {
        key: "dungeon_depth",
        label: "Dungeon depth",
        help: "How many levels the dungeon has. The last one leads to the final map.",
      },
      {
        key: "dungeon_name",
        label: "Dungeon name",
        help: "A name for the dungeon, used in the names of its keys.",
      },
      {
        key: "difficulty",
        label: "Difficulty",
        help: "How hard the monsters and treasure are. 0 uses the dungeon level.",
      },
      {
        key: "difficulty_given",
        label: "Difficulty given",
        help: "Not 0 means the difficulty was set by hand.",
      },
      {
        key: "difficulty_increase",
        label: "Difficulty per level",
        help: "How much the difficulty grows with each dungeon level, as a decimal number.",
      },
    ],
  },
  {
    label: "Map",
    help: "The light and the seed of the map.",
    settings: [
      {
        key: "darkness",
        label: "Darkness",
        help: "How dark the map is. 0 leaves the light as it is.",
      },
      {
        key: "outdoor",
        label: "Outdoors",
        help: "1 makes an outdoor map; 0 makes an indoor one.",
      },
      {
        key: "random_seed",
        label: "Random seed",
        help: "The same seed makes the same map. 0 picks a new seed each time.",
      },
    ],
  },
  {
    label: "Ends",
    help: "How the map connects to the maps around it.",
    settings: [
      {
        key: "origin_map",
        label: "Origin map",
        help: "The map this one was made from. Its exit leads back there.",
      },
      {
        key: "origin_x",
        label: "Origin x",
        help: "The x tile on the origin map that the exit back leads to.",
      },
      {
        key: "origin_y",
        label: "Origin y",
        help: "The y tile on the origin map that the exit back leads to.",
      },
      {
        key: "final_map",
        label: "Final map",
        help: "The map the last level of the dungeon leads to.",
      },
      {
        key: "final_exit_archetype",
        label: "Final exit arch",
        help: "The arch of the exit that leads to the final map.",
      },
      {
        key: "exit_on_final_map",
        label: "Exit to final map",
        help: "no leaves out the exit to the final map.",
      },
    ],
  },
];

/** The choices of the settings that take a fixed word or number. */
export const RANDOM_CHOICES: Record<string, [string, string][]> = {
  layoutstyle: [
    ["", "Random"],
    ["onion", "Onion"],
    ["maze", "Maze"],
    ["spiral", "Spiral"],
    ["rogue", "Rogue"],
    ["snake", "Snake"],
    ["squarespiral", "Square spiral"],
    ["special", "Special"],
  ],
  symmetry: [
    ["0", "Random"],
    ["1", "None"],
    ["2", "Across x"],
    ["3", "Across y"],
    ["4", "Both"],
  ],
};

/**
 * The styles a style setting can use: the names directly under its dirs
 * in `styles` (paths relative to `maps/styles`), without the folders that
 * are dirs of their own, sorted.
 */
export function styleChoices(
  key: string,
  styles: ReadonlySet<string>,
): string[] {
  const dirs = STYLE_DIRS[key] ?? [];
  const names = new Set<string>();
  for (const dir of dirs)
    for (const path of styles) {
      if (!path.startsWith(dir + "/")) continue;
      const name = path.slice(dir.length + 1);
      if (name === "" || name.includes("/")) continue;
      // `doorstyles/hdoors` is a folder, not a door style.
      if (dirs.includes(`${dir}/${name}`)) continue;
      names.add(name);
    }
  return [...names].sort((a, b) => a.localeCompare(b));
}

/**
 * The settings as `key value` lines, in the given order: values trimmed,
 * pairs with an empty value left out, no newline at the end.
 */
export function formatRandomSettings(pairs: [string, string][]): string {
  return pairs
    .map(([k, v]) => [k.trim(), v.trim()] as const)
    .filter(([k, v]) => k !== "" && v !== "")
    .map(([k, v]) => `${k} ${v}`)
    .join("\n");
}

/**
 * The settings with `key` set to `value`: its first entry is replaced (or
 * removed when `value` is empty) and later entries with that key are
 * dropped. A key not there yet is added at the end. Other entries keep
 * their place.
 */
export function updateSettings(
  old: [string, string][],
  key: string,
  value: string,
): [string, string][] {
  const v = value.trim();
  const out: [string, string][] = [];
  let found = false;
  for (const [k, val] of old) {
    if (k !== key) {
      out.push([k, val]);
      continue;
    }
    if (found) continue;
    found = true;
    if (v !== "") out.push([k, v]);
  }
  if (!found && v !== "") out.push([key, v]);
  return out;
}
