import { describe, expect, it } from "vitest";
import { UndoHistory } from "../src/lib/history.svelte";

describe("undo history", () => {
  it("undoes and redoes, swapping in the current state", () => {
    const h = new UndoHistory<string>();
    let now = "c";
    h.record("a");
    h.record("b");
    expect(h.canUndo).toBe(true);
    expect(h.canRedo).toBe(false);

    now = h.undo(() => now)!;
    expect(now).toBe("b");
    now = h.undo(() => now)!;
    expect(now).toBe("a");
    expect(h.canUndo).toBe(false);
    expect(h.undo(() => now)).toBeUndefined();

    now = h.redo(() => now)!;
    expect(now).toBe("b");
    now = h.redo(() => now)!;
    expect(now).toBe("c");
    expect(h.canRedo).toBe(false);
  });

  it("forgets the redo list on a new edit", () => {
    const h = new UndoHistory<number>();
    h.record(1);
    h.undo(() => 2);
    expect(h.canRedo).toBe(true);
    h.record(3);
    expect(h.canRedo).toBe(false);
    expect(h.peek()).toBe(3);
  });

  it("keeps at most the limit, dropping the oldest", () => {
    const h = new UndoHistory<number>(3);
    for (const n of [1, 2, 3, 4, 5]) h.record(n);
    const out: number[] = [];
    let s: number | undefined;
    while ((s = h.undo((x) => x)) !== undefined) out.push(s);
    expect(out).toEqual([5, 4, 3]);
  });

  it("can keep a step as it is on the other list", () => {
    const h = new UndoHistory<{ id: number }>();
    const step = { id: 1 };
    h.record(step);
    h.undo((s) => s);
    expect(h.redo((s) => s)).toBe(step);
  });
});
