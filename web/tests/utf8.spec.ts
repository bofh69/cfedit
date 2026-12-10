import { describe, expect, it } from "vitest";
import { utf8Text } from "../src/lib/api";

describe("utf8Text", () => {
  it("reads UTF-8", () => {
    expect(utf8Text(new TextEncoder().encode("Café\n"))).toBe("Café\n");
  });

  it("says where a Latin-1 file goes wrong", () => {
    const bytes = new Uint8Array([
      ...new TextEncoder().encode("arch map\nname Caf"),
      0xe9,
      10,
    ]);
    expect(() => utf8Text(bytes)).toThrow(
      /not UTF-8 text: line 2 has the byte 0xe9, so it is probably Latin-1/,
    );
  });
});

describe("utf8Text on binary files", () => {
  it("decodes them as before", () => {
    expect(() => utf8Text(new Uint8Array([0x89, 0x50, 0, 0xff]))).not.toThrow();
  });
});
