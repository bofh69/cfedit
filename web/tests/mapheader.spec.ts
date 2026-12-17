import { describe, expect, it } from "vitest";
import {
  HEADER_GROUPS,
  headerField,
  headerValueProblem,
  otherKeys,
} from "../src/lib/mapheader";

describe("map header fields", () => {
  it("lists every key the server reads once", () => {
    const keys = HEADER_GROUPS.flatMap((g) => g.fields.map((f) => f.key));
    expect(new Set(keys).size).toBe(keys.length);
    for (const k of [
      "name",
      "enter_x",
      "enter_y",
      "width",
      "height",
      "reset_timeout",
      "difficulty",
      "darkness",
      "fixed_resettime",
      "unique",
      "region",
      "shopitems",
      "shopgreed",
      "shopmin",
      "shopmax",
      "shoprace",
      "outdoor",
      "nosmooth",
      "tile_path_1",
      "tile_path_4",
      "background_music",
      "reset_group",
    ])
      expect(headerField(k), k).toBeDefined();
  });

  it("finds the keys it does not list", () => {
    expect(
      otherKeys([
        ["arch", "map"],
        ["name", "x"],
        ["swap_time", "10"],
        ["colour", "red"],
      ]),
    ).toEqual(["swap_time", "colour"]);
  });

  it("refuses values the server cannot keep", () => {
    expect(headerValueProblem("darkness", "3")).toBeNull();
    expect(headerValueProblem("darkness", "300")).toMatch(/from 0 to 255/);
    expect(headerValueProblem("enter_x", "x")).toMatch(/whole number/);
    expect(headerValueProblem("outdoor", "2")).toMatch(/0 or 1/);
    expect(headerValueProblem("shopgreed", "1.5")).toBeNull();
    expect(headerValueProblem("shopgreed", "lots")).toMatch(/a number/);
    expect(headerValueProblem("name", "anything")).toBeNull();
    // Empty takes the key away.
    expect(headerValueProblem("difficulty", "")).toBeNull();
  });
});
