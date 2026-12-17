import { describe, expect, it } from "vitest";
import {
  dialogueOf,
  matchBlocks,
  matchesBlock,
  newPlayer,
  sayToDialogue,
  sayToMatch,
  stepKey,
  type TalkState,
} from "../src/lib/talk";

const dialogue = JSON.stringify({
  location: "test",
  rules: [
    {
      match: ["help"],
      pre: [["token", "asked", "0"]],
      post: [
        ["settoken", "asked", "1"],
        ["quest", "q/rats", "10"],
      ],
      msg: ["I am $me. Will you help, $you?"],
      replies: [["yes", "Yes, I will help.", 1]],
    },
    {
      match: ["yes"],
      pre: [
        ["token", "asked", "1"],
        ["item", "rat tail", "3"],
      ],
      post: [
        ["takeitem", "rat tail", "3"],
        ["giveitem", "money", "20"],
        ["quest", "q/rats", "50"],
      ],
      msg: ["Thank you!"],
    },
    {
      match: ["yes"],
      pre: [["token", "asked", "1"]],
      msg: ["Bring me three rat tails."],
    },
    {
      match: ["secret"],
      pre: [["mycheck", "a"]],
      msg: ["You know it."],
    },
    { include: ["more.msg"], pre: [["level", "5"]] },
    { match: ["*"], msg: ["What?"] },
  ],
});

const more = JSON.stringify({
  rules: [{ match: ["guild"], msg: ["The guild is north."] }],
});

const load = async (path: string) => {
  if (path === "maps/town/more.msg") return more;
  throw new Error("not found");
};

const npc = { npc: "Bob", finishing: (_q: string, s: number) => s === 50 };
const src = { text: dialogue, path: "maps/town/bob.msg" };

describe("talking to a JSON dialogue", () => {
  it("answers, runs the effects and offers replies", async () => {
    const p = newPlayer();
    const state: TalkState = { offered: [] };
    const t = await sayToDialogue(src, "Can you help me?", p, state, load, npc);
    expect(t.events[0]).toEqual({
      kind: "player",
      text: "Can you help me?",
      type: 0,
    });
    expect(t.events[1]).toMatchObject({
      kind: "npc",
      text: "I am Bob. Will you help, Tester?",
      rule: { file: null, index: 0 },
    });
    expect(p.tokens).toEqual({ asked: "1" });
    expect(p.quests).toEqual({ "q/rats": 10 });
    expect(t.offered).toEqual([
      { word: "yes", text: "Yes, I will help.", type: 1 },
    ]);

    // The reply's text is what the player is shown saying.
    const t2 = await sayToDialogue(
      src,
      "yes",
      p,
      { offered: t.offered },
      load,
      npc,
    );
    expect(t2.events[0]).toEqual({
      kind: "player",
      text: "Yes, I will help.",
      type: 1,
    });
    expect(t2.events[1]).toMatchObject({ text: "Bring me three rat tails." });
  });

  it("checks items, and takes and gives them", async () => {
    const p = newPlayer();
    p.tokens.asked = "1";
    p.quests["q/rats"] = 10;
    p.items["rat tail"] = 4;
    const t = await sayToDialogue(src, "yes", p, { offered: [] }, load, npc);
    expect(t.events[1]).toMatchObject({ text: "Thank you!" });
    expect(p.items).toEqual({ "rat tail": 1 });
    expect(p.money).toBe(20);
    expect(p.quests["q/rats"]).toBe(50);
    expect(p.done).toEqual(["q/rats"]);
  });

  it("lets unknown checks be picked by hand", async () => {
    const p = newPlayer();
    const t = await sayToDialogue(src, "secret", p, { offered: [] }, load, npc);
    expect(t.unknowns.map((u) => u.step)).toEqual([["mycheck", "a"]]);
    expect(t.events[1]).toMatchObject({ text: "What?" });
    p.picked[stepKey(["mycheck", "a"])] = true;
    const t2 = await sayToDialogue(
      src,
      "secret",
      p,
      { offered: [] },
      load,
      npc,
    );
    expect(t2.events[1]).toMatchObject({ text: "You know it." });
  });

  it("reads included rules when their conditions hold", async () => {
    const p = newPlayer();
    const say = () =>
      sayToDialogue(src, "the guild?", p, { offered: [] }, load, npc);
    expect((await say()).events[1]).toMatchObject({ text: "What?" });
    p.level = 5;
    expect((await say()).events[1]).toMatchObject({
      text: "The guild is north.",
      rule: { file: "maps/town/more.msg", index: 0 },
    });
  });
});

