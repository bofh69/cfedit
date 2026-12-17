// An editable, lossless model of a map file in the browser.
//
// Like the server's cf-formats crate, it keeps every line with its own line
// terminator, so unchanged parts of the file come back byte for byte and a
// saved edit only changes the lines it touched. Each top-level object is an
// immutable value; an edit replaces the objects it changes, so undo can keep
// cheap snapshots of the object list.

import type { MapView, ObjectView } from "./api";

/** What an attribute name may be: letters, digits and `_`. */
export const ATTR_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export class MapParseError extends Error {
  readonly line: number;

  constructor(line: number, message: string) {
    super(`line ${line}: ${message}`);
    this.line = line;
  }
}

const BLOCKS: Record<string, string> = {
  msg: "endmsg",
  lore: "endlore",
  maplore: "endmaplore",
};

function content(raw: string): string {
  return raw.replace(/[\r\n]+$/, "");
}

function terminator(raw: string): string {
  return raw.slice(content(raw).length);
}

/** `arch NAME` / `Object NAME` → keyword and name. */
function objectHead(line: string): { keyword: string; name: string } | null {
  const i = line.indexOf(" ");
  if (i < 0) return null;
  const keyword = line.slice(0, i);
  if (keyword !== "arch" && keyword !== "Object") return null;
  const name = line.slice(i + 1).trim();
  return name ? { keyword, name } : null;
}

/** A top-level attribute line of an object. */
interface AttrLine {
  index: number;
  key: string;
  value: string;
}

/** Yields an object's own attribute lines, skipping blocks and inventory. */
function* topLevelAttrs(lines: readonly string[]): Generator<AttrLine> {
  let i = 1;
  const last = lines.length - 1; // the `end` line
  while (i < last) {
    const line = content(lines[i]!);
    const trimmed = line.trim();
    if (objectHead(line)) {
      i = skipObject(lines, i);
      continue;
    }
    const endKey = BLOCKS[trimmed];
    if (endKey) {
      i++;
      while (i < last && content(lines[i]!).trim() !== endKey) i++;
      i++;
      continue;
    }
    if (trimmed && !trimmed.startsWith("#")) {
      const sp = line.indexOf(" ");
      yield sp < 0
        ? { index: i, key: line, value: "" }
        : { index: i, key: line.slice(0, sp), value: line.slice(sp + 1) };
    }
    i++;
  }
}

/** Index just past the `end` of the object starting at `start`. */
function skipObject(lines: readonly string[], start: number): number {
  let i = start + 1;
  while (i < lines.length) {
    const line = content(lines[i]!);
    const trimmed = line.trim();
    if (trimmed === "end") return i + 1;
    if (objectHead(line)) {
      i = skipObject(lines, i);
      continue;
    }
    const endKey = BLOCKS[trimmed];
    if (endKey) {
      i++;
      while (i < lines.length && content(lines[i]!).trim() !== endKey) i++;
    }
    i++;
  }
  return lines.length;
}

function blockText(lines: readonly string[], key: string): string | undefined {
  let i = 1;
  const last = lines.length - 1;
  while (i < last) {
    const line = content(lines[i]!);
    if (objectHead(line)) {
      i = skipObject(lines, i);
      continue;
    }
    const endKey = BLOCKS[line.trim()];
    if (endKey) {
      const start = i + 1;
      i++;
      while (i < last && content(lines[i]!).trim() !== endKey) i++;
      if (line.trim() === key) {
        return lines.slice(start, i).map(content).join("\n");
      }
    }
    i++;
  }
  return undefined;
}

/** Where an object's own `key … endkey` block is: its first and last line. */
function blockRange(
  lines: readonly string[],
  key: string,
): { start: number; end: number } | undefined {
  let i = 1;
  const last = lines.length - 1;
  while (i < last) {
    const line = content(lines[i]!);
    if (objectHead(line)) {
      i = skipObject(lines, i);
      continue;
    }
    const endKey = BLOCKS[line.trim()];
    if (endKey) {
      const start = i;
      i++;
      while (i < last && content(lines[i]!).trim() !== endKey) i++;
      if (line.trim() === key) return { start, end: i };
    }
    i++;
  }
  return undefined;
}

