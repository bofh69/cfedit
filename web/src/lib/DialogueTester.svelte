<script lang="ts">
  // Talking to an NPC as a player would: say a line, see what it answers
  // and the replies it offers, with a pretend player (shared by every
  // dialogue) that its conditions read and its effects change. Checks the
  // tester cannot work out are picked by hand.
  import { tick } from "svelte";
  import { fileText, questIndex, type QuestInfo } from "./api";
  import { pretend, resetPlayer } from "./pretendplayer.svelte";
  import { formatRoute } from "./route";
  import {
    sayToDialogue,
    sayToMatch,
    type Offer,
    type TalkEvent,
    type TalkSource,
    type Unknown,
  } from "./talk";

  let {
    source,
    npc,
    onrule,
  }: {
    source: TalkSource;
    /** The NPC's name, for `$me`. */
    npc: string;
    /** Shows a rule of this dialogue. */
    onrule?: (index: number) => void;
  } = $props();

  let log = $state<TalkEvent[]>([]);
  let offered = $state<Offer[]>([]);
  let unknowns = $state<Unknown[]>([]);
  let said = $state("");
  let busy = $state(false);
  let logEl: HTMLOListElement | undefined = $state();
  let quests = $state.raw<Record<string, QuestInfo> | null>(null);
  void questIndex().then((q) => (quests = q));
  const questNames = $derived(Object.keys(quests ?? {}).sort());
  const uid = `talk-${Math.random().toString(36).slice(2, 8)}`;

  /** A new dialogue starts a new conversation. */
  const which = $derived(
    source.kind === "match" ? "match" : `json:${source.path ?? ""}`,
  );
  $effect(() => {
    void which;
    restart();
  });

  function restart() {
    log = [];
    offered = [];
    unknowns = [];
  }

  async function say(text: string) {
    const t = text.trim();
    if (!t || busy) return;
    busy = true;
    try {
      const turn =
        source.kind === "match"
          ? sayToMatch(source.text, t, npc)
          : await sayToDialogue(
              { text: source.text, path: source.path },
              t,
              pretend.player,
              { offered },
              (path) => fileText(path),
              {
                npc,
                finishing: (q, s) =>
                  quests?.[q]?.finishing?.includes(s) ?? false,
              },
            );
      log.push(...turn.events);
      offered = turn.offered;
      for (const u of turn.unknowns)
        if (!unknowns.some((x) => x.key === u.key)) unknowns.push(u);
      said = "";
    } catch (e) {
      log.push({
        kind: "note",
        text: `The dialogue cannot be read: ${(e as Error).message}`,
      });
    } finally {
      busy = false;
    }
    await tick();
    logEl?.scrollTo({ top: logEl.scrollHeight });
  }

  const VERBS = ["say", "reply", "ask"];

  function setNumber(key: "level" | "money", v: string) {
    const n = Math.max(0, Math.floor(Number(v)));
    if (Number.isFinite(n)) pretend.player[key] = n;
  }

  function addEntry(
    e: SubmitEvent,
    rec: Record<string, string | number>,
    numeric: boolean,
  ) {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    const data = new FormData(form);
    const k = String(data.get("k") ?? "").trim();
    const v = String(data.get("v") ?? "").trim();
    if (!k) return;
    rec[k] = numeric ? Math.max(0, Math.floor(Number(v) || 0)) : v;
    form.reset();
    (form.elements.namedItem("k") as HTMLInputElement | null)?.focus();
  }

  function addListed(e: SubmitEvent, list: string[]) {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    const v = String(new FormData(form).get("v") ?? "").trim();
    if (v && !list.includes(v)) list.push(v);
    form.reset();
  }
</script>

