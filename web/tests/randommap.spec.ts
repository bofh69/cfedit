import { describe, expect, it } from "vitest";
import { RANDOM_SETTINGS } from "../src/lib/checks";
import { randomSettings } from "../src/lib/exits";
import {
  RANDOM_GROUPS,
  formatRandomSettings,
  styleChoices,
  updateSettings,
} from "../src/lib/randommap";

describe("RANDOM_GROUPS", () => {
  it("has every random map setting in exactly one group", () => {
    const keys = RANDOM_GROUPS.flatMap((g) => g.settings.map((s) => s.key));
    expect(new Set(keys).size).toBe(keys.length);
    expect(new Set(keys)).toEqual(new Set(Object.keys(RANDOM_SETTINGS)));
  });
});

describe("formatRandomSettings", () => {
  it("writes one line per pair, leaving out empty values", () => {
    expect(
      formatRandomSettings([
        ["xsize", " 20 "],
        ["wallstyle", ""],
        ["ysize", "10"],
      ]),
    ).toBe("xsize 20\nysize 10");
  });

  it("ends without a newline and is empty for no pairs", () => {
    expect(formatRandomSettings([["darkness", "1"]])).toBe("darkness 1");
    expect(formatRandomSettings([])).toBe("");
  });

  it("reads back with randomSettings", () => {
    const pairs: [string, string][] = [
      ["layoutstyle", "onion"],
      ["final_map", "/a/b"],
      ["difficulty_increase", "1.5"],
    ];
    expect(randomSettings(formatRandomSettings(pairs))).toEqual(pairs);
  });
});

describe("updateSettings", () => {
  const old: [string, string][] = [
    ["xsize", "20"],
    ["custom", "x"],
    ["ysize", "10"],
    ["xsize", "30"],
  ];

  it("replaces the first entry with the key and drops later duplicates", () => {
    expect(updateSettings(old, "xsize", "40")).toEqual([
      ["xsize", "40"],
      ["custom", "x"],
      ["ysize", "10"],
    ]);
  });

  it("removes the key when the value is empty", () => {
    expect(updateSettings(old, "xsize", " ")).toEqual([
      ["custom", "x"],
      ["ysize", "10"],
    ]);
  });

  it("appends a key that is not there yet, and keeps unknown keys", () => {
    expect(updateSettings(old, "darkness", "2")).toEqual([
      ...old,
      ["darkness", "2"],
    ]);
  });

  it("does nothing for an empty value on a key that is not there", () => {
    expect(updateSettings(old, "darkness", "")).toEqual(old);
  });
});

describe("styleChoices", () => {
  const styles = new Set([
    "floorstyles/lightdirt",
    "floorstyles/stone",
    "doorstyles/wood",
    "doorstyles/hdoors",
    "doorstyles/hdoors/wood",
    "doorstyles/vdoors",
    "doorstyles/vdoors/wood",
    "monsterstyles/orcs/small",
    "wallstyles/stone",
  ]);

  it("lists the names directly under the style's dirs, sorted", () => {
    expect(styleChoices("floorstyle", styles)).toEqual(["lightdirt", "stone"]);
  });

  it("leaves out the folders of door styles", () => {
    expect(styleChoices("doorstyle", styles)).toEqual(["wood"]);
  });

  it("is empty for a style with no styles", () => {
    expect(styleChoices("treasurestyle", styles)).toEqual([]);
  });
});
