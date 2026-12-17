// Playwright's `test` and `expect`, for every spec to import from here.
// With E2E_COVERAGE set (npm run e2e:map), each test in Chromium records
// which of the client's source files it ran, for e2e/affected.mjs to work
// out which specs a change can break.

import { test as base, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { TraceMap, originalPositionFor } from "@jridgewell/trace-mapping";

export * from "@playwright/test";

const here = dirname(fileURLToPath(import.meta.url));
const web = resolve(here, "..");
/** Where each test leaves the files it ran, for affected.mjs to gather. */
export const COVERAGE_DIR = join(web, "test-results", "e2e-coverage");

/** The built scripts' source maps, by URL path, read once per worker. */
const maps = new Map<string, { map: TraceMap; lines: number[] } | null>();
function mapOf(path: string, source: string) {
  let m = maps.get(path);
  if (m === undefined) {
    try {
      const file = join(web, "dist", path.replace(/^\/+/, ""));
      const map = new TraceMap(readFileSync(`${file}.map`, "utf8"));
      // Where each line of the script starts, to turn offsets into lines.
      const lines = [0];
      for (let i = 0; i < source.length; i++)
        if (source.charCodeAt(i) === 10) lines.push(i + 1);
      m = { map, lines };
    } catch {
      m = null;
    }
    maps.set(path, m);
  }
  return m;
}

/** The source file (`src/…`, from web/) of an offset in a built script. */
function sourceAt(
  m: { map: TraceMap; lines: number[] },
  offset: number,
  mapFile: string,
): string | null {
  let lo = 0;
  let hi = m.lines.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (m.lines[mid]! <= offset) lo = mid;
    else hi = mid - 1;
  }
  const pos = originalPositionFor(m.map, {
    line: lo + 1,
    column: offset - m.lines[lo]!,
  });
  if (!pos.source) return null;
  const file = relative(web, resolve(dirname(mapFile), pos.source));
  return file.startsWith("src/") ? file : null;
}

/** The source files whose functions ran on `page`. */
async function ranOn(page: Page): Promise<Set<string>> {
  const out = new Set<string>();
  for (const entry of await page.coverage.stopJSCoverage()) {
    // The built client's scripts, under a sub-path too.
    const path = /\/assets\/[^/]+\.js$/.exec(new URL(entry.url).pathname)?.[0];
    if (!path || !entry.source) continue;
    const m = mapOf(path, entry.source);
    if (!m) continue;
    const mapFile = join(web, "dist", path);
    for (const f of entry.functions) {
      const r = f.ranges[0];
      // The script's own top level runs every module's set-up: only the
      // functions that were called say what the test used.
      if (!r || r.count === 0 || (r.startOffset === 0 && !f.functionName))
        continue;
      const s = sourceAt(m, r.startOffset, mapFile);
      if (s) out.add(s);
    }
  }
  return out;
}

export const test = base.extend<{ coverage: void }>({
  coverage: [
    async ({ browser, browserName, context, page }, use, info) => {
      if (!process.env.E2E_COVERAGE || browserName !== "chromium") {
        await use();
        return;
      }
      const pages = new Set<Page>();
      const watch = (p: Page) => {
        pages.add(p);
        void p.coverage
          .startJSCoverage({ resetOnNavigation: false })
          .catch(() => {});
      };
      const watchContext = (c: typeof context) => c.on("page", watch);
      // The test's own page, and those of other contexts it opens (as
      // other users).
      await page.coverage.startJSCoverage({ resetOnNavigation: false });
      pages.add(page);
      watchContext(context);
      const newContext = browser.newContext.bind(browser);
      browser.newContext = async (...a) => {
        const c = await newContext(...a);
        watchContext(c);
        return c;
      };
      try {
        await use();
      } finally {
        browser.newContext = newContext;
        const files = new Set<string>();
        for (const p of pages) {
          if (p.isClosed()) continue;
          for (const f of await ranOn(p).catch(() => new Set<string>()))
            files.add(f);
        }
        mkdirSync(COVERAGE_DIR, { recursive: true });
        writeFileSync(
          join(COVERAGE_DIR, `${info.testId}.json`),
          JSON.stringify({
            spec: relative(web, info.file),
            files: [...files].sort(),
          }),
        );
      }
    },
    { auto: true },
  ],
});
