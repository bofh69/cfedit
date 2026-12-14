import { describe, expect, it } from "vitest";
import { firstStep, play, stateAt, type PlayMove } from "../src/lib/animplay";

const moves = (...l: [number, string, string?][]): PlayMove[] =>
  l.map(([delay, command, params], line) => ({
    line,
    delay,
    command,
    params: params ?? "",
  }));

const open = { width: 10, height: 10, blocked: () => false };

describe("play", () => {
  it("runs each command once its delay is over, as the plugin ticks", () => {
    const p = play(moves([0, "say", "Hi"], [1, "east"], [2, "say", "Bye"]), {
      ticks: false,
      start: { x: 1, y: 1 },
      ...open,
    });
    // 0 s: the first tick; 1 s: the ninth (9 × 120 > 1000); 2 s later:
    // when 2000 ms more have passed beyond what was left.
    expect(p.steps.map((s) => [s.command, s.at])).toEqual([
      ["say", 120],
      ["east", 1080],
      ["say", 3120],
    ]);
    expect(p.steps[0]!.text).toEqual({ kind: "say", text: "Hi" });
    expect(p.steps[1]!.state).toMatchObject({ x: 2, y: 1, facing: 3 });
    expect(p.length).toBe(3120);
  });

  it("counts ticks when the delays are in ticks", () => {
    const p = play(moves([2, "south"], [1, "south"]), {
      ticks: true,
      start: { x: 0, y: 0 },
      ...open,
    });
    // The tick left over after the first counts toward the second.
    expect(p.steps.map((s) => s.at)).toEqual([360, 480]);
    expect(p.steps.at(-1)!.state).toMatchObject({ x: 0, y: 2 });
  });

  it("walks a moveto one tile per delay, around what blocks", () => {
    // A wall at x = 2 from y = 0 to 3: the way round is under it.
    const wall = (x: number, y: number) => x === 2 && y <= 3;
    const p = play(moves([1, "moveto", "4 0"], [0, "say", "There"]), {
      ticks: true,
      start: { x: 0, y: 0 },
      width: 6,
      height: 6,
      blocked: wall,
    });
    const walk = p.steps.filter((s) => s.command === "moveto");
    expect(walk.at(-1)!.state).toMatchObject({ x: 4, y: 0 });
    expect(walk.some((s) => wall(s.state.x, s.state.y))).toBe(false);
    // Down to y = 4, past the wall, and up again: 8 steps, one per tick.
    expect(walk).toHaveLength(8);
    expect(walk.map((s) => s.at)).toEqual(
      [2, 3, 4, 5, 6, 7, 8, 9].map((t) => t * 120),
    );
    expect(p.steps.at(-1)!.command).toBe("say");
  });

  it("is stuck when there is no way, and goes on with the next command", () => {
    const p = play(moves([0, "moveto", "5 5"], [0, "say", "Oh"]), {
      ticks: true,
      start: { x: 0, y: 0 },
      width: 6,
      height: 6,
      blocked: (x) => x === 3,
    });
    expect(p.steps[0]!.what).toMatch(/stuck/);
    expect(p.steps[1]!.command).toBe("say");
  });

  it("does not step onto blocked tiles or off the map", () => {
    const p = play(moves([0, "west"], [0, "east"]), {
      ticks: true,
      start: { x: 0, y: 0 },
      width: 2,
      height: 1,
      blocked: (x) => x === 1,
    });
    expect(
      p.steps.map((s) => [s.state.x, s.what.startsWith("cannot")]),
    ).toEqual([
      [0, true],
      [0, true],
    ]);
  });

  it("teleports, turns invisible and leaves a ghost's copy", () => {
    const p = play(
      moves(
        [0, "ghosted", "yes"],
        [0, "east"],
        [0, "ghosted", "no"],
        [0, "teleport", "3 4 /world/town"],
      ),
      { ticks: true, start: { x: 1, y: 1 }, ...open },
    );
    expect(p.steps[1]!.state).toMatchObject({
      x: 2,
      invisible: true,
      ghost: { map: null, x: 1, y: 1 },
    });
    expect(p.steps[2]!.state).toMatchObject({ invisible: false, ghost: null });
    expect(p.steps[3]!.state).toMatchObject({ map: "/world/town", x: 3, y: 4 });
  });

  it("stops a scene that never ends", () => {
    const p = play(moves([0, "moveto", "0 0"], [5, "say", "late"]), {
      ticks: true,
      start: { x: 0, y: 0 },
      ...open,
      maxTicks: 3,
    });
    expect(p.cut).toMatch(/still playing/);
  });
});

describe("firstStep and stateAt", () => {
  it("steps diagonally when that is shortest", () => {
    expect(firstStep({ x: 0, y: 0 }, { x: 3, y: 3 }, 5, 5, () => false)).toBe(
      4,
    );
  });

  it("gives the state after the last step before a time", () => {
    const p = play(moves([1, "east"], [1, "east"]), {
      ticks: true,
      start: { x: 0, y: 0 },
      ...open,
    });
    const start = {
      map: null,
      x: 0,
      y: 0,
      facing: 0,
      invisible: false,
      ghost: null,
    };
    expect(stateAt(p, start, 0).x).toBe(0);
    expect(stateAt(p, start, 250).x).toBe(1);
    expect(stateAt(p, start, 10_000).x).toBe(2);
  });
});
