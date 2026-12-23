<script lang="ts">
  import { keepFocus, tableKeys } from "./keys";
  // An object's attributes as a form, from the type schema: the attributes
  // its type uses, with labels, descriptions, and what the arch sets when
  // the object does not.
  import ChoiceField from "./ChoiceField.svelte";
  import {
    archDetail,
    faceIndex,
    type ArchDetail,
    type ArchIndex,
    type FaceIndex,
  } from "./api";
  import { EXIT, objectType, TELEPORTER } from "./exits";
  import { formatRoute, goToFile } from "./route";
  import type { MapObject } from "./mapdoc";
  import TileField from "./TileField.svelte";
  import { formatTile, type Locate, type Tile } from "./tilecoord";
  import {
    bitsOf,
    formatMoves,
    isSet,
    loadSchema,
    MOVES,
    parseMoves,
    typeFor,
    valueNames,
    type FieldInfo,
    type TypeSchema,
  } from "./typeschema";

  let {
    object,
    index,
    readonly = false,
    definition = false,
    dir,
    onset,
    onsetmany,
    locate,
    pick,
    follow,
    onopenfile,
  }: {
    object: MapObject;
    index: ArchIndex | null;
    readonly?: boolean;
    /**
     * The object is an arch's own definition (`Object NAME` in an `.arc`
     * file), which inherits nothing.
     */
    definition?: boolean;
    /**
     * The arch file's folder in the arch repository, for definitions; map
     * objects use their arch's. Faces and animations there are offered first.
     */
    dir?: string;
    /** Sets an attribute on the object, or removes it with `null`. */
    onset: (key: string, value: string | null) => void;
    /** Sets several attributes in one edit; else `onset` sets each. */
    onsetmany?: (pairs: [string, string | null][]) => void;
    /**
     * What the button of a tile field (keys `x` and `y`, such as an exit's
     * `hp` and `sp`) does for tile `t`, or why it does nothing; no button
     * without it.
     */
    locate?: (keys: [string, string], t: Tile) => Locate;
    /** Picks a coordinate pair's tile on a map, then calls `set`; or why
     * it cannot. */
    pick?: (
      keys: [string, string],
      label: string,
      value: Tile | null,
      set: (t: Tile) => void,
    ) => Locate;
    /**
     * What the "Go there" button of an exit's or teleporter's `slaying`
     * (the map it leads to) does, or why it cannot; no button without it.
     */
    follow?: Locate;
    /** Opens a file of the arch repository, such as a treasure list. */
    onopenfile?: (path: string) => void;
  } = $props();

  let schema = $state.raw<TypeSchema | null>(null);
  let arch = $state.raw<ArchDetail | null>(null);
  let query = $state("");
  let error = $state<string | null>(null);
  const uid = $props.id();
  const helpId = `attrhelp-${uid}`;
  // The help for the field with focus: the title tooltips need a mouse.
  let help = $state("");
  let described: HTMLElement | null = null;

  function focusIn(e: FocusEvent) {
    unlink();
    const el = e.target as HTMLElement;
    const text = el.closest<HTMLElement>("[data-help]")?.dataset.help ?? "";
    help = text;
    if (text) {
      el.setAttribute("aria-describedby", helpId);
      described = el;
    }
  }

  function unlink() {
    described?.removeAttribute("aria-describedby");
    described = null;
  }

  function focusOut() {
    unlink();
    help = "";
  }

  let faces = $state.raw<FaceIndex | null>(null);
  let schemaError = $state<string | null>(null);
  void loadSchema().then(
    (s) => (schema = s),
    (e: Error) =>
      (schemaError = `Could not load the attribute list: ${e.message}`),
  );
  void faceIndex().then((f) => (faces = f));

  const dirOf = (path: string) => path.split("/").slice(0, -1).join("/");
  /** The folder whose faces and animations are offered. */
  const folder = $derived(dir ?? (arch ? dirOf(arch.source) : undefined));

  /** Attributes that name a face, an animation, an arch or a treasure list. */
  const CHOICES: Record<string, "face" | "animation" | "arch" | "treasure"> = {
    face: "face",
    animation: "animation",
    other_arch: "arch",
    race_arch: "arch",
    randomitems: "treasure",
  };
  const faceNames = $derived(faces ? new Set(Object.keys(faces.faces)) : null);
  const animationNames = $derived(
    faces ? new Set(Object.keys(faces.animations)) : null,
  );
  const archNames = $derived(index ? new Set(Object.keys(index.arches)) : null);
  const treasureNames = $derived(
    index?.treasures ? new Set(Object.keys(index.treasures)) : null,
  );
  const nearFaces = $derived(
    faces && folder !== undefined
      ? Object.entries(faces.faces)
          .filter(([, p]) => dirOf(p) === folder)
          .map(([n]) => n)
          .sort()
      : [],
  );
  const nearAnimations = $derived(
    faces && folder !== undefined
      ? Object.entries(faces.animations)
          .filter(([, a]) => dirOf(a.file) === folder)
          .map(([n]) => n)
          .sort()
      : [],
  );
  function choiceFor(kind: "face" | "animation" | "arch" | "treasure") {
    if (kind === "face") return { near: nearFaces, all: faceNames };
    if (kind === "animation")
      return { near: nearAnimations, all: animationNames };
    if (kind === "treasure")
      return { near: [] as string[], all: treasureNames };
    return { near: [] as string[], all: archNames };
  }
  /** The arch repository's file that defines a treasure list, if known. */
  function treasureFile(name: string | undefined): string | null {
    const t = name ? index?.treasures?.[name] : undefined;
    return t ? `arch/${t.file}` : null;
  }
  /** The face to show beside a choice field. */
  function faceOf(kind: string, v: string | undefined): string | undefined {
    if (!v) return undefined;
    if (kind === "face") return v;
    if (kind === "animation") return faces?.animations[v]?.frames[0];
    if (kind === "arch") return index?.arches[v]?.face;
    return undefined;
  }
  // Only a new arch needs a new fetch; every edit makes a new object.
  const archName = $derived(object.arch);
  $effect(() => {
    const name = archName;
    arch = null;
    if (definition) return;
    let live = true;
    void archDetail(name).then((d) => {
      if (live) arch = d;
    });
    return () => {
      live = false;
    };
  });

  // The server reads keys without regard to case (`Wis` and `wis` are the
  // same), so they are looked up in lower case.
  const lower = (attrs: [string, string][]) =>
    new Map(attrs.map(([k, v]) => [k.toLowerCase(), v]));
  const own = $derived(lower(object.view.attrs));
  const inherited = $derived(lower(arch?.attrs ?? []));
  /** How the object spells each key it has, to change it in place. */
  const spelling = $derived(
    new Map(object.view.attrs.map(([k]) => [k.toLowerCase(), k])),
  );
  const value = (k: string) =>
    own.get(k.toLowerCase()) ?? inherited.get(k.toLowerCase());

  const typeNumber = $derived.by(() => {
    const t = own.get("type") ?? inherited.get("type");
    return t !== undefined && /^\d+$/.test(t.trim())
      ? Number(t)
      : objectType(object.view, index);
  });
  const def = $derived(
    schema ? typeFor(schema, typeNumber, (k) => isSet(value(k))) : undefined,
  );
  /** Every page of the type schema, by name, for the type picker. */
  const typePages = $derived(
    schema
      ? [...schema.types].sort((a, b) => a.name.localeCompare(b.name))
      : [],
  );

  interface Row {
    key: string;
    label: string;
    text: string;
    field: FieldInfo;
  }
  /** Several flags shown as one row. */
  interface Flags {
    key: string;
    label: string;
    text: string;
    flags: Row[];
  }
  /** Two attributes that are a tile's x and y, as one row. */
  interface Pair {
    key: string;
    label: string;
    text: string;
    pair: [Row, Row];
  }
  type Item = Row | Flags | Pair;
  const isFlags = (i: Item): i is Flags => "flags" in i;
  const isPair = (i: Item): i is Pair => "pair" in i;
  /**
   * The type's coordinate pairs, labelled "… X" and "… Y" (an exit's
   * destination), by the y key, with the x key.
   */
  const partners = $derived.by(() => {
    const out = new Map<string, string>();
    if (!def) return out;
    const xs = new Map<string, string>();
    for (const [k, label] of def.attrs) {
      const m = /^(.*) X$/.exec(label);
      if (m) xs.set(m[1]!, k.toLowerCase());
    }
    for (const [k, label] of def.attrs) {
      const m = /^(.*) Y$/.exec(label);
      const x = m && xs.get(m[1]!);
      if (x) out.set(k.toLowerCase(), x);
    }
    return out;
  });
  /** What the flags that are set are called, without their "can ". */
  const flagNames = (f: Flags) =>
    f.flags
      .filter((r) => isSet(value(r.key)))
      .map((r) => r.label.replace(/^can /i, ""))
      .join(", ") || "none";
  const rows = $derived.by((): Row[] => {
    if (!schema || !def) return [];
    const q = query.trim().toLowerCase();
    return def.attrs
      .filter(
        ([k, label]) =>
          !q || k.toLowerCase().includes(q) || label.toLowerCase().includes(q),
      )
      .map(([key, label, t]) => ({
        key: key.toLowerCase(),
        label,
        text: schema!.texts[t] ?? "",
        field: schema!.fields[key] ?? { kind: "string" },
      }));
  });
  type Group = "here" | "arch" | "other";
  /**
   * Which group each row is in, kept while the same object is edited, so
   * that a row does not jump to another group when its value is changed
   * (unchecking a flag the arch sets puts `0` on the object). Another
   * object, or its arch's values coming in, sorts them afresh.
   */
  let placed: {
    id: number;
    arch: ArchDetail | null;
    groups: Map<string, Group>;
  } | null = null;
  const groups = $derived.by(() => {
    const id = object.id;
    if (!placed || placed.id !== id || placed.arch !== arch)
      placed = { id, arch, groups: new Map() };
    return placed.groups;
  });
  function groupOf(key: string): Group {
    // The y of a tile goes where its x does.
    key = partners.get(key) ?? key;
    let g = groups.get(key);
    if (!g) {
      const y = [...partners].find(([, x]) => x === key)?.[0];
      const has = (m: Map<string, string>) =>
        m.has(key) || (y !== undefined && m.has(y));
      g = has(own) ? "here" : has(inherited) ? "arch" : "other";
      groups.set(key, g);
    }
    return g;
  }
  /**
   * The flags whose labels start with "can " (can cast spell, can use
   * armour, …) as one row of checkboxes, where the first of them was.
   */
  function gather(list: Row[]): Item[] {
    const can = (r: Row) => r.field.kind === "bool" && /^can /i.test(r.label);
    const flags = list.filter(can);
    const out: Item[] = [];
    for (const r of list) {
      const ofX = list.find((y) => partners.get(y.key) === r.key);
      if (ofX)
        out.push({
          key: r.key,
          label: r.label.replace(/ X$/, ""),
          text: r.text,
          pair: [r, ofX],
        });
      else if (
        partners.has(r.key) &&
        list.some((x) => x.key === partners.get(r.key))
      )
        continue;
      else if (!can(r) || flags.length < 2) out.push(r);
      else if (r === flags[0])
        out.push({ key: "can", label: "can", text: "", flags });
    }
    return out;
  }
  /** Set on this object, set by the arch, and the rest. */
  const setHere = $derived(
    gather(rows.filter((r) => groupOf(r.key) === "here")),
  );
  const fromArch = $derived(
    gather(rows.filter((r) => groupOf(r.key) === "arch")),
  );
  const others = $derived(
    gather(rows.filter((r) => groupOf(r.key) === "other")),
  );
  /**
   * Attributes on the object that the type's page does not list, as rows
   * of their own (named by their key, typed from the loader).
   */
  const unlisted = $derived.by((): Row[] => {
    if (!def || !schema) return [];
    const q = query.trim().toLowerCase();
    const listed = new Set(def.attrs.map(([a]) => a.toLowerCase()));
    return object.view.attrs
      .filter(([k]) => !listed.has(k.toLowerCase()) && k !== "type")
      .filter(([k]) => !q || k.toLowerCase().includes(q))
      .map(([key]) => {
        const field = schema!.fields[key.toLowerCase()] ?? {
          kind: "string" as const,
        };
        return {
          key: key.toLowerCase(),
          label: key,
          text:
            field.about !== undefined
              ? (schema!.texts[field.about] ?? "")
              : `Not described for ${def.name.toLowerCase()} objects.`,
          field,
        };
      });
  });

  /**
   * The attribute to write for `key` (as the object spells it) and its
   * value, or nothing when the write changes nothing. The arch's own value
   * removes the override instead.
   */
  function pairFor(
    key: string,
    v: string | null,
  ): [string, string | null] | null {
    key = key.toLowerCase();
    if (v !== null && inherited.get(key) === v) v = null;
    if (v === null && !own.has(key)) return null;
    return [spelling.get(key) ?? key, v];
  }

  /** Sets a value; the arch's own value removes the override instead. */
  function set(key: string, v: string | null) {
    error = null;
    const pair = pairFor(key, v);
    if (pair) onset(pair[0], pair[1]);
  }

  /** Writes several attributes in one edit; else `onset` writes each. */
  function apply(pairs: [string, string | null][]) {
    if (!pairs.length) return;
    if (onsetmany) onsetmany(pairs);
    else for (const [k, v] of pairs) onset(k, v);
  }

  /** Sets both attributes of a tile row in one edit. */
  function setPair(p: Pair, t: Tile | null) {
    error = null;
    const pairs: [string, string | null][] = [];
    p.pair.forEach((r, i) => {
      const pair = pairFor(r.key, t ? String(i ? t.y : t.x) : null);
      if (pair) pairs.push(pair);
    });
    apply(pairs);
  }

  /**
   * Changes the object's type to another page: the type is set, the page's
   * flags are set, and the flags the old page used but this one does not
   * are removed, all in one edit.
   */
  function setType(page: string) {
    const next = schema?.types.find((t) => String(t.page) === page);
    if (!next || !def) return;
    error = null;
    const wanted = new Set((next.when ?? []).map(([k]) => k.toLowerCase()));
    const pairs: [string, string | null][] = [];
    const add = (key: string, v: string | null) => {
      const pair = pairFor(key, v);
      if (pair) pairs.push(pair);
    };
    add("type", String(next.type));
    for (const [k, want] of next.when ?? []) add(k, want ? "1" : "0");
    for (const [k] of def.when ?? [])
      if (!wanted.has(k.toLowerCase())) add(k, null);
    apply(pairs);
  }
  /** A tile row's value: its own, else the arch's, as numbers. */
  function tileOf(p: Pair, from: (k: string) => string | undefined) {
    const [x, y] = p.pair.map((r) => from(r.key));
    if (x === undefined && y === undefined) return null;
    return { x: Number(x) || 0, y: Number(y) || 0 };
  }

  function setText(r: Row, raw: string) {
    const v = raw.trim();
    if (v === "") return set(r.key, null);
    if (r.field.kind === "int" && !/^-?\d+$/.test(v)) {
      error = `${r.label} must be a whole number.`;
      return;
    }
    const range = r.field.range;
    if (range && (Number(v) < range[0] || Number(v) > range[1])) {
      error = `${r.label} must be from ${range[0]} to ${range[1]}: the server cannot keep more in it.`;
      return;
    }
    if (
      r.field.kind === "float" &&
      !/^-?(\d+\.?\d*|\.\d+)(e-?\d+)?$/i.test(v)
    ) {
      error = `${r.label} must be a number.`;
      return;
    }
    set(r.key, v);
  }

  const bitNames = (r: Row) =>
    (r.field.kind === "move"
      ? valueNames(r.field, value(r.key) ?? "")?.replaceAll("_", " ")
      : valueNames(r.field, String(bitsOf(value(r.key))))) ?? "none";
