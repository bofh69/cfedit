// Image licences: the `name.faceset.LICENSE` files beside the images in
// the arch repository. CRE (crossfire-server utils/cre, LicenseManager)
// reads them as lines of `key value`; a file applies to the images of
// face `name` in that face set (`name.faceset.111.png`, and for walls
// `name_0` … `name_F` too). A file is usually
//
//   comment Original artwork by David Gervais.
//   license cc-by-3.0
//   licenseurl https://creativecommons.org/licenses/by/3.0/legalcode
//   sourcename David Gervais
//   sourceurl http://pousse.rapiere.free.fr/tome/
//
// A few images come from more than one source: the fields repeat, and a
// field met again starts the next source.
//
// The model keeps every line as it was, with its line ending, so that an
// edit changes only the lines it touches.

/** A line of the file, without its line ending. */
export interface LicenceLine {
  text: string;
  /** "\n", "\r\n" or "" (the last line, without one). */
  eol: string;
}

export interface FieldInfo {
  key: string;
  label: string;
  about: string;
}

/** The fields in use, in the order files usually have them. */
export const FIELDS: FieldInfo[] = [
  {
    key: "attribution",
    label: "Attribution",
    about: "The credit line, as the licence asks it to be given.",
  },
  {
    key: "comment",
    label: "Comment",
    about: "Who made it, how it was changed, anything worth knowing.",
  },
  {
    key: "license",
    label: "Licence",
    about: "The licence the image is under.",
  },
  {
    key: "licenseurl",
    label: "Licence URL",
    about: "Where the licence's text is.",
  },
  {
    key: "sourcename",
    label: "Author",
    about: "Who made the image (or the work it comes from).",
  },
  {
    key: "sourceurl",
    label: "Source",
    about:
      "Where the image (or the work it comes from) was found: a web page, or another image in the repository.",
  },
];
export const FIELD = new Map(FIELDS.map((f) => [f.key, f]));
const ORDER = FIELDS.map((f) => f.key);

export interface LicenceInfo {
  /** As files write it. */
  id: string;
  name: string;
  /** The licence's text; the first is the one filled in. */
  urls: string[];
  /** Other ways files write it (compared after `norm`). */
  aliases?: string[];
  /** It asks for the author to be named. */
  attribution?: boolean;
  /** The URL says which licence (and version) it is. */
  strictUrl?: boolean;
  /** It is not known whether the image may be used. */
  unclear?: boolean;
}

const cc = (
  kind: "by" | "by-sa",
  version: string,
  name: string,
): LicenceInfo => {
  const base = `https://creativecommons.org/licenses/${kind}/${version}/`;
  return {
    id: `cc-${kind}-${version}`,
    name: `${name} ${version}`,
    urls: [`${base}legalcode`, base, `${base}deed.en`],
    attribution: true,
    strictUrl: true,
  };
};

/** The licences to pick from. */
export const LICENCES: LicenceInfo[] = [
  {
    id: "cc0",
    name: "CC0 1.0 (no rights reserved)",
    urls: [
      "https://creativecommons.org/publicdomain/zero/1.0/",
      "https://creativecommons.org/publicdomain/zero/1.0/legalcode",
    ],
    aliases: ["cc-0", "cc0-1.0"],
    strictUrl: true,
  },
  {
    id: "public domain",
    name: "Public domain",
    urls: ["https://en.wikipedia.org/wiki/en:public_domain"],
  },
  cc("by", "2.0", "CC BY"),
  cc("by", "3.0", "CC BY"),
  cc("by", "4.0", "CC BY"),
  cc("by-sa", "1.0", "CC BY-SA"),
  cc("by-sa", "2.0", "CC BY-SA"),
  cc("by-sa", "3.0", "CC BY-SA"),
  cc("by-sa", "4.0", "CC BY-SA"),
  {
    id: "GPL",
    name: "GNU GPL (version not given)",
    urls: [],
  },
  {
    id: "gpl-2",
    name: "GNU GPL 2",
    urls: ["https://www.gnu.org/licenses/old-licenses/gpl-2.0.html"],
    aliases: ["gpl-2.0", "gplv2"],
  },
  {
    id: "gpl-3",
    name: "GNU GPL 3",
    urls: ["https://www.gnu.org/licenses/gpl-3.0.html"],
    aliases: ["gpl-3.0", "gplv3"],
  },
  {
    id: "lgpl-2.1",
    name: "GNU LGPL 2.1",
    urls: ["https://www.gnu.org/licenses/old-licenses/lgpl-2.1.html"],
  },
  { id: "unknown", name: "Not known", urls: [], unclear: true },
  { id: "to-confirm", name: "To be confirmed", urls: [], unclear: true },
];

