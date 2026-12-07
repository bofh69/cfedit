// The page shown lives in the URL hash so links and reloads work:
// `#file=<path>` for a file in git, `#copy=<id>` for a private copy.
// A file route can add `&at=<commit>` for an old version and `&x=..&y=..`
// for a tile to point out, such as where an exit leads, and
// `&from=<commit>&to=<commit>` for the changes between two versions (no
// `from`: from before the file existed). `#admin=<tab>` is
// the administration screen. (`#setup=<token>`, an invitation link, is
// read by the sign-in screen before any route.)

export type Route =
  | { kind: "none" }
  | {
      kind: "file";
      path: string;
      /** The commit to show the file at; the branch head when missing. */
      at?: string;
      /** A tile to point out. */
      tile?: { x: number; y: number };
      /** Two versions to show the changes between. */
      diff?: Diff;
    }
  | { kind: "copy"; id: number; tile?: { x: number; y: number } }
  | { kind: "admin"; tab: AdminTab };

/** The changes from commit `from` (missing: no file yet) to `to`. */
export interface Diff {
  from?: string;
  to: string;
}

export const ADMIN_TABS = [
  "users",
  "groups",
  "roles",
  "grants",
  "check",
  "log",
] as const;
export type AdminTab = (typeof ADMIN_TABS)[number];

function int(s: string | undefined): number | undefined {
  if (s === undefined || !/^-?\d+$/.test(s)) return undefined;
  return Number.parseInt(s, 10);
}

function params(parts: string[]): Map<string, string> {
  return new Map(
    parts.map((p) => {
      const i = p.indexOf("=");
      return i < 0
        ? [p, ""]
        : [p.slice(0, i), decodeURIComponent(p.slice(i + 1))];
    }),
  );
}

function tileOf(ps: Map<string, string>): { x: number; y: number } | undefined {
  const x = int(ps.get("x"));
  const y = int(ps.get("y"));
  return x !== undefined && y !== undefined ? { x, y } : undefined;
}

export function parseHash(hash: string): Route {
  const h = hash.replace(/^#/, "");
  if (h === "admin" || h.startsWith("admin=")) {
    const tab = ADMIN_TABS.find((t) => t === h.slice(6));
    return { kind: "admin", tab: tab ?? "users" };
  }
  if (h.startsWith("setup=")) return { kind: "none" };
  if (h.startsWith("copy=")) {
    const [first, ...rest] = h.slice(5).split("&");
    const id = Number.parseInt(first ?? "", 10);
    if (!Number.isInteger(id) || id <= 0) return { kind: "none" };
    const r: Route = { kind: "copy", id };
    const tile = tileOf(params(rest));
    if (tile) r.tile = tile;
    return r;
  }
  if (h.startsWith("file=")) {
    const [first, ...rest] = h.slice(5).split("&");
    const path = decodeURIComponent(first ?? "");
    if (!path) return { kind: "none" };
    const ps = params(rest);
    const r: Route = { kind: "file", path };
    const commit = (k: string) => {
      const c = ps.get(k);
      return c && /^[0-9a-f]{4,64}$/i.test(c) ? c : undefined;
    };
    const at = commit("at");
    if (at) r.at = at;
    const to = commit("to");
    if (to) {
      const from = commit("from");
      r.diff = from ? { from, to } : { to };
    }
    const tile = tileOf(ps);
    if (tile) r.tile = tile;
    return r;
  }
  // Links from before routes had prefixes held just the path.
  return h ? { kind: "file", path: decodeURIComponent(h) } : { kind: "none" };
}

export function formatRoute(r: Route): string {
  switch (r.kind) {
    case "none":
      return "#";
    case "file": {
      let s = `#file=${encodeURIComponent(r.path)}`;
      if (r.at) s += `&at=${encodeURIComponent(r.at)}`;
      if (r.tile) s += `&x=${r.tile.x}&y=${r.tile.y}`;
      if (r.diff) {
        if (r.diff.from) s += `&from=${encodeURIComponent(r.diff.from)}`;
        s += `&to=${encodeURIComponent(r.diff.to)}`;
      }
      return s;
    }
    case "copy":
      return `#copy=${r.id}` + (r.tile ? `&x=${r.tile.x}&y=${r.tile.y}` : "");
    case "admin":
      return `#admin=${r.tab}`;
  }
}

export function go(r: Route): void {
  location.hash = formatRoute(r);
}

/**
 * Asked before the page moves to another file or copy; `false` keeps the
 * page as it is (unsaved edits, say). One guard at a time.
 */
let leaveGuard: (() => boolean) | null = null;

export function guardLeaving(guard: (() => boolean) | null): void {
  leaveGuard = guard;
}

/** Whether the page may move from `from` to `to`. */
export function mayLeave(from: Route, to: Route): boolean {
  // The same copy (pointing out another tile) is not leaving it.
  if (from.kind === "copy" && to.kind === "copy" && from.id === to.id)
    return true;
  return !leaveGuard || leaveGuard();
}
