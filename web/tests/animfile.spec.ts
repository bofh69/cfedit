import { describe, expect, it } from "vitest";
import {
  AnimFile,
  animProblems,
  isAnimFile,
  moveText,
  readMove,
} from "../src/lib/animfile";

const TEXT = [
  "[Config]",
  "name= Dance",
  "victimtype= object",
  "victim= who",
  "errors_allowed= no",
  "animation= Dance",
  "[Dance]",
  "0 say Watch this!",
  "# a comment",
  "1 moveto 2 1",
  "",
  "2 north",
  "[Bow]",
  "1 say Thank you.",
  "",
].join("\n");

const messages = (text: string) =>
  animProblems(AnimFile.parse(text)).map(
    (p) => `${p.line === null ? "-" : p.line + 1} ${p.level}: ${p.message}`,
  );

describe("AnimFile", () => {
  it("reads settings, scenes and commands and writes them back", () => {
    const f = AnimFile.parse(TEXT);
    expect(f.toText()).toBe(TEXT);
    expect(f.setting("victimtype")).toBe("object");
    expect(f.setting("verbose")).toBeUndefined();
    expect(f.blocks().map((b) => b.name)).toEqual(["Dance", "Bow"]);
    const dance = f.blocks()[0]!;
    expect(f.moves(dance).map((m) => [m.delay, m.command, m.params])).toEqual([
      [0, "say", "Watch this!"],
      [1, "moveto", "2 1"],
      [2, "north", ""],
    ]);
    expect(f.timeline(dance).map((t) => t.start)).toEqual([0, 1, 3]);
    expect(f.find("Dance")?.name).toBe("Dance");
    // The plugin plays the first scene whose name starts with the one asked.
    expect(f.find("Bo")?.name).toBe("Bow");
    expect(f.find("Nope")).toBeNull();
  });

  it("keeps CRLF and a missing last newline", () => {
    const crlf = TEXT.replaceAll("\n", "\r\n");
    expect(AnimFile.parse(crlf).toText()).toBe(crlf);
    const cut = TEXT.trimEnd();
    expect(AnimFile.parse(cut).toText()).toBe(cut);
    expect(
      AnimFile.parse(cut)
        .insertMove(AnimFile.parse(cut).blocks()[1]!, 1, "0 stop")
        .toText(),
    ).toBe(`${cut}\n0 stop`);
  });

  it("reads command lines as the plugin does", () => {
    expect(readMove("2   say   hello there  ")).toEqual({
      time: "2",
      delay: 2,
      command: "say",
      params: "hello there",
    });
    expect(readMove("1 north")).toEqual({
      time: "1",
      delay: 1,
      command: "north",
      params: "",
    });
    expect(readMove("# 1 say x")).toBeNull();
    expect(readMove("stop")).toBeNull();
    expect(readMove("Lorkas was born")?.delay).toBe(0);
    expect(moveText({ time: 3, command: "say", params: " hi " })).toBe(
      "3 say hi",
    );
  });

  it("changes only the lines an edit touches", () => {
    const f = AnimFile.parse(TEXT);
    expect(f.setSetting("victim", "activator").toText()).toBe(
      TEXT.replace("victim= who", "victim= activator"),
    );
    expect(f.setSetting("verbose", "yes").toText()).toBe(
      TEXT.replace("animation= Dance\n", "animation= Dance\nverbose= yes\n"),
    );
    expect(f.setSetting("name", null).toText()).toBe(
      TEXT.replace("name= Dance\n", ""),
    );
    const dance = f.blocks()[0]!;
    const moves = f.moves(dance);
    expect(f.setLine(moves[1]!.line, "1 moveto 4 4").toText()).toBe(
      TEXT.replace("1 moveto 2 1", "1 moveto 4 4"),
    );
    // At the end of the scene: after its last line, before the blank one.
    expect(f.insertMove(dance, 3, "0 say Done.").toText()).toBe(
      TEXT.replace("2 north\n", "2 north\n0 say Done.\n"),
    );
    expect(f.insertMove(dance, 0, "0 stop").toText()).toBe(
      TEXT.replace("[Dance]\n", "[Dance]\n0 stop\n"),
    );
    expect(f.swapLines(moves[0]!.line, moves[1]!.line).toText()).toBe(
      TEXT.replace(
        "0 say Watch this!\n# a comment\n1 moveto 2 1",
        "1 moveto 2 1\n# a comment\n0 say Watch this!",
      ),
    );
    expect(() => f.setLine(1, "a\nb")).toThrow();
  });

  it("adds, renames, moves and removes scenes", () => {
    const f = AnimFile.parse(TEXT);
    const g = f.addBlock("Wave", "0 say Bye.");
    expect(g.toText()).toBe(`${TEXT}[Wave]\n0 say Bye.\n`);
    expect(g.removeBlock(g.blocks()[2]!).toText()).toBe(TEXT);
    expect(f.renameBlock(f.blocks()[1]!, "Curtsy").toText()).toBe(
      TEXT.replace("[Bow]", "[Curtsy]"),
    );
    expect(() => f.addBlock("Config", "0 stop")).toThrow();
    expect(() => f.addBlock("a]b", "0 stop")).toThrow();
    const moved = f.moveBlock(f.blocks()[1]!, -1);
    expect(moved.blocks().map((b) => b.name)).toEqual(["Bow", "Dance"]);
    expect(moved.moveBlock(moved.blocks()[0]!, 1).toText()).toBe(TEXT);
    const cut = TEXT.trimEnd();
    const c = AnimFile.parse(cut);
    expect(c.moveBlock(c.blocks()[1]!, -1).toText().endsWith("\n2 north")).toBe(
      true,
    );
  });

  it("knows scene files", () => {
    expect(isAnimFile("maps/a/b.anim", "")).toBe(true);
    expect(isAnimFile("maps/a/b.animation", "")).toBe(true);
    expect(isAnimFile("maps/test/cfanim.button", "[Config]\nname= x\n")).toBe(
      true,
    );
    expect(isAnimFile("maps/a/b.py", "[Config]\n")).toBe(false);
    // Face animations in the arch repository are another format.
    expect(isAnimFile("arch/monster/a.anim", "anim a\n")).toBe(false);
    expect(isAnimFile("maps/a/readme", "Hello\n")).toBe(false);
  });
});

