<script lang="ts">
  import { OutsideText } from "./outsidetext";
  // An NPC dialogue (`.msg`) as cards, one per rule, in the order the
  // server tries them: the words it answers, its conditions, what the NPC
  // says, its effects and the replies offered to the player. Quests and
  // their steps are picked from the quest index and link to their files.
  // A rule the form cannot show is edited as JSON in its card.
  import { tick } from "svelte";
  import { settle, shownElement } from "./keys";
  import {
    dialogueRefs,
    questIndex,
    type DialogueRef,
    type QuestInfo,
  } from "./api";
  import { formatRoute } from "./route";
  import DialogueTester from "./DialogueTester.svelte";
  import PaneTab from "./PaneTab.svelte";
  import {
    answers,
    asRule,
    CONDITIONS,
    DialogueFile,
    dialogueProblems,
    EFFECTS,
    includePath,
    MAX_MSG,
    REPLY_TYPES,
    ruleObject,
    type DialogueProblem,
    type Rule,
    type Step,
    type StepSpec,
  } from "./dialogue";

  let {
    text,
    path,
    readonly = false,
    onchange,
  }: {
    text: string;
    /** The file's path (`maps/…`), for included files. */
    path?: string;
    readonly?: boolean;
    onchange?: (text: string) => void;
  } = $props();

  let file = $state.raw<DialogueFile | null>(null);
  let parseError = $state<string | null>(null);
  let error = $state<string | null>(null);
  let quests = $state.raw<Record<string, QuestInfo> | null>(null);
  void questIndex().then((q) => (quests = q));
  const uid = `msg-${Math.random().toString(36).slice(2, 8)}`;
  let refs = $state.raw<Record<string, DialogueRef[]> | null>(null);
  void dialogueRefs().then((r) => (refs = r));
  /** The maps whose NPCs speak this dialogue, and dialogues including it. */
  const users = $derived(path && refs ? (refs[path] ?? []) : []);
  /** The NPC that speaks it, for `$me`: the first map's, by name. */
  const npc = $derived(
    users
      .filter((r) => r.kind === "map")
      .map((r) => /^(.*?)(?: \(.*\))? speaks it$/.exec(r.what)?.[1])
      .find((n) => n) ?? "The NPC",
  );

  /** Shows rule `i`'s card, from the conversation. */
  async function showRule(i: number) {
    if (filter.trim()) filter = "";
    await tick();
    const card = document.getElementById(`${uid}-rule-${i}`);
    card?.scrollIntoView({ block: "nearest" });
    card?.focus({ preventScroll: true });
  }

  function refHref(r: DialogueRef): string {
    const m = r.kind === "map" ? /^(\d+), (\d+)$/.exec(r.at) : null;
    return formatRoute(
      m
        ? { kind: "file", path: r.file, tile: { x: +m[1]!, y: +m[2]! } }
        : { kind: "file", path: r.file },
    );
  }

  const outside = new OutsideText({
    parse: (t) => {
      file = new DialogueFile(t);
      parseError = null;
    },
    onError: (e) => {
      file = null;
      parseError = (e as Error).message;
    },
    onchange: () => onchange,
  });
  $effect(() => outside.sync(text));

  const rules = $derived(
    (file?.rules() ?? []).map((r, i) => ({
      i,
      value: r.value,
      text: r.text,
      rule: asRule(r.value),
    })),
  );
  const problems = $derived(file ? dialogueProblems(file, quests) : []);
  const fileProblems = $derived(problems.filter((p) => p.rule === null));
  const questNames = $derived(Object.keys(quests ?? {}).sort());

  let filter = $state("");
  /** What the player says, to see which rules answer it. */
  let said = $state("");
  const shown = $derived(
    filter.trim()
      ? rules.filter((r) =>
          r.text.toLowerCase().includes(filter.trim().toLowerCase()),
        )
      : rules,
  );
  /** The rules that answer `said`, in the order the server tries them. */
  const answering = $derived(
    said.trim()
      ? rules.filter(
          (r) => r.rule && !r.rule.include && answers(said, r.rule.match),
        )
      : [],
  );

  function emit(next: DialogueFile) {
    file = next;
    error = null;
    outside.emit(next.text);
  }

  function attempt(make: () => DialogueFile) {
    if (!file || readonly) return;
    try {
      emit(make());
    } catch (e) {
      error = (e as Error).message;
    }
  }

  /** Changes rule `i` through its fields. */
  function update(i: number, change: (r: Rule) => void) {
    const r = rules[i];
    if (!r?.rule) return;
    const next = structuredClone($state.snapshot(r.rule) as Rule);
    change(next);
    attempt(() =>
      file!.setRule(i, ruleObject(next, r.value as Record<string, unknown>)),
    );
  }

  function setRuleText(i: number, raw: string) {
    attempt(() => file!.setRuleText(i, raw));
  }

  const words = (s: string) =>
    s
      .split("|")
      .map((w) => w.trim())
      .filter(Boolean);

  async function refocus(...labels: string[]) {
    await tick();
    for (const l of labels) {
      const el = shownElement(`[aria-label="${CSS.escape(l)}"]`);
      if (el && !(el as HTMLButtonElement).disabled) return el.focus();
    }
  }

  function addRule(at: number) {
    attempt(() =>
      file!.insertRule(at, { match: ["*"], pre: [], post: [], msg: [""] }),
    );
    void refocus(`Words of rule ${at + 1}`);
  }

  function removeRule(i: number) {
    attempt(() => file!.removeRule(i));
    void refocus(`Remove rule ${i + 1}`, `Remove rule ${i}`, "Add a rule");
  }

  function moveRule(i: number, by: 1 | -1) {
    attempt(() => file!.moveRule(i, by));
    const j = i + by;
    void refocus(
      `Move rule ${j + 1} ${by < 0 ? "up" : "down"}`,
      `Move rule ${j + 1} ${by < 0 ? "down" : "up"}`,
    );
  }

  /** A step's arguments, with room for the ones it needs. */
  function argsOf(step: Step, spec: StepSpec | undefined): string[] {
    const args = step.slice(1);
    const want = spec
      ? Math.max(spec.min, spec.max === 0 ? args.length : 0)
      : 0;
    while (args.length < want) args.push("");
    return args;
  }
  const argName = (spec: StepSpec | undefined, k: number) =>
    spec ? (spec.args[k] ?? spec.args.at(-1)!) : `argument ${k + 1}`;

  function setArg(
    i: number,
    key: "pre" | "post",
    s: number,
    k: number,
    value: string,
  ) {
    update(i, (r) => {
      const step = r[key][s]!;
      while (step.length < k + 2) step.push("");
      step[k + 1] = value.trim();
      // Optional arguments left empty at the end go.
      const spec = (key === "pre" ? CONDITIONS : EFFECTS)[step[0]!];
      while (step.length - 1 > (spec?.min ?? 0) && step.at(-1) === "")
        step.pop();
    });
  }

  function setStepName(
    i: number,
    key: "pre" | "post",
    s: number,
    name: string,
  ) {
    update(i, (r) => {
      const spec = (key === "pre" ? CONDITIONS : EFFECTS)[name];
      const step = r[key][s]!;
      step[0] = name;
      while (spec && step.length - 1 < spec.min) step.push("");
    });
  }

  function addStep(i: number, key: "pre" | "post", name: string) {
    if (!name) return;
    const spec = (key === "pre" ? CONDITIONS : EFFECTS)[name];
    update(i, (r) =>
      r[key].push([name, ...Array<string>(spec?.min ?? 0).fill("")]),
    );
    const what = key === "pre" ? "condition" : "effect";
    void refocus(
      `${argName(spec, 0)} of ${what} ${(rules[i]?.rule?.[key].length ?? 0) + 1} of rule ${i + 1}`,
    );
  }

  const problemsOf = (i: number) => problems.filter((p) => p.rule === i);
  const cls = (p: DialogueProblem) => (p.level === "error" ? "error" : "warn");

  function questOf(step: Step, spec: StepSpec | undefined) {
    const q = spec?.quest;
    const name = q ? step[q.name + 1] : undefined;
    return name ? { name, quest: quests?.[name] } : null;
  }
  const fileHref = (p: string) => `#file=${encodeURIComponent(p)}`;
  const rows = (s: string) =>
    Math.min(
      10,
      Math.max(2, Math.ceil(s.length / 90) + (s.match(/\n/g)?.length ?? 0)),
    );
