// Files and copies open in tabs above the page, so several maps can be
// open at once. Every tab's view stays on the page (hidden when another
// tab is shown), so a copy keeps its unsaved edits and undo while another
// tab is in front. The URL hash names the tab in front; going to another
// file or copy shows its tab if it has one, else opens it:
//
// - a file in git opens in the preview tab (shown in italics), which the
//   next file opened replaces, so looking through files does not pile up
//   tabs. Double-click the tab, or "Keep this tab open", to keep it;
// - a copy always gets a tab of its own, which stays until closed. One
//   started from the file in the preview tab takes that tab's place;
// - so does a review request.
//
// Each tab's view reads `tabContext()`: hidden tabs answer no keys and
// list no commands or shortcuts, and a tab with unsaved edits asks before
// it is closed.

import { getContext, setContext } from "svelte";
import { formatRoute, type Route } from "./route";

/** A route a tab can hold. */
export type TabRoute = Extract<
  Route,
  { kind: "file" } | { kind: "copy" } | { kind: "request" }
>;

export interface Tab {
  /** One tab per file (whatever its version), per copy and per request. */
  key: string;
  route: TabRoute;
  /** Not the preview tab: opening another file does not replace it. */
  kept: boolean;
  /** The name shown; a copy's path is known once it has loaded. */
  title: string;
  /** The file's path, once known. */
  path?: string;
  /** Unsaved edits. */
  dirty: boolean;
}

export function tabKey(r: TabRoute): string {
  return r.kind === "file" ? `file:${r.path}` : `${r.kind}:${r.id}`;
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1) || path;
}

function titleOf(r: TabRoute): string {
  return r.kind === "file"
    ? baseName(r.path)
    : r.kind === "copy"
      ? `Copy ${r.id}`
      : `Request ${r.id}`;
}

const STORE = "crossfire-creator.tabs";

class Tabs {
  list = $state<Tab[]>([]);
  /** The tab in front; none for the administration screen or no file. */
  active = $state<string | null>(null);
  /** Each open tab's question before it closes with unsaved edits. */
  #guards = new Map<string, () => boolean>();

