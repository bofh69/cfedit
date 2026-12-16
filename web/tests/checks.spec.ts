import { describe, expect, it } from "vitest";
import type { ArchIndex, FaceIndex, MapView, ObjectView } from "../src/lib/api";
import {
  CHECKS,
  checkMap,
  dialogueProblems,
  type CheckContext,
} from "../src/lib/checks";
import type { TypeSchema } from "../src/lib/typeschema";

const index: ArchIndex = {
  commit: "c",
  tile_size: 32,
  arches: {
    grass: { face: "grass.111", is_floor: true },
    door: { type: 66, dest: [-1, -1] },
    locked_door: { type: 20 },
    key: { type: 21 },
    button: { type: 92 },
    gate: { type: 91 },
    chest: { type: 122 },
  },
  animations: {},
  smooth_faces: {},
};
const faces: FaceIndex = {
  commit: "c",
  faces: { "grass.111": "floor/grass.base.111.png" },
  animations: { fire: { frames: [], facings: 1, file: "" } },
};

const o = (
  arch: string,
  x: number,
  y: number,
  attrs: [string, string][] = [],
  inventory?: ObjectView[],
): ObjectView => ({ arch, x, y, attrs, inventory });

function check(
  objects: ObjectView[],
  header: [string, string][] = [],
  ctx: Partial<CheckContext> = {},
) {
  const map: MapView = { name: "t", width: 4, height: 4, header, objects };
  return checkMap(map, {
    index,
    faces,
    path: "maps/a/here",
    exists: (p) => p === "maps/a/there" || p === "maps/a/here",
    ...ctx,
  });
}
const messages = (r: ReturnType<typeof check>) =>
  r.problems.map((p) => `${p.x},${p.y} ${p.level}: ${p.message}`);

