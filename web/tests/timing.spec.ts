// Timing tests: the editor must stay quick on big maps. A map of 20,000
// objects (a floor and a wall on each of 100 x 100 tiles) is moved, copied
// and pasted, and the work an edit sets off that does not touch the DOM
// (text, tile lists, the diff against the copy's start, the checks) is run.
//
// Budgets are about 5-10 times the median on a developer machine (numbers
// below, in ms, for 20,000 objects); the doubling checks (n against 2n,
// ratio well under 4) catch quadratic code on any machine.
//
//   moveIn (all)          ~65      pasteAt            ~100
//   moveIn (half)         ~35      copyIn               ~1
//   toText                 ~1      parse               ~30
//   byTile                 ~3      view+tileTexts+diff  ~8
//   checkMap               ~5
import { describe, expect, it } from "vitest";
import type { ArchIndex } from "../src/lib/api";
import { checkMap } from "../src/lib/checks";
import { byTile } from "../src/lib/contentfill";
import { copyIn, moveIn, pasteAt, rectFrom } from "../src/lib/editor";
import { changedTiles, tileTexts } from "../src/lib/mapdiff";
import { MapDocument } from "../src/lib/mapdoc";

const index: ArchIndex = {
  commit: "c",
  tile_size: 32,
  arches: { grass: { is_floor: true }, wall: {} },
  animations: {},
  smooth_faces: {},
};

/** A map of `side` x `side` tiles, each with a floor and a wall: 2*side^2 objects. */
function bigMap(side: number, room = 10): MapDocument {
  const size = side + room;
  const parts = [`arch map\nwidth ${size}\nheight ${size}\nend\n`];
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++)
      for (const arch of ["grass", "wall"])
        parts.push(`arch ${arch}\nx ${x}\ny ${y}\nend\n`);
  return MapDocument.parse(parts.join(""));
}

/** Median of `runs` timings of `f` in ms, after one warm-up run. */
function time(f: () => unknown, runs = 5): number {
  f();
  const t: number[] = [];
  for (let i = 0; i < runs; i++) {
    const a = performance.now();
    f();
    t.push(performance.now() - a);
  }
  return t.sort((a, b) => a - b)[Math.floor(runs / 2)]!;
}

const SIDE = 100; // 20,000 objects
const size = SIDE + 10;
const all = rectFrom({ x: 0, y: 0 }, { x: SIDE - 1, y: SIDE - 1 });

describe("map editing speed with 20,000 objects", () => {
  const doc = bigMap(SIDE);
  const logOnce = (what: string, ms: number) =>
    console.log(`timing: ${what} ${ms.toFixed(1)} ms`);

  it("has the objects", () => {
    expect(doc.objects()).toHaveLength(20000);
  });

  it("moves all of them by a few tiles", () => {
    let moved = doc;
    const ms = time(() => {
      moved = moveIn(doc, all, 3, 4, size, size, index);
    });
    logOnce("moveIn", ms);
    expect(moved.objects()).toHaveLength(20000);
    expect(ms).toBeLessThan(500);
  });

  it("moves part of the map", () => {
    const part = rectFrom({ x: 0, y: 0 }, { x: 49, y: 99 });
    const ms = time(() => moveIn(doc, part, 2, 0, size, size, index));
    logOnce("moveIn half", ms);
    expect(ms).toBeLessThan(500);
  });

  it("copies and pastes all of them", () => {
    let clip = copyIn(doc, all);
    const copyMs = time(() => {
      clip = copyIn(doc, all);
    });
    expect(clip.objects).toHaveLength(20000);
    let pasted = doc;
    const pasteMs = time(() => {
      pasted = pasteAt(doc, clip, 5, 5, size, size, index).doc;
    });
    logOnce("copyIn", copyMs);
    logOnce("pasteAt", pasteMs);
    expect(pasted.objects().length).toBeGreaterThan(20000);
    expect(copyMs).toBeLessThan(50);
    expect(pasteMs).toBeLessThan(500);
  });

  it("pastes onto an empty map", () => {
    const clip = copyIn(doc, all);
    const empty = MapDocument.parse(
      `arch map\nwidth ${size}\nheight ${size}\nend\n`,
    );
    const r = pasteAt(empty, clip, 0, 0, size, size, index);
    expect(r.doc.objects()).toHaveLength(20000);
    expect(r.skipped).toBe(0);
  });

  it("writes the text and reads it again", () => {
    let text = "";
    const writeMs = time(() => {
      text = doc.toText();
    });
    const readMs = time(() => MapDocument.parse(text));
    logOnce("toText", writeMs);
    logOnce("parse", readMs);
    expect(writeMs).toBeLessThan(50);
    expect(readMs).toBeLessThan(300);
  });

  it("lists the objects by tile", () => {
    const ms = time(() => byTile(doc));
    logOnce("byTile", ms);
    expect(byTile(doc).size).toBe(10000);
    expect(ms).toBeLessThan(50);
  });

  it("works out what changed since the copy started", () => {
    const moved = moveIn(doc, all, 3, 4, size, size, index);
    const then = tileTexts(doc.view());
    let changes: ReturnType<typeof changedTiles> = [];
    const ms = time(() => {
      changes = changedTiles(then, tileTexts(moved.view()));
    });
    logOnce("view + tileTexts + changedTiles", ms);
    expect(changes.length).toBeGreaterThan(0);
    expect(ms).toBeLessThan(100);
  });

  it("checks the map", () => {
    const view = doc.view();
    const ms = time(() =>
      checkMap(view, {
        index,
        faces: null,
        path: "maps/a/here",
        exists: () => true,
      }),
    );
    logOnce("checkMap", ms);
    expect(ms).toBeLessThan(100);
  });
});

/** Doubling the objects takes well under 4 times as long (best of a few tries). */
function linear(name: string, run: (doc: MapDocument) => unknown) {
  it(`${name} grows no faster than linearly`, () => {
    const small = bigMap(50); // 5,000 objects
    const large = bigMap(71); // about twice as many
    const ratios = [0, 1, 2].map(
      () => time(() => run(large), 3) / time(() => run(small), 3),
    );
    expect(Math.min(...ratios)).toBeLessThan(3);
  });
}

describe("doubling the objects", () => {
  const whole = (d: MapDocument) => {
    const n = d.view().width - 10;
    return rectFrom({ x: 0, y: 0 }, { x: n - 1, y: n - 1 });
  };
  linear("moving", (d) => {
    const s = d.view().width;
    return moveIn(d, whole(d), 3, 4, s, s, index);
  });
  linear("copying and pasting", (d) => {
    const s = d.view().width;
    return pasteAt(d, copyIn(d, whole(d)), 5, 5, s, s, index);
  });
  linear("listing by tile", (d) => byTile(d));
  linear("diffing against the start", (d) =>
    changedTiles(tileTexts(d.view()), tileTexts(d.view())),
  );
});
