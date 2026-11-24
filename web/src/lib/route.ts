// The page shown lives in the URL hash so links and reloads work:
// `#file=<path>` for a file in git, `#copy=<id>` for a private copy.
// A file route can add `&at=<commit>` for an old version and `&x=..&y=..`
// for a tile to point out, such as where an exit leads.

export type Route =
  | { kind: "none" }
  | {
      kind: "file";
      path: string;
      /** The commit to show the file at; the branch head when missing. */
      at?: string;
      /** A tile to point out. */
      tile?: { x: number; y: number };
    }
  | { kind: "copy"; id: number };

function int(s: string | undefined): number | undefined {
  if (s === undefined || !/^-?\d+$/.test(s)) return undefined;
  return Number.parseInt(s, 10);
}

export function parseHash(hash: string): Route {
  const h = hash.replace(/^#/, "");
  if (h.startsWith("copy=")) {
    const id = Number.parseInt(h.slice(5), 10);
    return Number.isInteger(id) && id > 0
      ? { kind: "copy", id }
      : { kind: "none" };
  }
  if (h.startsWith("file=")) {
    const [first, ...rest] = h.slice(5).split("&");
    const path = decodeURIComponent(first ?? "");
    if (!path) return { kind: "none" };
    const params = new Map(
      rest.map((p) => {
        const i = p.indexOf("=");
        return i < 0
          ? [p, ""]
          : [p.slice(0, i), decodeURIComponent(p.slice(i + 1))];
      }),
    );
    const r: Route = { kind: "file", path };
    const at = params.get("at");
    if (at && /^[0-9a-f]{4,64}$/i.test(at)) r.at = at;
    const x = int(params.get("x"));
    const y = int(params.get("y"));
    if (x !== undefined && y !== undefined) r.tile = { x, y };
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
      return s;
    }
    case "copy":
      return `#copy=${r.id}`;
  }
}

export function go(r: Route): void {
  location.hash = formatRoute(r);
}
