// Every direct dependency of the web app and the Rust crates is credited
// in the About dialog (src/lib/credits.ts).

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { credited, CREDITS } from "../../src/lib/credits";
import pkg from "../../package.json";

/** The crates in a Cargo.toml's `[dependencies]`, without our own. */
function crates(path: string): string[] {
  const text = readFileSync(new URL(path, import.meta.url), "utf8");
  const deps = /^\[dependencies\]\n([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(text);
  return [...(deps?.[1] ?? "").matchAll(/^([A-Za-z0-9_-]+)\s*=/gm)]
    .map((m) => m[1]!)
    .filter((n) => !n.startsWith("cf"));
}

describe("credits", () => {
  it("credit every direct dependency of the web app", () => {
    const deps = [...Object.keys(pkg.dependencies), "svelte", "vite"];
    expect(deps.filter((d) => !credited(d))).toEqual([]);
  });

  it("credit every crate the server and cfsync use", () => {
    const all = [
      ...crates("../../../crates/crossfire-creator-server/Cargo.toml"),
      ...crates("../../../crates/cfsync/Cargo.toml"),
      ...crates("../../../crates/cf-formats/Cargo.toml"),
    ];
    expect(all).toContain("axum");
    expect(all.filter((d) => !credited(d))).toEqual([]);
  });

  it("link each credit", () => {
    for (const g of CREDITS)
      for (const c of g.credits) expect(c.url).toMatch(/^https:\/\//);
  });
});
