// Runs the text editor's checks over every file in crossfire-maps and
// crossfire-arch, without the indexes: the files the server reads must
// have no errors there, so the editor marks none on them. Set CF_MAPS_DIR
// and CF_ARCH_DIR to run it.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";
import { textKind, textProblems } from "../../src/lib/codetext";

const dirs = [
  ["maps", process.env.CF_MAPS_DIR],
  ["arch", process.env.CF_ARCH_DIR],
] as const;

function* walk(d: string): Generator<string> {
  for (const name of readdirSync(d)) {
    if (name === ".git") continue;
    const p = join(d, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else yield p;
  }
}

it.skipIf(!dirs.every(([, d]) => d))(
  "finds no errors in the files of both repositories",
  () => {
    const counts = new Map<string, number>();
    const errors: string[] = [];
    for (const [mount, dir] of dirs) {
      for (const p of walk(dir!)) {
        if (/\.(png|jpg|gif|ogg|wav|bz2|gz|zip|pdf)$/i.test(p)) continue;
        const path = `${mount}/${relative(dir!, p)}`;
        const text = readFileSync(p, "utf8");
        const kind = textKind(path, text);
        if (kind === "text" || kind === "python") continue;
        counts.set(kind, (counts.get(kind) ?? 0) + 1);
        for (const e of textProblems(kind, path, text, {
          index: null,
          faces: null,
        }))
          if (e.level === "error")
            errors.push(`${path}:${e.line ?? "-"}: ${e.message}`);
      }
    }
    expect(counts.get("map")).toBeGreaterThan(1000);
    expect(counts.get("arch")).toBeGreaterThan(1000);
    expect(errors).toEqual([]);
  },
  120_000,
);
