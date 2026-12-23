<script lang="ts">
  import { OutsideText } from "./outsidetext";
  // A `.trs` file as a form: its treasure lists, each a tree of entries.
  // An entry makes an arch or another list, with its chance (also shown as
  // a share of a treasureone list), magic and number, and may have a
  // `yes` branch (made when the entry was) and a `no` branch (when it was
  // not). Arches and lists are picked by name and checked; lists link to
  // where they are defined, and each list shows what uses it.
  import { tick } from "svelte";
  import ChoiceField from "./ChoiceField.svelte";
  import FacePreview from "./FacePreview.svelte";
  import { settle, shownElement } from "./keys";
  import type { ArchIndex } from "./api";
  import {
    addBranch,
    chainAt,
    depthOf,
    ENTRY_FIELDS,
    entryAt,
    entryAttr,
    entryBranch,
    entryLines,
    entryRef,
    insertEntry,
    moveEntry,
    newEntry,
    NOTHING,
    removeBranch,
    removeEntry,
    setEntryAttr,
    setEntryRef,
    shares,
    TreasureFile,
    treasureProblems,
    type Chain,
    type EntryPath,
    type TreasureList,
    type TreasureProblem,
  } from "./treasurefile";

  let {
    text,
    index,
    path,
    readonly = false,
    onchange,
  }: {
    text: string;
    index: ArchIndex | null;
    /** The file's path (`arch/…`), to link the lists it names. */
    path?: string;
    readonly?: boolean;
    onchange?: (text: string) => void;
  } = $props();

  let file = $state.raw<TreasureFile | null>(null);
  let parseError = $state<string | null>(null);
  let error = $state<string | null>(null);
  const uid = `trs-${Math.random().toString(36).slice(2, 8)}`;

  const outside = new OutsideText({
    parse: (t) => {
      file = TreasureFile.parse(t);
      parseError = null;
    },
    onError: (e) => {
      file = null;
      parseError = (e as Error).message;
    },
    onchange: () => onchange,
  });
  $effect(() => outside.sync(text));

  const mount = $derived(path?.split("/")[0] ?? "arch");
  const lists = $derived(file?.lists() ?? []);
  const problems = $derived(file ? treasureProblems(file, index, path) : []);

  /** The list shown, by name; the first one when none is chosen. */
  let chosen = $state<string | null>(null);
  const current = $derived(
    lists.find((l) => l.list.name === chosen) ?? lists[0] ?? null,
  );
  let filter = $state("");
  const shownLists = $derived(
    filter.trim()
      ? lists.filter((l) =>
          l.list.name.toLowerCase().includes(filter.trim().toLowerCase()),
        )
      : lists,
  );

  const allArches = $derived(index ? new Set(Object.keys(index.arches)) : null);
  const ownLists = $derived(lists.map((l) => l.list.name));
  const allLists = $derived(
    index?.treasures
      ? new Set([...Object.keys(index.treasures), ...ownLists, NOTHING])
      : null,
  );
  /** Arches this file already uses, offered first. */
  const usedArches = $derived.by(() => {
    const seen = new Set<string>();
    const walk = (c: Chain) => {
      for (const e of c.entries) {
        const r = entryRef(e);
        if (r?.kind === "arch" && r.name) seen.add(r.name);
        for (const w of ["yes", "no"] as const) {
          const b = entryBranch(e, w);
          if (b) walk(b);
        }
      }
    };
    for (const l of lists) walk(l.list.chain);
    return [...seen].sort();
  });

  /** What uses the list shown: other lists, and arches' `randomitems`. */
  const usedBy = $derived.by(() => {
    const name = current?.list.name;
    if (!name) return { lists: [] as string[], arches: [] as string[] };
    const fromIndex = Object.entries(index?.treasures ?? {})
      .filter(([n, t]) => !ownLists.includes(n) && t.lists?.includes(name))
      .map(([n]) => n);
    const own = lists
      .filter((l) => l.list.name !== name && usesList(l.list.chain, name))
      .map((l) => l.list.name);
    const arches = Object.entries(index?.arches ?? {})
      .filter(([, a]) => a.randomitems === name)
      .map(([n]) => n)
      .sort();
    return { lists: [...own, ...fromIndex.sort()], arches };
  });

  function usesList(c: Chain, name: string): boolean {
    return c.entries.some((e) => {
      const r = entryRef(e);
      if (r?.kind === "list" && r.name === name) return true;
      return (["yes", "no"] as const).some((w) => {
        const b = entryBranch(e, w);
        return b ? usesList(b, name) : false;
      });
    });
  }

  function emit(next: TreasureFile) {
    file = next;
    error = null;
    outside.emit(next.toText());
  }

  /** Changes the list at `at` in place (on a copy) and emits the file. */
  function change(at: number, edit: (l: TreasureList) => void) {
    if (!file || readonly) return;
    try {
      emit(file.update(at, edit));
    } catch (e) {
      error = (e as Error).message;
    }
  }

  const NAME = /^\S+$/;
  /** The entry's label, for screen readers and tests: "entry 2, no 1". */
  const label = (p: EntryPath) =>
    "entry " +
    p.map((x) => (typeof x === "number" ? `${x + 1}` : `, ${x} `)).join("");
  /** Where a chain is, for the labels of its add fields. */
  const whereOf = (cp: EntryPath) =>
    cp.length
      ? `the ${cp.at(-1)} branch of ${label(cp.slice(0, -1))}`
      : "the list";
  const idOf = (at: number, p: EntryPath, what: string) =>
    `${uid}-${at}-${p.join("_")}-${what}`;
  const problemsAt = (at: number, p: EntryPath | null) =>
    problems.filter(
      (q) =>
        q.at === at &&
        (p === null
          ? q.path === null
          : q.path !== null && q.path.join() === p.join()),
    );
  const percent = (x: number) =>
    x >= 0.995
      ? "100 %"
      : x < 0.001 && x > 0
        ? "<0.1 %"
        : `${+(x * 100).toFixed(1)} %`;

  function setField(at: number, p: EntryPath, key: string, raw: string) {
    const v = raw.trim();
    const field = ENTRY_FIELDS.find((f) => f.key === key);
    if (v !== "" && field?.number && !/^-?\d+$/.test(v)) {
      error = `${field.label} must be a whole number.`;
      return;
    }
    if (v !== "" && !field?.number && /\s/.test(v) && key === "artifact") {
      error = "An artifact name has no spaces.";
      return;
    }
    change(at, (l) =>
      setEntryAttr(
        entryAt(l, p),
        key,
        v === "" ? null : v,
        depthOf(p.slice(0, -1)),
        file!.newline,
      ),
    );
  }

  function setRef(
    at: number,
    p: EntryPath,
    kind: "arch" | "list",
    name: string | null,
  ) {
    const n = (name ?? "").trim();
    if (!n) {
      error = `An entry needs an ${kind}; remove the entry instead.`;
      return;
    }
    if (!NAME.test(n)) {
      error = "A name has no spaces.";
      return;
    }
    change(at, (l) =>
      setEntryRef(
        entryAt(l, p),
        kind,
        n,
        depthOf(p.slice(0, -1)),
        file!.newline,
      ),
    );
  }

  function setKind(at: number, p: EntryPath, kind: "arch" | "list") {
    if (!file) return;
    const l = file.items[at] as TreasureList;
    const ref = entryRef(entryAt(l, p));
    if (ref?.kind === kind) return;
    // Keep the name only if it means something as the other kind.
    const keep =
      ref?.name &&
      (kind === "arch" ? allArches?.has(ref.name) : allLists?.has(ref.name));
    const name = keep
      ? ref!.name
      : kind === "list"
        ? NOTHING
        : (usedArches[0] ?? "");
    if (!name) {
      error = "Type the arch's name in the field next to it.";
    }
    change(at, (l) =>
      setEntryRef(
        entryAt(l, p),
        kind,
        name,
        depthOf(p.slice(0, -1)),
        file!.newline,
      ),
    );
  }

  /** The entry being added to each chain, by chain path. */
  let adding = $state<Record<string, { kind: "arch" | "list"; name: string }>>(
    {},
  );
  const addKey = (at: number, cp: EntryPath) => `${at}:${cp.join("_")}`;

  function addEntry(at: number, cp: EntryPath) {
    const k = addKey(at, cp);
    const a = adding[k] ?? { kind: "arch", name: "" };
    const name = a.name.trim();
    if (!NAME.test(name)) {
      error = name ? "A name has no spaces." : `Type the ${a.kind}'s name.`;
      return;
    }
    change(at, (l) => {
      const c = chainAt(l, cp);
      insertEntry(
        c,
        c.entries.length,
        newEntry(a.kind, name, depthOf(cp), file!.newline),
        depthOf(cp),
        file!.newline,
      );
    });
    adding = { ...adding, [k]: { kind: a.kind, name: "" } };
  }

  async function refocus(...labels: string[]) {
    await tick();
    for (const l of labels) {
      const el = shownElement(`[aria-label="${CSS.escape(l)}"]`);
      if (el && !(el as HTMLButtonElement).disabled) return el.focus();
    }
  }

  function move(at: number, p: EntryPath, by: number) {
    const i = p.at(-1) as number;
    const cp = p.slice(0, -1);
    change(at, (l) => moveEntry(chainAt(l, cp), i, i + by));
    const q = [...cp, i + by];
    const dir = by < 0 ? "up" : "down";
    void refocus(
      `Move ${label(q)} ${dir}`,
      `Move ${label(q)} ${dir === "up" ? "down" : "up"}`,
    );
  }

  function remove(at: number, p: EntryPath) {
    const i = p.at(-1) as number;
    const cp = p.slice(0, -1);
    change(at, (l) => removeEntry(chainAt(l, cp), i));
    void refocus(
      `Remove ${label(p)}`,
      `Remove ${label([...cp, i - 1])}`,
      `New entry in ${whereOf(cp)}`,
    );
  }

  function branch(at: number, p: EntryPath, which: "yes" | "no") {
    const name = usedArches[0];
    const depth = depthOf(p.slice(0, -1));
    change(at, (l) =>
      addBranch(
        entryAt(l, p),
        which,
        newEntry(
          name ? "arch" : "list",
          name ?? NOTHING,
          depth + 1,
          file!.newline,
        ),
        depth,
        file!.newline,
      ),
    );
  }

  function unbranch(at: number, p: EntryPath, which: "yes" | "no") {
    change(at, (l) => removeBranch(entryAt(l, p), which));
  }

  function renameList(at: number, raw: string) {
    const name = raw.trim();
    const old = (file?.items[at] as TreasureList | undefined)?.name;
    if (!file || name === old) return;
    if (!NAME.test(name)) {
      error = "A list name has no spaces.";
      return;
    }
    if (ownLists.includes(name)) {
      error = `This file already has the list ${name}.`;
      return;
    }
    emit(file.rename(at, name));
    chosen = name;
  }

  function setListKind(at: number, kind: TreasureList["kind"]) {
    if (file && !readonly) emit(file.setKind(at, kind));
  }

  function removeList(at: number) {
    if (!file || readonly) return;
    const k = lists.findIndex((l) => l.at === at);
    emit(file.remove(at));
    chosen = (lists[k + 1] ?? lists[k - 1])?.list.name ?? null;
  }

  let newList = $state("");
  let newKind = $state<TreasureList["kind"]>("treasure");
  function addList() {
    const name = newList.trim();
    if (!file || readonly) return;
    if (!NAME.test(name)) {
      error = name ? "A list name has no spaces." : "Type the list's name.";
      return;
    }
    if (ownLists.includes(name)) {
      error = `This file already has the list ${name}.`;
      return;
    }
    emit(file.add(newKind, name));
    chosen = name;
    newList = "";
    void refocus("New entry in the list");
  }

  /** The face of an arch, for its picture. */
  const faceOf = (arch: string | undefined) => {
    const a = arch ? index?.arches[arch] : undefined;
    return (
      a?.face ?? (a?.animation ? index?.animations[a.animation] : undefined)
    );
  };

  function listHref(name: string): string | null {
    const t = index?.treasures?.[name];
    return t ? `#file=${encodeURIComponent(`${mount}/${t.file}`)}` : null;
  }

  const listProblems = (at: number) =>
    problems.filter((p) => p.at === at).length;
  const levelOf = (ps: TreasureProblem[]) =>
    ps.some((p) => p.level === "error") ? "error" : "warn";