describe("checkMap", () => {
  it("finds nothing wrong with a plain map", () => {
    expect(check([o("grass", 0, 0), o("grass", 1, 0)]).problems).toEqual([]);
  });

  it("finds arches, faces and animations that do not exist", () => {
    const r = check([
      o("nosuch", 1, 2),
      o("grass", 0, 0, [["face", "nope.111"]]),
      o("grass", 0, 1, [["animation", "fire"]]),
      o("grass", 0, 2, [["animation", "smoke"]]),
    ]);
    expect(messages(r)).toEqual([
      "1,2 error: There is no arch called “nosuch”.",
      "0,0 error: grass: there is no face called “nope.111”.",
      "0,2 error: grass: there is no animation called “smoke”.",
    ]);
    expect(r.problems[0]!.object).toBe(0);
  });

  it("checks where exits lead", () => {
    const r = check(
      [
        o("door", 0, 0),
        o("door", 1, 0, [["slaying", "/a/there"]]),
        o("door", 2, 0, [["slaying", "there"]]),
        o("door", 3, 0, [["slaying", "/a/gone"]]),
        o("door", 0, 1, [["slaying", "/random/x"]]),
        o("door", 1, 1, [["slaying", "/a/unknown"]]),
      ],
      [],
      {
        exists: (p) =>
          p === "maps/a/there" ? true : p === "maps/a/gone" ? false : undefined,
      },
    );
    expect(messages(r)).toEqual([
      "0,0 warning: door: the exit leads nowhere (no slaying).",
      "2,0 warning: door: the exit path “there” is not absolute (start it with /).",
      "3,0 error: door: the exit leads to maps/a/gone, which does not exist.",
    ]);
    // Not known yet: asked about, to check again.
    expect(r.wanted).toEqual(["maps/a/unknown"]);
  });

  it("wants key strings on locked doors and keys", () => {
    const r = check([
      o("locked_door", 0, 0),
      o("key", 1, 0, [["slaying", "set_individual_value"]]),
      o("key", 2, 0, [["slaying", "crypt"]]),
    ]);
    expect(messages(r)).toEqual([
      "0,0 warning: locked_door: slaying is not set; it should be the key string of the special key that opens it.",
      "1,0 warning: key: slaying is still “set_individual_value”; set a key string of its own.",
    ]);
  });

  it("finds connections with no source or no sink", () => {
    const r = check([
      o("button", 0, 0, [["connected", "1"]]),
      o("gate", 1, 0, [["connected", "1"]]),
      o("button", 2, 0, [["connected", "2"]]),
      o("gate", 3, 0, [["connected", "3"]]),
    ]);
    expect(messages(r)).toEqual([
      "2,0 warning: Connection 2 works nothing (no gate, creator, pit or the like).",
      "3,0 warning: Connection 3 has nothing that sets it off (no button, lever, altar or checker).",
    ]);
  });

  it("looks inside inventories", () => {
    const r = check([
      o(
        "chest",
        2,
        3,
        [["carrying", "100"]],
        [
          o("chest", 0, 0),
          o("nosuch", 0, 0),
          o("key", 0, 0, [
            ["slaying", "crypt"],
            ["connected", "4"],
          ]),
        ],
      ),
    ]);
    expect(messages(r)).toEqual([
      "2,3 warning: chest: carrying is set, but the server works it out from the inventory.",
      "2,3 error: There is no arch called “nosuch”.",
      "2,3 warning: key: connected 4 inside another object does nothing.",
    ]);
    expect(r.problems[1]!.item).toEqual([1]);
  });

  it("knows what belongs inside objects and what on the map", () => {
    const idx: ArchIndex = {
      ...index,
      arches: {
        ...index.arches,
        spell: { type: 101 },
        creator: { type: 42 },
      },
    };
    const r = check(
      [
        o("spell", 0, 0),
        o(
          "chest",
          1,
          0,
          [],
          [o("spell", 0, 0), o("door", 0, 0), o("grass", 0, 0)],
        ),
        o("creator", 2, 0, [], [o("door", 0, 0)]),
      ],
      [],
      { index: idx },
    );
    expect(messages(r)).toEqual([
      "0,0 error: spell is a spell, which only works inside another object.",
      "1,0 warning: door is an exit, which does nothing inside another object.",
      "1,0 warning: door: the exit leads nowhere (no slaying).",
      "1,0 warning: grass is a floor, which does nothing inside another object.",
      "2,0 warning: door: the exit leads nowhere (no slaying).",
    ]);
  });

  it("checks the kinds of values against the type schema", () => {
    const schema = {
      source: "",
      types: [],
      texts: [],
      fields: {
        hp: { kind: "int" },
        speed: { kind: "float" },
        no_pick: { kind: "bool" },
        attacktype: {
          kind: "bits",
          bits: [
            [1, "physical"],
            [2, "magic"],
          ],
        },
        move_block: { kind: "move" },
      },
    } as unknown as TypeSchema;
    const r = check(
      [
        o("grass", 0, 0, [
          ["hp", "12"],
          ["speed", "0.5"],
          ["no_pick", "1"],
          ["attacktype", "3"],
          ["move_block", "all -fly_low"],
        ]),
        o("grass", 1, 0, [
          ["hp", "lots"],
          ["speed", "fast"],
          ["no_pick", "yes"],
          ["attacktype", "5"],
          ["move_block", "walk hop"],
        ]),
      ],
      [],
      { schema },
    );
    expect(messages(r)).toEqual([
      "1,0 warning: grass: hp “lots” is not a whole number.",
      "1,0 warning: grass: speed “fast” is not a number.",
      "1,0 warning: grass: no_pick “yes” is not 0 or 1.",
      "1,0 warning: grass: attacktype “5” has unknown bits.",
      "1,0 warning: grass: move_block “walk hop” has a movement type that does not exist.",
    ]);
  });

  it("checks whole numbers against what their field holds", () => {
    const schema = {
      source: "",
      types: [],
      texts: [],
      fields: {
        str: { kind: "int", range: [-128, 127] },
        nrof: { kind: "int", range: [0, 4294967295] },
        hp: { kind: "int" },
        attacktype: {
          kind: "bits",
          bits: [[1, "physical"]],
          range: [0, 2147483647],
        },
      },
    } as unknown as TypeSchema;
    const r = check(
      [
        o("grass", 0, 0, [
          ["Str", "127"],
          ["nrof", "4294967295"],
          ["hp", "100000"],
        ]),
        o("grass", 1, 0, [
          ["Str", "200"],
          ["nrof", "-1"],
          ["attacktype", "2147483649"],
        ]),
      ],
      [],
      { schema },
    );
    expect(messages(r)).toEqual([
      "1,0 warning: grass: Str “200” is outside -128 to 127, what the server can keep in it.",
      "1,0 warning: grass: nrof “-1” is outside 0 to 4294967295, what the server can keep in it.",
      "1,0 warning: grass: attacktype “2147483649” is outside 0 to 2147483647, what the server can keep in it.",
    ]);
  });

  it("checks the header: difficulty, entry point and tile paths", () => {
    const r = check(
      [],
      [
        ["difficulty", "-2"],
        ["enter_x", "9"],
        ["enter_y", "1"],
        ["tile_path_2", "there"],
        ["tile_path_4", "/a/gone"],
      ],
      { exists: (p) => p === "maps/a/there" },
    );
    expect(messages(r)).toEqual([
      "0,0 error: The difficulty is not a whole number of 0 or more: “-2”.",
      "0,0 error: The entry point (9, 1) is off the map.",
      "0,0 error: tile_path_4: there is no map maps/a/gone.",
    ]);
  });
});

