#!/usr/bin/env node
// Runs only the end-to-end specs that your changes can break.
//
//   npm run e2e:changed [-- --list] [-- --base <ref>] [-- <playwright args>]
//       Runs the specs affected by what differs from <ref> (by default
//       where main and origin/main part, so unpushed commits count),
//       committed or not, new files included. --list only says which.
//   npm run e2e:map
//       Runs every spec in Chromium recording which source files each one
//       runs (e2e/test.ts), and saves that as e2e/affected.json, which the
//       above reads. Run it again now and then, and after adding specs.
//
// A spec runs when it changed itself, or when a client source file it ran
// when the map was made changed. Everything runs when something changed
// that the map cannot tell about: the server, the test set-up, the build,
// a client file the map has not seen (such as a new one), or one no spec
// was seen running (such as a module of data only, like icons.ts).
// Documents and unit tests run nothing. CI runs every spec, whatever this
// says.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repo = resolve(web, "..");
const MAP = join(web, "e2e", "affected.json");
const COVERAGE = join(web, "test-results", "e2e-coverage");

const git = (...args) =>
  execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();

/** Saves what each spec ran, from the coverage run just made. */
function update() {
  if (!existsSync(COVERAGE)) {
    console.error(`No coverage in ${COVERAGE}: run npm run e2e:map.`);
    process.exit(1);
  }
  const specs = {};
  for (const f of readdirSync(COVERAGE)) {
    const { spec, files } = JSON.parse(readFileSync(join(COVERAGE, f), "utf8"));
    const name = relative(join(web, "e2e"), join(web, spec));
    const set = new Set(specs[name] ?? []);
    for (const s of files) set.add(s);
    specs[name] = [...set].sort();
  }
  // Every client source in the build, so that a file no spec runs is told
  // apart from one the map has not seen.
  const sources = new Set();
  const assets = join(web, "dist", "assets");
  for (const f of readdirSync(assets).filter((f) => f.endsWith(".js.map"))) {
    const map = JSON.parse(readFileSync(join(assets, f), "utf8"));
    for (const s of map.sources) {
      const file = relative(web, resolve(assets, s));
      if (file.startsWith("src/")) sources.add(file);
    }
  }
  const sorted = Object.fromEntries(
    Object.entries(specs).sort(([a], [b]) => a.localeCompare(b)),
  );
  writeFileSync(
    MAP,
    JSON.stringify(
      {
        about:
          "What each end-to-end spec runs of the client; made by npm run e2e:map, read by npm run e2e:changed.",
        commit: git("rev-parse", "--short", "HEAD"),
        sources: [...sources].sort(),
        specs: sorted,
      },
      null,
      1,
    ) + "\n",
  );
  const n = Object.keys(sorted).length;
  console.log(`Saved what ${n} specs run to ${relative(repo, MAP)}.`);
}

/** The files that differ from `base`, committed or not, new ones too. */
function changedFiles(base) {
  const from =
    base ??
    (() => {
      try {
        return git("merge-base", "HEAD", "origin/main");
      } catch {
        return "HEAD";
      }
    })();
  const out = new Set([
    ...git("diff", "--name-only", from).split("\n"),
    ...git("ls-files", "--others", "--exclude-standard").split("\n"),
  ]);
  out.delete("");
  return { from, files: [...out].sort() };
}

/** What to run for the changed files: some specs, all, or nothing. */
function choose(files, map) {
  const known = new Set(map.sources);
  const bySource = new Map();
  for (const [spec, srcs] of Object.entries(map.specs))
    for (const s of srcs) bySource.set(s, [...(bySource.get(s) ?? []), spec]);
  const specs = new Set();
  const why = [];
  for (const f of files) {
    if (!f.startsWith("web/")) {
      // The server, the docs and the rest of the repository.
      if (/\.md$/.test(f) || f.startsWith("docs/")) continue;
      return { all: `${f} changed (outside the client)` };
    }
    const w = f.slice(4);
    if (w.startsWith("tests/")) continue; // unit tests
    if (/^e2e\/.+\.spec\.ts$/.test(w)) {
      if (existsSync(join(web, w))) specs.add(w.slice(4));
      continue;
    }
    if (w === "e2e/affected.json" || w === "e2e/affected.mjs") continue;
    if (w.startsWith("src/")) {
      if (!known.has(w)) {
        // Not in the build the map was made from: a new file, or one the
        // client does not use (types, CSS, assets).
        if (/\.(svelte|ts|js)$/.test(w))
          return { all: `${w} is not in the map (new?)` };
        return { all: `${w} changed` };
      }
      const users = bySource.get(w) ?? [];
      // Modules of data only (icons.ts) have no functions to see run, so
      // no spec seen running a file does not prove none needs it.
      if (users.length === 0)
        return { all: `${w} changed, and no spec was seen running it` };
      for (const s of users) specs.add(s);
      why.push(`${w}: ${users.join(", ")}`);
      continue;
    }
    if (/\.md$/.test(w)) continue;
    return { all: `${w} changed (the test set-up or the build)` };
  }
  return { specs: [...specs].sort(), why };
}

const args = process.argv.slice(2);
if (args[0] === "--update") {
  update();
  process.exit(0);
}
const list = args.includes("--list");
const b = args.indexOf("--base");
const base = b >= 0 ? args[b + 1] : undefined;
const rest = args.filter(
  (a, i) => a !== "--list" && i !== b && (b < 0 || i !== b + 1),
);

if (!existsSync(MAP)) {
  console.error("There is no e2e/affected.json yet: run npm run e2e:map.");
  process.exit(1);
}
const map = JSON.parse(readFileSync(MAP, "utf8"));
const { from, files } = changedFiles(base);
const chosen = choose(files, map);
console.log(
  `Changes since ${from.slice(0, 9)}: ${files.length} file(s); the map is from ${map.commit}.`,
);
let run;
if ("all" in chosen) {
  console.log(`Running every spec: ${chosen.all}.`);
  run = [];
} else {
  for (const w of chosen.why) console.log(`  ${w}`);
  if (chosen.specs.length === 0) {
    console.log("No spec runs what changed.");
    process.exit(0);
  }
  console.log(`Running ${chosen.specs.join(", ")}.`);
  run = chosen.specs.map((s) => `e2e/${s}`);
}
if (list) process.exit(0);
const r = spawnSync("npx", ["playwright", "test", ...run, ...rest], {
  cwd: web,
  stdio: "inherit",
});
process.exit(r.status ?? 1);
