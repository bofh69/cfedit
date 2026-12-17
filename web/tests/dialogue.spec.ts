import { describe, expect, it } from "vitest";
import {
  answers,
  asRule,
  DialogueFile,
  DialogueParseError,
  dialogueProblems,
  includePath,
  ruleObject,
  type Quest,
} from "../src/lib/dialogue";

const TEXT = `{
  "location" : "scorn_gate",
  "rules": [
  {
  "match" : ["hello", "hi"],
  "pre" : [["token", "met", "0"]],
  "post" : [["settoken", "met", "1"]],
  "msg" : ["Welcome!"]
  }, {
  "match" : ["*"],
  "pre" : [],
  "post" : [],
  "msg" : ["What?"],
  "replies" : [["hello", "Hello!", 1]]
  }
]}
`;

const ruleAt = (f: DialogueFile, i: number) => {
  const v = f.rules()[i]!.value as Record<string, unknown>;
  return { v, rule: asRule(v)! };
};

describe("dialogue files", () => {
  it("says where the JSON is broken", () => {
    expect(
      () => new DialogueFile('{\n "rules": [\n {"match": ["x"]\n ]}'),
    ).toThrow(DialogueParseError);
    expect(
      () => new DialogueFile('{\n "rules": [\n {"match": ["x"]\n ]}'),
    ).toThrow(/line 4: expected , or \}/);
  });

  it("reads the location and the rules", () => {
    const f = new DialogueFile(TEXT);
    expect(f.location()).toBe("scorn_gate");
    const { rule } = ruleAt(f, 0);
    expect(rule.match).toEqual(["hello", "hi"]);
    expect(rule.pre).toEqual([["token", "met", "0"]]);
    expect(ruleAt(f, 1).rule.replies).toEqual([["hello", "Hello!", "1"]]);
  });

  it("changes only the values an edit touches", () => {
    const f = new DialogueFile(TEXT);
    const { v, rule } = ruleAt(f, 0);
    const g = f.setRule(0, ruleObject({ ...rule, msg: ["Welcome, $you!"] }, v));
    expect(g.text).toBe(TEXT.replace('["Welcome!"]', '["Welcome, $you!"]'));
    // A reply type that was a number stays one.
    const r = ruleAt(f, 1);
    const h = f.setRule(
      1,
      ruleObject({ ...r.rule, replies: [["hello", "Hi there!", "1"]] }, r.v),
    );
    expect(h.text).toBe(TEXT.replace('"Hello!", 1', '"Hi there!", 1'));
  });

  it("adds and takes away keys, laid out like the others", () => {
    const f = new DialogueFile(TEXT);
    const { v, rule } = ruleAt(f, 0);
    const g = f.setRule(
      0,
      ruleObject({ ...rule, comment: "greeting", pre: [] }, v),
    );
    expect(g.text).toBe(
      TEXT.replace(
        '  "msg" : ["Welcome!"]\n',
        '  "msg" : ["Welcome!"],\n  "comment" : "greeting"\n',
      ).replace('"pre" : [["token", "met", "0"]]', '"pre" : []'),
    );
    const r = ruleAt(f, 1);
    const h = f.setRule(1, ruleObject({ ...r.rule, replies: [] }, r.v));
    expect(h.text).toBe(
      TEXT.replace(
        ',\n  "replies" : [["hello", "Hello!", 1]]',
        ',\n  "replies" : []',
      ),
    );
    // Taking away keys a rule had: pre with its comma.
    const raw = { ...r.v };
    delete raw.pre;
    expect(f.setRule(1, raw).text).toBe(TEXT.replace('  "pre" : [],\n', ""));
  });

  it("adds, removes and moves rules", () => {
    const f = new DialogueFile(TEXT);
    const g = f.insertRule(1, { match: ["bye"], msg: ["Bye."] });
    expect(g.text).toBe(
      TEXT.replace(
        '  }, {\n  "match" : ["*"]',
        '  }, {\n  "match" : ["bye"],\n  "msg" : ["Bye."]\n  }, {\n  "match" : ["*"]',
      ),
    );
    expect(g.removeRule(1).text).toBe(TEXT);
    const end = f.insertRule(2, { match: ["x"], msg: ["y"] });
    expect(
      end.rules().map((r) => (r.value as { match: string[] }).match[0]),
    ).toEqual(["hello", "*", "x"]);
    expect(end.removeRule(2).text).toBe(TEXT);
    const moved = f.moveRule(0, 1);
    expect(moved.rules()[0]!.text).toBe(f.rules()[1]!.text);
    expect(moved.moveRule(1, -1).text).toBe(TEXT);
  });

  it("sets, adds and removes the location", () => {
    const f = new DialogueFile(TEXT);
    expect(f.setLocation("gate").text).toBe(
      TEXT.replace('"scorn_gate"', '"gate"'),
    );
    const none = f.setLocation(null);
    expect(none.location()).toBeUndefined();
    expect(none.text).toBe(TEXT.replace('  "location" : "scorn_gate",\n', ""));
    // Laid out like the key that is left.
    expect(none.setLocation("scorn_gate").text).toBe(
      TEXT.replace('"location" :', '"location":'),
    );
  });

  it("replaces a rule with JSON text that parses", () => {
    const f = new DialogueFile(TEXT);
    expect(() => f.setRuleText(0, "{ broken")).toThrow(DialogueParseError);
    const g = f.setRuleText(0, '{"match": ["a"], "msg": ["b"]}');
    expect(ruleAt(g, 0).rule.match).toEqual(["a"]);
  });
});