describe("checks that need the arch's flags", () => {
  const idx: ArchIndex = {
    ...index,
    arches: {
      ...index.arches,
      wall: { blocks: true, no_pick: true },
      orc: { alive: true, weight: 50000 },
      coin: { weight: 10 },
      lever: { type: 93, no_pick: true },
    },
  };
  const run = (objects: ObjectView[], header: [string, string][] = []) =>
    messages(check(objects, header, { index: idx }));

  it("finds an entry point on a blocked tile", () => {
    expect(
      run(
        [o("wall", 1, 1)],
        [
          ["enter_x", "1"],
          ["enter_y", "1"],
        ],
      ),
    ).toEqual(["1,1 warning: The entry point (1, 1) is blocked by wall."]);
    // A wall made passable on the map does not block.
    expect(
      run(
        [o("wall", 1, 1, [["no_pass", "0"]])],
        [
          ["enter_x", "1"],
          ["enter_y", "1"],
        ],
      ),
    ).toEqual([]);
  });

  it("finds two monsters on one tile", () => {
    expect(run([o("orc", 2, 2), o("orc", 2, 2), o("orc", 3, 2)])).toEqual([
      "2,2 warning: orc: another monster (orc) is on this tile already.",
    ]);
  });

  it("finds connected on items that can be picked up", () => {
    expect(
      run([
        o("lever", 0, 0, [["connected", "5"]]),
        o("coin", 1, 0, [["connected", "5"]]),
        o("coin", 2, 0, [
          ["connected", "5"],
          ["no_pick", "1"],
        ]),
      ]),
    ).toEqual([
      "1,0 warning: coin: connected 5 on an item that can be picked up; it stops working once taken.",
    ]);
  });
});

describe("dialogueProblems", () => {
  it("accepts a good dialogue, and plain text", () => {
    expect(
      dialogueProblems(
        "@match hello|hi\nWelcome!\n@reply quest Tell me of the quest\n@match *\nWhat?",
      ),
    ).toEqual([]);
    expect(dialogueProblems("Just a sign.\n@ the end")).toEqual([]);
  });
  it("finds mistakes", () => {
    expect(
      dialogueProblems(
        "Never said\n@match\n@match a||b\n@reply\n@matc x\n@match y",
      ),
    ).toEqual([
      "the text before the first @match is never said",
      "line 2: @match has nothing to match",
      "line 3: @match has an empty choice between the |",
      "line 4: @reply needs a word and then the text",
      "line 5: @matc is not a dialogue keyword",
    ]);
  });
});