/** The line ranges `[start, end)` of an object's direct inventory items. */
function childRanges(lines: readonly string[]): [number, number][] {
  const out: [number, number][] = [];
  let i = 1;
  const last = lines.length - 1;
  while (i < last) {
    const line = content(lines[i]!);
    if (objectHead(line)) {
      const end = skipObject(lines, i);
      out.push([i, end]);
      i = end;
      continue;
    }
    const endKey = BLOCKS[line.trim()];
    if (endKey) {
      i++;
      while (i < last && content(lines[i]!).trim() !== endKey) i++;
    }
    i++;
  }
  return out;
}

/** The lines of the item at `path` inside an object, or `undefined`. */
function itemLines(
  lines: readonly string[],
  path: readonly number[],
): readonly string[] | undefined {
  let cur = lines;
  for (const i of path) {
    const r = childRanges(cur)[i];
    if (!r) return undefined;
    cur = cur.slice(r[0], r[1]);
  }
  return cur;
}

/** Replaces (or with `null` removes) the item at a non-empty `path`. */
function replaceItem(
  lines: readonly string[],
  path: readonly number[],
  next: readonly string[] | null,
): string[] {
  const [first, ...rest] = path;
  const r = childRanges(lines)[first!];
  if (!r) throw new Error("no such inventory item");
  const inner = rest.length
    ? replaceItem(lines.slice(r[0], r[1]), rest, next)
    : next;
  return [...lines.slice(0, r[0]), ...(inner ?? []), ...lines.slice(r[1])];
}

function inventoryOf(lines: readonly string[]): ObjectView[] {
  const out: ObjectView[] = [];
  let i = 1;
  const last = lines.length - 1;
  while (i < last) {
    const line = content(lines[i]!);
    const head = objectHead(line);
    if (head) {
      const end = skipObject(lines, i);
      out.push(objectViewOf(lines.slice(i, end)));
      i = end;
      continue;
    }
    const endKey = BLOCKS[line.trim()];
    if (endKey) {
      i++;
      while (i < last && content(lines[i]!).trim() !== endKey) i++;
    }
    i++;
  }
  return out;
}

function intOr(v: string | undefined, d: number): number {
  const n = v === undefined ? NaN : Number.parseInt(v.trim(), 10);
  return Number.isFinite(n) ? n : d;
}

function objectViewOf(lines: readonly string[], id?: number): ObjectView {
  const attrs: [string, string][] = [];
  let x = 0;
  let y = 0;
  for (const a of topLevelAttrs(lines)) {
    if (a.key === "x") x = intOr(a.value, 0);
    else if (a.key === "y") y = intOr(a.value, 0);
    else attrs.push([a.key, a.value]);
  }
  const view: ObjectView = {
    arch: objectHead(content(lines[0]!))!.name,
    x,
    y,
    attrs,
  };
  if (id !== undefined) view.id = id;
  const msg = blockText(lines, "msg");
  if (msg !== undefined) view.msg = msg;
  const inventory = inventoryOf(lines);
  if (inventory.length) view.inventory = inventory;
  return view;
}

let nextId = 1;

/** The lines of an object as a map file holds them, from its view. */
function linesOfView(v: ObjectView): string[] {
  const lines = [`arch ${v.arch}\n`];
  if (v.x) lines.push(`x ${v.x}\n`);
  if (v.y) lines.push(`y ${v.y}\n`);
  for (const [k, val] of v.attrs) lines.push(val ? `${k} ${val}\n` : `${k}\n`);
  if (v.msg !== undefined) {
    lines.push("msg\n");
    for (const l of v.msg.replace(/\n$/, "").split("\n")) lines.push(`${l}\n`);
    lines.push("endmsg\n");
  }
  for (const item of v.inventory ?? []) lines.push(...linesOfView(item));
  lines.push("end\n");
  return lines;
}

