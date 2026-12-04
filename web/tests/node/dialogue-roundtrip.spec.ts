// Reads every NPC dialogue in a crossfire-maps clone: each parses, editing
// a rule without changing it leaves the text as it was, and the checks run
// against the quests in the clone's .quests files. Set CF_MAPS_DIR to run it.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";
import {
  asRule,
  DialogueFile,
  dialogueProblems,
  ruleObject,
  type Quest,
} from "../../src/lib/dialogue";

const dir = process.env.CF_MAPS_DIR;

function* walk(d: string): Generator<string> {
  for (const name of readdirSync(d)) {
    if (name === ".git") continue;
    const p = join(d, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else yield p;
  }
}

/** Quest names and step numbers, enough for the checks. */
function readQuests(text: string, file: string, out: Record<string, Quest>) {
  let current: Quest | null = null;
  let skip: string | null = null;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (skip) {
      if (line === skip) skip = null;
      continue;
    }
    const [k, v] = [line.split(/\s/)[0], line.replace(/^\S+\s*/, "")];
    if (k === "description") skip = "end_description";
    else if (k === "comment") skip = "end_comment";
    else if (k === "setwhen") skip = "end_setwhen";
    else if (k === "quest" && v) out[v] = current = { file, steps: [] };
    else if (k === "step" && current) current.steps.push(Number(v));
  }
}

it.skipIf(!dir)(
  "reads, edits in place and checks every dialogue in CF_MAPS_DIR",
  () => {
    const quests: Record<string, Quest> = {};
    const dialogues: [string, string][] = [];
    for (const path of walk(dir!)) {
      const rel = relative(dir!, path);
      if (path.endsWith(".quests"))
        readQuests(readFileSync(path, "utf8"), rel, quests);
      if (path.endsWith(".msg"))
        dialogues.push([rel, readFileSync(path, "utf8")]);
    }
    expect(dialogues.length).toBeGreaterThan(0);
    const failures: string[] = [];
    const problems: string[] = [];
    for (const [rel, text] of dialogues) {
      let f: DialogueFile;
      try {
        f = new DialogueFile(text);
      } catch (e) {
        failures.push(`${rel}: ${(e as Error).message}`);
        continue;
      }
      f.rules().forEach(({ value }, i) => {
        const rule = asRule(value);
        if (!rule) return;
        const same = f.setRule(
          i,
          ruleObject(rule, value as Record<string, unknown>),
        );
        if (same.text !== text) failures.push(`${rel}: rule ${i + 1} changed`);
      });
      for (const p of dialogueProblems(f, quests))
        problems.push(
          `${rel}${p.rule === null ? "" : ` rule ${p.rule + 1}`}: ${p.level}: ${p.message}`,
        );
    }
    console.log(
      `${dialogues.length} dialogues; ${problems.length} problems:\n${problems.join("\n")}`,
    );
    expect(failures).toEqual([]);
  },
  120_000,
);