</script>

<datalist id={`${uid}-quests`}>
  {#each questNames as q (q)}<option value={q}>
      {quests?.[q]?.title}
    </option>{/each}
</datalist>

{#snippet steps(i: number, key: "pre" | "post", list: Step[])}
  {const specs = $derived(key === "pre" ? CONDITIONS : EFFECTS)}
  {const what = $derived(key === "pre" ? "condition" : "effect")}
  <div class="section">
    <h4>
      {key === "pre" ? "Only when" : "Then"}
      <span class="muted small">
        {key === "pre"
          ? list.length
            ? "(every condition holds)"
            : "(always)"
          : list.length
            ? ""
            : "(nothing else happens)"}
      </span>
    </h4>
    <ul class="steps">
      {#each list as step, s (s)}
        {const spec = $derived(specs[step[0] ?? ""])}
        {const args = $derived(argsOf(step, spec))}
        {const q = $derived(questOf(step, spec))}
        <li>
          <select
            {@attach settle}
            aria-label={`Kind of ${what} ${s + 1} of rule ${i + 1}`}
            value={step[0]}
            title={spec?.about}
            disabled={readonly}
            onchange={(e) => setStepName(i, key, s, e.currentTarget.value)}
          >
            {#each Object.keys(specs) as n (n)}<option value={n}>
                {n}
              </option>{/each}
            {#if !spec}<option value={step[0]}>{step[0]} (unknown)</option>{/if}
          </select>
          {#each args as a, k (k)}
            {const label = $derived(argName(spec, k))}
            {const isQuest = $derived(spec?.quest?.name === k)}
            {const isStep = $derived(spec?.quest?.step === k)}
            <input
              class={{
                wide:
                  !isStep &&
                  !/number|level|years|months|days|hours|minutes|connection/.test(
                    label,
                  ),
              }}
              value={a}
              placeholder={label}
              title={label}
              list={isQuest
                ? `${uid}-quests`
                : isStep && q?.quest
                  ? `${uid}-steps-${i}-${key}-${s}`
                  : undefined}
              aria-label={`${label} of ${what} ${s + 1} of rule ${i + 1}`}
              {readonly}
              onchange={(e) => setArg(i, key, s, k, e.currentTarget.value)}
            />
            {#if isStep && q?.quest}
              <datalist id={`${uid}-steps-${i}-${key}-${s}`}>
                {#each q.quest.steps as n (n)}<option value={String(n)}
                  ></option>{/each}
              </datalist>
            {/if}
          {/each}
          {#if spec?.max === 0 && !readonly}
            <button
              class="glyph"
              title={`Another ${spec.args.at(-1)}`}
              aria-label={`Add a ${spec.args.at(-1)} to ${what} ${s + 1} of rule ${i + 1}`}
              onclick={() => update(i, (r) => r[key][s]!.push(""))}
            >
              +
            </button>
          {/if}
          {#if q?.quest}
            <a class="small" href={fileHref(q.quest.file)} title={q.quest.file}>
              {q.quest.title || q.name}
            </a>
          {/if}
          {#if !readonly}
            <button
              class="glyph"
              title={`Remove this ${what}`}
              aria-label={`Remove ${what} ${s + 1} of rule ${i + 1}`}
              onclick={() => update(i, (r) => r[key].splice(s, 1))}
            >
              ✕
            </button>
          {/if}
        </li>
      {/each}
    </ul>
    {#if !readonly}
      <select
        aria-label={`Add a ${what} to rule ${i + 1}`}
        value=""
        onchange={(e) => {
          addStep(i, key, e.currentTarget.value);
          e.currentTarget.value = "";
        }}
      >
        <option value="">+ {what}…</option>
        {#each Object.entries(specs) as [n, sp] (n)}
          <option value={n} title={sp.about}>{n}</option>
        {/each}
      </select>
    {/if}
  </div>
{/snippet}

{#if parseError}
  <p class="error">
    This dialogue is not valid JSON ({parseError}); fix it in the Text tab.
  </p>
{:else if file}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#each fileProblems as p, k (k)}<p class={cls(p)}>{p.message}</p>{/each}
  <div class="top">
    <label class="field">
      <span
        class="label"
        title="Where the player's tokens for this dialogue are kept. Dialogues with the same location share them; without one, every such dialogue shares one place."
      >
        Location
      </span>
      <input
        value={file.location() ?? ""}
        placeholder="(shared with every dialogue without one)"
        aria-label="Location"
        {readonly}
        onchange={(e) => {
          const v = e.currentTarget.value.trim();
          attempt(() => file!.setLocation(v === "" ? null : v));
        }}
      />
    </label>
    <label class="field">
      <span class="label">Find</span>
      <input type="search" bind:value={filter} aria-label="Find in rules" />
    </label>
    <label class="field">
      <span
        class="label"
        title="Shows which rules answer what the player says, in the order they are tried (conditions not checked)"
      >
        Player says
      </span>
      <input type="search" bind:value={said} aria-label="Player says" />
    </label>
  </div>
  {#if said.trim()}
    <p class="small muted" aria-live="polite">
      {answering.length
        ? `Answered by rule ${answering.map((r) => r.i + 1).join(", then ")}, the first whose conditions hold.`
        : "No rule answers that."}
    </p>
  {/if}
  <p class="small muted">
    {rules.length} rules, tried in order: the first whose words match and whose conditions
    hold answers. In messages, $me is the NPC's name and $you the player's.
    {#if filter.trim()}Showing {shown.length}.{/if}
  </p>

  <ol class="rules">
    {#each shown as { i, rule, text: raw } (i)}
      {const ps = $derived(problemsOf(i))}
      <li
        class={["card", { hit: answering[0]?.i === i }]}
        aria-label={`Rule ${i + 1}`}
        id={`${uid}-rule-${i}`}
        tabindex="-1"
      >
        <div class="head">
          <strong>Rule {i + 1}</strong>
          {#if rule?.include}<span class="badge">include</span>{/if}
          {#if answering[0]?.i === i}<span class="badge">
              answers first
            </span>{/if}
          {#if rule}
            <input
              class="comment"
              value={rule.comment ?? ""}
              placeholder="comment"
              aria-label={`Comment of rule ${i + 1}`}
              {readonly}
              onchange={(e) =>
                update(i, (r) => (r.comment = e.currentTarget.value.trim()))}
            />
          {/if}
          {#if !readonly}
            <span class="actions">
              <button
                class="glyph"
                title="Up (tried earlier)"
                aria-label={`Move rule ${i + 1} up`}
                disabled={i === 0 || !!filter.trim()}
                onclick={() => moveRule(i, -1)}
              >
                ↑
              </button>
              <button
                class="glyph"
                title="Down (tried later)"
                aria-label={`Move rule ${i + 1} down`}
                disabled={i === rules.length - 1 || !!filter.trim()}
                onclick={() => moveRule(i, 1)}
              >
                ↓
              </button>
              <button
                class="glyph"
                title="Add a rule after this one"
                aria-label={`Add a rule after rule ${i + 1}`}
                onclick={() => addRule(i + 1)}
              >
                +
              </button>
              <button
                class="glyph"
                title="Remove this rule"
                aria-label={`Remove rule ${i + 1}`}
                onclick={() => removeRule(i)}
              >
                ✕
              </button>
            </span>
          {/if}
        </div>
        {#each ps as p, k (k)}<p class={`${cls(p)} small`}>
            {p.message}
          </p>{/each}

        {#if !rule}
          <p class="small muted">
            The form cannot show this rule; edit its JSON here.
          </p>
          <textarea
            class="raw"
            spellcheck="false"
            rows={rows(raw) + 2}
            value={raw}
            aria-label={`JSON of rule ${i + 1}`}
            {readonly}
            onchange={(e) => setRuleText(i, e.currentTarget.value)}></textarea>
        {:else if rule.include}
          <div class="section">
            <h4>Read the rules of</h4>
            <ul class="steps">
              {#each rule.include as inc, k (k)}
                <li>
                  <input
                    class="wide"
                    value={inc}
                    aria-label={`Included file ${k + 1} of rule ${i + 1}`}
                    {readonly}
                    onchange={(e) =>
                      update(
                        i,
                        (r) => (r.include![k] = e.currentTarget.value.trim()),
                      )}
                  />
                  {#if path}<a
                      class="small"
                      href={fileHref(includePath(path, inc))}
                    >
                      open
                    </a>{/if}
                </li>
              {/each}
            </ul>
          </div>
          {@render steps(i, "pre", rule.pre)}
        {:else}
          <label class="field">
            <span
              class="label"
              title="Found anywhere in what the player says, in any case; * answers anything. Separate them with |."
            >
              Words
            </span>
            <input
              class="wide"
              value={rule.match.join(" | ")}
              aria-label={`Words of rule ${i + 1}`}
              {readonly}
              onchange={(e) =>
                update(i, (r) => (r.match = words(e.currentTarget.value)))}
            />
          </label>
          {@render steps(i, "pre", rule.pre)}
          <div class="section">
            <h4>
              The NPC says
              {#if rule.msg.length > 1}<span class="muted small">
                  (one of these, at random)
                </span>{/if}
            </h4>
            {#each rule.msg as m, k (k)}
              <div class="msg">
                <textarea
                  rows={rows(m)}
                  value={m}
                  aria-label={`Message ${k + 1} of rule ${i + 1}`}
                  {readonly}
                  onchange={(e) =>
                    update(i, (r) => (r.msg[k] = e.currentTarget.value))}
                ></textarea>
                <span class="small muted">
                  {#if m.length > MAX_MSG * 0.8}{m.length} / {MAX_MSG}{/if}
                  {#if !readonly && rule.msg.length > 1}
                    <button
                      class="glyph"
                      title="Remove this message"
                      aria-label={`Remove message ${k + 1} of rule ${i + 1}`}
                      onclick={() => update(i, (r) => r.msg.splice(k, 1))}
                    >
                      ✕
                    </button>
                  {/if}
                </span>
              </div>
            {/each}
            {#if !readonly}
              <button
                class="minor small"
                aria-label={`Add a message to rule ${i + 1}`}
                onclick={() => {
                  update(i, (r) => r.msg.push(""));
                  void refocus(
                    `Message ${rule.msg.length + 1} of rule ${i + 1}`,
                  );
                }}
              >
                + another message
              </button>
            {/if}
          </div>
          {@render steps(i, "post", rule.post)}
          <div class="section">
            <h4>
              The player is offered
              {#if !rule.replies?.length}<span class="muted small">
                  (nothing)
                </span>{/if}
            </h4>
            <ul class="steps">
              {#each rule.replies ?? [] as rep, k (k)}
                <li>
                  <input
                    value={rep[0]}
                    placeholder="word"
                    aria-label={`Word of reply ${k + 1} of rule ${i + 1}`}
                    title="What the player types"
                    {readonly}
                    onchange={(e) =>
                      update(
                        i,
                        (r) =>
                          (r.replies![k]![0] = e.currentTarget.value.trim()),
                      )}
                  />
                  <input
                    class="wide"
                    value={rep[1]}
                    placeholder="what the player says"
                    aria-label={`Text of reply ${k + 1} of rule ${i + 1}`}
                    {readonly}
                    onchange={(e) =>
                      update(
                        i,
                        (r) => (r.replies![k]![1] = e.currentTarget.value),
                      )}
                  />
                  <select
                    {@attach settle}
                    aria-label={`Type of reply ${k + 1} of rule ${i + 1}`}
                    value={rep[2] ?? ""}
                    disabled={readonly}
                    onchange={(e) =>
                      update(i, (r) => {
                        const v = e.currentTarget.value;
                        const reply = r.replies![k]!;
                        if (v === "") reply.length = 2;
                        else reply[2] = v;
                      })}
                  >
                    <option value="">says (default)</option>
                    {#each REPLY_TYPES as [v, l] (v)}<option value={v}>
                        {l}
                      </option>{/each}
                    {#if rep[2] !== undefined && !REPLY_TYPES.some(([v]) => v === rep[2])}
                      <option value={rep[2]}>{rep[2]} (unknown)</option>
                    {/if}
                  </select>
                  {#if !readonly}
                    <button
                      class="glyph"
                      title="Remove this reply"
                      aria-label={`Remove reply ${k + 1} of rule ${i + 1}`}
                      onclick={() => update(i, (r) => r.replies!.splice(k, 1))}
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
                aria-label={`Add a reply to rule ${i + 1}`}
                onclick={() => {
                  update(i, (r) => (r.replies ??= []).push(["", ""]));
                  void refocus(
                    `Word of reply ${(rule.replies?.length ?? 0) + 1} of rule ${i + 1}`,
                  );
                }}
              >
                + reply
              </button>
            {/if}
          </div>
        {/if}
      </li>
    {/each}
  </ol>
  {#if !readonly}
    <button onclick={() => addRule(rules.length)} aria-label="Add a rule">
      Add a rule
    </button>
  {/if}
{/if}

<PaneTab side="right" id="talk" label="Talk" icon="talk" order={3}>
  <DialogueTester
    source={{ kind: "json", text: file?.text ?? text, path }}
    {npc}
    onrule={showRule}
  />
</PaneTab>

{#if path}
  <section class="users" aria-label="Used by">
    <h3>Used by</h3>
    {#if refs === null}
      <p class="small muted">
        What uses this dialogue is not known (an older server).
      </p>
    {:else if !users.length}
      <p class="small muted">
        No map or dialogue in git uses it (an NPC names it in an
        <code>npc_dialog</code> event's name; a dialogue in an include).
      </p>
    {:else}
      <ul class="refs" aria-label="What uses this dialogue">
        {#each users as r, k (k)}
          <li>
            <span class="badge">{r.kind}</span>
            <a href={refHref(r)} title={r.file}>
              {r.file.replace(/^maps\//, "")}, {r.kind === "map"
                ? `tile ${r.at}`
                : r.at}
            </a>: {r.what}
          </li>
        {/each}
      </ul>
    {/if}
  </section>
{/if}

<style>
  .users h3 {
    margin: 12px 0 4px;
  }
  .refs {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 12px;
  }
  .top {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 16px;
    margin-bottom: 4px;
  }
  .field {
    display: flex;
    gap: 8px;
    align-items: center;
  }
  .top .field:first-child {
    flex: 1;
    min-width: 280px;
  }
  .top .field:first-child input {
    flex: 1;
  }
  .label {
    font-size: 12px;
    color: var(--muted);
    cursor: help;
  }
  .rules {
    list-style: none;
    margin: 8px 0;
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
  .card.hit {
    border-color: var(--accent);
    box-shadow: 0 0 0 1px var(--accent);
  }
  .head {
    display: flex;
    gap: 8px;
    align-items: center;
    margin-bottom: 6px;
  }
  .comment {
    flex: 1;
    min-width: 0;
    font-style: italic;
  }
  .actions {
    display: flex;
    gap: 2px;
  }
  .badge {
    font-size: 11px;
    padding: 0 6px;
    border-radius: 8px;
    background: var(--border);
  }
  .field .label {
    width: 70px;
    flex: none;
  }
  .card > .field input.wide {
    flex: 1;
  }
  .section {
    margin-top: 6px;
  }
  h4 {
    margin: 0 0 2px;
    font-size: 12px;
    font-weight: 600;
  }
  .steps {
    list-style: none;
    margin: 0 0 2px;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .steps li {
    display: flex;
    gap: 6px;
    align-items: center;
    flex-wrap: wrap;
  }
  .steps input {
    width: 6em;
  }
  .steps input.wide {
    width: 16em;
  }
  .msg {
    display: flex;
    gap: 6px;
    align-items: flex-start;
    margin-bottom: 3px;
  }
  textarea {
    flex: 1;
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
  textarea.raw {
    font-family: var(--font-mono);
    font-size: 12px;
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