describe("dialogue checks", () => {
  const quests: Record<string, Quest> = {
    "scorn/Gate": { file: "maps/scorn/gate.quests", steps: [10, 20, 30] },
  };
  const check = (text: string) =>
    dialogueProblems(new DialogueFile(text), quests).map(
      (p) => `${p.rule ?? "-"} ${p.level}: ${p.message}`,
    );

  it("finds nothing wrong in a good dialogue", () => {
    expect(check(TEXT)).toEqual([]);
  });

  it("finds bad shapes, conditions, effects, quests and replies", () => {
    const rules = [
      { match: ["a"], pre: ["quest", "scorn/Gate", "10"], msg: ["x"] },
      {
        match: ["b"],
        pre: [
          ["quest", "scorn/Gate", "15"],
          ["questdone", "nope"],
          ["frob", "x"],
        ],
        post: [
          ["quest", "scorn/Gate", "x"],
          ["settoken", "t"],
        ],
        msg: ["y".repeat(2100)],
        replies: [["zzz", "Zzz", "4"]],
      },
      { match: ["c"] },
      { include: ["common.msg"], pre: [["level", "5"]] },
      { match: ["*"], msg: ["?"] },
      { match: ["d"], msg: ["never"], colour: "red" },
    ];
    expect(check(JSON.stringify({ rules, mood: 1 }))).toEqual([
      '- warning: The dialogue does not use "mood".',
      '0 error: "pre" must be a list of conditions, each a list: [["quest", "x", "10"]], not ["quest", "x", "10"].',
      "1 warning: The quest scorn/Gate has no step 15.",
      "1 warning: There is no quest nope.",
      "1 error: There is no condition frob (known: token, npctoken, quest, questdone, item, archininventory, knowledgeknown, level, age).",
      '1 error: quest: step "x" is not a number.',
      "1 error: settoken needs 2 arguments (token, value).",
      "1 warning: Message 1 is 2100 characters; the server warns above 2048.",
      '1 error: The reply "zzz" has type 4; it must be 0, 1 or 2.',
      '2 error: A rule needs "msg": what the NPC says.',
      '5 warning: Rules do not use "colour".',
      "4 warning: This rule answers everything with no conditions, so the 1 rule after it is never used.",
    ]);
  });

  it("finds replies no rule answers", () => {
    const rules = [
      {
        match: ["hi"],
        msg: ["Hi."],
        replies: [
          ["work", "Any work?", "2"],
          ["hi", "Hi!"],
        ],
      },
    ];
    expect(check(JSON.stringify({ rules }))).toEqual([
      '0 warning: No rule answers the reply "work".',
    ]);
  });

  it("names a reply with no text, which stops the game's script", () => {
    const rules = [
      {
        match: ["*"],
        msg: ["Will you help?"],
        replies: [["no"], ["yes", "Yes."]],
      },
      { match: ["no"], msg: ["Pity."] },
      { match: ["yes"], msg: ["Good."] },
    ];
    expect(check(JSON.stringify({ rules }))).toEqual([
      '0 error: The reply ["no"] has no text: write [word, text], the text being what the player is shown saying. In the game the NPC says its message, then the script stops at this reply, so the rule\'s effects do not happen.',
      "0 warning: This rule answers everything with no conditions, so the 2 rules after it are never used.",
    ]);
  });

  it("matches words as the server does", () => {
    expect(answers("Hello there", ["hello"])).toBe(true);
    expect(answers("HELLO", ["hello"])).toBe(true);
    expect(answers("bye", ["hello"])).toBe(false);
    expect(answers("anything", ["*"])).toBe(true);
  });

  it("finds included files", () => {
    expect(includePath("maps/scorn/misc/guard.msg", "common.msg")).toBe(
      "maps/scorn/misc/common.msg",
    );
    expect(includePath("maps/scorn/misc/guard.msg", "../x/a.msg")).toBe(
      "maps/scorn/x/a.msg",
    );
    expect(includePath("maps/scorn/misc/guard.msg", "/start/a.msg")).toBe(
      "maps/start/a.msg",
    );
  });
});
