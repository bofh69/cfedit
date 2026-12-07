import { describe, expect, it } from "vitest";
import {
  conditionText,
  finishes,
  insertStep,
  moveStep,
  newStep,
  nextStepNumber,
  parseCondition,
  questField,
  QuestFile,
  QuestParseError,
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
} from "../src/lib/questfile";

const TEXT = [
  "# Quests of the test town",
  "quest test/Gate",
  "title The gate",
  "face gate.111",
  "description",
  "Get through the gate.",
  "end_description",
  "step 10",
  "description",
  "Ask the guard.",
  "end_description",
  "end_step",
  "step 20",
  "finishes_quest",
  "description",
  "Through.",
  "",
  "At last.",
  "end_description",
  "setwhen",
  "test/Pass finished",
  "end_setwhen",
  "end_step",
  "end_quest",
  "",
  "quest test/Pass",
  "title A pass",
  "step 10",
  "finishes_quest",
  "description",
  "Got one.",
  "end_description",
  "end_step",
  "end_quest",
  "",
].join("\n");

const at = (f: QuestFile, name: string) =>
  f.quests().find((q) => q.quest.name === name)!.at;

describe("QuestFile", () => {
  it("reads quests and steps and writes them back as they were", () => {
    const f = QuestFile.parse(TEXT);
    expect(f.toText()).toBe(TEXT);
    const qs = f.quests().map((q) => q.quest);
    expect(qs.map((q) => q.name)).toEqual(["test/Gate", "test/Pass"]);
    const gate = qs[0]!;
    expect(questField(gate, "title")).toBe("The gate");
    expect(questField(gate, "face")).toBe("gate.111");
    expect(questText(gate, "description")).toBe("Get through the gate.");
    expect(questText(gate, "comment")).toBeUndefined();
    const steps = stepsOf(gate);
    expect(steps.map((s) => s.number)).toEqual([10, 20]);
    expect(steps.map(finishes)).toEqual([false, true]);
    expect(stepText(steps[1]!)).toBe("Through.\n\nAt last.");
    expect(setwhenOf(steps[1]!)).toEqual(["test/Pass finished"]);
  });

  it("keeps CRLF files and a missing last newline", () => {
    const crlf = TEXT.replaceAll("\n", "\r\n");
    expect(QuestFile.parse(crlf).toText()).toBe(crlf);
    const cut = TEXT.trimEnd();
    expect(QuestFile.parse(cut).toText()).toBe(cut);
  });

  it("says where a block is not closed", () => {
    expect(() => QuestFile.parse("quest a\nstep 10\ndescription\nx\n")).toThrow(
      QuestParseError,
    );
    expect(() => QuestFile.parse("quest a\nstep 10\nend_quest\n")).toThrow(
      /without `end_step`/,
    );
    expect(() => QuestFile.parse("quest a\ntitle A\n")).toThrow(
      /without `end_quest`/,
    );
  });

  it("changes only the lines an edit touches", () => {
    const f = QuestFile.parse(TEXT);
    const g = f.update(at(f, "test/Gate"), (q) => {
      setQuestField(q, "title", "The big gate", "\n");
      setQuestField(q, "face", null, "\n");
      setQuestField(q, "restart", "1", "\n");
    });
    expect(g.toText()).toBe(
      TEXT.replace(
        "title The gate\nface gate.111\n",
        "title The big gate\nrestart 1\n",
      ),
    );
    const h = f.update(at(f, "test/Pass"), (q) => {
      setQuestField(q, "parent", "test/Gate", "\n");
      setQuestText(q, "description", "Papers.", "\n");
      setQuestText(q, "comment", "For the guard.", "\n");
    });
    expect(h.toText()).toBe(
      TEXT.replace(
        "title A pass\n",
        "title A pass\nparent test/Gate\ndescription\nPapers.\nend_description\ncomment\nFor the guard.\nend_comment\n",
      ),
    );
    expect(() =>
      f.update(0 + at(f, "test/Pass"), (q) =>
        setQuestText(q, "description", "a\nend_description\nb", "\n"),
      ),
    ).toThrow(/end_description/);
  });

  it("edits steps", () => {
    const f = QuestFile.parse(TEXT);
    const g = f.update(at(f, "test/Gate"), (q) => {
      const s = stepsOf(q)[0]!;
      setStepNumber(s, 5, "\n");
      setFinishes(s, true, "\n");
      setStepText(s, "Got it.", "\n");
      setSetwhen(s, ["test/Pass 10"], "\n");
    });
    expect(g.toText()).toBe(
      TEXT.replace(
        "step 10\ndescription\nAsk the guard.\nend_description\nend_step",
        "step 5\nfinishes_quest\ndescription\nGot it.\nend_description\nsetwhen\ntest/Pass 10\nend_setwhen\nend_step",
      ),
    );
    const back = g.update(at(g, "test/Gate"), (q) => {
      const s = stepsOf(q)[0]!;
      setStepNumber(s, 10, "\n");
      setFinishes(s, false, "\n");
      setStepText(s, "Ask the guard.", "\n");
      setSetwhen(s, [], "\n");
    });
    expect(back.toText()).toBe(TEXT);
    const none = f.update(at(f, "test/Gate"), (q) =>
      setStepText(stepsOf(q)[0]!, null, "\n"),
    );
    expect(none.toText()).toBe(
      TEXT.replace(
        "step 10\ndescription\nAsk the guard.\nend_description\n",
        "step 10\n",
      ),
    );
  });

  it("adds, moves and removes steps", () => {
    const f = QuestFile.parse(TEXT);
    const g = f.update(at(f, "test/Gate"), (q) => {
      insertStep(q, 1, newStep(nextStepNumber(q, 10), "Shown the pass.", "\n"));
    });
    const gate = g.quests()[0]!.quest;
    expect(stepsOf(gate).map((s) => s.number)).toEqual([10, 15, 20]);
    expect(nextStepNumber(gate)).toBe(30);
    const moved = g.update(0 + at(g, "test/Gate"), (q) => moveStep(q, 1, 1));
    expect(stepsOf(moved.quests()[0]!.quest).map((s) => s.number)).toEqual([
      10, 20, 15,
    ]);
    const back = g.update(at(g, "test/Gate"), (q) => removeStep(q, 1));
    expect(back.toText()).toBe(TEXT);
  });

  it("adds, renames and removes quests", () => {
    const f = QuestFile.parse(TEXT);
    const g = f.add("test/New", "Something new");
    expect(g.toText()).toBe(
      TEXT +
        "\nquest test/New\ntitle Something new\ndescription\nend_description\nstep 10\ndescription\nend_description\nend_step\nend_quest\n",
    );
    expect(g.remove(at(g, "test/New")).toText()).toBe(TEXT + "\n");
    const r = f.rename(at(f, "test/Pass"), "test/Papers");
    expect(r.toText()).toBe(
      TEXT.replace("quest test/Pass", "quest test/Papers"),
    );
    expect(() => f.rename(0, "two words")).toThrow();
    expect(f.remove(at(f, "test/Gate")).toText()).toBe(
      "# Quests of the test town\nquest test/Pass\ntitle A pass\nstep 10\nfinishes_quest\ndescription\nGot one.\nend_description\nend_step\nend_quest\n",
    );
  });
});