</script>

{#snippet item(i: Item)}
  {#if isFlags(i)}{@render flagsRow(i)}{:else if isPair(i)}{@render pairRow(
      i,
    )}{:else}{@render row(i)}{/if}
{/snippet}

{#snippet pairRow(p: Pair)}
  {const mine = $derived(p.pair.some((r) => own.has(r.key)))}
  {const shown = $derived(tileOf(p, (k) => own.get(k) ?? inherited.get(k)))}
  {const keys = $derived(p.pair.map((r) => r.key) as [string, string])}
  <tr class={{ mine }} data-help={p.text}>
    <th title={p.text}>{p.label}</th>
    <td>
      <TileField
        value={mine ? tileOf(p, value) : null}
        label={p.label}
        about={p.text}
        range={p.pair[0].field.range}
        placeholder={formatTile(tileOf(p, (k) => inherited.get(k))) || "x, y"}
        {readonly}
        locate={locate && shown ? locate(keys, shown) : undefined}
        pick={pick?.(keys, p.label, shown, (t) => setPair(p, t))}
        onset={(t) => setPair(p, t)}
        onerror={(m) => (error = m)}
      />
    </td>
    <td>
      {#if mine && !readonly}
        <button
          class="glyph"
          title={p.pair.some((r) => inherited.has(r.key))
            ? `Use the arch's value (${formatTile(tileOf(p, (k) => inherited.get(k)))})`
            : "Remove"}
          aria-label={p.pair.some((r) => inherited.has(r.key))
            ? `Use the arch's ${p.label}`
            : `Remove ${p.label}`}
          onclick={() => setPair(p, null)}
        >
          ✕
        </button>
      {/if}
    </td>
  </tr>
{/snippet}

{#snippet flagsRow(f: Flags)}
  {const mine = $derived(f.flags.filter((r) => own.has(r.key)))}
  <tr class={{ mine: mine.length > 0 }}>
    <th>{f.label}</th>
    <td>
      <details class="bits">
        <summary>{flagNames(f)}</summary>
        {#each f.flags as r (r.key)}
          <label
            title={r.text}
            data-help={r.text}
            class={{ mine: own.has(r.key) }}
          >
            <input
              id={`f-${r.key}`}
              type="checkbox"
              checked={isSet(value(r.key))}
              disabled={readonly}
              aria-label={r.label}
              onchange={(e) => set(r.key, e.currentTarget.checked ? "1" : "0")}
            />{r.label.replace(/^can /i, "")}
          </label>
        {/each}
      </details>
    </td>
    <td>
      {#if mine.length && !readonly}
        <button
          class="glyph"
          title="Use the arch's values for these"
          aria-label={`Use the arch's ${f.label} flags`}
          onclick={() => {
            for (const r of mine) set(r.key, null);
          }}
        >
          ✕
        </button>
      {/if}
    </td>
  </tr>
{/snippet}

{#snippet row(r: Row)}
  {const v = $derived(value(r.key))}
  {const mine = $derived(own.has(r.key))}
  <tr class={{ mine }} data-help={r.text}>
    <th title={r.text}>
      <label for={`f-${r.key}`}>{r.label}</label>
    </th>
    <td>
      {#if r.field.kind === "bool"}
        <input
          id={`f-${r.key}`}
          type="checkbox"
          checked={isSet(v)}
          disabled={readonly}
          onchange={(e) => set(r.key, e.currentTarget.checked ? "1" : "0")}
        />
      {:else if r.field.kind === "move"}
        {const moves = $derived(parseMoves(v))}
        <details class="bits" id={`f-${r.key}`}>
          <summary>{bitNames(r)}</summary>
          {#each MOVES as m (m)}
            <label>
              <input
                type="checkbox"
                checked={moves.has(m)}
                disabled={readonly}
                onchange={(e) => {
                  const next = new Set(moves);
                  if (e.currentTarget.checked) next.add(m);
                  else next.delete(m);
                  set(r.key, formatMoves(next));
                }}
              />{m.replace("_", " ")}
            </label>
          {/each}
        </details>
      {:else if r.field.kind === "bits"}
        <details class="bits" id={`f-${r.key}`}>
          <summary>{bitNames(r)}</summary>
          {#each r.field.bits ?? [] as [bit, name] (bit)}
            <label>
              <input
                type="checkbox"
                checked={(bitsOf(v) & bit) !== 0}
                disabled={readonly}
                onchange={(e) =>
                  set(
                    r.key,
                    String(
                      e.currentTarget.checked
                        ? bitsOf(v) | bit
                        : bitsOf(v) & ~bit,
                    ),
                  )}
              />{name}
            </label>
          {/each}
        </details>
      {:else if r.field.parts}
        {const n = $derived(bitsOf(v))}
        <span class="parts" id={`f-${r.key}`}>
          {#each r.field.parts as p (p.mask)}
            {const cur = $derived(n & p.mask)}
            <label>
              <span class="muted">{p.name}</span>
              <select
                value={cur}
                disabled={readonly}
                onchange={(e) =>
                  set(
                    r.key,
                    String((n & ~p.mask) | Number(e.currentTarget.value)),
                  )}
              >
                {#if !p.values.some(([pv]) => pv === cur)}
                  <option value={cur}>unknown ({cur})</option>
                {/if}
                {#each p.values as [pv, name] (pv)}
                  <option value={pv}>{name}</option>
                {/each}
              </select>
            </label>
          {/each}
        </span>
      {:else if CHOICES[r.key]}
        {const kind = $derived(CHOICES[r.key]!)}
        {const c = $derived(choiceFor(kind))}
        {const list = $derived(kind === "treasure" ? treasureFile(v) : null)}
        <ChoiceField
          id={`f-${r.key}`}
          value={own.get(r.key)}
          inherited={inherited.get(r.key)}
          near={c.near}
          all={c.all}
          what={kind}
          face={faceOf(kind, v)}
          {index}
          {readonly}
          onchange={(nv) => set(r.key, nv)}
        />
        {#if list && onopenfile}
          <button
            type="button"
            class="minor"
            title="Open the treasure list's file"
            onclick={() => onopenfile?.(list)}
          >
            Open list
          </button>
        {/if}
      {:else}
        <input
          id={`f-${r.key}`}
          value={own.get(r.key) ?? ""}
          placeholder={inherited.get(r.key) ?? ""}
          inputmode={r.field.kind === "string" ? "text" : "decimal"}
          {readonly}
          onchange={(e) => setText(r, e.currentTarget.value)}
        />
        {#if r.key === "slaying" && follow !== undefined && (typeNumber === EXIT || typeNumber === TELEPORTER)}
          <button
            type="button"
            class="minor"
            disabled={typeof follow === "string"}
            title={typeof follow === "string"
              ? follow
              : "Show where this leads"}
            onclick={() => {
              if (typeof follow === "function") follow();
            }}
          >
            Go there
          </button>
        {/if}
      {/if}
    </td>
    <td>
      {#if mine && !readonly}
        <button
          class="glyph"
          title={inherited.has(r.key)
            ? `Use the arch's value (${inherited.get(r.key)})`
            : "Remove"}
          aria-label={inherited.has(r.key)
            ? `Use the arch's ${r.label}`
            : `Remove ${r.label}`}
          onclick={() => set(r.key, null)}
        >
          ✕
        </button>
      {/if}
    </td>
  </tr>
{/snippet}

<div onfocusin={focusIn} onfocusout={focusOut}>
  {#if schemaError}
    <p class="error small" role="alert">{schemaError} Use Raw instead.</p>
  {:else if !schema}
    <p class="muted small">Loading the attribute list…</p>
  {:else if def}
    <details class="about">
      <summary>
        <strong>{def.name}</strong>
        <span class="muted">
          type {typeNumber}{object.arch ? ` · ${object.arch}` : ""}
        </span>
      </summary>
      <p class="small">{def.desc}</p>
      {#if arch}
        {const file = $derived(`arch/${arch.source}`)}
        <p class="muted small">
          Arch defined in
          <a
            href={formatRoute({ kind: "file", path: file })}
            title="Open your copy of the file, or else the file in the viewer"
            onclick={(e) => {
              if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0)
                return;
              e.preventDefault();
              void goToFile(file);
            }}
          >
            {arch.source}
          </a>.
        </p>
      {/if}
    </details>
    <div class="type-pick">
      <label for="f-type-page">Type</label>
      <select
        id="f-type-page"
        value={String(def.page)}
        disabled={readonly}
        onchange={(e) => setType(e.currentTarget.value)}
      >
        {#each typePages as p (p.page)}
          <option value={String(p.page)}>{p.name} (type {p.type})</option>
        {/each}
      </select>
    </div>
    <input
      type="search"
      class="filter"
      placeholder="Find an attribute"
      aria-label="Find an attribute"
      bind:value={query}
    />
    {#if error}<p class="error small">{error}</p>{/if}
    <table
      {@attach tableKeys}
      class="form"
      {@attach keepFocus(
        'button[aria-label^="Remove"], button[aria-label^="Use the arch"]',
      )}
    >
      <colgroup><col class="label" /><col /><col class="button" /></colgroup>
      <tbody>
        {#if setHere.length}
          <tr>
            <td colspan="3" class="group">
              {definition ? "Set on this arch" : "Set on this object"}
            </td>
          </tr>
          {#each setHere as r (r.key)}{@render item(r)}{/each}
        {/if}
        {#if fromArch.length}
          <tr><td colspan="3" class="group">From the arch</td></tr>
          {#each fromArch as r (r.key)}{@render item(r)}{/each}
        {/if}
        {#if unlisted.length}
          <tr>
            <td colspan="3" class="group">
              Also set, not listed for this type
            </td>
          </tr>
          {#each unlisted as r (r.key)}{@render row(r)}{/each}
        {/if}
      </tbody>
    </table>
    {#if others.length}
      <details open={query.trim() !== ""}>
        <summary class="group">Other attributes ({others.length})</summary>
        <table
          {@attach tableKeys}
          class="form"
          {@attach keepFocus(
            'button[aria-label^="Remove"], button[aria-label^="Use the arch"]',
          )}
        >
          <colgroup>
            <col class="label" /><col /><col class="button" />
          </colgroup>
          <tbody>
            {#each others as r (r.key)}{@render item(r)}{/each}
          </tbody>
        </table>
      </details>
    {/if}
    <p class="muted tiny help" id={helpId}>
      {help || "Focus or hover over a field for what it does."}
    </p>
    <p class="muted tiny">From {schema.source}.</p>
  {/if}
</div>

<style>
  .about summary {
    cursor: pointer;
    display: flex;
    gap: 6px;
    align-items: baseline;
    flex-wrap: wrap;
  }
  .type-pick {
    display: flex;
    gap: 6px;
    align-items: center;
    margin: 4px 0;
    font-size: 12px;
  }
  .type-pick select {
    flex: 1;
    min-width: 0;
  }
  .filter {
    width: 100%;
    box-sizing: border-box;
    margin: 6px 0;
    padding: 4px 6px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: inherit;
  }
  .form {
    width: 100%;
    border-collapse: collapse;
    /* The columns share the panel's width, so fields shrink with it. */
    table-layout: fixed;
  }
  .form col.button {
    width: 1.8em;
  }
  .form th {
    text-align: left;
    font-weight: normal;
    /* Level with the text in the field beside it. */
    padding: 5px 6px 1px 0;
    vertical-align: top;
    cursor: help;
    overflow-wrap: anywhere;
  }
  .form col.label {
    width: 40%;
  }
  .form th label {
    cursor: help;
  }
  tr.mine th label {
    font-weight: 600;
  }
  .form td {
    padding: 1px 0;
    vertical-align: top;
  }
  .form input:not([type="checkbox"]) {
    width: 100%;
    box-sizing: border-box;
    padding: 2px 4px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: inherit;
  }
  .group {
    font-size: 12px;
    color: var(--muted);
    padding-top: 6px;
    cursor: pointer;
  }
  .bits {
    font-size: 12px;
  }
  .parts {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 12px;
  }
  .parts label {
    display: flex;
    flex-direction: column;
  }
  .parts select {
    width: 100%;
    min-width: 0;
  }
  .bits summary {
    cursor: pointer;
  }
  /* A box and its name stay together; a name wider than the cell wraps. */
  .bits label {
    display: inline-flex;
    align-items: baseline;
    max-width: 100%;
    margin-right: 8px;
    overflow-wrap: anywhere;
  }
  .bits label.mine {
    font-weight: 600;
  }
  .bits summary {
    overflow-wrap: anywhere;
    /* Level with the label beside it. */
    padding-top: 5px;
  }
  .help {
    min-height: 2.6em;
  }
  .muted {
    color: var(--muted);
  }
  .small {
    font-size: 12px;
  }
  .tiny {
    font-size: 11px;
  }
  .error {
    color: #c0392b;
  }
</style>
