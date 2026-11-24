// The page shown lives in the URL hash so links and reloads work:
// `#file=<path>` for a file in git, `#copy=<id>` for a private copy.

export type Route =
  | { kind: "none" }
  | { kind: "file"; path: string }
  | { kind: "copy"; id: number };

export function parseHash(hash: string): Route {
  const h = hash.replace(/^#/, "");
  if (h.startsWith("copy=")) {
    const id = Number.parseInt(h.slice(5), 10);
    return Number.isInteger(id) && id > 0
      ? { kind: "copy", id }
      : { kind: "none" };
  }
  if (h.startsWith("file=")) {
    const path = decodeURIComponent(h.slice(5));
    return path ? { kind: "file", path } : { kind: "none" };
  }
  // Links from before routes had prefixes held just the path.
  return h ? { kind: "file", path: decodeURIComponent(h) } : { kind: "none" };
}

export function formatRoute(r: Route): string {
  switch (r.kind) {
    case "none":
      return "#";
    case "file":
      return `#file=${encodeURIComponent(r.path)}`;
    case "copy":
      return `#copy=${r.id}`;
  }
}

export function go(r: Route): void {
  location.hash = formatRoute(r);
}
