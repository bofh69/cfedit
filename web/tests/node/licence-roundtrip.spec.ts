// Parses every image licence in a crossfire-arch clone, checks the text
// comes back byte for byte, that every licence covers an image beside it
// and the checks find only what is known to be odd. Set CF_ARCH_DIR to
// run it.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";
import {
  covers,
  LicenceFile,
  licenceProblems,
  licencesFor,
} from "../../src/lib/licensefile";

const dir = process.env.CF_ARCH_DIR;

function* walk(d: string): Generator<string> {
  for (const name of readdirSync(d)) {
    if (name === ".git") continue;
    const p = join(d, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else yield p;
  }
}

it.skipIf(!dir)("round-trips and checks every licence in CF_ARCH_DIR", () => {
  const all = [...walk(dir!)].map((p) => relative(dir!, p));
  const images = all.filter((p) => p.endsWith(".png"));
  const licences = all.filter((p) => p.endsWith(".LICENSE"));
  expect(licences.length).toBeGreaterThan(400);
  const failures: string[] = [];
  const counts = new Map<string, number>();
  for (const rel of licences) {
    const text = readFileSync(join(dir!, rel), "utf8");
    const f = LicenceFile.parse(text);
    if (f.toText() !== text) failures.push(`${rel}: differs`);
    if (!images.some((i) => covers(rel, i))) failures.push(`${rel}: no image`);
    for (const p of licenceProblems(f, rel)) {
      const k = `${p.level}: ${p.message.replace(/“[^”]*”/g, "“…”").replace(/\(http[^)]*\)/g, "(…)")}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
      if (p.level === "error") failures.push(`${rel}: ${p.message}`);
    }
  }
  // Every image a licence covers names that licence first or second.
  for (const i of images)
    for (const l of licencesFor(i))
      if (licences.includes(l) && !covers(l, i))
        failures.push(`${i}: ${l} does not cover it`);
  console.log([...counts].sort((a, b) => b[1] - a[1]));
  expect(failures).toEqual([]);
});
