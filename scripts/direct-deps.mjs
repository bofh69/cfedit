#!/usr/bin/env node
// Lists the direct dependencies of Crossfire Creator's Rust crates and web app, with
// their licences (not their versions), one per line, so that CI can tell
// when one is added, removed or changes its licence: then the credits in
// the About dialog (web/src/lib/credits.ts) may need updating.
//
//   node scripts/direct-deps.mjs           print the list
//   node scripts/direct-deps.mjs --check   compare it with the committed
//                                          web/src/lib/credits-deps.txt
//   node scripts/direct-deps.mjs --write   update that file
//
// It needs `cargo` and the web app's node_modules (`npm ci` in web/).

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const listFile = join(root, "web/src/lib/credits-deps.txt");

function rustLines() {
  const meta = JSON.parse(
    execFileSync("cargo", ["metadata", "--format-version", "1", "--locked"], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    }),
  );
  const pkgs = new Map(meta.packages.map((p) => [p.id, p]));
  const members = new Set(meta.workspace_members);
  const lines = [];
  for (const node of meta.resolve.nodes) {
    if (!members.has(node.id)) continue;
    const crate = pkgs.get(node.id).name;
    for (const dep of node.deps) {
      // What the crate itself is built with: not dev-dependencies, and
      // not the workspace's own crates.
      if (!dep.dep_kinds.some((k) => k.kind !== "dev")) continue;
      if (members.has(dep.pkg)) continue;
      const p = pkgs.get(dep.pkg);
      lines.push(`rust ${crate} ${p.name}: ${p.license ?? "unknown"}`);
    }
  }
  return lines;
}

function webLines() {
  const web = join(root, "web");
  const pkg = JSON.parse(readFileSync(join(web, "package.json"), "utf8"));
  const lines = [];
  for (const [kind, deps] of [
    ["web", pkg.dependencies ?? {}],
    ["web-dev", pkg.devDependencies ?? {}],
  ])
    for (const name of Object.keys(deps)) {
      const dep = JSON.parse(
        readFileSync(join(web, "node_modules", name, "package.json"), "utf8"),
      );
      lines.push(`${kind} ${name}: ${dep.license ?? "unknown"}`);
    }
  return lines;
}

const text =
  [...new Set([...rustLines(), ...webLines()])].sort().join("\n") + "\n";
const mode = process.argv[2];
if (mode === "--write") {
  writeFileSync(listFile, text);
} else if (mode === "--check") {
  const old = readFileSync(listFile, "utf8");
  if (old !== text) {
    const was = new Set(old.split("\n").filter(Boolean));
    const now = new Set(text.split("\n").filter(Boolean));
    const gone = [...was].filter((l) => !now.has(l));
    const added = [...now].filter((l) => !was.has(l));
    console.log(
      "The direct dependencies or their licences changed:\n" +
        gone.map((l) => `  - ${l}\n`).join("") +
        added.map((l) => `  + ${l}\n`).join("") +
        "Check that the About dialog's credits (web/src/lib/credits.ts) still\n" +
        "fit, then run `node scripts/direct-deps.mjs --write` and commit\n" +
        "web/src/lib/credits-deps.txt.",
    );
    process.exit(1);
  }
} else {
  process.stdout.write(text);
}