/** An object made from its view, for showing it where the file's own
 * lines are not at hand (its lore, which views leave out, is lost). */
export function objectOfView(v: ObjectView): MapObject {
  return new MapObject(linesOfView(v));
}

/** One top-level `arch … end` object, kept as its raw lines. */
export class MapObject {
  readonly id: number;
  readonly lines: readonly string[];
  readonly view: ObjectView;

  constructor(lines: readonly string[], id = nextId++) {
    this.id = id;
    this.lines = lines;
    this.view = objectViewOf(lines, id);
  }

  get arch(): string {
    return this.view.arch;
  }

  /** A copy with attribute `key` set to `value`, or removed when `null`. */
  withAttr(key: string, value: string | null, newline: string): MapObject {
    const lines = [...this.lines];
    const existing = [...topLevelAttrs(lines)].filter((a) => a.key === key);
    if (value === null) {
      for (const a of existing.reverse()) lines.splice(a.index, 1);
    } else if (existing.length > 0) {
      const a = existing[0]!;
      lines[a.index] =
        `${key} ${value}${terminator(lines[a.index]!) || newline}`;
    } else if (key === "x" || key === "y") {
      // Map files put x and y right after the `arch` line, x first.
      const xLine = [...topLevelAttrs(lines)].find((a) => a.key === "x");
      const at = key === "y" && xLine ? xLine.index + 1 : 1;
      lines.splice(at, 0, `${key} ${value}${newline}`);
    } else {
      // After the other attributes, before the inventory.
      const at = childRanges(lines)[0]?.[0] ?? lines.length - 1;
      lines.splice(at, 0, `${key} ${value}${newline}`);
    }
    return new MapObject(lines, this.id);
  }

  /** A copy of another arch, keeping its attributes and its id. */
  withArch(arch: string, newline: string): MapObject {
    const [first, ...rest] = this.lines;
    return new MapObject(
      [`arch ${arch}${terminator(first ?? "") || newline}`, ...rest],
      this.id,
    );
  }

  /** The item at `path` in this object's inventory (`[]` is the object). */
  at(path: readonly number[]): MapObject | undefined {
    if (path.length === 0) return this;
    const lines = itemLines(this.lines, path);
    return lines ? new MapObject(lines) : undefined;
  }

  /** The direct inventory items, in file order. */
  items(): MapObject[] {
    return childRanges(this.lines).map(
      ([a, b]) => new MapObject(this.lines.slice(a, b)),
    );
  }

  /**
   * A copy with the item at `path` replaced by `item`, or removed with
   * `null`. An empty path replaces the object itself (keeping its id).
   */
  withItem(path: readonly number[], item: MapObject | null): MapObject {
    if (path.length === 0) {
      if (!item) throw new Error("cannot remove an object from itself");
      return new MapObject(item.lines, this.id);
    }
    return new MapObject(
      replaceItem(this.lines, path, item ? item.lines : null),
      this.id,
    );
  }

  /**
   * A copy with `item` added to the inventory of the item at `container`
   * (`[]` for this object): before its `index`th item, or last.
   */
  withAdded(
    container: readonly number[],
    item: MapObject,
    newline: string,
    index?: number,
  ): MapObject {
    const target = itemLines(this.lines, container);
    if (!target) throw new Error("no such inventory item");
    const ranges = childRanges(target);
    const at =
      index !== undefined && index < ranges.length
        ? ranges[index]![0]
        : target.length - 1;
    // The item's lines take this file's line terminator.
    const term = terminator(target[target.length - 1] ?? "") || newline;
    const added = item.lines.map((l) => content(l) + term);
    const next = [...target.slice(0, at), ...added, ...target.slice(at)];
    return container.length === 0
      ? new MapObject(next, this.id)
      : new MapObject(replaceItem(this.lines, container, next), this.id);
  }