describe("animProblems", () => {
  it("finds nothing wrong in a good file", () => {
    expect(messages(TEXT)).toEqual([]);
  });

  it("finds what the plugin would", () => {
    const text = [
      "stray",
      "[Config]",
      "victimtype= nobody",
      "victim= Bob",
      "unique= perhaps",
      "delete_end= yes",
      "unique= no",
      "broken",
      "animation= Missing",
      "[Walk]",
      "x say hi",
      "-1 say skipped",
      "1 moveto 3",
      "1 teleport 1 2",
      "1 say",
      "1 north now",
      "1 ghosted maybe",
      "1 trigger 0",
      "solo",
      "1 spin",
      "1 say not read",
      "[Empty]",
      "# nothing",
      "",
    ].join("\n");
    expect(messages(text)).toEqual([
      "1 error: The server does not know the line “stray” before [Config].",
      "3 error: Actor kind (victimtype) must be one of player, object, any, byname.",
      "5 error: Only once (unique) must be yes or no.",
      "6 error: The server does not know the setting delete_end (delete_event_end?).",
      "7 warning: Only once (unique) is set twice; the last one counts.",
      "8 error: The server cannot read the setting “broken” (key= value).",
      "4 error: The Actor must be who, activator, who_owner or activator_owner unless Actor kind is byname.",
      "9 warning: There is no scene Missing with commands: only callers that name a scene play anything.",
      "11 warning: The delay “x” is not a number; it is read as 0.",
      "12 warning: A negative delay: the server skips the line.",
      "13 error: moveto needs x and y (two whole numbers).",
      "14 error: teleport needs x, y and a map path (“5 5 /city/city”).",
      "15 error: say needs something to say.",
      "16 warning: north takes nothing; “now” is not used.",
      "17 error: ghosted needs yes or no.",
      "18 error: trigger needs a connection number above 0.",
      "19 warning: The server skips “solo”: a line is a delay, then a command.",
      "20 error: The server does not know the command “spin”: the scene ends here.",
      "22 warning: The scene Empty has no commands; it cannot be played.",
    ]);
  });

  it("only warns about what Allow errors lets through", () => {
    const text =
      "[Config]\nvictim= who\nerrors_allowed= yes\nanimation= A\nfoo= 1\n[A]\n1 spin\nLorkas was born\n1 say ok\n";
    expect(messages(text)).toEqual([
      "5 warning: The server does not know the setting foo (allowed by Allow errors).",
      "7 warning: The server does not know the command “spin” and skips the line (allowed by Allow errors).",
      "8 warning: The server cannot read “Lorkas was born” (text run on from the line before?): a line is a delay, then a command. It skips it (allowed by Allow errors).",
    ]);
  });

  it("wants [Config] first", () => {
    expect(messages("[A]\n1 say x\n[Config]\nvictim= who\n")).toEqual([
      "1 error: [Config] must be the first section: the server plays nothing.",
    ]);
    expect(messages("# only a comment\n")).toEqual([
      "- error: There is no [Config] section: the server plays nothing.",
    ]);
  });
});
