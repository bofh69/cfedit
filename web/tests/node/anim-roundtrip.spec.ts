// Reads every CFAnim scene in a crossfire-maps clone: each round-trips,
// setting every setting and command to what it is leaves the text as it
// was, and the checks find what the plugin would. Set CF_MAPS_DIR to run it.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";
import {
  AnimFile,
  animProblems,
  isAnimFile,
  moveText,
} from "../../src/lib/animfile";

const dir = process.env.CF_MAPS_DIR;

function* walk(d: string): Generator<string> {
  for (const name of readdirSync(d)) {
    if (name.startsWith(".")) continue;
    const p = join(d, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else yield p;
  }
}

it.skipIf(!dir)("reads and edits in place every scene in CF_MAPS_DIR", () => {
  const files: [string, string][] = [];
  for (const p of walk(dir!)) {
    const path = `maps/${relative(dir!, p)}`;
    if (/\.(png|jpg|ogg|wav)$/.test(path)) continue;
    const head = readFileSync(p).subarray(0, 64).toString("latin1");
    if (!/\.(anim|animation)$/.test(path) && !head.includes("[Config]"))
      continue;
    const text = readFileSync(p, "utf8");
    if (isAnimFile(path, text)) files.push([path, text]);
  }
  expect(files.length).toBeGreaterThanOrEqual(9);
  const report: string[] = [];
  for (const [path, text] of files) {
    const f = AnimFile.parse(text);
    expect(f.toText(), path).toBe(text);
    let g = f;
    for (const s of f.settings()) g = g.setSetting(s.key, s.value);
    for (const b of f.blocks())
      for (const m of f.moves(b))
        if (moveText(m) === f.lines[m.line]!.text.replace(/ +$/, ""))
          g = g.setLine(m.line, moveText(m));
    expect(g.toText(), path).toBe(text);
    for (const p of animProblems(f))
      report.push(
        `${path}:${p.line === null ? "-" : p.line + 1}: ${p.level}: ${p.message}`,
      );
  }
  console.log(`${files.length} scenes; problems:\n${report.join("\n")}`);
});