{#snippet values(
  label: string,
  rec: Record<string, string | number>,
  numeric: boolean,
  names?: string,
)}
  <fieldset>
    <legend>{label}</legend>
    {#each Object.keys(rec) as k (k)}
      <div class="kv">
        <span class="k" title={k}>{k}</span>
        <input
          type={numeric ? "number" : "text"}
          min={numeric ? 0 : undefined}
          value={rec[k]}
          aria-label={`${label}: ${k}`}
          onchange={(e) => {
            const v = e.currentTarget.value;
            rec[k] = numeric ? Math.max(0, Math.floor(Number(v) || 0)) : v;
          }}
        />
        <button
          class="glyph"
          aria-label={`Remove ${k} from ${label.toLowerCase()}`}
          onclick={() => delete rec[k]}
        >
          ✕
        </button>
      </div>
    {/each}
    <form class="kv" onsubmit={(e) => addEntry(e, rec, numeric)}>
      <input
        name="k"
        placeholder="name"
        list={names}
        aria-label={`New in ${label.toLowerCase()}: name`}
      />
      <input
        name="v"
        type={numeric ? "number" : "text"}
        min={numeric ? 0 : undefined}
        placeholder={numeric ? "0" : "value"}
        aria-label={`New in ${label.toLowerCase()}: value`}
      />
      <button class="glyph" aria-label={`Add to ${label.toLowerCase()}`}>
        +
      </button>
    </form>
  </fieldset>
{/snippet}

{#snippet listed(label: string, list: string[], names?: string)}
  <fieldset>
    <legend>{label}</legend>
    {#if list.length}
      <ul class="chips">
        {#each list as v, i (v)}
          <li>
            {v}
            <button
              class="glyph"
              aria-label={`Remove ${v} from ${label.toLowerCase()}`}
              onclick={() => list.splice(i, 1)}
            >
              ✕
            </button>
          </li>
        {/each}
      </ul>
    {/if}
    <form class="kv one" onsubmit={(e) => addListed(e, list)}>
      <input
        name="v"
        list={names}
        aria-label={`New in ${label.toLowerCase()}`}
      />
      <button class="glyph" aria-label={`Add to ${label.toLowerCase()}`}>
        +
      </button>
    </form>
  </fieldset>
{/snippet}

{#snippet ruleLink(rule: { file: string | null; index: number })}
  {#if rule.file !== null}
    <a href={formatRoute({ kind: "file", path: rule.file })}>
      rule {rule.index + 1} of {rule.file}
    </a>
  {:else if onrule && source.kind === "json"}
    <button class="link" onclick={() => onrule?.(rule.index)}>
      rule {rule.index + 1}
    </button>
  {:else}
    {source.kind === "match" ? "@match" : "rule"}
    {rule.index + 1}
  {/if}
{/snippet}

<section class="talk pane-fill" aria-label="Talk to the NPC">
  <ol class="log pane-scroll" bind:this={logEl} aria-label="Conversation">
    {#each log as e, i (i)}
      <li
        class={[
          e.kind,
          {
            problem:
              (e.kind === "effect" && e.problem) ||
              (e.kind === "note" && e.rule !== undefined),
          },
        ]}
      >
        {#if e.kind === "player"}
          <span class="who">You {VERBS[e.type] ?? "say"}:</span>
          {e.text}
        {:else if e.kind === "npc"}
          <span class="who">{npc} says:</span>
          <span class="said">{e.text}</span>
          {#if e.rule || e.choice}
            <span class="from muted small">
              {#if e.rule}{@render ruleLink(e.rule)}{/if}
              {#if e.choice}
                · message {e.choice.index + 1} of {e.choice.of}, at random
              {/if}
            </span>
          {/if}
        {:else}
          {e.text}
          {#if e.kind === "note" && e.rule}
            <span class="from muted small">{@render ruleLink(e.rule)}</span>
          {/if}
        {/if}
      </li>
    {:else}
      <li class="note muted">
        Say something to the NPC, as a player would.
        {#if source.kind === "match"}
          This NPC answers with its message's @match lines.
        {/if}
      </li>
    {/each}
  </ol>

  {#if offered.length}
    <div class="replies" role="group" aria-label="Replies">
      {#each offered as o, i (i)}
        <button
          class="minor"
          title={`Says "${o.word}"`}
          disabled={busy}
          onclick={() => say(o.word)}
        >
          {o.text}
        </button>
      {/each}
    </div>
  {/if}

  <form
    class="say"
    onsubmit={(e) => {
      e.preventDefault();
      void say(said);
    }}
  >
    <input
      bind:value={said}
      placeholder="Say…"
      aria-label="Say to the NPC"
      autocomplete="off"
    />
    <button type="submit" disabled={busy || !said.trim()}>Say</button>
    <button
      type="button"
      class="minor"
      disabled={!log.length}
      onclick={restart}
      title="Clears the conversation; the pretend player stays as it is"
    >
      Start over
    </button>
  </form>

  {#if unknowns.length}
    <fieldset class="unknowns">
      <legend>Checks picked by hand</legend>
      {#each unknowns as u (u.key)}
        <label title={`The tester cannot work out ${u.why}.`}>
          <input
            type="checkbox"
            checked={pretend.player.picked[u.key] ?? false}
            onchange={(e) =>
              (pretend.player.picked[u.key] = e.currentTarget.checked)}
          />
          <code>{u.step.join(" ")}</code> holds
        </label>
      {/each}
    </fieldset>
  {/if}

  {#if source.kind === "json"}
    <details class="player">
      <summary>Pretend player</summary>
      <div class="fields">
        <label>
          Name
          <input
            value={pretend.player.name}
            onchange={(e) =>
              (pretend.player.name = e.currentTarget.value.trim() || "Tester")}
          />
        </label>
        <label>
          Level
          <input
            type="number"
            min="0"
            value={pretend.player.level}
            onchange={(e) => setNumber("level", e.currentTarget.value)}
          />
        </label>
        <label title="In silver">
          Money
          <input
            type="number"
            min="0"
            value={pretend.player.money}
            onchange={(e) => setNumber("money", e.currentTarget.value)}
          />
        </label>
      </div>
      <datalist id={`${uid}-quests`}>
        {#each questNames as q (q)}<option value={q}></option>{/each}
      </datalist>
      {@render values(
        "Quest steps",
        pretend.player.quests,
        true,
        `${uid}-quests`,
      )}
      {@render listed("Quests finished", pretend.player.done, `${uid}-quests`)}
      {@render values("Tokens", pretend.player.tokens, false)}
      {@render values("NPC tokens", pretend.player.npcTokens, false)}
      {@render values("Items carried", pretend.player.items, true)}
      {@render listed("Arches carried", pretend.player.arches)}
      {@render listed("Knowledge", pretend.player.knowledge)}
      {@render listed("Time marks", pretend.player.marks)}
      <button class="minor" onclick={resetPlayer}>New pretend player</button>
    </details>
  {/if}
</section>

<style>
  .talk {
    gap: 8px;
  }
  .log {
    list-style: none;
    margin: 0;
    padding: 6px 8px;
    border: 1px solid var(--border);
    border-radius: 6px;
    background: var(--bg);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .log li {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .who {
    font-weight: 600;
  }
  .npc .said {
    display: block;
  }
  .from {
    display: block;
  }
  .effect,
  .note {
    font-style: italic;
    color: var(--muted);
  }
  .effect.problem,
  .note.problem {
    color: var(--warning);
  }
  .replies {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .replies button {
    white-space: normal;
    text-align: left;
  }
  .say {
    display: flex;
    gap: 6px;
  }
  .say input {
    flex: 1;
    min-width: 0;
  }
  fieldset {
    border: 1px solid var(--border);
    border-radius: 6px;
    margin: 0;
    padding: 4px 8px 8px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  legend {
    font-size: 0.92em;
    color: var(--muted);
  }
  .unknowns label {
    display: flex;
    gap: 6px;
    align-items: center;
  }
  .player {
    flex: 0 1 auto;
    max-height: 50%;
    overflow: auto;
  }
  .player[open] {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  summary {
    cursor: pointer;
    font-weight: 600;
  }
  .fields {
    display: grid;
    grid-template-columns: 2fr 1fr 1fr;
    gap: 6px;
  }
  .fields label {
    display: flex;
    flex-direction: column;
    font-size: 0.92em;
    color: var(--muted);
  }
  .fields input {
    min-width: 0;
  }
  .kv {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto;
    gap: 4px;
    align-items: center;
  }
  .kv.one {
    grid-template-columns: minmax(0, 1fr) auto;
  }
  .kv input {
    min-width: 0;
  }
  .k {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .chips {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .chips li {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 0 0 0 6px;
    border: 1px solid var(--border);
    border-radius: 10px;
  }
</style>
