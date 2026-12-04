// Parses every treasure file in a crossfire-arch clone with the treasure
// model, checks the text comes back byte for byte, and that the checks
// find every arch and list the files name. Set CF_ARCH_DIR to run it.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";
import type { ArchIndex, TreasureInfo } from "../../src/lib/api";
import { TreasureFile, treasureProblems } from "../../src/lib/treasurefile";

const dir = process.env.CF_ARCH_DIR;

function* walk(d: string): Generator<string> {
  for (const name of readdirSync(d)) {
    if (name === ".git") continue;
    const p = join(d, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else yield p;
  }
}

it.skipIf(!dir)(
  "round-trips and checks every treasure file in CF_ARCH_DIR",
  () => {
    const files = new Map<string, TreasureFile>();
    const failures: string[] = [];
    const index: ArchIndex = {
      commit: "",
      tile_size: 32,
      arches: {},
      animations: {},
      smooth_faces: {},
      treasures: {},
    };
    for (const path of walk(dir!)) {
      const rel = relative(dir!, path);
      if (path.endsWith(".arc")) {
        for (const m of readFileSync(path, "utf8").matchAll(
          /^Object\s+(\S+)/gm,
        ))
          index.arches[m[1]!] = {};
      }
      if (!path.endsWith(".trs")) continue;
      const text = readFileSync(path, "utf8");
      try {
        const f = TreasureFile.parse(text);
        if (f.toText() !== text) failures.push(`${rel}: differs`);
        files.set(rel, f);
        for (const { list } of f.lists())
          (index.treasures as Record<string, TreasureInfo>)[list.name] = {
            file: rel,
          };
      } catch (e) {
        failures.push(`${rel}: ${(e as Error).message}`);
      }
    }
    expect(files.size).toBeGreaterThan(0);
    expect(failures).toEqual([]);
    const problems: string[] = [];
    for (const [rel, f] of files)
      for (const p of treasureProblems(f, index, `arch/${rel}`))
        problems.push(`${rel}: ${p.message}`);
    console.log(`${files.size} treasure files round-tripped and checked`);
    expect(problems).toEqual([]);
  },
  120_000,
);
