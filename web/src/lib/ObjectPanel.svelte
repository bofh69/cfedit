<script lang="ts">
  // The selected map object, or an item in its inventory: its attributes
  // as a form or as they are in the file, its text blocks and (from the
  // editor, as `children`) its inventory.
  import type { Snippet } from "svelte";
  import { archDetail, type ArchIndex } from "./api";
  import AttrTable from "./AttrTable.svelte";
  import BlockEditor from "./BlockEditor.svelte";
  import type { Problem } from "./checks";
  import EventsBox from "./EventsBox.svelte";
  import { listKeys } from "./keys";
  import { EXIT, objectType } from "./exits";
  import type { MapObject } from "./mapdoc";
  import ObjectForm from "./ObjectForm.svelte";
  import RandomMapDialog from "./RandomMapDialog.svelte";
  import type { Locate, Tile } from "./tilecoord";
  import { loadString, saveString } from "./storage";
  import { dialogueOf, speakerName } from "./talk";
  import TalkDialog from "./TalkDialog.svelte";

  let {
    object,
    target,
    trail,
    index,
    mapPath,
    readonly = false,
    blockError,
    problems = [],
    follow,
    styles = null,
    onselect,
    onsetattr,
    onaddattr,
    onsetblock,
    ondelete,
    onsetattrs,
    locate,
    pick,
    onsetitem,
    onadditem,
    onremoveitem,
    onopenfile,
    children,
  }: {
    /** The selected map object. */
    object: MapObject;
    /** What is edited: the object, or an item in it. */
    target: MapObject;
    /** The items from the object down to the target. */
    trail: { path: number[]; arch: string }[];
    index: ArchIndex | null;
    /** The map's path (`maps/…`), for the dialogue file an NPC names. */
    mapPath?: string;
    readonly?: boolean;
    /** The last block text that could not be saved, and why. */
    blockError: { id: number; key: string; message: string } | null;
    /** The problems of the target, shown above its attributes. */
    problems?: Problem[];
    /** What the "Go there" button of an exit's `slaying` does, or why not. */
    follow?: Locate;
    /** The random map styles under maps/styles, when known. */
    styles?: ReadonlySet<string> | null;
    /** Chooses the item at `path` in the object (empty: the object). */
    onselect: (path: number[]) => void;
    onsetattr: (o: MapObject, key: string, value: string | null) => void;
    /** Adds an attribute; false when it was refused. */
    onaddattr: (o: MapObject, key: string, value: string) => boolean;
    onsetblock: (o: MapObject, key: string, text: string) => void;
    ondelete: () => void;
    /** Sets several attributes in one edit. */
    onsetattrs?: (o: MapObject, pairs: [string, string | null][]) => void;
    /** What a tile field's button does for object `o`, or why it cannot. */
    locate?: (o: MapObject, keys: [string, string], t: Tile) => Locate;
    pick?: (
      o: MapObject,
      keys: [string, string],
      label: string,
      value: Tile | null,
      set: (t: Tile) => void,
    ) => Locate;
    /**
     * Events in the target's inventory: sets an attribute of the item at
     * `path` (relative to the target), adds an item, or removes one. The
     * events box is shown only when all three are given.
     */
    onsetitem?: (path: number[], key: string, value: string | null) => void;
    onadditem?: (item: MapObject) => void;
    onremoveitem?: (path: number[]) => void;
    /** Opens a file of the repository, such as a script or a list. */
    onopenfile?: (path: string) => void;
    /** The inventory, shown under the text blocks. */
    children?: Snippet;
  } = $props();

  /** How the attributes are shown; kept per browser. */
  let attrView = $state<"form" | "raw">(
    loadString("cfedit.attrView") === "raw" ? "raw" : "form",
  );
  $effect(() => saveString("cfedit.attrView", attrView));

  /** What the target says when talked to, if anything. */
  const dialogue = $derived(dialogueOf(target.view, mapPath));
  let talk: TalkDialog | undefined = $state();

  const errorFor = (key: string) =>
    blockError?.id === target.id && blockError.key === key
      ? blockError.message
      : null;

  /** An exit whose path is `/!` makes a random map from its message. */
  const randomMap = $derived.by(() => {
    const own = target.view.attrs.find(([k]) => k === "slaying")?.[1];
    const slaying = (own ?? index?.arches[target.arch]?.slaying ?? "").trim();
    return objectType(target.view, index) === EXIT && slaying.startsWith("/!");
  });
  let randomDialog: RandomMapDialog | undefined = $state();

  // The arch's attributes, which the Raw view can list for the object.
  // Fetched once per arch, the same way ObjectForm does.
  let archAttrs = $state.raw<[string, string][] | undefined>(undefined);
  $effect(() => {
    const name = target.arch;
    archAttrs = undefined;
    let live = true;
    void archDetail(name).then((d) => {
      if (live && d) archAttrs = d.attrs;
    });
    return () => {
      live = false;
    };
  });
