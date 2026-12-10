import { describe, expect, it } from "vitest";
import type { ReviewComment } from "../src/lib/api";
import { anchorOf, commentedTiles, timeline } from "../src/lib/requests";

function c(over: Partial<ReviewComment>): ReviewComment {
  return {
    id: 1,
    parent_id: null,
    author: "bob",
    kind: "comment",
    body: "",
    path: null,
    x: null,
    y: null,
    line: null,
    version: 1,
    resolved: false,
    created_at: "2026-12-09T10:00:00Z",
    can_resolve: true,
    ...over,
  };
}

describe("timeline", () => {
  it("puts replies under their thread, in order", () => {
    const t = timeline([
      c({ id: 1, kind: "submit" }),
      c({ id: 2 }),
      c({ id: 3, parent_id: 2 }),
      c({ id: 4, kind: "approve" }),
      c({ id: 5, parent_id: 2 }),
    ]);
    expect(t.map((e) => e.comment.id)).toEqual([1, 2, 4]);
    expect(t[1]!.replies.map((r) => r.id)).toEqual([3, 5]);
  });
});

describe("commentedTiles", () => {
  it("lists each tile with an unresolved thread once", () => {
    expect(
      commentedTiles([
        c({ id: 1, x: 1, y: 2 }),
        c({ id: 2, x: 1, y: 2 }),
        c({ id: 3, x: 3, y: 3, resolved: true }),
        c({ id: 4, x: 5, y: 5, parent_id: 1 }),
        c({ id: 5, line: 4 }),
      ]),
    ).toEqual([{ x: 1, y: 2 }]);
  });
});

describe("anchorOf", () => {
  it("names a tile, a line, or nothing", () => {
    expect(anchorOf({ x: 0, y: 3, line: null })).toBe("tile 0, 3");
    expect(anchorOf({ x: 0, y: 3, arch: "chest", line: null })).toBe(
      "the chest on tile 0, 3",
    );
    expect(anchorOf({ x: null, y: null, line: 7 })).toBe("line 7");
    expect(anchorOf({ x: null, y: null, line: null })).toBeNull();
  });
});
