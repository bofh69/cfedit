import { describe, expect, it } from "vitest";
import { solve, type Problem } from "../src/lib/wfc";

/**
 * A ring of `n` cells, each next to the one before (west) and after
 * (east), with two tiles that may only sit next to the other one.
 */
function ring(n: number): Problem {
  const nbr = new Int32Array(n * 4).fill(-1);
  for (let i = 0; i < n; i++) {
    nbr[i * 4 + 1] = (i + 1) % n;
    nbr[i * 4 + 3] = (i + n - 1) % n;
  }
  const other = new Uint32Array([0b10, 0b01]);
  return {
    tiles: 2,
    cells: n,
    nbr,
    domains: new Uint32Array(n).fill(0b11),
    compat: [other, other, other, other],
    weights: [new Float64Array([1, 1])],
    cls: new Int32Array(n),
  };
}

describe("wave function collapse", () => {
  it("alternates around an even ring", () => {
    const out = solve(ring(6), 1);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    for (let i = 0; i < 6; i++)
      expect(out.tiles[i]).not.toBe(out.tiles[(i + 1) % 6]);
  });

  it("gives up on an odd ring, after backing up", () => {
    const out = solve(ring(5), 1);
    expect(out.ok).toBe(false);
    if (out.ok) return;
    // Only a choice shows the ring cannot be filled.
    expect(out.initial).toBe(false);
  });

  it("reports a cell left with no tiles before any choice", () => {
    const p = ring(4);
    p.domains[2] = 0;
    expect(solve(p, 1)).toMatchObject({ ok: false, cell: 2, initial: true });
  });

  it("gives the same result for the same seed", () => {
    const a = solve(ring(10), 42);
    const b = solve(ring(10), 42);
    expect(a).toEqual(b);
  });
});
