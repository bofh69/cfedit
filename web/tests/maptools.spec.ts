import { describe, expect, it } from "vitest";
import { areaMode } from "../src/lib/maptools";

describe("areaMode", () => {
  it("uses the toolbar's mode without a modifier", () => {
    expect(areaMode("replace", false, false)).toBe("replace");
    expect(areaMode("add", false, false)).toBe("add");
    expect(areaMode("subtract", false, false)).toBe("subtract");
  });

  it("lets Shift add and Ctrl subtract whatever the toolbar says", () => {
    expect(areaMode("subtract", true, false)).toBe("add");
    expect(areaMode("add", false, true)).toBe("subtract");
    expect(areaMode("replace", true, true)).toBe("add");
  });
});
