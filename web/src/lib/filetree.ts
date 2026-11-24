// Turning the flat file list into a collapsible tree.

export interface TreeNode {
  name: string;
  /** Full path; for folders, without a trailing slash. */
  path: string;
  /** Child folders and files, folders first, each sorted by name. */
  children: TreeNode[];
  isDir: boolean;
}

export interface TreeRow {
  node: TreeNode;
  depth: number;
  open: boolean;
}

/** Builds the folder tree from slash-separated file paths. */
export function buildTree(paths: string[]): TreeNode {
  const root: TreeNode = { name: "", path: "", children: [], isDir: true };
  const dirs = new Map<string, TreeNode>([["", root]]);
  for (const path of paths) {
    const parts = path.split("/");
    let parent = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const dirPath = parts.slice(0, i + 1).join("/");
      let dir = dirs.get(dirPath);
      if (!dir) {
        dir = { name: parts[i]!, path: dirPath, children: [], isDir: true };
        dirs.set(dirPath, dir);
        parent.children.push(dir);
      }
      parent = dir;
    }
    parent.children.push({
      name: parts.at(-1)!,
      path,
      children: [],
      isDir: false,
    });
  }
  const sort = (n: TreeNode) => {
    n.children.sort((a, b) =>
      a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name.localeCompare(b.name),
    );
    n.children.forEach(sort);
  };
  sort(root);
  return root;
}

/** The folders containing `path`, outermost first. */
export function ancestors(path: string): string[] {
  const parts = path.split("/");
  return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/"));
}

/**
 * The rows to show. Without a filter, folders are open only when listed in
 * `expanded`. With a filter, only files whose path contains it (ignoring
 * case) are shown, with every folder on the way open.
 */
export function visibleRows(
  root: TreeNode,
  expanded: ReadonlySet<string>,
  filter = "",
): TreeRow[] {
  const q = filter.trim().toLowerCase();
  const rows: TreeRow[] = [];
  const matches = (n: TreeNode): boolean =>
    n.isDir ? n.children.some(matches) : n.path.toLowerCase().includes(q);
  const walk = (n: TreeNode, depth: number) => {
    for (const child of n.children) {
      if (q && !matches(child)) continue;
      const open = child.isDir && (q !== "" || expanded.has(child.path));
      rows.push({ node: child, depth, open });
      if (open) walk(child, depth + 1);
    }
  };
  walk(root, 0);
  return rows;
}
