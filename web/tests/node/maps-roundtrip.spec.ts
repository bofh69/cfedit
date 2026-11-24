// Parses every map in a crossfire-maps clone with the browser's map model
// and checks the text comes back byte for byte. Set CF_MAPS_DIR to run it.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { MapDocument } from "../../src/lib/mapdoc";

const dir = process.env.CF_MAPS_DIR;

function* walk(d: string): Generator<string> {
  for (const name of readdirSync(d)) {
    if (name === ".git") continue;
    const p = join(d, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else yield p;
  }
}

it.skipIf(!dir)(
  "round-trips every map in CF_MAPS_DIR",
  () => {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const failures: string[] = [];
    let count = 0;
    for (const path of walk(dir!)) {
      let text: string;
      try {
        text = decoder.decode(readFileSync(path));
      } catch {
        continue; // binary file
      }
      if (!text.startsWith("arch map")) continue;
      count++;
      try {
        if (MapDocument.parse(text).toText() !== text)
          failures.push(`${path}: differs`);
      } catch (e) {
        failures.push(`${path}: ${(e as Error).message}`);
      }
    }
    console.log(`${count} maps round-tripped`);
    expect(count).toBeGreaterThan(0);
    expect(failures).toEqual([]);
  },
  120_000,
);
