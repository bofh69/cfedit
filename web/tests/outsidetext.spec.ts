import { describe, expect, it } from "vitest";
import { OutsideText } from "../src/lib/outsidetext";

function setup(parse: (t: string) => void = () => {}) {
  const parsed: string[] = [];
  const emitted: string[] = [];
  let errors = 0;
  const outside = new OutsideText({
    parse: (t) => {
      parse(t);
      parsed.push(t);
    },
    onError: () => errors++,
    onchange: () => (t) => emitted.push(t),
  });
  return { outside, parsed, emitted, errors: () => errors };
}

describe("text from outside", () => {
  it("parses text from outside, once per change", () => {
    const s = setup();
    s.outside.sync("a");
    s.outside.sync("b");
    expect(s.parsed).toEqual(["a", "b"]);
  });

  it("does not parse the text it just emitted", () => {
    const s = setup();
    s.outside.sync("a");
    s.outside.emit("b");
    s.outside.sync("b");
    expect(s.parsed).toEqual(["a"]);
    expect(s.emitted).toEqual(["b"]);
  });

  it("parses text that returns to an earlier emit (redo)", () => {
    const s = setup();
    s.outside.emit("b");
    s.outside.sync("b");
    s.outside.emit("c");
    s.outside.sync("c");
    s.outside.sync("b");
    expect(s.parsed).toEqual(["b"]);
  });

  it("parses emitted text again once other text was shown", () => {
    const s = setup();
    s.outside.emit("b");
    s.outside.sync("b");
    s.outside.sync("c");
    s.outside.sync("b");
    expect(s.parsed).toEqual(["c", "b"]);
  });

  it("does not record text that failed to parse", () => {
    let fail = true;
    const s = setup(() => {
      if (fail) throw new Error("bad");
    });
    s.outside.sync("x");
    expect(s.errors()).toBe(1);
    expect(s.parsed).toEqual([]);
    fail = false;
    s.outside.sync("x");
    expect(s.parsed).toEqual(["x"]);
  });

  it("rethrows parse errors without onError", () => {
    const outside = new OutsideText({
      parse: () => {
        throw new Error("bad");
      },
      onchange: () => undefined,
    });
    expect(() => outside.sync("x")).toThrow("bad");
  });
});