describe("conditions", () => {
  it("reads them as the server does", () => {
    expect(parseCondition("a 10-20")).toEqual({
      quest: "a",
      finished: false,
      from: 10,
      to: 20,
    });
    expect(parseCondition("a <=10")).toEqual({
      quest: "a",
      finished: false,
      from: 0,
      to: 10,
    });
    expect(parseCondition("a 30")).toEqual({
      quest: "a",
      finished: false,
      from: 30,
      to: 30,
    });
    expect(parseCondition("a finished")).toEqual({
      quest: "a",
      finished: true,
    });
    expect(parseCondition("a")).toBeNull();
    expect(parseCondition("a soon")).toBeNull();
    for (const t of ["a 10-20", "a <=10", "a 30", "a finished"])
      expect(conditionText(parseCondition(t)!)).toBe(t);
  });
});

describe("questProblems", () => {
  const index = {
    "test/Gate": { file: "maps/test/test.quests", steps: [10, 20] },
    "test/Pass": { file: "maps/test/test.quests", steps: [10] },
    "other/Q": { file: "maps/other.quests", steps: [5, 10] },
  };
  const faces = new Set(["gate.111"]);
  const messages = (text: string, path = "maps/test/test.quests") =>
    questProblems(QuestFile.parse(text), index, faces, path).map(
      (p) => `${p.step ?? "-"} ${p.level}: ${p.message}`,
    );

  it("finds nothing wrong in a good file", () => {
    expect(messages(TEXT)).toEqual([]);
  });

  it("finds what is wrong", () => {
    const text = [
      "stray line",
      "quest other/Q",
      "face nope.111",
      "parent test/Missing",
      "restart yes",
      "colour red",
      "step 10",
      "description",
      "A.",
      "end_description",
      "end_step",
      "step 10",
      "title wrong place",
      "setwhen",
      "test/Gate 15",
      "test/Gate <=12",
      "test/Gate 10-12",
      "test/Nope 1",
      "test/Gate whenever",
      "end_setwhen",
      "end_step",
      "step x",
      "end_step",
      "end_quest",
      "quest test/Twice",
      "title A",
      "end_quest",
      "quest test/Twice",
      "title B",
      "parent test/Twice",
      "end_quest",
      "",
    ].join("\n");
    expect(messages(text)).toEqual([
      "- warning: The server does not know the line “stray line” outside a quest.",
      "- error: The quest other/Q is also defined in maps/other.quests.",
      "- error: Can be done again (restart) must be a whole number.",
      "- warning: The server does not know the line “colour red” in a quest.",
      "- warning: The quest has no title.",
      "- error: There is no face nope.111.",
      "- error: There is no quest test/Missing.",
      "- warning: No step finishes the quest.",
      "1 error: There are two steps 10.",
      "1 warning: The step has no description: the player sees nothing.",
      "1 warning: The server does not know the line “title wrong place” in a step.",
      "1 warning: The quest test/Gate has no step 15.",
      "1 warning: The quest test/Gate has no step 12.",
      "1 warning: There is no quest test/Nope.",
      "1 error: The server cannot read the condition “test/Gate whenever” (quest, then N, A-B, <=N or finished).",
      "2 error: The step number must be a whole number.",
      "- warning: The quest has no steps.",
      "- error: The quest test/Twice is defined twice in this file.",
      "- error: A quest cannot be its own parent.",
      "- warning: The quest has no steps.",
    ]);
  });

  it("wants a parent in the same file defined first", () => {
    const text =
      "quest a\ntitle A\nparent b\nstep 1\nfinishes_quest\ndescription\nx\nend_description\nend_step\nend_quest\nquest b\ntitle B\nstep 1\nfinishes_quest\ndescription\nx\nend_description\nend_step\nend_quest\n";
    expect(messages(text, "maps/x.quests")).toEqual([
      "- error: The parent b must be defined before this quest.",
    ]);
  });
});
