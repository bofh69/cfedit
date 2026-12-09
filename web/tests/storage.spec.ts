import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  loadChoice,
  loadNumber,
  loadString,
  loadStringList,
  saveString,
  saveStringList,
} from "../src/lib/storage";

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, String(v)),
  };
}

describe("storage", () => {
  beforeEach(() => vi.stubGlobal("localStorage", memoryStorage()));
  afterEach(() => vi.unstubAllGlobals());

  it("keeps and reads strings", () => {
    expect(loadString("a")).toBeNull();
    saveString("a", "x");
    expect(loadString("a")).toBe("x");
  });

  it("reads numbers with a minimum and a fallback", () => {
    expect(loadNumber("w", 320, 180)).toBe(320);
    saveString("w", "100");
    expect(loadNumber("w", 320, 180)).toBe(320);
    saveString("w", "250");
    expect(loadNumber("w", 320, 180)).toBe(250);
    saveString("w", "wide");
    expect(loadNumber("w", 320)).toBe(320);
    saveString("w", "");
    expect(loadNumber("w", 320)).toBe(320);
  });

  it("reads only the choices offered", () => {
    const tabs = ["a", "b"] as const;
    expect(loadChoice("t", tabs, "a")).toBe("a");
    saveString("t", "b");
    expect(loadChoice("t", tabs, "a")).toBe("b");
    saveString("t", "c");
    expect(loadChoice("t", tabs, "a")).toBe("a");
  });

  it("reads lists of strings, leaving out anything else", () => {
    expect(loadStringList("l")).toEqual([]);
    saveStringList("l", ["x", "y"]);
    expect(loadStringList("l")).toEqual(["x", "y"]);
    saveString("l", '["x", 3, null, "z"]');
    expect(loadStringList("l")).toEqual(["x", "z"]);
    saveString("l", "{not json");
    expect(loadStringList("l")).toEqual([]);
    saveString("l", '{"x": 1}');
    expect(loadStringList("l")).toEqual([]);
  });

  it("gives the defaults when storage is blocked", () => {
    const blocked = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    vi.stubGlobal("localStorage", blocked);
    expect(() => saveString("a", "x")).not.toThrow();
    expect(loadString("a")).toBeNull();
    expect(loadNumber("a", 7)).toBe(7);
    expect(loadChoice("a", ["x"], "x")).toBe("x");
    expect(loadStringList("a")).toEqual([]);
  });
});
