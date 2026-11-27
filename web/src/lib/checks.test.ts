import { describe, expect, it } from "vitest";
import type { ArchIndex, FaceIndex, MapView, ObjectView } from "./api";
import { checkMap, type CheckContext } from "./checks";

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
          o("grass", 0, 0),
          o("nosuch", 0, 0),
          o("button", 0, 0, [["connected", "4"]]),
        ],
      ),
    ]);
    expect(messages(r)).toEqual([
      "2,3 warning: chest: carrying is set, but the server works it out from the inventory.",
      "2,3 error: There is no arch called “nosuch”.",
      "2,3 warning: button: connected 4 inside another object does nothing.",
    ]);
    expect(r.problems[1]!.item).toEqual([1]);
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