/** How a licence is compared: case, spaces and underscores aside. */
export const norm = (v: string) =>
  v
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-");

/** The licence a `license` value names, however it is written. */
export function findLicence(value: string): LicenceInfo | null {
  const n = norm(value);
  if (!n) return null;
  return (
    LICENCES.find(
      (l) => norm(l.id) === n || (l.aliases ?? []).some((a) => norm(a) === n),
    ) ?? null
  );
}

/** A `key value` line. */
export interface LicenceField {
  line: number;
  key: string;
  value: string;
}

/** A line as CRE reads it: the key, then the rest after one space. */
export function readField(text: string): { key: string; value: string } | null {
  const sp = text.indexOf(" ");
  if (sp < 0) return null;
  return { key: text.slice(0, sp), value: text.slice(sp + 1) };
}

export class LicenceFile {
  readonly lines: readonly LicenceLine[];
  readonly newline: string;

  private constructor(lines: LicenceLine[], newline: string) {
    this.lines = lines;
    this.newline = newline;
  }

  static parse(text: string): LicenceFile {
    const lines: LicenceLine[] = [];
    const re = /([^\r\n]*)(\r\n|\n|\r)?/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) && m[0] !== "") {
      lines.push({ text: m[1]!, eol: m[2] ?? "" });
    }
    const newline = lines.find((l) => l.eol)?.eol ?? "\n";
    return new LicenceFile(lines, newline);
  }

  private with(lines: LicenceLine[]): LicenceFile {
    return new LicenceFile(lines, this.newline);
  }

  toText(): string {
    return this.lines.map((l) => l.text + l.eol).join("");
  }

  /** Every `key value` line. */
  fields(): LicenceField[] {
    const out: LicenceField[] = [];
    this.lines.forEach((l, line) => {
      const f = l.text === "" ? null : readField(l.text);
      if (f) out.push({ line, ...f });
    });
    return out;
  }

  /** Lines that are neither blank nor `key value`: CRE skips them. */
  malformed(): number[] {
    return this.lines.flatMap((l, i) =>
      l.text !== "" && readField(l.text) === null ? [i] : [],
    );
  }

  /** The `license` lines. */
  licences(): LicenceField[] {
    return this.fields().filter((f) => f.key === "license");
  }

  /**
   * The `licenseurl` lines that go with the licence on `line`: those after
   * it and before the next licence, or for the first licence, before it.
   */
  urlsOf(line: number): LicenceField[] {
    const lics = this.licences();
    const k = lics.findIndex((l) => l.line === line);
    if (k < 0) return [];
    const urls = this.fields().filter((f) => f.key === "licenseurl");
    const next = lics[k + 1]?.line ?? Infinity;
    const after = urls.filter((u) => u.line > line && u.line < next);
    if (after.length || k > 0) return after;
    return urls.filter((u) => u.line < line);
  }

  /** The licence a `licenseurl` line goes with. */
  licenceOf(line: number): LicenceField | null {
    return (
      this.licences().find((l) =>
        this.urlsOf(l.line).some((u) => u.line === line),
      ) ?? null
    );
  }

  /** Lines put in before line `at` (or at the end). */
  insertLines(at: number, texts: string[]): LicenceFile {
    if (texts.some((t) => /[\r\n]/.test(t)))
      throw new Error("A line cannot hold a newline.");
    const lines = [...this.lines];
    if (at > 0 && lines[at - 1]!.eol === "")
      lines[at - 1] = { ...lines[at - 1]!, eol: this.newline };
    const last = at === lines.length && this.lines.at(-1)?.eol === "";
    const added = texts.map((text, k) => ({
      text,
      eol: last && k === texts.length - 1 ? "" : this.newline,
    }));
    lines.splice(at, 0, ...added);
    return this.with(lines);
  }

  /** The lines from `from` to `to` taken out. */
  removeLines(from: number, to: number): LicenceFile {
    const lines = [...this.lines];
    const lastEol = lines.at(-1)?.eol;
    lines.splice(from, to - from);
    if (to === this.lines.length && lines.length && lastEol === "")
      lines[lines.length - 1] = { ...lines.at(-1)!, eol: "" };
    return this.with(lines);
  }

  /** The field on `line` changed (its key too, if given). */
  setField(line: number, value: string, key?: string): LicenceFile {
    const old = this.fields().find((f) => f.line === line);
    if (!old) throw new Error(`Line ${line + 1} is not a field.`);
    return this.setLine(line, fieldText(key ?? old.key, value));
  }

  /** The line at `i` set to `text`. */
  setLine(i: number, text: string): LicenceFile {
    if (/[\r\n]/.test(text)) throw new Error("A line cannot hold a newline.");
    const lines = [...this.lines];
    lines[i] = { ...lines[i]!, text };
    return this.with(lines);
  }

  /**
   * A field added where files usually have it: after the last field that
   * comes before it or is the same, else before the first one.
   */
  addField(key: string, value: string): LicenceFile {
    return this.insertLines(this.fieldPosition(key), [fieldText(key, value)]);
  }

  /** The line `addField` puts a `key` field on. */
  fieldPosition(key: string): number {
    const rank = ORDER.indexOf(key);
    const fields = this.fields();
    const before = fields.filter((f) => {
      const r = ORDER.indexOf(f.key);
      return f.key === key || (r >= 0 && rank >= 0 && r < rank);
    });
    return before.length
      ? before.at(-1)!.line + 1
      : (fields[0]?.line ?? this.lines.length);
  }

  /** Lines `a` and `b` swapped, each keeping the line ending of its place. */
  swapLines(a: number, b: number): LicenceFile {
    const lines = [...this.lines];
    const la = lines[a]!;
    const lb = lines[b]!;
    lines[a] = { text: lb.text, eol: la.eol };
    lines[b] = { text: la.text, eol: lb.eol };
    return this.with(lines);
  }

  /**
   * The licence on `line` set to `id`; its licence URL follows when it was
   * empty or the old licence's own, and is added when there was none.
   */
  chooseLicence(line: number, id: string): LicenceFile {
    const old = this.fields().find(
      (f) => f.line === line && f.key === "license",
    );
    if (!old) throw new Error(`Line ${line + 1} is not a licence.`);
    const was = findLicence(old.value);
    const next = findLicence(id);
    const urls = this.urlsOf(line);
    let f = this.setField(line, id);
    const url = next?.urls[0];
    if (urls.length === 1) {
      const u = urls[0]!;
      const own =
        !u.value.trim() || (was?.urls.includes(u.value.trim()) ?? false);
      if (own && next)
        f = url ? f.setField(u.line, url) : f.removeLines(u.line, u.line + 1);
    } else if (!urls.length && url) {
      f = f.insertLines(line + 1, [fieldText("licenseurl", url)]);
    }
    return f;
  }
}

