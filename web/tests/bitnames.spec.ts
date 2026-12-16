import { describe, expect, it } from "vitest";
import { offerAt, valueHints, type TextContext } from "../src/lib/codetext";
import schemaJson from "../src/lib/typeschema.json";
import { valueNames, type TypeSchema } from "../src/lib/typeschema";

const schema = schemaJson as unknown as TypeSchema;
const ctx: TextContext = { index: null, faces: null, schema };
const f = (k: string) => schema.fields[k];

describe("valueNames", () => {
  it("names the bits that are set", () => {
    expect(valueNames(f("attacktype"), "20")).toBe("fire, cold");
    expect(valueNames(f("material"), "18")).toBe("iron, wood");
    expect(valueNames(f("will_apply"), "0")).toBe("none");
    expect(valueNames(f("pick_up"), "24")).toBe("weapons, armour and shields");
  });

  it("says which bits it does not know", () => {
    expect(valueNames(f("will_apply"), "33")).toBe(
      "apply handles and triggers, unknown 32",
    );
  });

  it("names both halves of attack_movement", () => {
    expect(valueNames(f("attack_movement"), "112")).toBe(
      "walks at the enemy and hits it; walks a new random way each step",
    );
    expect(valueNames(f("attack_movement"), "69")).toBe(
      "rushes at the enemy; paces east and west",
    );
    expect(valueNames(f("attack_movement"), "9")).toBe(
      "unknown fights 9; stands still or wanders",
    );
  });

  it("names movement types and leaves other fields alone", () => {
    expect(valueNames(f("move_block"), "3")).toBe("walk fly_low");
    expect(valueNames(f("hp"), "3")).toBeNull();
    expect(valueNames(f("attacktype"), "fire")).toBeNull();
  });
});

describe("offering names of bits", () => {
  it("offers the bits not yet set and writes the number", () => {
    const o = offerAt("map", "attacktype 4 co", ctx)!;
    expect(o.from).toBe(13);
    expect(o.replaceFrom).toBe(11);
    expect(o.options).not.toContain("fire");
    const i = o.options.indexOf("cold");
    expect(o.inserts![i]).toBe("20");
    expect(o.details![i]).toBe("16");
  });

  it("offers each half of attack_movement, keeping the other", () => {
    const o = offerAt("arch", "attack_movement 5 ", ctx)!;
    const i = o.options.indexOf("walks a new random way each step");
    expect(o.inserts![i]).toBe("117");
    expect(o.details![i]).toBe("until it sees an enemy");
    expect(o.options).not.toContain("rushes at the enemy");
  });

  it("offers movement types word by word", () => {
    const o = offerAt("map", "move_block walk f", ctx)!;
    expect(o.from).toBe(16);
    expect(o.options).toContain("fly_low");
    expect(o.inserts).toBeUndefined();
  });

  it("offers nothing after other words", () => {
    expect(offerAt("map", "attacktype fire ", ctx)).toBeNull();
    expect(offerAt("map", "attacktype 4", ctx)).toBeNull();
    expect(offerAt("map", "attacktype ", ctx)!.options).toContain("fire");
    expect(offerAt("treasure", "attacktype ", ctx)).toBeNull();
  });
});

describe("valueHints", () => {
  it("notes what bit fields' numbers mean, outside text blocks", () => {
    const text = [
      "arch orc",
      "attacktype 5",
      "msg",
      "attacktype 4",
      "endmsg",
      "move_block walk",
      "move_allow 1",
      "hp 5",
      "end",
    ].join("\n");
    expect(valueHints("map", text, ctx)).toEqual([
      { line: 2, text: "physical, fire" },
      { line: 7, text: "walk" },
    ]);
    expect(valueHints("map", text, { ...ctx, schema: null })).toEqual([]);
    expect(valueHints("treasure", text, ctx)).toEqual([]);
  });
});
