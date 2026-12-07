// Reads every .quests file in a crossfire-maps clone: each round-trips,
// editing every field to the value it has leaves the text as it was, and
// the checks find little. Set CF_MAPS_DIR to run it.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";
import {
  finishes,
  QUEST_FIELDS,
  questField,
  QuestFile,
  questProblems,
  questText,
  setFinishes,
  setQuestField,
  setQuestText,
  setSetwhen,
  setStepNumber,
  setStepText,
  setwhenOf,
  stepsOf,
  stepText,
  type QuestInfoLike,
} from "../../src/lib/questfile";

const dir = process.env.CF_MAPS_DIR;

function* walk(d: string): Generator<string> {
  for (const name of readdirSync(d)) {
    if (name.startsWith(".")) continue;
    const p = join(d, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (p.endsWith(".quests")) yield p;
  }
}

it.skipIf(!dir)(
  "reads and edits in place every quest file in CF_MAPS_DIR",
  () => {
    const files = [...walk(dir!)].map(
      (p) => [`maps/${relative(dir!, p)}`, readFileSync(p, "utf8")] as const,
    );
    expect(files.length).toBeGreaterThan(10);
    const index: Record<string, QuestInfoLike> = {};
    const parsed = files.map(([path, text]) => {
      const file = QuestFile.parse(text);
      expect(file.toText(), path).toBe(text);
      for (const { quest } of file.quests())
        index[quest.name] = {
          file: path,
          steps: stepsOf(quest).map((s) => s.number),
        };
      return [path, text, file] as const;
    });

    let count = 0;
    const problems: string[] = [];
    for (const [path, text, file] of parsed) {
      let edited = file;
      for (const { at, quest } of file.quests()) {
        count++;
        edited = edited.update(at, (q) => {
          const nl = file.newline;
          for (const f of QUEST_FIELDS) {
            const v = questField(quest, f.key);
            if (v !== undefined) setQuestField(q, f.key, v, nl);
          }
          for (const kind of ["description", "comment"] as const) {
            const t = questText(quest, kind);
            if (t !== undefined) setQuestText(q, kind, t, nl);
          }
          stepsOf(q).forEach((s, k) => {
            const orig = stepsOf(quest)[k]!;
            setStepNumber(s, orig.number, nl);
            setFinishes(s, finishes(orig), nl);
            const t = stepText(orig);
            if (t !== undefined) setStepText(s, t, nl);
            const w = setwhenOf(orig);
            if (w.length) setSetwhen(s, w, nl);
          });
        });
      }
      expect(edited.toText(), path).toBe(text);
      for (const p of questProblems(file, index, null, path))
        problems.push(`${path}: ${p.level}: ${p.message}`);
    }
    console.log(`${count} quests; problems:\n${problems.join("\n")}`);
    expect(count).toBeGreaterThan(50);
    expect(problems.filter((p) => p.includes(": error: ")).length).toBeLessThan(
      5,
    );
  },
);