describe("random map exits (slaying /!)", () => {
  const styles = new Set([
    "floorstyles",
    "floorstyles/lightdirt",
    "exitstyles/up/sstair",
    "exitstyles/down/sstair",
    "doorstyles/hdoors/door_look",
    "monsterstyles/humanoid",
    "monsterstyles/humanoid/goblins",
  ]);
  const ex = (msg?: string): ObjectView => ({
    ...o("door", 1, 1, [["slaying", "/!"]]),
    msg,
  });
  const run = (msg?: string, exists: CheckContext["exists"] = () => true) =>
    check([ex(msg)], [], { styles, exists });

  it("is fine with good settings, and is not a missing map", () => {
    const r = run(
      "layoutstyle onion\nxsize 28\nysize 28\nfloorstyle lightdirt\nexitstyle sstair\ndoorstyle door_look\nmonsterstyle humanoid\ndoorstyle_x none\ndifficulty_increase 0.5\nfinal_map /a/there\n",
      (p) => p === "maps/a/there",
    );
    expect(messages(r)).toEqual([
      "1,1 warning: door: “doorstyle_x” is not a random map setting.",
    ]);
  });

  it("finds mistakes in the settings", () => {
    const r = run(
      "xsize big\nxsize 3\nfloorstyle marble\nexitstyle none\nfinal_map /a/gone\n",
      (p) => p !== "maps/a/gone",
    );
    expect(messages(r)).toEqual([
      "1,1 warning: door: xsize “big” is not a whole number.",
      "1,1 warning: door: xsize is set twice.",
      "1,1 warning: door: floorstyle “marble” is not a style in maps/styles/floorstyles, so one is picked at random.",
      "1,1 error: door: final_map: there is no map maps/a/gone.",
    ]);
  });

  it("wants settings", () => {
    expect(messages(run())).toEqual([
      "1,1 error: door: the random map has no settings: put them in its message.",
    ]);
  });

  it("does not read the settings as a dialogue", () => {
    expect(messages(run("@match hi\nlayoutstyle onion"))).toEqual([
      "1,1 warning: door: “@match” is not a random map setting.",
    ]);
  });
});