/** A `key value` line, checked. */
export function fieldText(key: string, value: string): string {
  if (!/^\S+$/.test(key)) throw new Error(`“${key}” is not a field name.`);
  if (/[\r\n]/.test(value)) throw new Error("A field cannot hold a newline.");
  return `${key} ${value.trim()}`;
}

/** What a licence file is for: `dir/name.faceset.LICENSE`. */
export function licenceTarget(
  path: string,
): { dir: string; name: string; faceset: string } | null {
  const m = /^(?:(.*)\/)?([^/]+)\.([^./]+)\.LICENSE$/.exec(path);
  if (!m) return null;
  return { dir: m[1] ?? "", name: m[2]!, faceset: m[3]! };
}

export const isLicenceFile = (path: string) => path.endsWith(".LICENSE");

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Whether the licence at `licencePath` covers the image at `imagePath`, as
 * CRE finds a face's licence: the face's name, or for wall pieces the name
 * without `_0` … `_F`, in the same face set. (CRE matches the name in any
 * folder; this looks in the licence's own.)
 */
export function covers(licencePath: string, imagePath: string): boolean {
  const t = licenceTarget(licencePath);
  if (!t) return false;
  const dir = t.dir ? `${t.dir}/` : "";
  return new RegExp(
    `^${esc(dir)}${esc(t.name)}(?:_[0-9A-F])?\\.${esc(t.faceset)}\\.[^./]+\\.png$`,
  ).test(imagePath);
}

/** The licence files that would cover an image, most likely first. */
export function licencesFor(imagePath: string): string[] {
  const m = /^(?:(.*)\/)?([^/.]+)\.([^./]+)\.[^./]+\.png$/.exec(imagePath);
  if (!m) return [];
  const dir = m[1] ? `${m[1]}/` : "";
  const name = m[2]!;
  const out = [`${dir}${name}.${m[3]}.LICENSE`];
  const wall = /^(.{1,})_[0-9A-F]$/.exec(name);
  if (wall && wall[1]!.length > 1) out.push(`${dir}${wall[1]}.${m[3]}.LICENSE`);
  return out;
}

export interface LicenceProblem {
  /** The line, or null for the whole file. */
  line: number | null;
  level: "error" | "warning";
  message: string;
}

/** What is wrong, or worth a look, in a licence file. */
export function licenceProblems(
  f: LicenceFile,
  path?: string,
): LicenceProblem[] {
  const out: LicenceProblem[] = [];
  const err = (line: number | null, message: string) =>
    out.push({ line, level: "error", message });
  const warn = (line: number | null, message: string) =>
    out.push({ line, level: "warning", message });
  if (path !== undefined && !licenceTarget(path))
    err(
      null,
      "CRE reads the face from the file name: it must be name.faceset.LICENSE.",
    );
  for (const line of f.malformed())
    err(
      line,
      `CRE cannot read “${f.lines[line]!.text}”: a line is a field name, a space and its value.`,
    );
  const fields = f.fields();
  if (!fields.some((x) => x.key === "license"))
    err(null, "No licence is given.");
  for (const x of fields) {
    if (!FIELD.has(x.key))
      warn(
        x.line,
        `CF Creator does not know the field “${x.key}”; CRE shows it as it is.`,
      );
    else if (!x.value.trim())
      warn(x.line, `${FIELD.get(x.key)!.label} is empty.`);
  }
  let needsAuthor: LicenceField | null = null;
  for (const lic of f.licences()) {
    const v = lic.value.trim();
    if (!v) continue;
    const known = findLicence(v);
    if (!known) {
      warn(lic.line, `CF Creator does not know the licence “${v}”.`);
      continue;
    }
    if (v !== known.id)
      warn(
        lic.line,
        `The licence is usually written “${known.id}”, not “${v}”.`,
      );
    if (known.unclear)
      warn(
        lic.line,
        `The licence is not known (${known.id}): the image may not be free to use.`,
      );
    const urls = f.urlsOf(lic.line);
    for (const u of urls)
      if (
        known.strictUrl &&
        u.value.trim() &&
        !known.urls.includes(u.value.trim())
      )
        warn(
          u.line,
          `The licence URL is not ${known.name}'s (${known.urls[0]}).`,
        );
    if (!urls.length && known.urls.length)
      warn(lic.line, `There is no licence URL (${known.urls[0]}).`);
    if (known.attribution) needsAuthor ??= lic;
  }
  if (
    needsAuthor &&
    !fields.some(
      (x) =>
        (x.key === "sourcename" || x.key === "attribution") && x.value.trim(),
    )
  )
    warn(
      needsAuthor.line,
      `${findLicence(needsAuthor.value)!.id} asks for the author to be named: fill in Author or Attribution.`,
    );
  return out;
}