  /** The text of a `msg`, `lore` or `maplore` block, or `undefined`. */
  block(key: string): string | undefined {
    return blockText(this.lines, key);
  }

  /**
   * A copy with a `msg`, `lore` or `maplore` block set to `text`, or
   * removed when `text` is `null` or empty. An existing block keeps its
   * place and its opening and closing lines; a new one goes just before
   * `end`. Throws if a line of the text would end the block early.
   */
  withBlock(key: string, text: string | null, newline: string): MapObject {
    const endKey = BLOCKS[key];
    if (!endKey) throw new Error(`${key} is not a block`);
    const body =
      text === null || text === ""
        ? null
        : text.replace(/\r?\n$/, "").split(/\r?\n/);
    if (body?.some((l) => l.trim() === endKey))
      throw new Error(
        `A line may not be just “${endKey}”: it would end the text.`,
      );
    const lines = [...this.lines];
    const at = blockRange(lines, key);
    const nl = (i: number) => terminator(lines[i] ?? "") || newline;
    if (at) {
      if (body === null) lines.splice(at.start, at.end - at.start + 1);
      else {
        const term = at.end > at.start + 1 ? nl(at.start + 1) : nl(at.start);
        lines.splice(
          at.start + 1,
          at.end - at.start - 1,
          ...body.map((l) => l + term),
        );
      }
    } else if (body !== null) {
      const term = nl(lines.length - 1);
      lines.splice(
        lines.length - 1,
        0,
        `${key}${term}`,
        ...body.map((l) => l + term),
        `${endKey}${term}`,
      );
    }
    return new MapObject(lines, this.id);
  }

  /** A copy moved to (x, y); zero coordinates are left out, as in map files. */
  movedTo(x: number, y: number, newline: string): MapObject {
    return this.withAttr("x", x === 0 ? null : String(x), newline).withAttr(
      "y",
      y === 0 ? null : String(y),
      newline,
    );
  }

  static create(
    arch: string,
    x: number,
    y: number,
    newline: string,
  ): MapObject {
    const lines = [`arch ${arch}${newline}`];
    if (x !== 0) lines.push(`x ${x}${newline}`);
    if (y !== 0) lines.push(`y ${y}${newline}`);
    lines.push(`end${newline}`);
    return new MapObject(lines);
  }
}

export type Item = MapObject | string;

/** A parsed map: the header object, then objects and stray raw lines. */
export class MapDocument {
  readonly items: readonly Item[];
  readonly newline: string;

  constructor(items: readonly Item[], newline: string) {
    this.items = items;
    this.newline = newline;
  }

  static parse(text: string): MapDocument {
    const doc = MapDocument.parseItems(text);
    if (doc.header()?.arch !== "map")
      throw new MapParseError(1, "not a map: no `arch map` header");
    return doc;
  }

  /**
   * Parses an arch file (`.arc`): `Object … end` blocks, the parts of a
   * multi-part arch joined by `More` lines (kept as raw lines).
   */
  static parseArch(text: string): MapDocument {
    return MapDocument.parseItems(text);
  }

  private static parseItems(text: string): MapDocument {
    const lines = text.split(/(?<=\n)/);
    if (lines.length === 1 && lines[0] === "") lines.pop();
    const newline = text.includes("\r\n") ? "\r\n" : "\n";
    const items: Item[] = [];
    let i = 0;
    while (i < lines.length) {
      const line = content(lines[i]!);
      const head = objectHead(line);
      if (head) {
        const end = parseObject(lines, i, head.name);
        items.push(new MapObject(lines.slice(i, end)));
        i = end;
      } else {
        items.push(lines[i]!);
        i++;
      }
    }
    return new MapDocument(items, newline);
  }

  toText(): string {
    let out = "";
    for (const item of this.items)
      out += typeof item === "string" ? item : item.lines.join("");
    return out;
  }

  header(): MapObject | undefined {
    return this.items.find((i): i is MapObject => typeof i !== "string");
  }