const old = `@match hello|hi
Hello there.

How are you?
@reply fine I am fine.
@question job What is your job?
@match ^job$
I guard the gate.
@identify
@match g[aeiou]te
The gate is closed.
@match *
Eh?`;

describe("talking to a dialogue with a rule the tester cannot read", () => {
  const text = JSON.stringify({
    rules: [
      { match: ["job"], msg: ["I sell bread."] },
      {
        match: ["*"],
        pre: [["token", "met", "1"]],
        msg: ["Back again?"],
        replies: [["no"]],
      },
      { match: ["*"], msg: ["Hello."] },
    ],
  });
  const say = (said: string, p = newPlayer()) =>
    sayToDialogue({ text }, said, p, { offered: [] }, load, npc);

  it("answers with the rules before it", async () => {
    expect((await say("any job?")).events[1]).toMatchObject({
      text: "I sell bread.",
    });
  });

  it("passes over it when its conditions do not hold", async () => {
    expect((await say("hi")).events[1]).toMatchObject({ text: "Hello." });
  });

  it("stops at it, saying why, when it would answer", async () => {
    const p = newPlayer();
    p.tokens.met = "1";
    const t = await say("hi", p);
    expect(t.events).toHaveLength(2);
    expect(t.events[1]).toMatchObject({
      kind: "note",
      rule: { file: null, index: 1 },
    });
    expect((t.events[1] as { text: string }).text).toMatch(
      /^The tester cannot read the rule that answers this: The reply \["no"\] has no text/,
    );
    expect(t.offered).toEqual([]);
  });
});

describe("talking to an @match message", () => {
  it("reads the blocks as the server does", () => {
    const b = matchBlocks(old);
    expect(b.map((x) => x.match)).toEqual([
      "hello|hi",
      "^job$",
      "g[aeiou]te",
      "*",
    ]);
    // Empty lines are dropped; the last reply written is offered first.
    expect(b[0]!.message).toBe("Hello there.\nHow are you?\n");
    expect(b[0]!.replies).toEqual([
      { word: "job", text: "What is your job?", type: 2 },
      { word: "fine", text: "I am fine.", type: 1 },
    ]);
    expect(b[1]!.identifies).toBe(true);
  });

  it("matches with the server's patterns", () => {
    expect(matchesBlock("hello|hi", "Oh, HI!")).toBe(true);
    expect(matchesBlock("^job$", "job")).toBe(true);
    expect(matchesBlock("^job$", "my job")).toBe(false);
    expect(matchesBlock("g[aeiou]te", "the gate")).toBe(true);
    expect(matchesBlock("g[aeiou]te", "gxte")).toBe(false);
    expect(matchesBlock("colou?r", "color")).toBe(true);
    expect(matchesBlock("*", "anything")).toBe(true);
  });

  it("answers with the first block that matches", () => {
    const t = sayToMatch(old, "job", "Guard");
    expect(t.events).toEqual([
      { kind: "player", text: "What is your job?", type: 2 },
      {
        kind: "npc",
        text: "I guard the gate.",
        rule: { file: null, index: 1 },
      },
      { kind: "effect", text: "Guard is identified." },
    ]);
    expect(sayToMatch(old, "hi", "Guard").offered.map((o) => o.word)).toEqual([
      "job",
      "fine",
    ]);
    expect(sayToMatch(old, "what?", "Guard").events[1]).toMatchObject({
      text: "Eh?",
    });
  });
});

describe("finding an NPC's dialogue", () => {
  const npc = (attrs: [string, string][], inventory = [], msg?: string) => ({
    arch: "npc",
    x: 0,
    y: 0,
    attrs,
    msg,
    inventory,
  });
  it("is the file its npc_dialog or event_say names, from the top", () => {
    const d = dialogueOf(
      {
        ...npc([]),
        inventory: [
          { arch: "npc_dialog", x: 0, y: 0, attrs: [["name", "town/a.msg"]] },
        ],
      },
      "maps/town/inn",
    );
    expect(d).toEqual({ kind: "file", path: "maps/town/a.msg" });
    expect(
      dialogueOf({
        ...npc([]),
        inventory: [
          {
            arch: "event_say",
            x: 0,
            y: 0,
            attrs: [
              ["name", "/b.msg"],
              ["slaying", "/python/dialog/npc_dialog.py"],
            ],
          },
        ],
      }),
    ).toEqual({ kind: "file", path: "maps/b.msg" });
  });
  it("is its message otherwise", () => {
    expect(dialogueOf(npc([], [], '{"rules": []}'))).toMatchObject({
      kind: "json",
    });
    expect(dialogueOf(npc([], [], "@match hi\nHello"))).toMatchObject({
      kind: "match",
    });
    expect(dialogueOf(npc([], [], "Just a sign."))).toBeNull();
  });
});
