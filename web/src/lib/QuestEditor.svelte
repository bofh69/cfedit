<script lang="ts">
  import { OutsideText } from "./outsidetext";
  import { shownElement } from "./keys";
  // A `.quests` file: its quests in a list, and the chosen quest as a form
  // with its title, face, parent and description, and its steps in order,
  // each with its description, whether it finishes the quest and its
  // `setwhen` conditions. Under each step: the dialogues, maps, quests and
  // scripts that move the player to it or check for it.
  import { tick } from "svelte";
  import FacePreview from "./FacePreview.svelte";
  import {
    faceIndex,
    questIndex,
    questRefs,
    type ArchIndex,
    type QuestInfo,
    type QuestRef,
  } from "./api";
  import { formatRoute } from "./route";
  import {
    finishes,
    insertStep,
    moveStep,
    newStep,
    nextStepNumber,
    QUEST_FIELDS,
    questField,
    QuestFile,
    questProblems,
    questText,
    removeStep,
    setFinishes,
    setQuestField,
    setQuestText,
    setSetwhen,
    setStepNumber,
    setStepText,
    setwhenOf,
    stepsOf,
    stepText,
    type QuestDef,
    type QuestProblem,
  } from "./questfile";

  let {
    text,
    path,
    index = null,
    readonly = false,
    onchange,
  }: {
    text: string;
    /** The file's path (`maps/…`), to tell its quests from others. */
    path?: string;
    index?: ArchIndex | null;
    readonly?: boolean;
    onchange?: (text: string) => void;
  } = $props();

  let file = $state.raw<QuestFile | null>(null);
  let parseError = $state<string | null>(null);
  let error = $state<string | null>(null);
  let quests = $state.raw<Record<string, QuestInfo> | null>(null);
  let refs = $state.raw<Record<string, QuestRef[]> | null>(null);
  let faces = $state.raw<Set<string> | null>(null);
  void questIndex().then((q) => (quests = q));
  void questRefs().then((r) => (refs = r));
  void faceIndex().then(
    (f) => (faces = f ? new Set(Object.keys(f.faces)) : null),
  );
  const uid = `quests-${Math.random().toString(36).slice(2, 8)}`;

  const outside = new OutsideText({
    parse: (t) => {
      file = QuestFile.parse(t);
      parseError = null;
    },
    onError: (e) => {
      file = null;
      parseError = (e as Error).message;
    },
    onchange: () => onchange,
  });
  $effect(() => outside.sync(text));

  const list = $derived(file?.quests() ?? []);
  const problems = $derived(
    file ? questProblems(file, quests, faces, path) : [],
  );
  const fileProblems = $derived(problems.filter((p) => p.at === null));
  const questNames = $derived(
    [
      ...new Set([
        ...list.map((q) => q.quest.name),
        ...Object.keys(quests ?? {}),
      ]),
    ].sort(),
  );

  const faceNames = $derived(faces ? [...faces].sort() : []);

  let filter = $state("");
  const shown = $derived(
    filter.trim()
      ? list.filter(({ quest }) =>
          `${quest.name} ${questField(quest, "title") ?? ""}`
            .toLowerCase()
            .includes(filter.trim().toLowerCase()),
        )
      : list,
  );
  /** The chosen quest, by its position in the file's items. */
  let chosen = $state<number | null>(null);
  const current = $derived(
    list.find((q) => q.at === chosen) ?? list[0] ?? null,
  );

  function emit(next: QuestFile) {
    file = next;
    error = null;
    outside.emit(next.toText());
  }

  function attempt(make: () => QuestFile) {
    if (!file || readonly) return;
    try {
      emit(make());
    } catch (e) {
      error = (e as Error).message;
    }
  }

  function update(at: number, change: (q: QuestDef) => void) {
    attempt(() => file!.update(at, change));
  }

  const nl = () => file?.newline ?? "\n";

  async function refocus(...labels: string[]) {
    await tick();
    for (const l of labels) {
      const el = shownElement(`[aria-label="${CSS.escape(l)}"]`);
      if (el && !(el as HTMLButtonElement).disabled) return el.focus();
    }
  }

  let newName = $state("");
  let newTitle = $state("");
  function addQuest() {
    const name = newName.trim();
    if (!name) return;
    attempt(() => file!.add(name, newTitle.trim() || name));
    const added = file?.quests().at(-1);
    if (added?.quest.name === name) {
      chosen = added.at;
      newName = "";
      newTitle = "";
      void refocus("Quest name");
    }
  }

  function removeQuest(at: number) {
    attempt(() => file!.remove(at));
    chosen = null;
    void refocus("Find a quest");
  }

  function addStep(at: number, k: number) {
    const q = list.find((x) => x.at === at)?.quest;
    if (!q) return;
    const steps = stepsOf(q);
    const before = steps[k - 1]?.number;
    const n = nextStepNumber(
      q,
      k === steps.length
        ? undefined
        : Number.isFinite(before)
          ? before
          : undefined,
    );
    update(at, (x) => insertStep(x, k, newStep(n, "", nl())));
    void refocus(`Description of step ${k + 1}`);
  }

  // ── References ────────────────────────────────────────────────────

  /** What refers to the quest, sorted to its steps and the rest. */
  function refsOf(q: QuestDef) {
    const numbers = new Set(stepsOf(q).map((s) => s.number));
    const sets = new Map<number, QuestRef[]>();
    const reads = new Map<number, QuestRef[]>();
    const other: QuestRef[] = [];
    const push = (m: Map<number, QuestRef[]>, n: number, r: QuestRef) =>
      m.set(n, [...(m.get(n) ?? []), r]);
    for (const r of refs?.[q.name] ?? []) {
      let placed = false;
      for (const n of r.sets ?? [])
        if (numbers.has(n)) {
          push(sets, n, r);
          placed = true;
        }
      for (const range of r.reads ?? []) {
        // At the step the range starts from, else the one it ends at.
        const n = numbers.has(range.from)
          ? range.from
          : range.to !== null && numbers.has(range.to)
            ? range.to
            : null;
        if (n !== null && !reads.get(n)?.includes(r)) {
          push(reads, n, r);
          placed = true;
        }
      }
      if (!placed) other.push(r);
    }
    return { sets, reads, other };
  }
  const found = $derived(current ? refsOf(current.quest) : null);

  function refHref(r: QuestRef): string {
    const m = r.kind === "map" ? /^(\d+), (\d+)$/.exec(r.at ?? "") : null;
    return formatRoute(
      m
        ? { kind: "file", path: r.file, tile: { x: +m[1]!, y: +m[2]! } }
        : { kind: "file", path: r.file },
    );
  }
  const KIND_LABEL: Record<QuestRef["kind"], string> = {
    dialogue: "dialogue",
    map: "map",
    quest: "quest",
    script: "script",
  };

  const problemsOf = (at: number, step: number | null) =>
    problems.filter((p) => p.at === at && p.step === step);
  const cls = (p: QuestProblem) => (p.level === "error" ? "error" : "warn");
  const fileHref = (p: string) => formatRoute({ kind: "file", path: p });
  const rows = (s: string) =>
    Math.min(
      12,
      Math.max(2, Math.ceil(s.length / 90) + (s.match(/\n/g)?.length ?? 0) + 1),
    );

  /** The parts of a `setwhen` line: the quest and its state. */
  function splitCondition(line: string): [string, string] {
    const m = /^(\S*)\s*(.*)$/.exec(line.trim())!;
    return [m[1]!, m[2]!];
  }
  function setCondition(
    at: number,
    k: number,
    c: number,
    quest: string,
    state: string,
  ) {
    update(at, (q) => {
      const s = stepsOf(q)[k]!;
      const lines = setwhenOf(s);
      lines[c] = `${quest.trim()} ${state.trim()}`.trim();
      setSetwhen(s, lines, nl());
    });
  }