  /** Objects on the map, without the header, in file order. */
  objects(): MapObject[] {
    const all = this.items.filter((i): i is MapObject => typeof i !== "string");
    return all.slice(1);
  }

  view(): MapView {
    const header = this.header()!;
    const attrs = header.view.attrs;
    const get = (k: string) => attrs.find(([key]) => key === k)?.[1];
    const view: MapView = {
      name: get("name") ?? null,
      width: intOr(get("width"), 16),
      height: intOr(get("height"), 16),
      header: attrs,
      objects: this.objects().map((o) => o.view),
    };
    const msg = header.view.msg;
    if (msg !== undefined) view.msg = msg;
    return view;
  }

  object(id: number): MapObject | undefined {
    return this.items.find(
      (i): i is MapObject => typeof i !== "string" && i.id === id,
    );
  }

  /** Appends objects at the end of the file (so they are drawn on top). */
  add(objects: MapObject[]): MapDocument {
    if (objects.length === 0) return this;
    const items = [...this.items];
    // The file's last line may lack a terminator; give it one first.
    const lastIdx = items.length - 1;
    const last = items[lastIdx];
    if (last !== undefined) {
      if (typeof last === "string") {
        if (!terminator(last)) items[lastIdx] = last + this.newline;
      } else {
        const l = last.lines[last.lines.length - 1]!;
        if (!terminator(l)) {
          items[lastIdx] = new MapObject(
            [...last.lines.slice(0, -1), l + this.newline],
            last.id,
          );
        }
      }
    }
    return new MapDocument([...items, ...objects], this.newline);
  }

  remove(ids: Set<number>): MapDocument {
    if (ids.size === 0) return this;
    return new MapDocument(
      this.items.filter((i) => typeof i === "string" || !ids.has(i.id)),
      this.newline,
    );
  }

  replace(object: MapObject): MapDocument {
    return this.replaceMany([object]);
  }

  /** Replaces many objects (matched by id) in one pass over the file. */
  replaceMany(objects: readonly MapObject[]): MapDocument {
    if (objects.length === 0) return this;
    const byId = new Map(objects.map((o) => [o.id, o]));
    return new MapDocument(
      this.items.map((i) =>
        typeof i !== "string" ? (byId.get(i.id) ?? i) : i,
      ),
      this.newline,
    );
  }

  /** Sets (or with `null` removes) a header attribute, e.g. `width`. */
  withHeaderAttr(key: string, value: string | null): MapDocument {
    const header = this.header()!;
    return this.replace(header.withAttr(key, value, this.newline));
  }

  /** The map with a header block (`msg`, `maplore`) set or removed. */
  withHeaderBlock(key: string, text: string | null): MapDocument {
    const header = this.header()!;
    return this.replace(header.withBlock(key, text, this.newline));
  }
}

/** How deeply inventories may nest, as on the server (`cf-formats`). */
export const MAX_DEPTH = 64;

function parseObject(
  lines: readonly string[],
  start: number,
  name: string,
  depth = 0,
): number {
  if (depth > MAX_DEPTH)
    throw new MapParseError(
      start + 1,
      `objects nested more than ${MAX_DEPTH} deep`,
    );
  let i = start + 1;
  while (i < lines.length) {
    const line = content(lines[i]!);
    const trimmed = line.trim();
    if (trimmed === "end") return i + 1;
    const head = objectHead(line);
    if (head) {
      if (head.keyword === "Object")
        throw new MapParseError(i + 1, "`Object` inside an object");
      i = parseObject(lines, i, head.name, depth + 1);
      continue;
    }
    const endKey = BLOCKS[trimmed];
    if (endKey) {
      const blockStart = i;
      i++;
      while (i < lines.length && content(lines[i]!).trim() !== endKey) i++;
      if (i >= lines.length)
        throw new MapParseError(
          blockStart + 1,
          `\`${trimmed}\` without \`${endKey}\``,
        );
    }
    i++;
  }
  throw new MapParseError(start + 1, `object \`${name}\` without \`end\``);
}