  constructor() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(STORE) ?? "[]") as Tab[];
      if (Array.isArray(saved))
        this.list = saved
          .filter((t) => t && typeof t.key === "string" && t.route)
          .map((t) => ({ ...t, dirty: false }));
    } catch {
      // Nothing kept; start with no tabs.
    }
  }

  get current(): Tab | undefined {
    return this.list.find((t) => t.key === this.active);
  }

  #save() {
    try {
      sessionStorage.setItem(
        STORE,
        JSON.stringify(this.list.map((t) => ({ ...t, dirty: false }))),
      );
    } catch {
      // Not kept over a reload; fine.
    }
  }

  /** Shows the tab for `r`, opening it, or another page (admin, none). */
  show(r: Route) {
    if (r.kind !== "file" && r.kind !== "copy" && r.kind !== "request") {
      this.active = null;
      return;
    }
    const key = tabKey(r);
    const have = this.list.find((t) => t.key === key);
    if (have) {
      // A tile to go to is gone to again, even the same one (an exit
      // followed twice); otherwise the same place leaves the view as is.
      if (r.tile || formatRoute(have.route) !== formatRoute(r)) have.route = r;
    } else {
      const tab: Tab = {
        key,
        route: r,
        kept: r.kind !== "file",
        title: titleOf(r),
        path: r.kind === "file" ? r.path : undefined,
        dirty: false,
      };
      const cur = this.current;
      // A copy started from the file in the preview tab takes its place.
      const replace =
        r.kind === "file"
          ? this.list.findIndex((t) => !t.kept)
          : cur && !cur.kept && cur.route.kind === "file"
            ? this.list.indexOf(cur)
            : -1;
      if (replace >= 0) {
        this.#guards.delete(this.list[replace]!.key);
        this.list[replace] = tab;
      } else {
        const at = cur ? this.list.indexOf(cur) + 1 : this.list.length;
        this.list.splice(at, 0, tab);
      }
    }
    this.active = key;
    this.#save();
  }

  /** Brings a tab to the front, as a new place in the history. */
  select(key: string) {
    const t = this.list.find((t) => t.key === key);
    if (!t) return;
    // Not to the tile it was opened at again: the view stays as it was.
    const { tile: _, ...route } = t.route;
    location.hash = formatRoute(route);
  }

  /** Brings the next (or, with -1, the previous) tab to the front. */
  step(by: 1 | -1) {
    const n = this.list.length;
    if (n === 0) return;
    const i = this.list.findIndex((t) => t.key === this.active);
    const next = i < 0 ? (by > 0 ? 0 : n - 1) : (i + by + n) % n;
    this.select(this.list[next]!.key);
  }

  keep(key: string) {
    const t = this.list.find((t) => t.key === key);
    if (!t || t.kept) return;
    t.kept = true;
    this.#save();
  }

  /**
   * Closes a tab, asking first when it has unsaved edits; the tab beside
   * it comes to the front if it was there. False when it stays open.
   */
  close(key: string): boolean {
    const i = this.list.findIndex((t) => t.key === key);
    if (i < 0) return true;
    const guard = this.#guards.get(key);
    if (guard && !guard()) return false;
    this.#guards.delete(key);
    this.list.splice(i, 1);
    if (this.active === key) {
      const next = this.list[Math.min(i, this.list.length - 1)];
      this.active = next?.key ?? null;
      // Not a new place in the history: the closed tab is gone from it.
      history.replaceState(
        null,
        "",
        next ? formatRoute(next.route) : location.pathname + location.search,
      );
    }
    this.#save();
    return true;
  }

  /**
   * Puts `r` in the place of tab `key`, such as the file in git when its
   * copy is discarded, and brings it to the front.
   */
  replace(key: string, r: TabRoute) {
    const i = this.list.findIndex((t) => t.key === key);
    if (i < 0) return;
    this.#guards.delete(key);
    const next = tabKey(r);
    // The file may be open in another tab already.
    const other = this.list.findIndex((t) => t.key === next);
    if (other >= 0) {
      this.list.splice(i, 1);
    } else {
      this.list[i] = {
        key: next,
        route: r,
        kept: true,
        title: titleOf(r),
        path: r.kind === "file" ? r.path : undefined,
        dirty: false,
      };
    }
    this.active = next;
    this.#save();
    history.replaceState(null, "", formatRoute(r));
  }

  describe(key: string, path: string, dirty: boolean) {
    const t = this.list.find((t) => t.key === key);
    if (!t || (t.path === path && t.dirty === dirty)) return;
    t.title = baseName(path);
    t.path = path;
    t.dirty = dirty;
    this.#save();
  }

  guard(key: string, ask: (() => boolean) | null) {
    if (ask) this.#guards.set(key, ask);
    else this.#guards.delete(key);
  }
}

export const tabs = new Tabs();

/** What a view knows of the tab it is in. */
export interface TabContext {
  /** Whether the tab is in front, so the view answers keys. */
  active(): boolean;
  /** Names the tab after the file's path, and marks unsaved edits. */
  describe(path: string, dirty: boolean): void;
  /** What to ask before the tab closes; `null` when nothing would be lost. */
  guard(ask: (() => boolean) | null): void;
  /** Shows `r` in this tab instead. */
  replace(r: TabRoute): void;
}

const KEY = Symbol("tab");

const NO_TAB: TabContext = {
  active: () => true,
  describe: () => {},
  guard: () => {},
  replace: () => {},
};

/** Called by the tab's page, for the views in it. */
export function provideTab(key: () => string) {
  setContext<TabContext>(KEY, {
    active: () => tabs.active === key(),
    describe: (path, dirty) => tabs.describe(key(), path, dirty),
    guard: (ask) => tabs.guard(key(), ask),
    replace: (r) => tabs.replace(key(), r),
  });
}

/** The tab the calling component is in; a view outside tabs is always active. */
export function tabContext(): TabContext {
  return getContext<TabContext | undefined>(KEY) ?? NO_TAB;
}