</script>

<datalist id={`${uid}-quests`}>
  {#each questNames as q (q)}<option value={q}>
      {quests?.[q]?.title}
    </option>{/each}
</datalist>
{#if faceNames.length}
  <datalist id={`${uid}-faces`}>
    {#each faceNames as f (f)}<option value={f}></option>{/each}
  </datalist>
{/if}

{#snippet refList(items: QuestRef[], label: string)}
  <ul class="refs" aria-label={label}>
    {#each items as r, k (k)}
      <li>
        <span class="badge">{KIND_LABEL[r.kind]}</span>
        <a href={refHref(r)} title={r.file}>
          {r.file.replace(/^maps\//, "")}{#if r.at}, {r.kind === "map"
              ? `tile ${r.at}`
              : r.at}{/if}
        </a>:
        <span>{r.what}</span>
      </li>
    {/each}
  </ul>
{/snippet}

{#if parseError}
  <p class="error">
    The server would not read this file as it is ({parseError}); fix it in the
    Text tab.
  </p>
{:else if file}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#each fileProblems as p, k (k)}<p class={cls(p)}>{p.message}</p>{/each}
  <div class="layout">
    <nav class="side" aria-label="Quests in this file">
      <input
        type="search"
        bind:value={filter}
        placeholder="Find a quest"
        aria-label="Find a quest"
      />
      <ul class="questlist">
        {#each shown as { at, quest } (at)}
          {const bad = $derived(problems.filter((p) => p.at === at))}
          <li>
            <button
              class={["pick", { current: current?.at === at }]}
              aria-current={current?.at === at ? "true" : undefined}
              onclick={() => (chosen = at)}
            >
              <span class="qtitle">
                {questField(quest, "title") || quest.name}
              </span>
              <span class="small muted">{quest.name}</span>
              {#if bad.some((p) => p.level === "error")}<span
                  class="error small"
                  title={bad.map((p) => p.message).join("\n")}
                >
                  ●
                </span>{:else if bad.length}<span
                  class="warn small"
                  title={bad.map((p) => p.message).join("\n")}
                >
                  ●
                </span>{/if}
            </button>
          </li>
        {/each}
      </ul>
      {#if !readonly}
        <form
          class="add"
          onsubmit={(e) => {
            e.preventDefault();
            addQuest();
          }}
        >
          <input
            bind:value={newName}
            placeholder="new quest, e.g. scorn/Lost"
            aria-label="New quest name"
          />
          <input
            bind:value={newTitle}
            placeholder="its title"
            aria-label="New quest title"
          />
          <button type="submit" disabled={!newName.trim()}>Add a quest</button>
        </form>
      {/if}
    </nav>

    {#if current}
      {const { at, quest } = $derived(current)}
      {const steps = $derived(stepsOf(quest))}
      {const face = $derived(questField(quest, "face"))}
      {const parent = $derived(questField(quest, "parent"))}
      <section class="quest" aria-label={`Quest ${quest.name}`}>
        <div class="head">
          <FacePreview
            face={face ?? "quest_generic.111"}
            {index}
            size={32}
            caption={false}
          />
          <label class="field grow">
            <span
              class="label"
              title="The internal name, unique in the game; dialogues and maps use it."
            >
              Name
            </span>
            <input
              value={quest.name}
              aria-label="Quest name"
              {readonly}
              onchange={(e) =>
                attempt(() => file!.rename(at, e.currentTarget.value.trim()))}
            />
          </label>
          {#if !readonly}
            <button
              class="glyph"
              title="Remove this quest"
              aria-label={`Remove quest ${quest.name}`}
              onclick={() => removeQuest(at)}
            >
              ✕
            </button>
          {/if}
        </div>
        {#each problemsOf(at, null) as p, k (k)}<p class={`${cls(p)} small`}>
            {p.message}
          </p>{/each}
        <div class="fields">
          {#each QUEST_FIELDS as f (f.key)}
            {const v = $derived(questField(quest, f.key))}
            {#if f.number}
              <label class="check" title={f.about}>
                <input
                  type="checkbox"
                  checked={v !== undefined && v !== "0"}
                  disabled={readonly}
                  aria-label={f.label}
                  onchange={(e) =>
                    update(at, (q) =>
                      setQuestField(
                        q,
                        f.key,
                        e.currentTarget.checked ? "1" : null,
                        nl(),
                      ),
                    )}
                />
                {f.label}
              </label>
            {:else}
              <label class="field" title={f.about}>
                <span class="label">{f.label}</span>
                <input
                  class={{ wide: f.key === "title" }}
                  value={v ?? ""}
                  aria-label={f.label}
                  placeholder={f.key === "face" ? "quest_generic.111" : ""}
                  list={f.key === "parent"
                    ? `${uid}-quests`
                    : f.key === "face"
                      ? `${uid}-faces`
                      : undefined}
                  {readonly}
                  onchange={(e) => {
                    const val = e.currentTarget.value.trim();
                    update(at, (q) =>
                      setQuestField(q, f.key, val || null, nl()),
                    );
                  }}
                />
                {#if f.key === "parent" && parent}
                  {const pq = $derived(quests?.[parent])}
                  {#if pq && pq.file !== path}<a
                      class="small"
                      href={fileHref(pq.file)}
                    >
                      {pq.title || parent}
                    </a>{/if}
                {/if}
              </label>
            {/if}
          {/each}
        </div>
        {#each ["description", "comment"] as const as kind (kind)}
          {const t = $derived(questText(quest, kind))}
          <label class="block">
            <span
              class="label"
              title={kind === "description"
                ? "What the player reads about the quest."
                : "A note for map makers; players do not see it."}
            >
              {kind === "description"
                ? "Description"
                : "Comment (not shown to players)"}
            </span>
            <textarea
              rows={rows(t ?? "")}
              value={t ?? ""}
              aria-label={kind === "description"
                ? "Quest description"
                : "Quest comment"}
              {readonly}
              onchange={(e) => {
                const v = e.currentTarget.value.replace(/\s+$/, "");
                update(at, (q) =>
                  setQuestText(
                    q,
                    kind,
                    v === "" && kind === "comment" ? null : v,
                    nl(),
                  ),
                );
              }}></textarea>
          </label>
        {/each}
        {#if found?.other.length}
          <div class="section">
            <h4>Also refers to this quest</h4>
            {@render refList(found.other, "Other references")}
          </div>
        {/if}
        {#if refs === null}
          <p class="small muted">
            What refers to the quest is not known (an older server).
          </p>
        {/if}

        <h3>
          Steps <span class="small muted">({steps.length}, in order)</span>
        </h3>
        <ol class="steps">
          {#each steps as s, k (k)}
            {const desc = $derived(stepText(s))}
            {const cond = $derived(setwhenOf(s))}
            {const setBy = $derived(found?.sets.get(s.number) ?? [])}
            {const readBy = $derived(found?.reads.get(s.number) ?? [])}
            <li class="card" aria-label={`Step ${k + 1}`}>
              <div class="head">
                <label class="field">
                  <span class="label">Step</span>
                  <input
                    class="num"
                    value={Number.isFinite(s.number) ? String(s.number) : ""}
                    aria-label={`Number of step ${k + 1}`}
                    inputmode="numeric"
                    {readonly}
                    onchange={(e) => {
                      const v = e.currentTarget.value.trim();
                      if (!/^\d+$/.test(v)) {
                        error = "A step number is a whole number.";
                        e.currentTarget.value = Number.isFinite(s.number)
                          ? String(s.number)
                          : "";
                        return;
                      }
                      update(at, (q) =>
                        setStepNumber(stepsOf(q)[k]!, Number(v), nl()),
                      );
                    }}
                  />
                </label>
                <label
                  class="check"
                  title="Reaching this step finishes the quest."
                >
                  <input
                    type="checkbox"
                    checked={finishes(s)}
                    disabled={readonly}
                    aria-label={`Step ${k + 1} finishes the quest`}
                    onchange={(e) =>
                      update(at, (q) =>
                        setFinishes(
                          stepsOf(q)[k]!,
                          e.currentTarget.checked,
                          nl(),
                        ),
                      )}
                  />
                  finishes the quest
                </label>
                {#if !readonly}
                  <span class="actions">
                    <button
                      class="glyph"
                      title="Up"
                      aria-label={`Move step ${k + 1} up`}
                      disabled={k === 0}
                      onclick={() => {
                        update(at, (q) => moveStep(q, k, -1));
                        void refocus(
                          `Move step ${k} up`,
                          `Move step ${k} down`,
                        );
                      }}
                    >
                      ↑
                    </button>
                    <button
                      class="glyph"
                      title="Down"
                      aria-label={`Move step ${k + 1} down`}
                      disabled={k === steps.length - 1}
                      onclick={() => {
                        update(at, (q) => moveStep(q, k, 1));
                        void refocus(
                          `Move step ${k + 2} down`,
                          `Move step ${k + 2} up`,
                        );
                      }}
                    >
                      ↓
                    </button>
                    <button
                      class="glyph"
                      title="Add a step after this one"
                      aria-label={`Add a step after step ${k + 1}`}
                      onclick={() => addStep(at, k + 1)}
                    >
                      +
                    </button>
                    <button
                      class="glyph"
                      title="Remove this step"
                      aria-label={`Remove step ${k + 1}`}
                      onclick={() => {
                        update(at, (q) => removeStep(q, k));
                        void refocus(
                          `Remove step ${k + 1}`,
                          `Remove step ${k}`,
                          "Add a step",
                        );
                      }}
                    >
                      ✕
                    </button>
                  </span>
                {/if}
              </div>
              {#each problemsOf(at, k) as p, j (j)}<p class={`${cls(p)} small`}>
                  {p.message}
                </p>{/each}
              <textarea
                rows={rows(desc ?? "")}
                value={desc ?? ""}
                placeholder="What the player reads in the quest log at this step"
                aria-label={`Description of step ${k + 1}`}
                {readonly}
                onchange={(e) => {
                  const v = e.currentTarget.value.replace(/\s+$/, "");
                  update(at, (q) => setStepText(stepsOf(q)[k]!, v, nl()));
                }}></textarea>
              <div class="section">
                <h4
                  title="The player is moved to this step when every condition holds (when they log in or a quest changes)."
                >
                  Reached by itself when
                  {#if !cond.length}<span class="muted small">
                      (never)
                    </span>{/if}
                </h4>
                <ul class="conds">
                  {#each cond as line, c (c)}
                    {const [cq, cs] = $derived(splitCondition(line))}
                    <li>
                      <input
                        class="wide"
                        value={cq}
                        list={`${uid}-quests`}
                        placeholder="quest"
                        aria-label={`Quest of condition ${c + 1} of step ${k + 1}`}
                        {readonly}
                        onchange={(e) =>
                          setCondition(at, k, c, e.currentTarget.value, cs)}
                      />
                      <input
                        value={cs}
                        placeholder="10, 10-20, <=10, finished"
                        title="A step (exactly it), A-B (between them), <=N (at most N, or not started), or finished"
                        aria-label={`State of condition ${c + 1} of step ${k + 1}`}
                        {readonly}
                        onchange={(e) =>
                          setCondition(at, k, c, cq, e.currentTarget.value)}
                      />
                      {#if quests?.[cq] && quests[cq]!.file !== path}<a
                          class="small"
                          href={fileHref(quests[cq]!.file)}
                        >
                          {quests[cq]!.title || cq}
                        </a>{/if}
                      {#if !readonly}
                        <button
                          class="glyph"
                          title="Remove this condition"
                          aria-label={`Remove condition ${c + 1} of step ${k + 1}`}
                          onclick={() =>
                            update(at, (q) => {
                              const st = stepsOf(q)[k]!;
                              const lines = setwhenOf(st);
                              lines.splice(c, 1);
                              setSetwhen(st, lines, nl());
                            })}
                        >
                          ✕
                        </button>
                      {/if}
                    </li>
                  {/each}
                </ul>
                {#if !readonly}
                  <button
                    class="minor small"
                    aria-label={`Add a condition to step ${k + 1}`}
                    onclick={() => {
                      update(at, (q) => {
                        const st = stepsOf(q)[k]!;
                        setSetwhen(
                          st,
                          [...setwhenOf(st), `${quest.name} finished`],
                          nl(),
                        );
                      });
                      void refocus(
                        `Quest of condition ${cond.length + 1} of step ${k + 1}`,
                      );
                    }}
                  >
                    + condition
                  </button>
                {/if}
              </div>
              {#if refs}
                <div class="section">
                  <h4>Moved here by</h4>
                  {#if setBy.length}
                    {@render refList(
                      setBy,
                      `What moves the player to step ${k + 1}`,
                    )}
                  {:else if !cond.length}
                    <p class="small muted">
                      Nothing found moves the player here (a Python script may).
                    </p>
                  {:else}
                    <p class="small muted">Only the conditions above.</p>
                  {/if}
                </div>
                {#if readBy.length}
                  <div class="section">
                    <h4>Checked by</h4>
                    {@render refList(readBy, `What checks step ${k + 1}`)}
                  </div>
                {/if}
              {/if}
            </li>
          {/each}
        </ol>
        {#if !readonly}
          <button
            onclick={() => addStep(at, steps.length)}
            aria-label="Add a step"
          >
            Add a step
          </button>
        {/if}
      </section>
    {:else}
      <p class="muted">
        There are no quests in this file{readonly ? "" : "; add one"}.
      </p>
    {/if}
  </div>
{/if}

<style>
  .layout {
    display: flex;
    gap: 12px;
    align-items: flex-start;
  }
  .side {
    width: 230px;
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 6px;
    position: sticky;
    top: 0;
  }
  .questlist {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    max-height: 60vh;
    overflow: auto;
  }
  .pick {
    width: 100%;
    text-align: left;
    border: 1px solid transparent;
    border-radius: 4px;
    background: none;
    color: inherit;
    padding: 3px 6px;
    cursor: pointer;
    display: grid;
    grid-template-columns: 1fr auto;
  }
  .pick .muted {
    grid-column: 1;
  }
  .pick.current {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 10%, transparent);
  }
  .qtitle {
    font-weight: 600;
  }
  .add {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .quest {
    flex: 1;
    min-width: 0;
  }
  .head {
    display: flex;
    gap: 8px;
    align-items: center;
    margin-bottom: 6px;
  }
  .grow {
    flex: 1;
  }
  .grow input {
    flex: 1;
  }
  .fields {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 16px;
    margin-bottom: 6px;
  }
  .field {
    display: flex;
    gap: 8px;
    align-items: center;
  }
  .check {
    display: flex;
    gap: 4px;
    align-items: center;
    font-size: 13px;
  }
  .label {
    font-size: 12px;
    color: var(--muted);
    cursor: help;
  }
  input.wide {
    width: 18em;
  }
  input.num {
    width: 5em;
  }
  .block {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin-bottom: 6px;
  }
  h3 {
    margin: 12px 0 4px;
    font-size: 14px;
  }
  h4 {
    margin: 0 0 2px;
    font-size: 12px;
    font-weight: 600;
  }
  .steps {
    list-style: none;
    margin: 0 0 8px;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .card {
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 8px 10px;
  }
  .actions {
    margin-left: auto;
    display: flex;
    gap: 2px;
  }
  .section {
    margin-top: 6px;
  }
  .conds,
  .refs {
    list-style: none;
    margin: 0 0 2px;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .conds li {
    display: flex;
    gap: 6px;
    align-items: center;
    flex-wrap: wrap;
  }
  .refs li {
    font-size: 12px;
  }
  .badge {
    font-size: 11px;
    padding: 0 6px;
    border-radius: 8px;
    background: var(--border);
  }
  textarea {
    width: 100%;
    box-sizing: border-box;
    font: inherit;
    padding: 4px 6px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: inherit;
    resize: vertical;
  }
  input:not([type="checkbox"]) {
    padding: 2px 4px;
    border: 1px solid var(--border);
    border-radius: 4px;
    background: var(--bg);
    color: inherit;
    font: inherit;
    min-width: 0;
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
  .small {
    font-size: 12px;
  }
  .warn {
    color: #b9770e;
  }
  .error {
    color: #c0392b;
  }
  p.error,
  p.warn {
    margin: 2px 0;
  }
</style>