describe("reachability, exits and monster levels", () => {
  const more: ArchIndex = {
    ...index,
    arches: {
      ...index.arches,
      wall: { blocks: true },
      boulder: { blocks: true, rolls: true },
      exit: { type: 66 },
      teleporter: { type: 41 },
      orc: { alive: true, level: 10 },
      keeper: { alive: true, level: 30, peaceful: true },
      orc_gen: { generator: true, other_arch: "orc" },
      ring: { weight: 10 },
      sea: { blocks: true, move_block: "all -boat" },
      shallow: { blocks: true, move_block: "all" },
      ship: {
        type: 2,
        weight: 100000,
        move_type: "boat",
        move_block: "boat",
        move_allow: "walk",
      },
    },
  };
  /** A 6 by 4 map, from rows of `#` (wall), `.` (grass) and others. */
  function grid(rows: string[], extra: ObjectView[] = []): ObjectView[] {
    const out: ObjectView[] = [];
    rows.forEach((row, y) =>
      [...row].forEach((c, x) => {
        out.push(o("grass", x, y));
        if (c === "#") out.push(o("wall", x, y));
        if (c === "b") out.push(o("boulder", x, y));
        if (c === "r") out.push(o("ring", x, y));
        if (c === "o") out.push(o("orc", x, y));
        if (c === "B") out.push(o("button", x, y, [["connected", "1"]]));
        if (c === "~" || c === "S") out.push(o("sea", x, y));
        if (c === "s") out.push(o("shallow", x, y));
        if (c === "S") out.push(o("ship", x, y));
      }),
    );
    return [...out, ...extra];
  }
  function run(
    objects: ObjectView[],
    header: [string, string][] = [],
    entrances: { x: number; y: number }[] | null = [],
  ) {
    const map: MapView = { name: "t", width: 6, height: 4, header, objects };
    return checkMap(map, {
      index: more,
      faces: null,
      path: "maps/a/here",
      exists: () => true,
      entrances,
    }).problems.map((p) => `${p.x},${p.y} ${p.level}: ${p.message}`);
  }
  const unreachable = (r: string[]) => r.filter((m) => /reach/.test(m));

  it("finds a walled-in room with something in it", () => {
    const rows = ["..#...", "..#.r.", "..#...", "..#..."];
    expect(unreachable(run(grid(rows)))).toEqual([
      "3,0 warning: No one can reach these 12 tiles from (3, 0): not from the entry point, an exit into the map or an edge it is tiled on.",
    ]);
  });

  it("leaves out empty rooms, machines, and rooms it cannot know about", () => {
    expect(
      unreachable(run(grid(["..#...", "..#...", "..#...", "..#..."]))),
    ).toEqual([]);
    expect(
      unreachable(run(grid(["..#...", "..#.r.", "..#.B.", "..#..."]))),
    ).toEqual([]);
    expect(
      unreachable(
        run(grid(["..#...", "..#.r.", "..#...", "..#..."]), [], null),
      ),
    ).toEqual([]);
  });

  it("gets in by the entry point, exits into the map, edges, exits and boulders", () => {
    const rows = ["..#...", "..#.r.", "..#...", "..#..."];
    const none = (r: string[]) => expect(unreachable(r)).toEqual([]);
    none(run(grid(rows), [["enter_x", "4"]]));
    none(run(grid(rows), [], [{ x: 5, y: 3 }]));
    none(run(grid(rows), [["tile_path_2", "east"]]));
    none(
      run(
        grid(rows, [
          o("exit", 1, 1, [
            ["slaying", "here"],
            ["hp", "5"],
            ["sp", "0"],
          ]),
        ]),
      ),
    );
    none(run(grid(["..b...", "..#.r.", "..#...", "..#..."])));
    // Diagonally between two walls.
    none(run(grid(["..#...", "..#.r.", "..#...", "...#.."])));
  });

  it("sails ships where boats go, and lands anywhere along the way", () => {
    // The sea alone keeps the far shore apart.
    expect(
      unreachable(run(grid(["..~#..", "..~#r.", "..~#..", "..~~.."]))),
    ).toEqual([
      "4,0 warning: No one can reach these 8 tiles from (4, 0): not from the entry point, an exit into the map or an edge it is tiled on.",
    ]);
    // A ship at the shore takes players across.
    expect(
      unreachable(run(grid(["..S#..", "..~#r.", "..~#..", "..~~.."]))),
    ).toEqual([]);
    // Not over shallow sea, which stops boats too.
    expect(
      unreachable(run(grid(["..S#..", "..~#r.", "..~#..", "..~s.."]))),
    ).toEqual([
      "4,0 warning: No one can reach these 8 tiles from (4, 0): not from the entry point, an exit into the map or an edge it is tiled on.",
    ]);
  });

  it("does not take a boat out at sea for an area of its own", () => {
    // A ship no one can get to: its tile can be walked on, but is sea.
    expect(
      unreachable(run(grid(["......", "......", "...~~~", "...~S~"]))),
    ).toEqual([]);
  });

  it("finds exits no one can step on, and destinations behind walls", () => {
    const exit = (x: number, y: number, hp: number, sp: number) =>
      o("exit", x, y, [
        ["slaying", "/a/here"],
        ["hp", `${hp}`],
        ["sp", `${sp}`],
      ]);
    expect(
      run(
        grid(["#.....", "......", "...#..", "......"], [exit(0, 0, 3, 2)]),
        [],
        null,
      ),
    ).toEqual([
      "0,0 warning: exit: wall on the same tile keeps players off the exit.",
      "0,0 warning: exit: it leads to (3, 2), which wall blocks.",
    ]);
    expect(
      run(
        grid(["......", "......", "......", "......"], [exit(1, 1, 9, 9)]),
        [],
        null,
      ),
    ).toEqual(["1,1 error: exit: it leads to (9, 9), which is off the map."]);
    // Teleporters often move other things, out of sight.
    expect(
      run(
        grid(
          ["#.....", "......", "......", "......"],
          [o("teleporter", 0, 0, [["slaying", "/a/there"]])],
        ),
        [],
        null,
      ),
    ).toEqual([]);
  });

  it("finds monsters far above the map's difficulty", () => {
    const objects = [
      ...grid(["......", "......", "......", "......"]),
      o("orc", 1, 1),
      o("orc", 2, 1),
      o("orc", 3, 1, [["level", "1"]]),
      o("keeper", 4, 1),
      o("orc_gen", 5, 1),
    ];
    expect(run(objects, [["difficulty", "2"]], null)).toEqual([
      "1,1 warning: orc: level 10 is far above the map's difficulty of 2 (and 1 more like it).",
      "5,1 warning: orc_gen: makes orc of level 10, far above the map's difficulty of 2.",
    ]);
    expect(run(objects, [["difficulty", "3"]], null)).toEqual([]);
    expect(run(objects, [], null)).toEqual([]);
  });

  it("leaves out monsters no one can get to", () => {
    const rows = ["..#o..", "..#...", "..#...", "..#..."];
    expect(run(grid(rows), [["difficulty", "1"]])).toEqual([
      "3,0 warning: No one can reach these 12 tiles from (3, 0): not from the entry point, an exit into the map or an edge it is tiled on.",
    ]);
  });
});