</script>

{#snippet go(name: string)}
  {#if ownLists.includes(name)}
    <button
      class="link"
      title="Show this list"
      aria-label={`Show the list ${name}`}
      onclick={() => (chosen = name)}
    >
      {name}
    </button>
  {:else if listHref(name)}
    <a href={listHref(name)} title={`In ${index?.treasures?.[name]?.file}`}>
      {name}
    </a>
  {:else}
    <code>{name}</code>
  {/if}
{/snippet}

{#snippet chainView(at: number, chain: Chain, cp: EntryPath, one: boolean)}
  {const sh = $derived(shares(chain, one))}
  <ol class="chain">
    {#each chain.entries as e, i (i)}
      {const p = $derived([...cp, i])}
      {const ref = $derived(entryRef(e))}
      {const own = $derived(problemsAt(at, p))}
      {const extra = $derived(
        entryLines(e).filter(
          ([k]) =>
            k !== "arch" &&
            k !== "list" &&
            !["chance", "magic", "nrof"].includes(k),
        ),
      )}
      <li class="entry" aria-label={label(p)}>
        <div class="row">
          {#if ref?.kind === "arch"}
            <FacePreview
              face={faceOf(ref.name)}
              {index}
              size={32}
              fit
              caption={false}
            />
          {:else}
            <span class="listmark" aria-hidden="true">
              {ref?.name === NOTHING ? "∅" : "☰"}
            </span>
          {/if}
          <select
            {@attach settle}
            aria-label={`What ${label(p)} makes`}
            value={ref?.kind ?? "arch"}
            disabled={readonly}
            onchange={(ev) =>
              setKind(at, p, ev.currentTarget.value as "arch" | "list")}
          >
            <option value="arch">arch</option>
            <option value="list">list</option>
          </select>
          <span class="pick">
            {#if ref?.kind === "list"}
              <ChoiceField
                id={idOf(at, p, "list")}
                value={ref.name}
                near={[...ownLists, NOTHING]}
                nearLabel="In this file"
                all={allLists}
                what="treasure list"
                {index}
                {readonly}
                onchange={(v) => setRef(at, p, "list", v)}
              />
            {:else}
              <ChoiceField
                id={idOf(at, p, "arch")}
                value={ref?.name}
                near={usedArches}
                nearLabel="In this file"
                all={allArches}
                what="arch"
                {index}
                {readonly}
                onchange={(v) => setRef(at, p, "arch", v)}
              />
            {/if}
          </span>
          {#if ref?.kind === "list" && ref.name && ref.name !== NOTHING}
            <span class="small">→ {@render go(ref.name)}</span>
          {/if}
        </div>
        <div class="row nums">
          {#each ENTRY_FIELDS.filter( (f) => ["chance", "magic", "nrof"].includes(f.key) ) as f (f.key)}
            <label class="num-field" title={f.about}>
              <span class="label">{f.label}</span>
              <input
                class="num"
                inputmode="numeric"
                value={entryAttr(e, f.key) ?? ""}
                placeholder={f.key === "chance" ? "100" : ""}
                aria-label={`${f.label} of ${label(p)}`}
                {readonly}
                onchange={(ev) =>
                  setField(at, p, f.key, ev.currentTarget.value)}
              />
            </label>
          {/each}
          <span
            class="share small"
            title={one
              ? "Its share of the list: one entry is picked, by these weights"
              : "The chance it is made"}
          >
            {percent(sh[i] ?? 0)}{one ? " of the list" : ""}
          </span>
          {#if !readonly}
            <span class="actions">
              <button
                class="glyph"
                title="Up"
                aria-label={`Move ${label(p)} up`}
                disabled={i === 0}
                onclick={() => move(at, p, -1)}
              >
                ↑
              </button>
              <button
                class="glyph"
                title="Down"
                aria-label={`Move ${label(p)} down`}
                disabled={i === chain.entries.length - 1}
                onclick={() => move(at, p, 1)}
              >
                ↓
              </button>
              <button
                class="glyph"
                title="Remove"
                aria-label={`Remove ${label(p)}`}
                onclick={() => remove(at, p)}
              >
                ✕
              </button>
            </span>
          {/if}
        </div>
        <details class="more" open={extra.length > 0 || undefined}>
          <summary class="small muted">
            More{extra.length
              ? `: ${extra.map(([k, v]) => `${k} ${v}`).join(", ")}`
              : ""}
          </summary>
          {#each ENTRY_FIELDS.filter((f) => !["chance", "magic", "nrof"].includes(f.key)) as f (f.key)}
            <label class="field" title={f.about}>
              <span class="label">{f.label}</span>
              <input
                class={f.number ? "num" : "text"}
                inputmode={f.number ? "numeric" : undefined}
                value={entryAttr(e, f.key) ?? ""}
                aria-label={`${f.label} of ${label(p)}`}
                {readonly}
                onchange={(ev) =>
                  setField(at, p, f.key, ev.currentTarget.value)}
              />
            </label>
          {/each}
        </details>
        {#each own as q, k (k)}
          <p class={q.level === "error" ? "error small" : "warn small"}>
            {q.message}
          </p>
        {/each}
        {#each ["yes", "no"] as const as which (which)}
          {const b = $derived(entryBranch(e, which))}
          {#if b}
            <div class="branch">
              <span class="small muted branch-head">
                {which === "yes" ? "If it was made:" : "If it was not made:"}
                {#if !readonly}
                  <button
                    class="glyph"
                    title={`Remove the ${which} branch`}
                    aria-label={`Remove the ${which} branch of ${label(p)}`}
                    onclick={() => unbranch(at, p, which)}
                  >
                    ✕
                  </button>
                {/if}
              </span>
              {@render chainView(at, b, [...p, which], false)}
            </div>
          {/if}
        {/each}
        {#if !readonly && (!entryBranch(e, "yes") || !entryBranch(e, "no"))}
          <span class="small">
            {#if !entryBranch(e, "yes")}
              <button
                class="minor"
                title="Things made only when this entry is"
                onclick={() => branch(at, p, "yes")}
                aria-label={`Add a yes branch to ${label(p)}`}
              >
                + if made
              </button>
            {/if}
            {#if !entryBranch(e, "no")}
              <button
                class="minor"
                title="Things made only when this entry is not"
                onclick={() => branch(at, p, "no")}
                aria-label={`Add a no branch to ${label(p)}`}
              >
                + if not made
              </button>
            {/if}
          </span>
        {/if}
      </li>
    {/each}
  </ol>
  {#if !readonly}
    {const k = $derived(addKey(at, cp))}
    {const a = $derived(adding[k] ?? { kind: "arch" as const, name: "" })}
    {const where = $derived(whereOf(cp))}
    <div class="add">
      <select
        aria-label={`Kind of new entry in ${where}`}
        value={a.kind}
        onchange={(ev) =>
          (adding = {
            ...adding,
            [k]: { ...a, kind: ev.currentTarget.value as "arch" | "list" },
          })}
      >
        <option value="arch">arch</option>
        <option value="list">list</option>
      </select>
      <input
        list={a.kind === "arch" ? `${uid}-arches` : `${uid}-lists`}
        placeholder={a.kind === "arch" ? "arch name" : "list name"}
        aria-label={`New entry in ${where}`}
        value={a.name}
        oninput={(ev) =>
          (adding = { ...adding, [k]: { ...a, name: ev.currentTarget.value } })}
        onkeydown={(ev) => ev.key === "Enter" && addEntry(at, cp)}
      />
      <button onclick={() => addEntry(at, cp)} disabled={!a.name.trim()}>
        Add entry
      </button>
    </div>
  {/if}
{/snippet}

<datalist id={`${uid}-arches`}>
  {#each usedArches as a (a)}<option value={a}></option>{/each}
  {#each Object.keys(index?.arches ?? {}).filter((a) => !usedArches.includes(a)) as a (a)}<option
      value={a}
    ></option>{/each}
</datalist>
<datalist id={`${uid}-lists`}>
  {#each [...(allLists ?? new Set( [...ownLists, NOTHING] ))].sort() as l (l)}<option
      value={l}
    ></option>{/each}
</datalist>

{#if parseError}
  <p class="error">
    This treasure file does not parse ({parseError}); use the Text tab.
  </p>
{:else if file}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <div class={["layout", { single: lists.length < 2 && readonly }]}>
    {#if lists.length > 1 || !readonly}
      <nav class="lists" aria-label="Treasure lists">
        <h3>Lists <span class="muted small">({lists.length})</span></h3>
        {#if lists.length > 10}
          <input
            type="search"
            placeholder="Find a list"
            aria-label="Find a list"
            bind:value={filter}
          />
        {/if}
        <ul>
          {#each shownLists as { at, list } (at)}
            {const n = $derived(listProblems(at))}
            <li>
              <button
                aria-current={current?.at === at ? "true" : undefined}
                onclick={() => (chosen = list.name)}
              >
                <span class="lname">{list.name}</span>
                {#if list.kind === "treasureone"}<span
                    class="small muted"
                    title="One entry is picked"
                  >
                    one
                  </span>{/if}
                {#if n}<span
                    class={levelOf(problems.filter((p) => p.at === at))}
                    title={`${n} problem${n === 1 ? "" : "s"}`}
                  >
                    ⚠ {n}
                  </span>{/if}
              </button>
            </li>
          {/each}
        </ul>
        {#if !readonly}
          <div class="add column">
            <input
              placeholder="new list name"
              aria-label="New list name"
              bind:value={newList}
              onkeydown={(e) => e.key === "Enter" && addList()}
            />
            <span class="add">
              <select aria-label="Kind of new list" bind:value={newKind}>
                <option value="treasure">every entry</option>
                <option value="treasureone">one entry</option>
              </select>
              <button onclick={addList} disabled={!newList.trim()}>
                Add list
              </button>
            </span>
          </div>
        {/if}
      </nav>
    {/if}

    {#if current}
      {const { at, list } = $derived(current)}
      <section class="list" aria-label={`The list ${list.name}`}>
        <div class="head">
          <label class="name">
            <span class="label">List</span>
            <input
              value={list.name}
              {readonly}
              aria-label="List name"
              onchange={(e) => renameList(at, e.currentTarget.value)}
            />
          </label>
          <select
            {@attach settle}
            aria-label="Kind of list"
            value={list.kind}
            disabled={readonly}
            onchange={(e) =>
              setListKind(at, e.currentTarget.value as TreasureList["kind"])}
          >
            <option value="treasure">treasure: every entry is rolled</option>
            <option value="treasureone">
              treasureone: one entry is picked
            </option>
          </select>
          {#if !readonly}
            <button
              class="glyph"
              title="Remove this list"
              aria-label={`Remove the list ${list.name}`}
              onclick={() => removeList(at)}
            >
              ✕
            </button>
          {/if}
        </div>
        {#each problemsAt(at, null) as q, k (k)}
          <p class={q.level === "error" ? "error small" : "warn small"}>
            {q.message}
          </p>
        {/each}
        {@render chainView(at, list.chain, [], list.kind === "treasureone")}
        <div class="small used">
          <span class="muted">Used by:</span>
          {#if usedBy.lists.length + usedBy.arches.length === 0}
            <span class="muted">
              nothing {index?.treasures ? "in the arch repository" : "known"}.
            </span>
          {:else}
            {#each usedBy.lists as n (n)}{@render go(n)}{" "}{/each}
            {#if usedBy.arches.length}
              <span title={usedBy.arches.join(", ")}>
                {usedBy.arches.length === 1
                  ? `the arch ${usedBy.arches[0]}`
                  : `${usedBy.arches.length} arches (${usedBy.arches
                      .slice(0, 5)
                      .join(", ")}${usedBy.arches.length > 5 ? ", …" : ""})`}
              </span>
            {/if}
          {/if}
        </div>
      </section>
    {:else}
      <p class="muted">This file has no treasure lists yet.</p>
    {/if}
  </div>
{/if}

<style>
  h3 {
    margin: 0 0 4px;
    font-size: 15px;
  }
  .layout {
    display: grid;
    grid-template-columns: minmax(160px, 220px) 1fr;
    gap: 16px;
    align-items: start;
  }
  .layout.single {
    grid-template-columns: 1fr;
  }
  .lists ul {
    list-style: none;
    margin: 4px 0;
    padding: 0;
    max-height: 60vh;
    overflow: auto;
  }
  .lists li button {
    display: flex;
    gap: 6px;
    align-items: baseline;
    width: 100%;
    text-align: left;
    border: 0;
    background: none;
    padding: 3px 6px;
    border-radius: 4px;
    cursor: pointer;
    color: inherit;
  }
  .lists li button:hover {
    background: var(--border);
  }
  .lists li button[aria-current="true"] {
    background: var(--accent);
    color: var(--on-accent);
  }
  .lname {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    font-family: var(--font-mono);
    /* Room below the baseline, or overflow cuts off underscores. */
    line-height: 1.4;
  }
  .head {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
    margin-bottom: 8px;
  }
  .name {
    display: flex;
    gap: 8px;
    align-items: center;
  }
  .name input {
    font-family: var(--font-mono);
  }
  .chain {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .entry {
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 6px 8px;
  }
  .row {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
  }
  .row.nums {
    margin-top: 4px;
  }
  .pick {
    flex: 1;
    min-width: 200px;
  }
  .listmark {
    width: 32px;
    text-align: center;
    font-size: 18px;
    color: var(--muted);
  }
  .num-field,
  .field {
    display: inline-flex;
    gap: 4px;
    align-items: center;
  }
  .field {
    display: flex;
    margin: 2px 0;
  }
  .label {
    font-size: 12px;
    color: var(--muted);
  }
  .field .label {
    width: 140px;
  }
  .share {
    color: var(--muted);
    min-width: 8em;
  }
  .actions {
    margin-left: auto;
    display: flex;
    gap: 2px;
  }
  .more summary {
    cursor: pointer;
    margin-top: 2px;
  }
  .branch {
    margin: 6px 0 2px 20px;
    padding-left: 8px;
    border-left: 2px solid var(--border);
  }
  .branch-head {
    display: block;
    margin-bottom: 4px;
  }
  .used {
    margin-top: 12px;
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
    align-items: baseline;
  }
  input:not([type="checkbox"]),
  select {
    padding: 2px 4px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: inherit;
    font: inherit;
    min-width: 0;
  }
  .num {
    width: 4.5em;
  }
  .text {
    width: 16em;
  }
  .add {
    display: flex;
    gap: 6px;
    align-items: center;
    margin: 6px 0;
  }
  .add.column {
    flex-direction: column;
    align-items: stretch;
  }
  .link {
    border: 0;
    background: none;
    cursor: pointer;
    color: var(--accent);
    padding: 0 3px;
  }
  .link:disabled {
    color: var(--muted);
    cursor: default;
  }
  .muted {
    color: var(--muted);
  }
  .warn {
    color: #b9770e;
  }
  .small {
    font-size: 12px;
  }
  .error {
    color: #c0392b;
  }
  p.error,
  p.warn {
    margin: 2px 0;
  }
</style>