</script>

<section class="object">
  <div class="objhead">
    <h3 class="trail">
      {#if trail.length}
        <button class="link" onclick={() => onselect([])}>
          {object.arch}
        </button>
        {#each trail as t, i (i)}
          ›
          {#if i < trail.length - 1}
            <button class="link" onclick={() => onselect(t.path)}>
              {t.arch}
            </button>
          {:else}{t.arch}{/if}
        {/each}
      {:else}{target.arch}{/if}
    </h3>
    <div
      class="seg"
      role="group"
      aria-label="Attribute view"
      use:listKeys={{ grid: true }}
    >
      <button
        aria-pressed={attrView === "form"}
        onclick={() => (attrView = "form")}
      >
        Form
      </button>
      <button
        aria-pressed={attrView === "raw"}
        onclick={() => (attrView = "raw")}
      >
        Raw
      </button>
    </div>
  </div>
  {#if problems.length}
    <ul class="problems" aria-label="Problems with this object">
      {#each problems as p, i (i)}
        <li class={p.level}>
          <strong>{p.level === "error" ? "Error" : "Warning"}:</strong>
          {p.message}
        </li>
      {/each}
    </ul>
  {/if}
  {#if attrView === "form"}
    <ObjectForm
      object={target}
      {index}
      {readonly}
      onset={(k, v) => onsetattr(target, k, v)}
      onsetmany={onsetattrs && ((pairs) => onsetattrs(target, pairs))}
      locate={locate && ((keys, t) => locate(target, keys, t))}
      pick={pick && ((...a) => pick(target, ...a))}
      {follow}
      {onopenfile}
    />
  {:else}
    <AttrTable
      object={target}
      {readonly}
      inherited={archAttrs}
      onset={(k, v) => onsetattr(target, k, v)}
      onadd={(k, v) => onaddattr(target, k, v)}
    />
  {/if}
  {#if dialogue || randomMap}
    <p class="talkrow">
      {#if dialogue}
        <button
          class="minor"
          onclick={() => talk?.open()}
          title="Say things to it, as a player would, and see what it answers"
        >
          Talk to it…
        </button>
      {/if}
      {#if randomMap}
        <button
          class="minor"
          onclick={() => randomDialog?.open()}
          title="Choose the settings of the random map this exit makes"
        >
          Random map settings…
        </button>
      {/if}
    </p>
  {/if}
  {#if dialogue}
    <TalkDialog bind:this={talk} {dialogue} npc={speakerName(target.view)} />
  {/if}
  {#if randomMap}
    <RandomMapDialog
      bind:this={randomDialog}
      msg={target.block("msg")}
      {styles}
      {readonly}
      path={mapPath}
      {index}
      onsave={(text) => onsetblock(target, "msg", text)}
    />
  {/if}
  <BlockEditor
    object={target}
    block="msg"
    label="Message"
    about="What the object says or shows: a sign's text, a book's contents, or an NPC's replies (@match lines)."
    {readonly}
    error={errorFor("msg")}
    onset={onsetblock}
  />
  <BlockEditor
    object={target}
    block="lore"
    label="Lore"
    about="Background text that players learn about the item."
    {readonly}
    error={errorFor("lore")}
    onset={onsetblock}
  />
  {#if onsetitem && onadditem && onremoveitem}
    <EventsBox
      object={target}
      {index}
      {mapPath}
      {readonly}
      onset={onsetitem}
      onadd={onadditem}
      onremove={onremoveitem}
      {onopenfile}
    />
  {/if}
  {@render children?.()}
  {#if !readonly}
    <button class="danger" onclick={ondelete}>
      {trail.length ? "Delete item" : "Delete object"}
    </button>
  {/if}
</section>

<style>
  .talkrow {
    margin: 6px 0;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .problems {
    list-style: none;
    margin: 0 0 6px;
    padding: 0;
    font-size: 12px;
  }
  .problems li {
    border-left: 3px solid #ff9f0a;
    padding: 2px 6px;
  }
  .problems li.error {
    border-left-color: #ff3b30;
  }
  section {
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 8px;
  }
  h3 {
    margin: 0 0 6px;
    font-size: 13px;
  }
  .objhead {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .trail {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    align-items: baseline;
  }
  .seg {
    display: flex;
    border: 1px solid var(--border);
    border-radius: 6px;
    overflow: hidden;
  }
  .seg button {
    border: 0;
    background: none;
    padding: 2px 10px;
    color: inherit;
    cursor: pointer;
  }
  .seg button[aria-pressed="true"] {
    background: var(--accent);
    color: var(--on-accent);
  }
</style>