describe("turning checks off", () => {
  it("leaves out the problems of checks turned off", () => {
    const objects = [
      o("door", 1, 1, [["slaying", "nowhere"]]),
      o("locked_door", 2, 2),
    ];
    const all = check(objects).problems.map((p) => p.check);
    expect(all).toEqual(
      expect.arrayContaining(["exits", "relative-exits", "keys"]),
    );
    const some = check(objects, [], {
      off: new Set(["exits", "relative-exits"]),
    }).problems;
    expect(some.map((p) => p.check)).toEqual(["keys"]);
    // The relative path has a check of its own.
    const rel = check(objects, [], { off: new Set(["exits"]) }).problems;
    expect(rel.map((p) => p.message)).toContain(
      "door: the exit path “nowhere” is not absolute (start it with /).",
    );
  });

  it("names every check once, each with a hint", () => {
    const ids = CHECKS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of CHECKS) expect(c.hint.length).toBeGreaterThan(20);
  });
});

describe("slaying taken from the arch", () => {
  const more: ArchIndex = {
    ...index,
    arches: {
      ...index.arches,
      altar_trigger: { type: 31, slaying: "food" },
      slotmachine: { type: 31, slaying: "goldcoin" },
      key2: { type: 21, slaying: "set_individual_value_key" },
      portal: { type: 66, slaying: "/a/there" },
    },
  };
  const run = (objects: ObjectView[], off?: ReadonlySet<string>) =>
    messages(check(objects, [], { index: more, faces: null, off }));

  it("leaves the common altar arches to checks that are off at first", () => {
    const altar = [o("altar_trigger", 1, 1)];
    expect(run(altar)).toEqual([]);
    expect(run(altar, new Set())).toEqual([
      "1,1 warning: altar_trigger: slaying is not set, so it takes “food”, from its arch.",
    ]);
    expect(
      check(altar, [], { index: more, off: new Set() }).problems[0]!.check,
    ).toBe("inherited-altar_trigger");
  });

  it("says what other arches give", () => {
    expect(run([o("slotmachine", 1, 1)])).toEqual([
      "1,1 warning: slotmachine: slaying is not set, so it takes “goldcoin”, from its arch.",
    ]);
    expect(run([o("key2", 1, 1)])).toEqual([
      "1,1 warning: key2: slaying is not set, so it is its arch's “set_individual_value_key”; set a key string of its own.",
    ]);
    expect(
      run([o("key2", 1, 1, [["slaying", "set_individual_value_key"]])]),
    ).toEqual([
      "1,1 warning: key2: slaying is still “set_individual_value_key”; set a key string of its own.",
    ]);
    // An exit leads where its arch says.
    expect(run([o("portal", 1, 1)])).toEqual([
      "1,1 warning: portal: slaying is not set, so it leads to “/a/there”, from its arch.",
    ]);
    expect(run([o("portal", 1, 1, [["slaying", "/a/there"]])])).toEqual([]);
  });
});
