import { describe, expect, it } from "vitest";
import { NO_TURN, thenTurn, turnsFor, type Turn } from "./transform";

const run = (turns: Turn[]) => turns.reduce(thenTurn, NO_TURN);

describe("turnsFor", () => {
  it("is nothing for no turn, and the turn itself for one", () => {
    expect(turnsFor(NO_TURN)).toEqual([]);
    for (const t of ["rotate", "flipX", "flipY"] as Turn[])
      expect(turnsFor(run([t]))).toEqual([t]);
  });
  it("makes two quarter turns two mirrors", () => {
    expect(turnsFor(run(["rotate", "rotate"]))).toEqual(["flipX", "flipY"]);
  });
  it("comes back to nothing after four quarter turns or two mirrors", () => {
    expect(turnsFor(run(["rotate", "rotate", "rotate", "rotate"]))).toEqual([]);
    expect(turnsFor(run(["flipX", "flipX"]))).toEqual([]);
  });
  it("has at most one quarter turn, first, for every run", () => {
    const all: Turn[] = ["rotate", "flipX", "flipY"];
    for (const a of all)
      for (const b of all)
        for (const c of all) {
          const m = run([a, b, c]);
          const r = turnsFor(m);
          expect(r.filter((t) => t === "rotate").length).toBeLessThanOrEqual(1);
          expect(r.indexOf("rotate")).toBeLessThanOrEqual(0);
          expect(run(r)).toEqual(m);
        }
  });
});
